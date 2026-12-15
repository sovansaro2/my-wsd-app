/**
 * Phase 03.2.4D.2.5 + D.3 — Legacy Account Protection & Account Linking Final Validation Suite
 * --------------------------------------------------------------------------------------------
 * Comprehensive Express & Cloudflare Worker parity validation covering:
 *  Part A — Legacy Account Protection:
 *    1. Synthetic / non-routable email signup rejection (@wsd.local, .local, .localhost, .invalid, .internal, .arpa) + min 8-char password
 *    2. Legacy username (<hex>@wsd.local) password login compatibility, immutable ID, authoritative role, and non-destructive preservation
 *    3. Anti-enumeration on POST /api/auth/signup, POST /api/auth/login, and POST /api/auth/verify-otp (zero duplicate profile mutation)
 *    4. Historically auto-confirmed synthetic @wsd.local accounts rejected for admin role promotion and admin password reset
 *    5. Unsafe admin reset & admin role-promotion remain disabled fail-closed by default
 *  Part B — Account Linking Final Validation:
 *    6. Google OAuth first login & repeated login, default role='user', duplicate prevention, non-destructive backfill, immutable user IDs
 *    7. Administrator OAuth / OTP / anonymous session rejection vs password-authenticated admin acceptance
 *    8. Read-only email enforcement & isolated user-scoped self-service password change (Google-only blocked)
 *    9. Legacy account non-destructive profile update preserves immutable ID, synthetic email, and authoritative role
 *   10. DEV environment isolation & Payment Kill Switch verification
 *   11. Express & Cloudflare Worker parity (status codes, error codes, Cache-Control: no-store, legacy flags)
 *   12. Static source guardrails (Auth.tsx legacy signup block & zero enumeration leak, ProfileSettings.tsx read-only email, zero auto-merge)
 *
 * Strictly in-memory / mocked unit & HTTP integration tests — ZERO live Supabase mutations or real messages.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { Hono } from 'hono';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createAuthRouter } from '../server/auth/routes';
import { createProfilesRouter } from '../server/routers/profiles';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createWorkerAuthRoutes } from '../worker/routes/auth';
import { createWorkerProfilesRoutes } from '../worker/routes/profiles';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import {
  evaluateAdminPasswordResetTargetEligibility,
  evaluateAdminPromotionEligibility,
  isAdminResetFailure,
  isPasswordFailure,
  isSignupEmailFailure,
  isSyntheticLegacyEmail,
  validateSignupEmailForRealVerification,
  type AdminResetSecurityControlsState,
  type ProfileRowLike,
  type SupabaseAuthUserLike,
  type UserScopedAuthClientLike,
} from '../shared/authSecurity';
import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  evaluateSupabaseConfig,
} from '../shared/supabaseIsolation';
import { evaluateServerPaymentSafety } from '../shared/paymentSafety';

const DEV_REF = 'nsneeisugsqdymbadkeh';
const PROD_REF = BLOCKED_PRODUCTION_PROJECT_REF;
const NOW = Math.floor(Date.now() / 1000);
const FUTURE_EXP = NOW + 3600;

function makeJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }
): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64(header)}.${b64(payload)}.synthetic_sig`;
}

const LEGACY_USER_ID = 'legacy-user-001';
const LEGACY_USER_EMAIL = '736f6b6861@wsd.local'; // hex("sokha")@wsd.local
const GOOGLE_USER_ID = 'google-user-001';
const GOOGLE_USER_EMAIL = 'member.google@gmail.com';
const PWD_USER_ID = 'pwd-user-001';
const PWD_USER_EMAIL = 'member.real@temple.org';
const ADMIN_USER_ID = 'admin-001';
const ADMIN_USER_EMAIL = 'admin.real@temple.org';

const LEGACY_USER_TOKEN = makeJwt({
  sub: LEGACY_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  session_id: 'sess-legacy-001',
  amr: [{ method: 'password', timestamp: NOW - 30 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const GOOGLE_USER_TOKEN = makeJwt({
  sub: GOOGLE_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 20,
  exp: FUTURE_EXP,
  session_id: 'sess-google-001',
  amr: [{ method: 'oauth', timestamp: NOW - 20 }],
  app_metadata: { provider: 'google', providers: ['google'] },
});

const PWD_USER_TOKEN = makeJwt({
  sub: PWD_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 20,
  exp: FUTURE_EXP,
  session_id: 'sess-pwd-001',
  amr: [{ method: 'password', timestamp: NOW - 20 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_PWD_TOKEN = makeJwt({
  sub: ADMIN_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 15,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-pwd-001',
  amr: [{ method: 'password', timestamp: NOW - 15 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_OAUTH_TOKEN = makeJwt({
  sub: ADMIN_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 15,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-oauth-001',
  amr: [{ method: 'oauth', timestamp: NOW - 15 }],
  app_metadata: { provider: 'google', providers: ['email', 'google'] },
});

const ADMIN_OTP_TOKEN = makeJwt({
  sub: ADMIN_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 15,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-otp-001',
  amr: [{ method: 'otp', timestamp: NOW - 15 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_ANON_TOKEN = makeJwt({
  sub: ADMIN_USER_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  is_anonymous: true,
  iat: NOW - 15,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-anon-001',
  amr: [{ method: 'anonymous', timestamp: NOW - 15 }],
  app_metadata: { provider: 'anonymous', providers: ['anonymous'] },
});

const WORKER_DEV_ENV: WorkerEnv = {
  WSD_APP_ENV: 'dev',
  SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_synthetic_test_key',
  SUPABASE_SECRET_KEY: 'sb_secret_dev_synthetic_test_key',
};

interface HttpResult {
  status: number;
  body: any;
  headers: Record<string, string>;
}

async function callExpress(
  app: express.Express,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  urlPath: string,
  options: { token?: string; body?: unknown } = {}
): Promise<HttpResult> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // keep raw
    }
    const resHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      resHeaders[key.toLowerCase()] = value;
    });
    return { status: res.status, body: parsed, headers: resHeaders };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function callWorker(
  app: Hono<HonoBindings>,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  urlPath: string,
  options: { token?: string; body?: unknown } = {}
): Promise<HttpResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const req = new Request(`http://worker.local${urlPath}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await app.fetch(req, WORKER_DEV_ENV);
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // keep raw
  }
  const resHeaders: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    resHeaders[key.toLowerCase()] = value;
  });
  return { status: res.status, body: parsed, headers: resHeaders };
}

interface HarnessOptions {
  authSignUpImpl?: (params: any) => Promise<{ data: any; error: any }>;
  authSignInImpl?: (params: any) => Promise<{ data: any; error: any }>;
  authVerifyOtpImpl?: (params: any) => Promise<{ data: any; error: any }>;
  userScopedClientFactory?: () => UserScopedAuthClientLike;
  securityControlsState?: AdminResetSecurityControlsState;
  freshAdminSessionEnforcementAvailable?: boolean;
  verifyIndependentOwnership?: (params: {
    targetUserId: string;
    token: string;
    method: string | null;
  }) => Promise<{ verified: boolean; reason?: string }>;
  revokeTargetUserSessions?: (targetUserId: string) => Promise<{ revoked: boolean; error?: unknown }>;
}

function buildFullHarness(options: HarnessOptions = {}) {
  const authUsers = new Map<string, SupabaseAuthUserLike>([
    [
      LEGACY_USER_ID,
      {
        id: LEGACY_USER_ID,
        email: LEGACY_USER_EMAIL,
        email_confirmed_at: '2025-01-10T00:00:00Z', // historically auto-confirmed synthetic email!
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { full_name: 'សុខា ចាស់' },
        identities: [{ provider: 'email', identity_id: 'id-legacy-email' }],
      },
    ],
    [
      GOOGLE_USER_ID,
      {
        id: GOOGLE_USER_ID,
        email: GOOGLE_USER_EMAIL,
        email_confirmed_at: '2026-03-01T00:00:00Z',
        app_metadata: { provider: 'google', providers: ['google'] },
        user_metadata: {
          full_name: 'Google Member',
          avatar_url: 'https://lh3.googleusercontent.com/avatar-google-1.png',
        },
        identities: [{ provider: 'google', identity_id: 'id-google-1' }],
      },
    ],
    [
      PWD_USER_ID,
      {
        id: PWD_USER_ID,
        email: PWD_USER_EMAIL,
        email_confirmed_at: '2026-03-02T00:00:00Z',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { full_name: 'Real Email Member' },
        identities: [{ provider: 'email', identity_id: 'id-pwd-1' }],
      },
    ],
    [
      ADMIN_USER_ID,
      {
        id: ADMIN_USER_ID,
        email: ADMIN_USER_EMAIL,
        email_confirmed_at: '2025-01-01T00:00:00Z',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { full_name: 'Temple Admin' },
        identities: [{ provider: 'email', identity_id: 'id-admin-1' }],
      },
    ],
  ]);

  const tokenToUserId: Record<string, string> = {
    [LEGACY_USER_TOKEN]: LEGACY_USER_ID,
    [GOOGLE_USER_TOKEN]: GOOGLE_USER_ID,
    [PWD_USER_TOKEN]: PWD_USER_ID,
    [ADMIN_PWD_TOKEN]: ADMIN_USER_ID,
    [ADMIN_OAUTH_TOKEN]: ADMIN_USER_ID,
    [ADMIN_OTP_TOKEN]: ADMIN_USER_ID,
    [ADMIN_ANON_TOKEN]: ADMIN_USER_ID,
  };

  const profilesStore = new Map<string, ProfileRowLike>([
    [
      LEGACY_USER_ID,
      {
        id: LEGACY_USER_ID,
        email: LEGACY_USER_EMAIL,
        full_name: 'សុខា ចាស់',
        latin_name: 'Sokha Legacy',
        phone_number: '012345678',
        role: 'user',
        user_code: 'WSD-1001',
        avatar_url: null,
      },
    ],
    [
      GOOGLE_USER_ID,
      {
        id: GOOGLE_USER_ID,
        email: GOOGLE_USER_EMAIL,
        full_name: null, // intentionally empty on first Google login to test non-destructive backfill
        latin_name: null,
        phone_number: null,
        role: 'user',
        user_code: 'WSD-2001',
        avatar_url: null,
      },
    ],
    [
      PWD_USER_ID,
      {
        id: PWD_USER_ID,
        email: PWD_USER_EMAIL,
        full_name: 'Real Email Member',
        latin_name: 'Real Member',
        phone_number: '099887766',
        role: 'user',
        user_code: 'WSD-3001',
        avatar_url: null,
      },
    ],
    [
      ADMIN_USER_ID,
      {
        id: ADMIN_USER_ID,
        email: ADMIN_USER_EMAIL,
        full_name: 'Temple Admin',
        latin_name: 'Temple Admin',
        phone_number: '011223344',
        role: 'admin',
        user_code: 'WSD-0001',
        avatar_url: null,
      },
    ],
  ]);

  const metrics = {
    signUpCalls: 0,
    profileBackfillCalls: [] as Array<{ userId: string; fields: Record<string, unknown> }>,
    adminUpdateUserCalls: [] as Array<{ userId: string; payload: Record<string, unknown> }>,
    roleUpdateCalls: [] as Array<{ userId: string; role: string }>,
    userScopedUpdatePasswordCalls: 0,
  };

  const getUserByToken = async (token: string) => {
    const uid = tokenToUserId[token];
    if (!uid) return { user: null, error: { message: 'Invalid token' } };
    const u = authUsers.get(uid);
    if (!u) return { user: null, error: { message: 'Not found' } };
    if (token === ADMIN_ANON_TOKEN) {
      return { user: { ...u, is_anonymous: true }, error: null };
    }
    return { user: u, error: null };
  };

  const getProfileById = async (userId: string) => {
    const p = profilesStore.get(userId) || null;
    return { profile: p ? { ...p } : null, error: null };
  };

  const updateNonPrivilegedProfileFields = async (userId: string, fields: Record<string, unknown>) => {
    metrics.profileBackfillCalls.push({ userId, fields: { ...fields } });
    const existing = profilesStore.get(userId);
    if (existing) {
      profilesStore.set(userId, { ...existing, ...fields });
    }
  };

  const createMockAdminDb = () => ({
    auth: {
      admin: {
        updateUserById: async (userId: string, payload: Record<string, unknown>) => {
          metrics.adminUpdateUserCalls.push({ userId, payload });
          return { data: { user: authUsers.get(userId) || null }, error: null };
        },
        getUserById: async (userId: string) => ({
          data: { user: authUsers.get(userId) || null },
          error: null,
        }),
      },
    },
    from: (table: string) => {
      assert.equal(table, 'profiles');
      return {
        select: () => ({
          order: async () => ({
            data: Array.from(profilesStore.values()),
            error: null,
          }),
          eq: (_col: string, val: string) => ({
            maybeSingle: async () => ({ data: profilesStore.get(val) ? { ...profilesStore.get(val)! } : null, error: null }),
            single: async () => ({ data: profilesStore.get(val) ? { ...profilesStore.get(val)! } : null, error: null }),
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: (_col: string, val: string) => {
            const current = profilesStore.get(val);
            const updated = current ? { ...current, ...patch } : null;
            if (updated) {
              if (typeof patch.role === 'string') {
                metrics.roleUpdateCalls.push({ userId: val, role: patch.role });
              }
              profilesStore.set(val, updated);
            }
            const resultObj = { data: updated ? { ...updated } : null, error: null };
            return {
              ...resultObj,
              then: (resolve: (value: any) => void) => resolve(resultObj),
              select: () => ({
                single: async () => resultObj,
              }),
            };
          },
        }),
      };
    },
  });

  const mockAuthClient = {
    auth: {
      signUp: async (params: any) => {
        metrics.signUpCalls += 1;
        if (options.authSignUpImpl) return options.authSignUpImpl(params);
        return {
          data: {
            user: { id: 'new-signup-id', email: params.email, identities: [{ id: 'id-new' }] },
            session: null,
          },
          error: null,
        };
      },
      signInWithPassword: async (params: any) => {
        if (options.authSignInImpl) return options.authSignInImpl(params);
        if (params.email === LEGACY_USER_EMAIL && params.password === 'leg123') {
          return {
            data: {
              user: authUsers.get(LEGACY_USER_ID),
              session: {
                access_token: LEGACY_USER_TOKEN,
                refresh_token: 'refresh-legacy-001',
              },
            },
            error: null,
          };
        }
        if (params.email === ADMIN_USER_EMAIL && params.password === 'AdminStrong#2026') {
          return {
            data: {
              user: authUsers.get(ADMIN_USER_ID),
              session: {
                access_token: ADMIN_PWD_TOKEN,
                refresh_token: 'refresh-admin-001',
              },
            },
            error: null,
          };
        }
        return { data: null, error: { message: 'Invalid login credentials' } };
      },
      verifyOtp: async (params: any) => {
        if (options.authVerifyOtpImpl) return options.authVerifyOtpImpl(params);
        return { data: null, error: { message: 'Token has expired or is invalid' } };
      },
      refreshSession: async () => ({ data: null, error: { message: 'Not stubbed' } }),
    },
  };

  const defaultUserScopedClient = (): UserScopedAuthClientLike => ({
    auth: {
      signInWithPassword: async ({ email, password }) => {
        if (email === PWD_USER_EMAIL && password === 'CurrentPass#2026') {
          return { data: { user: authUsers.get(PWD_USER_ID), session: { access_token: PWD_USER_TOKEN } }, error: null };
        }
        if (email === ADMIN_USER_EMAIL && password === 'AdminStrong#2026') {
          return { data: { user: authUsers.get(ADMIN_USER_ID), session: { access_token: ADMIN_PWD_TOKEN } }, error: null };
        }
        return { data: null, error: { message: 'Invalid login credentials' } };
      },
      setSession: async ({ access_token }) => {
        const uid = tokenToUserId[access_token];
        return {
          data: {
            user: uid ? authUsers.get(uid) : undefined,
            session: uid ? { access_token } : undefined,
          },
          error: uid ? null : { message: 'Invalid session' },
        };
      },
      updateUser: async () => {
        metrics.userScopedUpdatePasswordCalls += 1;
        return { data: { user: authUsers.get(PWD_USER_ID) }, error: null };
      },
      reauthenticate: async () => ({ error: null }),
      signOut: async () => ({ error: null }),
    },
  });

  const oauthConfig = {
    google_oauth_enabled: true,
    environment: 'dev' as const,
    callback_path: '/auth/callback' as const,
    native_supported: false as const,
    blocked_code: null,
  };

  const mockCheckSessionSecurity = async () => ({
    state: {
      has_pin: false,
      is_session_revoked: false,
      session_valid_after: null,
      admin_fresh_auth_after: null,
    },
    error: null,
  });

  // Express app
  const expressApp = express();
  expressApp.use(express.json());
  const expressMw = createExpressAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken,
    getProfileById,
    checkSessionSecurity: mockCheckSessionSecurity,
    nowSeconds: () => NOW,
  });
  expressApp.use(
    '/api/auth',
    createAuthRouter({
      getExpectedProjectRef: () => DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken,
      getProfileById,
      checkSessionSecurity: mockCheckSessionSecurity,
      updateNonPrivilegedProfileFields,
      getGoogleOAuthConfig: () => oauthConfig,
      nowSeconds: () => NOW,
    })
  );
  expressApp.use(
    '/api/profiles',
    createProfilesRouter({
      requireAuth: expressMw.requireAuth,
      requireAdmin: expressMw.requireAdmin,
      getSupabaseAdmin: () => createMockAdminDb() as any,
      getAuthUserById: async (uid) => ({ user: authUsers.get(uid) || null, error: null }),
      getTargetProfileById: getProfileById,
      createUserScopedAuthClient: options.userScopedClientFactory || defaultUserScopedClient,
      ...(options.securityControlsState
        ? { getAdminResetSecurityControlsState: () => options.securityControlsState! }
        : {}),
      ...(options.freshAdminSessionEnforcementAvailable !== undefined
        ? {
            isFreshAdminSessionEnforcementAvailable: () =>
              options.freshAdminSessionEnforcementAvailable!,
          }
        : {}),
      ...(options.verifyIndependentOwnership
        ? { verifyIndependentOwnership: options.verifyIndependentOwnership }
        : {}),
      ...(options.revokeTargetUserSessions
        ? { revokeTargetUserSessions: options.revokeTargetUserSessions }
        : {}),
    })
  );

  // Worker app
  const workerApp = new Hono<HonoBindings>();
  const workerMw = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: (_env, token) => getUserByToken(token),
    getProfileById: (_env, uid) => getProfileById(uid),
    checkSessionSecurity: async () => mockCheckSessionSecurity(),
    nowSeconds: () => NOW,
  });
  workerApp.route(
    '/api/auth',
    createWorkerAuthRoutes({
      getExpectedProjectRef: () => DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken: (_env, token) => getUserByToken(token),
      getProfileById: (_env, uid) => getProfileById(uid),
      checkSessionSecurity: async () => mockCheckSessionSecurity(),
      updateNonPrivilegedProfileFields: (_env, uid, fields) => updateNonPrivilegedProfileFields(uid, fields),
      getGoogleOAuthConfig: () => oauthConfig,
      nowSeconds: () => NOW,
    })
  );
  workerApp.route(
    '/api/profiles',
    createWorkerProfilesRoutes({
      requireAuth: workerMw.requireAuth,
      requireAdmin: workerMw.requireAdmin,
      getSupabaseAdmin: () => createMockAdminDb() as any,
      getAuthUserById: async (_env, uid) => ({ user: authUsers.get(uid) || null, error: null }),
      getTargetProfileById: (_env, uid) => getProfileById(uid),
      createUserScopedAuthClient: () => (options.userScopedClientFactory || defaultUserScopedClient)(),
      ...(options.securityControlsState
        ? { getAdminResetSecurityControlsState: () => options.securityControlsState! }
        : {}),
      ...(options.freshAdminSessionEnforcementAvailable !== undefined
        ? {
            isFreshAdminSessionEnforcementAvailable: () =>
              options.freshAdminSessionEnforcementAvailable!,
          }
        : {}),
      ...(options.verifyIndependentOwnership
        ? { verifyIndependentOwnership: options.verifyIndependentOwnership }
        : {}),
      ...(options.revokeTargetUserSessions
        ? { revokeTargetUserSessions: options.revokeTargetUserSessions }
        : {}),
    })
  );

  return { expressApp, workerApp, profilesStore, authUsers, metrics };
}

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [
  {
    name: '1. [Part A] Rejects synthetic & non-routable emails on signup (0 Supabase calls) and enforces 8-char min password',
    run: async () => {
      const syntheticCases = [
        '736f6b6861@wsd.local',
        'Admin@WSD.LOCAL',
        'user@sub.wsd.local',
        'user@device.local',
        'user@localhost',
        'user@app.localhost',
        'user@fake.invalid',
        'user@corp.internal',
        'user@host.arpa',
      ];
      for (const email of syntheticCases) {
        assert.equal(isSyntheticLegacyEmail(email), true, `Expected synthetic: ${email}`);
        const check = validateSignupEmailForRealVerification(email);
        assert.equal(isSignupEmailFailure(check), true);
        if (isSignupEmailFailure(check)) {
          assert.equal(check.code, 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN');
        }
      }
      assert.equal(isSyntheticLegacyEmail('member@gmail.com'), false);
      assert.equal(isSyntheticLegacyEmail('member@temple.org'), false);

      const { expressApp, workerApp, metrics } = buildFullHarness();
      for (const email of ['736f6b6861@wsd.local', 'someone@printer.local', 'user@foo.invalid']) {
        const exp = await callExpress(expressApp, 'POST', '/api/auth/signup', {
          body: { email, password: 'ValidPassword#123', full_name: 'Test User' },
        });
        const wrk = await callWorker(workerApp, 'POST', '/api/auth/signup', {
          body: { email, password: 'ValidPassword#123', full_name: 'Test User' },
        });
        assert.equal(exp.status, 400);
        assert.equal(wrk.status, 400);
        assert.equal(exp.body.code, 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN');
        assert.equal(wrk.body.code, 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN');
        assert.equal(exp.headers['cache-control'], 'no-store');
        assert.equal(wrk.headers['cache-control'], 'no-store');
      }

      // Short password (<8 chars) rejected on signup
      const expShort = await callExpress(expressApp, 'POST', '/api/auth/signup', {
        body: { email: 'real.person@temple.org', password: 'short', full_name: 'Short Pass' },
      });
      const wrkShort = await callWorker(workerApp, 'POST', '/api/auth/signup', {
        body: { email: 'real.person@temple.org', password: 'short', full_name: 'Short Pass' },
      });
      assert.equal(expShort.status, 400);
      assert.equal(wrkShort.status, 400);
      assert.equal(metrics.signUpCalls, 0, 'Rejected signups must never reach Supabase Auth');
    },
  },
  {
    name: '2. [Part A] Preserves legacy username (@wsd.local) password login, immutable ID, role, and marks is_legacy_synthetic_email=true',
    run: async () => {
      const { expressApp, workerApp, profilesStore } = buildFullHarness();

      const expLogin = await callExpress(expressApp, 'POST', '/api/auth/login', {
        body: { email: LEGACY_USER_EMAIL, password: 'leg123' }, // legacy 6-char password stays compatible
      });
      const wrkLogin = await callWorker(workerApp, 'POST', '/api/auth/login', {
        body: { email: LEGACY_USER_EMAIL, password: 'leg123' },
      });

      assert.equal(expLogin.status, 200);
      assert.equal(wrkLogin.status, 200);
      assert.equal(expLogin.headers['cache-control'], 'no-store');
      assert.equal(wrkLogin.headers['cache-control'], 'no-store');
      assert.equal(expLogin.body.user.id, LEGACY_USER_ID);
      assert.equal(wrkLogin.body.user.id, LEGACY_USER_ID);
      assert.equal(expLogin.body.user.email, LEGACY_USER_EMAIL);
      assert.equal(expLogin.body.user.role, 'user');
      assert.equal(expLogin.body.user.is_legacy_synthetic_email, true);
      assert.equal(wrkLogin.body.user.is_legacy_synthetic_email, true);

      // /api/auth/me and /api/profiles/me preserve exact legacy identity & flag
      const expMe = await callExpress(expressApp, 'GET', '/api/auth/me', { token: LEGACY_USER_TOKEN });
      const wrkMe = await callWorker(workerApp, 'GET', '/api/auth/me', { token: LEGACY_USER_TOKEN });
      const expProf = await callExpress(expressApp, 'GET', '/api/profiles/me', { token: LEGACY_USER_TOKEN });
      const wrkProf = await callWorker(workerApp, 'GET', '/api/profiles/me', { token: LEGACY_USER_TOKEN });

      for (const r of [expMe, wrkMe, expProf, wrkProf]) {
        assert.equal(r.status, 200);
        assert.equal(r.body.id, LEGACY_USER_ID);
        assert.equal(r.body.email, LEGACY_USER_EMAIL);
        assert.equal(r.body.role, 'user');
        assert.equal(r.body.is_legacy_synthetic_email, true);
      }
      assert.equal(expMe.headers['cache-control'], 'no-store');
      assert.equal(wrkMe.headers['cache-control'], 'no-store');
      assert.equal(profilesStore.get(LEGACY_USER_ID)?.full_name, 'សុខា ចាស់');
    },
  },
  {
    name: '3. [Part A] Prevents account enumeration on signup, login, and verify-otp with zero duplicate profile mutation',
    run: async () => {
      const { expressApp, workerApp, metrics } = buildFullHarness({
        authSignUpImpl: async (params: any) => {
          if (params.email === 'existing.obfuscated@temple.org') {
            return {
              data: { user: { id: 'secret-existing-id', email: params.email, identities: [] }, session: null },
              error: null,
            };
          }
          if (params.email === 'existing.error@temple.org') {
            return {
              data: { user: null, session: null },
              error: { message: 'User already registered', status: 422 },
            };
          }
          return {
            data: {
              user: { id: 'brand-new-id', email: params.email, identities: [{ id: 'id-1' }] },
              session: null,
            },
            error: null,
          };
        },
        authSignInImpl: async (params: any) => {
          if (params.email === 'unconfirmed@temple.org') {
            return { data: null, error: { message: 'Email not confirmed' } };
          }
          if (params.email === 'unknown@temple.org') {
            return { data: null, error: { message: 'User not found' } };
          }
          return { data: null, error: { message: 'Invalid login credentials' } };
        },
        authVerifyOtpImpl: async (params: any) => {
          if (params.email === 'unknown@temple.org') {
            return { data: null, error: { message: 'User not found for OTP' } };
          }
          return { data: null, error: { message: 'Token has expired' } };
        },
      });

      const expBrandNew = await callExpress(expressApp, 'POST', '/api/auth/signup', {
        body: { email: 'brand.new@temple.org', password: 'StrongPassword#1', full_name: 'Member' },
      });
      const wrkBrandNew = await callWorker(workerApp, 'POST', '/api/auth/signup', {
        body: { email: 'brand.new@temple.org', password: 'StrongPassword#1', full_name: 'Member' },
      });
      const backfillsAfterNew = metrics.profileBackfillCalls.length;
      assert.equal(backfillsAfterNew, 2);

      for (const dupEmail of ['existing.obfuscated@temple.org', 'existing.error@temple.org']) {
        const expDup = await callExpress(expressApp, 'POST', '/api/auth/signup', {
          body: { email: dupEmail, password: 'StrongPassword#1', full_name: 'Member' },
        });
        const wrkDup = await callWorker(workerApp, 'POST', '/api/auth/signup', {
          body: { email: dupEmail, password: 'StrongPassword#1', full_name: 'Member' },
        });
        assert.equal(expDup.status, 201);
        assert.equal(wrkDup.status, 201);
        assert.equal(expDup.body.message, expBrandNew.body.message);
        assert.equal(wrkDup.body.message, wrkBrandNew.body.message);
        assert.equal(expDup.body.requires_email_verification, true);
        assert.equal(wrkDup.body.requires_email_verification, true);
        assert.equal(expDup.body.user.id, undefined);
        assert.equal(wrkDup.body.user.id, undefined);
        assert.equal(expDup.body.access_token, undefined);
        assert.equal(wrkDup.body.access_token, undefined);
      }
      assert.equal(
        metrics.profileBackfillCalls.length,
        backfillsAfterNew,
        'Duplicate signup attempts must NEVER mutate existing profiles'
      );

      // Uniform 401 on login
      const loginErrors: HttpResult[] = [];
      for (const email of ['unconfirmed@temple.org', 'unknown@temple.org', 'wrong@temple.org']) {
        loginErrors.push(
          await callExpress(expressApp, 'POST', '/api/auth/login', {
            body: { email, password: 'wrong-password' },
          }),
          await callWorker(workerApp, 'POST', '/api/auth/login', {
            body: { email, password: 'wrong-password' },
          })
        );
      }
      for (const res of loginErrors) {
        assert.equal(res.status, 401);
        assert.equal(res.body.code, 'AUTH_INVALID_CREDENTIALS');
        assert.equal(res.body.detail, 'អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ');
      }

      // Uniform 401 on verify-otp
      for (const email of ['unknown@temple.org', 'expired@temple.org']) {
        const expOtp = await callExpress(expressApp, 'POST', '/api/auth/verify-otp', {
          body: { email, token: '123456', type: 'signup' },
        });
        const wrkOtp = await callWorker(workerApp, 'POST', '/api/auth/verify-otp', {
          body: { email, token: '123456', type: 'signup' },
        });
        assert.equal(expOtp.status, 401);
        assert.equal(wrkOtp.status, 401);
        assert.equal(expOtp.body.detail, 'Invalid or expired verification code');
        assert.equal(wrkOtp.body.detail, 'Invalid or expired verification code');
        assert.equal(expOtp.headers['cache-control'], 'no-store');
        assert.equal(wrkOtp.headers['cache-control'], 'no-store');
      }
    },
  },
  {
    name: '4. [Part A] Historically auto-confirmed @wsd.local accounts are rejected for admin promotion and admin recovery',
    run: async () => {
      const legacyAuthUser: SupabaseAuthUserLike = {
        id: LEGACY_USER_ID,
        email: LEGACY_USER_EMAIL,
        email_confirmed_at: '2025-01-10T00:00:00Z', // historically auto-confirmed!
        app_metadata: { provider: 'email', providers: ['email'] },
        identities: [{ provider: 'email' }],
      };

      // Shared policy unit checks
      const promoEval = evaluateAdminPromotionEligibility(legacyAuthUser);
      assert.equal(isPasswordFailure(promoEval), true);
      if (isPasswordFailure(promoEval)) {
        assert.equal(promoEval.status, 403);
        assert.equal(promoEval.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');
      }

      const resetEval = evaluateAdminPasswordResetTargetEligibility({
        adminUserId: ADMIN_USER_ID,
        targetUserId: LEGACY_USER_ID,
        targetProfile: { id: LEGACY_USER_ID, email: LEGACY_USER_EMAIL, role: 'user' },
        targetAuthUser: legacyAuthUser,
      });
      assert.equal(isAdminResetFailure(resetEval), true);
      if (isAdminResetFailure(resetEval)) {
        assert.equal(resetEval.status, 403);
        assert.equal(resetEval.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');
      }

      // End-to-end HTTP checks even if Phase 03.2.4E controls were enabled
      const enabledControls: AdminResetSecurityControlsState = {
        persistentOwnershipVerifierAvailable: true,
        distributedRateLimitAvailable: true,
        targetSessionRevocationAvailable: true,
      };
      const { expressApp, workerApp, metrics } = buildFullHarness({
        securityControlsState: enabledControls,
        freshAdminSessionEnforcementAvailable: true,
        verifyIndependentOwnership: async () => ({ verified: true }),
        revokeTargetUserSessions: async () => ({ revoked: true }),
      });

      const expPromo = await callExpress(expressApp, 'PUT', `/api/profiles/${LEGACY_USER_ID}/role`, {
        token: ADMIN_PWD_TOKEN,
        body: { role: 'admin' },
      });
      const wrkPromo = await callWorker(workerApp, 'PUT', `/api/profiles/${LEGACY_USER_ID}/role`, {
        token: ADMIN_PWD_TOKEN,
        body: { role: 'admin' },
      });
      assert.equal(expPromo.status, 403);
      assert.equal(wrkPromo.status, 403);
      assert.equal(expPromo.body.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');
      assert.equal(wrkPromo.body.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');

      const expReset = await callExpress(expressApp, 'PUT', `/api/profiles/${LEGACY_USER_ID}/reset-password`, {
        token: ADMIN_PWD_TOKEN,
        body: {
          admin_current_password: 'AdminStrong#2026',
          new_password: 'NewStrongPassword#2026',
          confirm_password: 'NewStrongPassword#2026',
          ownership_verification_token: 'verified-token-001',
          ownership_verification_method: 'in_person_id',
        },
      });
      const wrkReset = await callWorker(workerApp, 'PUT', `/api/profiles/${LEGACY_USER_ID}/reset-password`, {
        token: ADMIN_PWD_TOKEN,
        body: {
          admin_current_password: 'AdminStrong#2026',
          new_password: 'NewStrongPassword#2026',
          confirm_password: 'NewStrongPassword#2026',
          ownership_verification_token: 'verified-token-001',
          ownership_verification_method: 'in_person_id',
        },
      });
      assert.equal(expReset.status, 403);
      assert.equal(wrkReset.status, 403);
      assert.equal(expReset.body.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');
      assert.equal(wrkReset.body.code, 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE');
      assert.equal(metrics.adminUpdateUserCalls.length, 0);
      assert.equal(metrics.roleUpdateCalls.length, 0);
    },
  },
  {
    name: '5. [Part A] Unsafe admin reset & admin role-promotion remain disabled fail-closed by default',
    run: async () => {
      const { expressApp, workerApp, metrics } = buildFullHarness();

      const expPromo = await callExpress(expressApp, 'PUT', `/api/profiles/${PWD_USER_ID}/role`, {
        token: ADMIN_PWD_TOKEN,
        body: { role: 'admin' },
      });
      const wrkPromo = await callWorker(workerApp, 'PUT', `/api/profiles/${PWD_USER_ID}/role`, {
        token: ADMIN_PWD_TOKEN,
        body: { role: 'admin' },
      });
      assert.equal(expPromo.status, 503);
      assert.equal(wrkPromo.status, 503);
      assert.equal(expPromo.body.code, 'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED');
      assert.equal(wrkPromo.body.code, 'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED');

      const expResetDefault = await callExpress(expressApp, 'PUT', `/api/profiles/${PWD_USER_ID}/reset-password`, {
        token: ADMIN_PWD_TOKEN,
        body: {
          admin_current_password: 'AdminStrong#2026',
          new_password: 'NewStrongPassword#2026',
          confirm_password: 'NewStrongPassword#2026',
          ownership_verification_token: 'signed-challenge-token-1234567890',
          ownership_verification_method: 'signed_challenge',
        },
      });
      const wrkResetDefault = await callWorker(workerApp, 'PUT', `/api/profiles/${PWD_USER_ID}/reset-password`, {
        token: ADMIN_PWD_TOKEN,
        body: {
          admin_current_password: 'AdminStrong#2026',
          new_password: 'NewStrongPassword#2026',
          confirm_password: 'NewStrongPassword#2026',
          ownership_verification_token: 'signed-challenge-token-1234567890',
          ownership_verification_method: 'signed_challenge',
        },
      });
      assert.equal(expResetDefault.status, 403);
      assert.equal(wrkResetDefault.status, 403);
      assert.equal(expResetDefault.body.code, 'RECOVERY_OWNERSHIP_UNVERIFIED');
      assert.equal(wrkResetDefault.body.code, 'RECOVERY_OWNERSHIP_UNVERIFIED');

      // Even if ownership verifier returned true, default disabled runtime controls STILL fail closed 503
      const controlsGateHarness = buildFullHarness({
        verifyIndependentOwnership: async () => ({ verified: true }),
      });
      const expResetGate = await callExpress(
        controlsGateHarness.expressApp,
        'PUT',
        `/api/profiles/${PWD_USER_ID}/reset-password`,
        {
          token: ADMIN_PWD_TOKEN,
          body: {
            admin_current_password: 'AdminStrong#2026',
            new_password: 'NewStrongPassword#2026',
            confirm_password: 'NewStrongPassword#2026',
            ownership_verification_token: 'signed-challenge-token-1234567890',
            ownership_verification_method: 'signed_challenge',
          },
        }
      );
      const wrkResetGate = await callWorker(
        controlsGateHarness.workerApp,
        'PUT',
        `/api/profiles/${PWD_USER_ID}/reset-password`,
        {
          token: ADMIN_PWD_TOKEN,
          body: {
            admin_current_password: 'AdminStrong#2026',
            new_password: 'NewStrongPassword#2026',
            confirm_password: 'NewStrongPassword#2026',
            ownership_verification_token: 'signed-challenge-token-1234567890',
            ownership_verification_method: 'signed_challenge',
          },
        }
      );
      assert.equal(expResetGate.status, 503);
      assert.equal(wrkResetGate.status, 503);
      assert.equal(expResetGate.body.code, 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED');
      assert.equal(wrkResetGate.body.code, 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED');
      assert.equal(metrics.adminUpdateUserCalls.length, 0);
      assert.equal(controlsGateHarness.metrics.adminUpdateUserCalls.length, 0);
      assert.equal(metrics.roleUpdateCalls.length, 0);
    },
  },
  {
    name: '6. [Part B] Google OAuth first login & repeated login enforce role="user", duplicate prevention, non-destructive backfill, and immutable IDs',
    run: async () => {
      const { expressApp, workerApp, profilesStore, metrics } = buildFullHarness();

      // First Google login via Express backfills empty full_name & avatar_url
      const firstLogin = await callExpress(expressApp, 'POST', '/api/auth/oauth/verify', {
        token: GOOGLE_USER_TOKEN,
      });
      assert.equal(firstLogin.status, 200);
      assert.equal(firstLogin.headers['cache-control'], 'no-store');
      assert.equal(firstLogin.body.user.id, GOOGLE_USER_ID);
      assert.equal(firstLogin.body.user.role, 'user');
      assert.equal(firstLogin.body.user.is_google_only, true);
      assert.equal(firstLogin.body.user.has_password_identity, false);
      assert.equal(firstLogin.body.user.is_legacy_synthetic_email, false);
      assert.equal(firstLogin.body.user.full_name, 'Google Member');
      assert.equal(metrics.profileBackfillCalls.length, 1);

      // User customizes their Khmer display name
      const customUpdate = await callExpress(expressApp, 'PUT', '/api/profiles/me', {
        token: GOOGLE_USER_TOKEN,
        body: { full_name: 'សមាជិក វត្តស្នាយដួច' },
      });
      assert.equal(customUpdate.status, 200);
      assert.equal(customUpdate.body.id, GOOGLE_USER_ID);

      // Repeated Google login via Worker must keep exact same ID, role='user', and NOT overwrite custom full_name
      const repeatLogin = await callWorker(workerApp, 'POST', '/api/auth/oauth/verify', {
        token: GOOGLE_USER_TOKEN,
      });
      assert.equal(repeatLogin.status, 200);
      assert.equal(repeatLogin.headers['cache-control'], 'no-store');
      assert.equal(repeatLogin.body.user.id, GOOGLE_USER_ID);
      assert.equal(repeatLogin.body.user.role, 'user');
      assert.equal(repeatLogin.body.user.full_name, 'សមាជិក វត្តស្នាយដួច');
      assert.equal(repeatLogin.body.user.is_legacy_synthetic_email, false);
      assert.equal(metrics.profileBackfillCalls.length, 1, 'Repeated Google login must not overwrite populated fields');
      assert.equal(profilesStore.size, 4, 'Zero duplicate profile records created');
    },
  },
  {
    name: '7. [Part B] Admin OAuth, OTP-only, and anonymous sessions are rejected while password-authenticated admin is accepted',
    run: async () => {
      const { expressApp, workerApp } = buildFullHarness();

      // OAuth verify endpoint rejects admin accounts directly
      const expOAuthVerify = await callExpress(expressApp, 'POST', '/api/auth/oauth/verify', {
        token: ADMIN_OAUTH_TOKEN,
      });
      const wrkOAuthVerify = await callWorker(workerApp, 'POST', '/api/auth/oauth/verify', {
        token: ADMIN_OAUTH_TOKEN,
      });
      assert.equal(expOAuthVerify.status, 403);
      assert.equal(wrkOAuthVerify.status, 403);
      assert.equal(expOAuthVerify.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(wrkOAuthVerify.body.code, 'ADMIN_OAUTH_FORBIDDEN');

      // Protected admin route rejects OAuth, OTP, and anonymous admin sessions
      const forbiddenTokens = [
        { token: ADMIN_OAUTH_TOKEN, expectedCode: 'ADMIN_OAUTH_FORBIDDEN' },
        { token: ADMIN_OTP_TOKEN, expectedCode: 'ADMIN_AUTH_METHOD_FORBIDDEN' },
        { token: ADMIN_ANON_TOKEN, expectedCode: 'ADMIN_AUTH_METHOD_FORBIDDEN' },
      ];
      for (const { token, expectedCode } of forbiddenTokens) {
        const expRes = await callExpress(expressApp, 'GET', '/api/profiles', { token });
        const wrkRes = await callWorker(workerApp, 'GET', '/api/profiles', { token });
        assert.equal(expRes.status, 403);
        assert.equal(wrkRes.status, 403);
        assert.equal(expRes.body.code, expectedCode);
        assert.equal(wrkRes.body.code, expectedCode);
      }

      // Password-authenticated admin succeeds on safe read endpoint
      const expOk = await callExpress(expressApp, 'GET', '/api/profiles', { token: ADMIN_PWD_TOKEN });
      const wrkOk = await callWorker(workerApp, 'GET', '/api/profiles', { token: ADMIN_PWD_TOKEN });
      assert.equal(expOk.status, 200);
      assert.equal(wrkOk.status, 200);
      assert.equal(Array.isArray(expOk.body), true);
      assert.equal(Array.isArray(wrkOk.body), true);
    },
  },
  {
    name: '8. [Part B] Email remains read-only on PUT /api/profiles/me and Google-only users are blocked from password creation',
    run: async () => {
      const { expressApp, workerApp, metrics } = buildFullHarness();

      for (const token of [LEGACY_USER_TOKEN, GOOGLE_USER_TOKEN, PWD_USER_TOKEN]) {
        const expEmailEdit = await callExpress(expressApp, 'PUT', '/api/profiles/me', {
          token,
          body: { email: 'attacker@evil.example', full_name: 'Hijack Attempt' },
        });
        const wrkEmailEdit = await callWorker(workerApp, 'PUT', '/api/profiles/me', {
          token,
          body: { email: 'attacker@evil.example', full_name: 'Hijack Attempt' },
        });
        assert.equal(expEmailEdit.status, 403);
        assert.equal(wrkEmailEdit.status, 403);
        assert.equal(expEmailEdit.body.code, 'EMAIL_MODIFICATION_FORBIDDEN');
        assert.equal(wrkEmailEdit.body.code, 'EMAIL_MODIFICATION_FORBIDDEN');
      }

      // Google-only user cannot create a password via self-service endpoint
      const expGooglePwd = await callExpress(expressApp, 'PUT', '/api/profiles/me/password', {
        token: GOOGLE_USER_TOKEN,
        body: {
          current_password: 'Anything#123',
          new_password: 'NewPassword#123',
          confirm_password: 'NewPassword#123',
        },
      });
      const wrkGooglePwd = await callWorker(workerApp, 'PUT', '/api/profiles/me/password', {
        token: GOOGLE_USER_TOKEN,
        body: {
          current_password: 'Anything#123',
          new_password: 'NewPassword#123',
          confirm_password: 'NewPassword#123',
        },
      });
      assert.equal(expGooglePwd.status, 403);
      assert.equal(wrkGooglePwd.status, 403);
      assert.equal(expGooglePwd.body.code, 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY');
      assert.equal(wrkGooglePwd.body.code, 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY');

      // Real password user can change password via isolated user-scoped client (0 admin.updateUserById calls)
      const expPwdOk = await callExpress(expressApp, 'PUT', '/api/profiles/me/password', {
        token: PWD_USER_TOKEN,
        body: {
          current_password: 'CurrentPass#2026',
          new_password: 'UpdatedPass#2026',
          confirm_password: 'UpdatedPass#2026',
        },
      });
      const wrkPwdOk = await callWorker(workerApp, 'PUT', '/api/profiles/me/password', {
        token: PWD_USER_TOKEN,
        body: {
          current_password: 'CurrentPass#2026',
          new_password: 'UpdatedPass#2026',
          confirm_password: 'UpdatedPass#2026',
        },
      });
      assert.equal(expPwdOk.status, 200);
      assert.equal(wrkPwdOk.status, 200);
      assert.equal(expPwdOk.headers['cache-control'], 'no-store');
      assert.equal(wrkPwdOk.headers['cache-control'], 'no-store');
      assert.equal(metrics.userScopedUpdatePasswordCalls, 2);
      assert.equal(metrics.adminUpdateUserCalls.length, 0, 'Self-service password change must NEVER call admin.updateUserById');
    },
  },
  {
    name: '9. [Part B] Legacy account profile update preserves immutable ID, synthetic email, and authoritative role without auto-linking',
    run: async () => {
      const { expressApp, workerApp, profilesStore } = buildFullHarness();

      const expUpd = await callExpress(expressApp, 'PUT', '/api/profiles/me', {
        token: LEGACY_USER_TOKEN,
        body: { full_name: 'សុខា ថ្មី', phone_number: '012999888' },
      });
      const wrkUpd = await callWorker(workerApp, 'PUT', '/api/profiles/me', {
        token: LEGACY_USER_TOKEN,
        body: { full_name: 'សុខា ថ្មី', phone_number: '012999888' },
      });
      for (const r of [expUpd, wrkUpd]) {
        assert.equal(r.status, 200);
        assert.equal(r.body.id, LEGACY_USER_ID);
        assert.equal(r.body.email, LEGACY_USER_EMAIL);
        assert.equal(r.body.role, 'user');
        assert.equal(r.body.is_legacy_synthetic_email, true);
      }
      assert.equal(profilesStore.get(LEGACY_USER_ID)?.email, LEGACY_USER_EMAIL);
      assert.equal(profilesStore.get(LEGACY_USER_ID)?.id, LEGACY_USER_ID);
    },
  },
  {
    name: '10. [Part B] DEV environment isolation and Payment Kill Switch remain strictly enforced',
    run: () => {
      const devEval = evaluateSupabaseConfig({
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_test_key_0000000000',
        SUPABASE_SECRET_KEY: 'sb_secret_dev_test_key_0000000000',
      });
      assert.equal(devEval.diagnostic.ok, true);
      assert.equal(devEval.diagnostic.environment, 'dev');
      assert.equal(devEval.diagnostic.supabaseProjectRef, DEV_REF);
      assert.notEqual(devEval.config, null);

      const paymentDecision = evaluateServerPaymentSafety(
        {
          WSD_APP_ENV: 'dev',
          SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
        },
        {
          isolationOk: devEval.diagnostic.ok,
          resolvedProjectRef: devEval.diagnostic.supabaseProjectRef,
        }
      );
      assert.equal(
        paymentDecision.paymentsEnabled,
        false,
        'Payment Kill Switch must force paymentsEnabled=false in DEV'
      );
      assert.equal(paymentDecision.code, 'DEV_PAYMENTS_DISABLED');

      // Cross-environment isolation rejects production ref inside DEV
      const crossEnvEval = evaluateSupabaseConfig({
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: `https://${PROD_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_prod_test_key_0000000000',
        SUPABASE_SECRET_KEY: 'sb_secret_prod_test_key_0000000000',
      });
      assert.equal(crossEnvEval.diagnostic.ok, false, 'DEV must reject Production Supabase project ref');
      assert.equal(crossEnvEval.config, null);
    },
  },
  {
    name: '11. [Part B] Express & Cloudflare Worker maintain full parity on status, codes, headers, and legacy flags',
    run: async () => {
      const { expressApp, workerApp } = buildFullHarness();

      const checks: Array<{
        label: string;
        method: 'GET' | 'POST' | 'PUT';
        path: string;
        token?: string;
        body?: unknown;
      }> = [
        {
          label: 'synthetic signup',
          method: 'POST',
          path: '/api/auth/signup',
          body: { email: 'legacy@wsd.local', password: 'Password#2026', full_name: 'Legacy' },
        },
        {
          label: 'legacy login',
          method: 'POST',
          path: '/api/auth/login',
          body: { email: LEGACY_USER_EMAIL, password: 'leg123' },
        },
        {
          label: 'auth me legacy',
          method: 'GET',
          path: '/api/auth/me',
          token: LEGACY_USER_TOKEN,
        },
        {
          label: 'oauth verify google',
          method: 'POST',
          path: '/api/auth/oauth/verify',
          token: GOOGLE_USER_TOKEN,
        },
        {
          label: 'oauth verify admin blocked',
          method: 'POST',
          path: '/api/auth/oauth/verify',
          token: ADMIN_OAUTH_TOKEN,
        },
        {
          label: 'profile email edit blocked',
          method: 'PUT',
          path: '/api/profiles/me',
          token: LEGACY_USER_TOKEN,
          body: { email: 'other@temple.org' },
        },
        {
          label: 'admin reset disabled',
          method: 'PUT',
          path: `/api/profiles/${PWD_USER_ID}/reset-password`,
          token: ADMIN_PWD_TOKEN,
          body: {
            admin_current_password: 'AdminStrong#2026',
            new_password: 'NewPassword#2026',
            confirm_password: 'NewPassword#2026',
          },
        },
        {
          label: 'admin role promotion disabled',
          method: 'PUT',
          path: `/api/profiles/${PWD_USER_ID}/role`,
          token: ADMIN_PWD_TOKEN,
          body: { role: 'admin' },
        },
      ];

      for (const chk of checks) {
        const exp = await callExpress(expressApp, chk.method, chk.path, {
          token: chk.token,
          body: chk.body,
        });
        const wrk = await callWorker(workerApp, chk.method, chk.path, {
          token: chk.token,
          body: chk.body,
        });
        assert.equal(exp.status, wrk.status, `Status parity mismatch on ${chk.label}`);
        assert.equal(exp.body?.code, wrk.body?.code, `Error code parity mismatch on ${chk.label}`);
      }
    },
  },
  {
    name: '12. [Part A & B] Static guardrails: Auth.tsx blocks synthetic signup without enumeration leak; AccountProfile keeps email read-only; zero auto-merge',
    run: () => {
      const root = process.cwd();
      const authSrc = fs.readFileSync(path.join(root, 'src/components/Auth.tsx'), 'utf8');
      const profileSrc = fs.readFileSync(path.join(root, 'src/components/AccountProfile.tsx'), 'utf8');
      const sharedSecSrc = fs.readFileSync(path.join(root, 'shared/authSecurity.ts'), 'utf8');

      // Auth.tsx checks
      assert.match(authSrc, /isSyntheticLegacyEmail/, 'Auth.tsx must validate against synthetic legacy emails on signup');
      assert.match(authSrc, /generateEmailFromUsername/, 'Auth.tsx must preserve legacy username login mapping');
      assert.match(authSrc, /password\.length < 8/, 'Auth.tsx must enforce min 8 chars on signup');
      assert.doesNotMatch(
        authSrc,
        /already registered/i,
        'Auth.tsx must not expose account-existence "already registered" branch on signup'
      );

      // AccountProfile.tsx checks
      assert.match(profileSrc, /readOnly/, 'AccountProfile.tsx must keep email read-only');
      assert.match(profileSrc, /isGoogleOnly/, 'AccountProfile.tsx must distinguish Google-only accounts');

      // Zero automatic merge/delete/link routines in shared security module
      assert.doesNotMatch(sharedSecSrc, /linkIdentity|unlinkIdentity|deleteUser|mergeAccount/i);
    },
  },
];

async function main() {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.run();
      console.log(`  PASS  ${t.name}`);
      passed += 1;
    } catch (err) {
      console.error(`  FAIL  ${t.name}`);
      console.error(err);
      process.exit(1);
    }
  }
  console.log(`\nLegacy Account Protection & Account Linking Final Validation: ${passed}/${tests.length} passed.`);
}

main();
