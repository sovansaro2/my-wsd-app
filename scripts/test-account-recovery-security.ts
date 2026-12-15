/**
 * Phase 03.2.4D.2.4 — Account Recovery & Admin Reset Security Regression Test Suite
 * ----------------------------------------------------------------------------------
 * Verifies Express & Cloudflare Worker parity for:
 *  1. Unauthorized, non-admin, OAuth admin, and OTP-only admin rejection on PUT /:id/reset-password
 *  2. Missing/invalid fresh administrator reauthentication & admin session-identity mismatch
 *  3. Self-reset and administrator-to-administrator reset rejection
 *  4. Google-only password injection, anonymous, unknown, passwordless, and unverified target rejection
 *  5. Unverified account ownership rejection (Telegram, email, username, manual, missing, invalid token)
 *  6. Weak password (<8 chars), confirmation mismatch, and legacy single-field `{ password }` rejection
 *  7. Account/session substitution rejection
 *  8. Rate limiting (429 + Retry-After) and fail-closed default runtime controls gate (503, zero mutations)
 *  9. Authorized recovery policy when all controls + session revocation are operational (and fail-closed on revocation failure)
 * 10. Trusted session identity & fresh-auth evaluation (refreshed JWT with new `iat` but old `amr` timestamp is rejected)
 * 11. Fail-closed unsafe administrator role promotion (503) while preserving safe demotion & Cache-Control/offline exclusion
 * 12. Preserves self-service password change and verifies zero speculative `auth.sessions` SQL or secret logging
 *
 * Strictly DEV / in-memory unit & HTTP integration tests — ZERO live Supabase mutations or real messages.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { Hono } from 'hono';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createProfilesRouter } from '../server/routers/profiles';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createWorkerProfilesRoutes } from '../worker/routes/profiles';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import {
  createInMemorySlidingWindowRateLimiter,
  DEFAULT_DISABLED_ADMIN_RESET_CONTROLS,
  evaluateFreshSessionRequirement,
  isAuthApiPath,
  type AdminResetSecurityControlsState,
  type ProfileRowLike,
  type RateLimitCheckResult,
  type SupabaseAuthUserLike,
  type UserScopedAuthClientLike,
} from '../shared/authSecurity';

const DEV_REF = 'nsneeisugsqdymbadkeh';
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

const ADMIN_PWD_TOKEN = makeJwt({
  sub: 'admin-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-001',
  amr: [{ method: 'password', timestamp: NOW - 30 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_OAUTH_TOKEN = makeJwt({
  sub: 'admin-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-oauth',
  amr: [{ method: 'oauth', timestamp: NOW - 30 }],
  app_metadata: { provider: 'google', providers: ['email', 'google'] },
});

const ADMIN_OTP_TOKEN = makeJwt({
  sub: 'admin-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  session_id: 'sess-admin-otp',
  amr: [{ method: 'otp', timestamp: NOW - 30 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const REGULAR_USER_TOKEN = makeJwt({
  sub: 'user-verified-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  iat: NOW - 60,
  exp: FUTURE_EXP,
  session_id: 'sess-user-001',
  amr: [{ method: 'password', timestamp: NOW - 60 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const WORKER_DEV_ENV: WorkerEnv = {
  WSD_APP_ENV: 'dev',
  SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_synthetic_test_key',
  SUPABASE_SECRET_KEY: 'sb_secret_dev_synthetic_test_key',
};

interface RecoveryHarnessOptions {
  adminSignInImpl?: NonNullable<UserScopedAuthClientLike['auth']['signInWithPassword']>;
  verifyIndependentOwnership?: (params: {
    targetUserId: string;
    token: string;
    method: string | null;
  }) => Promise<{ verified: boolean; reason?: string }>;
  securityControlsState?: AdminResetSecurityControlsState;
  revokeTargetUserSessions?: (targetUserId: string) => Promise<{ revoked: boolean; error?: unknown }>;
  checkAdminResetRateLimit?: (adminId: string, targetUserId: string) => RateLimitCheckResult;
  freshAdminSessionEnforcementAvailable?: boolean;
  extraAuthUsersById?: Record<string, { user: SupabaseAuthUserLike | null; error?: unknown }>;
  extraProfilesById?: Record<string, ProfileRowLike | null>;
}

function buildRecoveryHarness(options: RecoveryHarnessOptions = {}) {
  const state = {
    adminUpdateUserByIdCalls: [] as Array<{ id: string; attributes: Record<string, unknown> }>,
    adminReauthSignInCalls: [] as Array<{ email: string }>,
    revokedSessionTargetIds: [] as string[],
    profileRoleUpdateCalls: [] as Array<{ id: string; updates: Record<string, unknown> }>,
    selfUpdateUserCalls: 0,
  };

  const authUsersByToken: Record<string, SupabaseAuthUserLike> = {
    [ADMIN_PWD_TOKEN]: {
      id: 'admin-001',
      email: 'admin@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email', id: 'id-admin-001' }],
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
    },
    [ADMIN_OAUTH_TOKEN]: {
      id: 'admin-001',
      email: 'admin@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email' }, { provider: 'google' }],
      app_metadata: { provider: 'email', providers: ['email', 'google'] },
      user_metadata: {},
    },
    [ADMIN_OTP_TOKEN]: {
      id: 'admin-001',
      email: 'admin@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email' }],
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
    },
    [REGULAR_USER_TOKEN]: {
      id: 'user-verified-001',
      email: 'member@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email', id: 'id-user-001' }],
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
    },
  };

  const profilesById: Record<string, ProfileRowLike | null> = {
    'admin-001': {
      id: 'admin-001',
      email: 'admin@example.test',
      full_name: 'Primary Admin',
      role: 'admin',
    },
    'admin-002': {
      id: 'admin-002',
      email: 'other-admin@example.test',
      full_name: 'Secondary Admin',
      role: 'admin',
    },
    'user-verified-001': {
      id: 'user-verified-001',
      email: 'member@example.test',
      full_name: 'Verified Member',
      role: 'user',
    },
    'user-google-only': {
      id: 'user-google-only',
      email: 'google-member@temple.org',
      full_name: 'Google Only Member',
      role: 'user',
    },
    'user-anonymous': {
      id: 'user-anonymous',
      email: null,
      full_name: 'Anon Guest',
      role: 'user',
    },
    'user-passwordless': {
      id: 'user-passwordless',
      email: 'noid@example.test',
      full_name: 'No Identity User',
      role: 'user',
    },
    'user-unverified': {
      id: 'user-unverified',
      email: 'unverified@example.test',
      full_name: 'Unverified Email Member',
      role: 'user',
    },
    ...(options.extraProfilesById || {}),
  };

  const authUsersById: Record<string, { user: SupabaseAuthUserLike | null; error?: unknown }> = {
    'admin-001': { user: authUsersByToken[ADMIN_PWD_TOKEN] },
    'admin-002': {
      user: {
        id: 'admin-002',
        email: 'other-admin@example.test',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [{ provider: 'email' }],
        app_metadata: { provider: 'email', providers: ['email'] },
      },
    },
    'user-verified-001': { user: authUsersByToken[REGULAR_USER_TOKEN] },
    'user-google-only': {
      user: {
        id: 'user-google-only',
        email: 'google-member@temple.org',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [{ provider: 'google' }],
        app_metadata: { provider: 'google', providers: ['google'] },
        user_metadata: { has_password: true }, // attacker spoofed metadata must be ignored
      },
    },
    'user-anonymous': {
      user: {
        id: 'user-anonymous',
        email: null,
        is_anonymous: true,
        identities: [],
        app_metadata: { providers: [] },
      },
    },
    'user-passwordless': {
      user: {
        id: 'user-passwordless',
        email: 'noid@example.test',
        email_confirmed_at: '2026-01-01T00:00:00Z',
        identities: [],
        app_metadata: { providers: [] },
      },
    },
    'user-unverified': {
      user: {
        id: 'user-unverified',
        email: 'unverified@example.test',
        email_confirmed_at: null,
        confirmed_at: null,
        identities: [{ provider: 'email' }],
        app_metadata: { provider: 'email', providers: ['email'] },
      },
    },
    ...(options.extraAuthUsersById || {}),
  };

  const mockSupabaseAdmin: any = {
    auth: {
      admin: {
        updateUserById: async (id: string, attributes: Record<string, unknown>) => {
          state.adminUpdateUserByIdCalls.push({ id, attributes });
          return { data: { user: { id } }, error: null };
        },
        getUserById: async (id: string) => {
          const entry = authUsersById[id];
          if (entry) return { data: { user: entry.user }, error: entry.error ?? null };
          return { data: { user: null }, error: { message: 'User not found', status: 404 } };
        },
      },
    },
    from: (table: string) => {
      assert.equal(table, 'profiles');
      return {
        select: () => ({
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => ({ data: profilesById[id] ?? null, error: null }),
            single: async () => ({
              data: profilesById[id] ?? null,
              error: profilesById[id] ? null : { code: 'PGRST116', message: 'Not found' },
            }),
          }),
        }),
        update: (updates: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => ({
            select: () => ({
              single: async () => {
                state.profileRoleUpdateCalls.push({ id, updates: { ...updates } });
                const current = profilesById[id];
                if (!current) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
                const updated = { ...current, ...updates };
                profilesById[id] = updated;
                return { data: updated, error: null };
              },
            }),
          }),
        }),
      };
    },
  };

  const createMockUserScopedClient = (): UserScopedAuthClientLike => ({
    auth: {
      setSession: async (session) => {
        const matched = authUsersByToken[session.access_token];
        if (!matched) {
          return { data: null, error: { code: 'bad_jwt', message: 'Invalid JWT', status: 401 } };
        }
        return {
          data: {
            user: { id: matched.id },
            session: { access_token: session.access_token },
          },
          error: null,
        };
      },
      updateUser: async () => {
        state.selfUpdateUserCalls += 1;
        return { data: { user: { id: 'user-verified-001' } }, error: null };
      },
      reauthenticate: async () => ({ data: {}, error: null }),
      signInWithPassword: async ({ email, password }) => {
        state.adminReauthSignInCalls.push({ email });
        if (options.adminSignInImpl) {
          return options.adminSignInImpl({ email, password });
        }
        if (email === 'admin@example.test' && password === 'AdminSecretPass123!') {
          return {
            data: { user: { id: 'admin-001', email }, session: { access_token: 'ephemeral' } },
            error: null,
          };
        }
        return {
          data: null,
          error: { code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 },
        };
      },
      signOut: async () => ({ error: null }),
    },
  });

  const getUserByToken = async (token: string) => {
    const user = authUsersByToken[token] ?? null;
    return { user, error: user ? null : { message: 'Invalid token', status: 401 } };
  };

  const getProfileById = async (userId: string) => {
    const profile = profilesById[userId] ?? null;
    return {
      profile,
      error: profile ? null : { code: 'PGRST116', message: 'Not found' },
    };
  };

  const getAuthUserById = async (userId: string) => {
    const entry = authUsersById[userId];
    if (entry) return { user: entry.user, error: entry.error ?? null };
    return { user: null, error: { message: 'User not found', status: 404 } };
  };

  const defaultCheckRateLimit = options.checkAdminResetRateLimit || (() => ({ allowed: true }));
  const defaultVerifyOwnership =
    options.verifyIndependentOwnership ||
    (async () => ({ verified: false, reason: 'No persistent ownership verifier provisioned' }));
  const defaultControlsState = () =>
    options.securityControlsState
      ? { ...options.securityControlsState }
      : { ...DEFAULT_DISABLED_ADMIN_RESET_CONTROLS };
  const defaultRevokeSessions =
    options.revokeTargetUserSessions ||
    (async (uid: string) => {
      state.revokedSessionTargetIds.push(uid);
      return { revoked: false };
    });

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
  const expressMiddleware = createExpressAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken,
    getProfileById,
    checkSessionSecurity: mockCheckSessionSecurity,
    nowSeconds: () => NOW,
  });
  const expressApp = express();
  expressApp.use(express.json());
  expressApp.use(
    '/api/profiles',
    createProfilesRouter({
      requireAuth: expressMiddleware.requireAuth,
      requireAdmin: expressMiddleware.requireAdmin,
      getSupabaseAdmin: () => mockSupabaseAdmin,
      createUserScopedAuthClient: createMockUserScopedClient,
      getAuthUserById,
      getTargetProfileById: getProfileById,
      checkAdminResetRateLimit: defaultCheckRateLimit,
      verifyIndependentOwnership: defaultVerifyOwnership,
      getAdminResetSecurityControlsState: defaultControlsState,
      revokeTargetUserSessions: defaultRevokeSessions,
      isFreshAdminSessionEnforcementAvailable: () =>
        options.freshAdminSessionEnforcementAvailable === true,
    })
  );

  // Worker app
  const workerMiddleware = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: async (_env, token) => getUserByToken(token),
    getProfileById: async (_env, userId) => getProfileById(userId),
    checkSessionSecurity: async () => mockCheckSessionSecurity(),
    nowSeconds: () => NOW,
  });
  const workerApp = new Hono<HonoBindings>();
  workerApp.route(
    '/api/profiles',
    createWorkerProfilesRoutes({
      requireAuth: workerMiddleware.requireAuth,
      requireAdmin: workerMiddleware.requireAdmin,
      getSupabaseAdmin: () => mockSupabaseAdmin,
      createUserScopedAuthClient: () => createMockUserScopedClient(),
      getAuthUserById: async (_env, userId) => getAuthUserById(userId),
      getTargetProfileById: async (_env, userId) => getProfileById(userId),
      checkAdminResetRateLimit: defaultCheckRateLimit,
      verifyIndependentOwnership: defaultVerifyOwnership,
      getAdminResetSecurityControlsState: defaultControlsState,
      revokeTargetUserSessions: defaultRevokeSessions,
      isFreshAdminSessionEnforcementAvailable: () =>
        options.freshAdminSessionEnforcementAvailable === true,
    })
  );

  return { expressApp, workerApp, state, profilesById };
}

async function runExpressRequest(
  app: express.Express,
  method: string,
  urlPath: string,
  opts: { headers?: Record<string, string>; body?: any } = {}
) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { status: res.status, body: parsed, headers };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runWorkerRequest(
  app: Hono<HonoBindings>,
  method: string,
  urlPath: string,
  opts: { headers?: Record<string, string>; body?: any } = {}
) {
  const req = new Request(`https://worker.test${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const res = await app.fetch(req, WORKER_DEV_ENV);
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  return { status: res.status, body: parsed, headers };
}

async function runBoth(
  harness: ReturnType<typeof buildRecoveryHarness>,
  method: string,
  urlPath: string,
  opts: { headers?: Record<string, string>; body?: any } = {}
) {
  const exp = await runExpressRequest(harness.expressApp, method, urlPath, opts);
  const wrk = await runWorkerRequest(harness.workerApp, method, urlPath, opts);
  assert.equal(exp.status, wrk.status, `Express/Worker status mismatch on ${method} ${urlPath}`);
  assert.equal(exp.body?.code, wrk.body?.code, `Express/Worker code mismatch on ${method} ${urlPath}`);
  return { exp, wrk };
}

const VALID_RESET_PAYLOAD = {
  admin_current_password: 'AdminSecretPass123!',
  new_password: 'RecoveredStrongPass89!',
  confirm_password: 'RecoveredStrongPass89!',
  ownership_verification_token: 'verified-ticket-xyz-999',
  ownership_verification_method: 'signed_challenge',
};

const tests: Array<{ name: string; run: () => Promise<void> | void }> = [
  {
    name: '1. Rejects unauthenticated, non-admin, OAuth admin, and OTP-only admin requests on PUT /:id/reset-password',
    run: async () => {
      const harness = buildRecoveryHarness();

      const unauth = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(unauth.exp.status, 401);
      assert.equal(unauth.exp.body.code, 'AUTH_TOKEN_MISSING');

      const nonAdmin = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
        headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(nonAdmin.exp.status, 403);
      assert.equal(nonAdmin.exp.body.code, 'FORBIDDEN_ADMIN_REQUIRED');

      const oauthAdmin = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
        headers: { Authorization: `Bearer ${ADMIN_OAUTH_TOKEN}` },
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(oauthAdmin.exp.status, 403);
      assert.equal(oauthAdmin.exp.body.code, 'ADMIN_OAUTH_FORBIDDEN');

      const otpAdmin = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
        headers: { Authorization: `Bearer ${ADMIN_OTP_TOKEN}` },
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(otpAdmin.exp.status, 403);
      assert.equal(otpAdmin.exp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');

      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '2. Rejects missing/invalid fresh administrator reauthentication and admin identity mismatch',
    run: async () => {
      const harness = buildRecoveryHarness();

      const missingReauth = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: {
            new_password: 'RecoveredStrongPass89!',
            confirm_password: 'RecoveredStrongPass89!',
          },
        }
      );
      assert.equal(missingReauth.exp.status, 400);
      assert.equal(missingReauth.exp.body.code, 'ADMIN_REAUTH_REQUIRED');

      const wrongReauth = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: {
            ...VALID_RESET_PAYLOAD,
            admin_current_password: 'WrongAdminPassword!',
          },
        }
      );
      assert.equal(wrongReauth.exp.status, 401);
      assert.equal(wrongReauth.exp.body.code, 'ADMIN_REAUTH_INVALID');

      // Simulated admin account substitution returned by signInWithPassword
      const swappedHarness = buildRecoveryHarness({
        adminSignInImpl: async () => ({
          data: { user: { id: 'admin-002', email: 'other-admin@example.test' } },
          error: null,
        }),
      });
      const swapRes = await runBoth(
        swappedHarness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(swapRes.exp.status, 401);
      assert.equal(swapRes.exp.body.code, 'AUTH_SESSION_MISMATCH');
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
      assert.equal(swappedHarness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '3. Rejects administrator self-reset and administrator-to-administrator reset',
    run: async () => {
      const harness = buildRecoveryHarness();

      const selfReset = await runBoth(harness, 'PUT', '/api/profiles/admin-001/reset-password', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(selfReset.exp.status, 403);
      assert.equal(selfReset.exp.body.code, 'ADMIN_SELF_RESET_FORBIDDEN');

      const adminToAdmin = await runBoth(harness, 'PUT', '/api/profiles/admin-002/reset-password', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: VALID_RESET_PAYLOAD,
      });
      assert.equal(adminToAdmin.exp.status, 403);
      assert.equal(adminToAdmin.exp.body.code, 'ADMIN_TO_ADMIN_RESET_FORBIDDEN');
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '4. Rejects Google-only password injection, anonymous, unknown, passwordless, and unverified targets',
    run: async () => {
      const harness = buildRecoveryHarness();

      const googleTarget = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-google-only/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(googleTarget.exp.status, 403);
      assert.equal(googleTarget.exp.body.code, 'ADMIN_RESET_OAUTH_ONLY_FORBIDDEN');

      const anonTarget = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-anonymous/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(anonTarget.exp.status, 403);
      assert.equal(anonTarget.exp.body.code, 'ADMIN_RESET_TARGET_INELIGIBLE');

      const unknownTarget = await runBoth(
        harness,
        'PUT',
        '/api/profiles/nonexistent-user-999/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(unknownTarget.exp.status, 404);
      assert.equal(unknownTarget.exp.body.code, 'TARGET_USER_NOT_FOUND');

      const passwordlessTarget = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-passwordless/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(passwordlessTarget.exp.status, 403);
      assert.equal(passwordlessTarget.exp.body.code, 'ADMIN_RESET_PASSWORD_IDENTITY_REQUIRED');

      const unverifiedTarget = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-unverified/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(unverifiedTarget.exp.status, 403);
      assert.equal(unverifiedTarget.exp.body.code, 'ADMIN_RESET_EMAIL_UNVERIFIED');

      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '5. Rejects unverified account ownership (Telegram, email, username, manual, missing, or unverified token)',
    run: async () => {
      const harness = buildRecoveryHarness();

      for (const weakPayload of [
        {
          admin_current_password: 'AdminSecretPass123!',
          new_password: 'RecoveredStrongPass89!',
          confirm_password: 'RecoveredStrongPass89!',
        },
        {
          ...VALID_RESET_PAYLOAD,
          ownership_verification_method: 'telegram',
        },
        {
          ...VALID_RESET_PAYLOAD,
          ownership_verification_method: 'email',
        },
        {
          ...VALID_RESET_PAYLOAD,
          ownership_verification_method: 'username',
        },
        {
          ...VALID_RESET_PAYLOAD,
          ownership_verification_method: 'manual',
        },
        {
          ...VALID_RESET_PAYLOAD,
          ownership_verification_token: 'unverified-arbitrary-string',
          ownership_verification_method: 'signed_challenge',
        },
      ]) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: weakPayload,
        });
        assert.equal(res.exp.status, 403);
        assert.equal(res.exp.body.code, 'RECOVERY_OWNERSHIP_UNVERIFIED');
      }

      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '6. Rejects weak passwords (< 8 chars), confirmation mismatch, and legacy single-field `{ password }` payload',
    run: async () => {
      const harness = buildRecoveryHarness();

      const legacyRes = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: { password: 'LongEnoughLegacyPassword!' },
        }
      );
      assert.equal(legacyRes.exp.status, 400);
      assert.equal(legacyRes.exp.body.code, 'ADMIN_REAUTH_REQUIRED');

      for (const weak of ['123456', '1234567']) {
        const weakRes = await runBoth(
          harness,
          'PUT',
          '/api/profiles/user-verified-001/reset-password',
          {
            headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
            body: {
              ...VALID_RESET_PAYLOAD,
              new_password: weak,
              confirm_password: weak,
            },
          }
        );
        assert.equal(weakRes.exp.status, 400);
        assert.equal(weakRes.exp.body.code, 'PASSWORD_TOO_SHORT');
        assert.equal(weakRes.exp.body.detail, 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។');
      }

      const mismatchRes = await runBoth(
        harness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: {
            ...VALID_RESET_PAYLOAD,
            confirm_password: 'DifferentPassword999!',
          },
        }
      );
      assert.equal(mismatchRes.exp.status, 400);
      assert.equal(mismatchRes.exp.body.code, 'PASSWORD_CONFIRMATION_MISMATCH');
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '7. Rejects cross-account and admin substitution fields during recovery',
    run: async () => {
      const harness = buildRecoveryHarness();

      for (const extra of [
        { email: 'victim@example.test' },
        { user_id: 'admin-002' },
        { target_user_id: 'admin-002' },
        { admin_email: 'other-admin@example.test' },
        { access_token: ADMIN_PWD_TOKEN },
        { refresh_token: 'stolen_refresh' },
        { role: 'admin' },
      ]) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/reset-password', {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: { ...VALID_RESET_PAYLOAD, ...extra },
        });
        assert.equal(res.exp.status, 403);
        assert.equal(res.exp.body.code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN');
      }

      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '8. Enforces rate limiting (429 + Retry-After) and fails closed (503) when persistent runtime controls are unavailable',
    run: async () => {
      // Rate limiter test (separate instances for Express & Worker to keep exact parity)
      const expLimiter = createInMemorySlidingWindowRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        nowMs: () => 1_700_000_000_000,
      });
      const wrkLimiter = createInMemorySlidingWindowRateLimiter({
        maxRequests: 2,
        windowMs: 60_000,
        nowMs: () => 1_700_000_000_000,
      });

      const expHarness = buildRecoveryHarness({
        checkAdminResetRateLimit: (adminId, targetId) => expLimiter.check(`${adminId}:${targetId}`),
        verifyIndependentOwnership: async () => ({ verified: true }),
      });
      const wrkHarness = buildRecoveryHarness({
        checkAdminResetRateLimit: (adminId, targetId) => wrkLimiter.check(`${adminId}:${targetId}`),
        verifyIndependentOwnership: async () => ({ verified: true }),
      });

      // Attempts 1 & 2 pass rate limit -> hit fail-closed 503 because persistent/revocation controls are unavailable
      for (let i = 0; i < 2; i++) {
        const exp = await runExpressRequest(
          expHarness.expressApp,
          'PUT',
          '/api/profiles/user-verified-001/reset-password',
          { headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` }, body: VALID_RESET_PAYLOAD }
        );
        const wrk = await runWorkerRequest(
          wrkHarness.workerApp,
          'PUT',
          '/api/profiles/user-verified-001/reset-password',
          { headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` }, body: VALID_RESET_PAYLOAD }
        );
        assert.equal(exp.status, 503);
        assert.equal(wrk.status, 503);
        assert.equal(exp.body.code, 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED');
        assert.equal(wrk.body.code, 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED');
        assert.equal(exp.headers['cache-control'], 'no-store');
        assert.equal(wrk.headers['cache-control'], 'no-store');
      }

      // Attempt 3 triggers 429 rate limit with Retry-After header
      const expLimited = await runExpressRequest(
        expHarness.expressApp,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        { headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` }, body: VALID_RESET_PAYLOAD }
      );
      const wrkLimited = await runWorkerRequest(
        wrkHarness.workerApp,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        { headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` }, body: VALID_RESET_PAYLOAD }
      );
      assert.equal(expLimited.status, 429);
      assert.equal(wrkLimited.status, 429);
      assert.equal(expLimited.body.code, 'ADMIN_RESET_RATE_LIMITED');
      assert.equal(wrkLimited.body.code, 'ADMIN_RESET_RATE_LIMITED');
      assert.ok(Number(expLimited.headers['retry-after']) >= 1);
      assert.ok(Number(wrkLimited.headers['retry-after']) >= 1);

      // Zero password mutations occurred
      assert.equal(expHarness.state.adminUpdateUserByIdCalls.length, 0);
      assert.equal(wrkHarness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '9. Authorized recovery policy executes ONLY when all verified controls + target session revocation succeed',
    run: async () => {
      const revokedTargets: string[] = [];
      const enabledHarness = buildRecoveryHarness({
        verifyIndependentOwnership: async ({ targetUserId, token }) => ({
          verified: targetUserId === 'user-verified-001' && token === 'verified-ticket-xyz-999',
        }),
        securityControlsState: {
          persistentOwnershipVerifierAvailable: true,
          distributedRateLimitAvailable: true,
          targetSessionRevocationAvailable: true,
        },
        revokeTargetUserSessions: async (uid) => {
          revokedTargets.push(uid);
          return { revoked: true };
        },
      });

      const okRes = await runBoth(
        enabledHarness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(okRes.exp.status, 200);
      assert.equal(okRes.exp.body.success, true);
      assert.equal(enabledHarness.state.adminUpdateUserByIdCalls.length, 2);
      assert.deepEqual(revokedTargets, ['user-verified-001', 'user-verified-001']);

      // Fails closed if session revocation fails
      const failedRevocationHarness = buildRecoveryHarness({
        verifyIndependentOwnership: async () => ({ verified: true }),
        securityControlsState: {
          persistentOwnershipVerifierAvailable: true,
          distributedRateLimitAvailable: true,
          targetSessionRevocationAvailable: true,
        },
        revokeTargetUserSessions: async () => ({ revoked: false }),
      });
      const failRev = await runBoth(
        failedRevocationHarness,
        'PUT',
        '/api/profiles/user-verified-001/reset-password',
        {
          headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
          body: VALID_RESET_PAYLOAD,
        }
      );
      assert.equal(failRev.exp.status, 503);
      assert.equal(failRev.exp.body.code, 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED');
    },
  },
  {
    name: '10. Fresh-session evaluator rejects refreshed tokens with newer `iat` but pre-cutoff `amr` password timestamp or revoked `session_id`',
    run: () => {
      const cutoff = NOW - 60;

      // Refreshed pre-cutoff session: `iat` is brand new (NOW - 5 > cutoff),
      // BUT original `amr[password].timestamp` is old (NOW - 600 < cutoff) -> MUST BE REJECTED!
      const refreshedPreCutoff = evaluateFreshSessionRequirement({
        claims: {
          sub: 'user-verified-001',
          iat: NOW - 5,
          session_id: 'sess-old-001',
          amr: [{ method: 'password', timestamp: NOW - 600 }],
        },
        minPasswordAuthAtSeconds: cutoff,
      });
      assert.equal(refreshedPreCutoff.ok, false);
      if (!refreshedPreCutoff.ok) {
        assert.equal(refreshedPreCutoff.status, 401);
        assert.equal(refreshedPreCutoff.code, 'SESSION_REAUTH_REQUIRED');
      }

      // Explicitly revoked session_id -> MUST BE REJECTED even if timestamp is fresh
      const revokedSess = evaluateFreshSessionRequirement({
        claims: {
          sub: 'user-verified-001',
          iat: NOW - 5,
          session_id: 'sess-revoked-001',
          amr: [{ method: 'password', timestamp: NOW - 10 }],
        },
        minPasswordAuthAtSeconds: cutoff,
        revokedSessionIds: new Set(['sess-revoked-001']),
      });
      assert.equal(revokedSess.ok, false);

      // Missing session_id -> MUST BE REJECTED fail-closed
      const missingSessId = evaluateFreshSessionRequirement({
        claims: {
          sub: 'user-verified-001',
          iat: NOW - 5,
          amr: [{ method: 'password', timestamp: NOW - 10 }],
        },
        minPasswordAuthAtSeconds: cutoff,
      });
      assert.equal(missingSessId.ok, false);

      // Genuine fresh password login after cutoff with valid session_id -> ACCEPTED
      const freshLogin = evaluateFreshSessionRequirement({
        claims: {
          sub: 'user-verified-001',
          iat: NOW - 10,
          session_id: 'sess-fresh-001',
          amr: [{ method: 'password', timestamp: NOW - 10 }],
        },
        minPasswordAuthAtSeconds: cutoff,
      });
      assert.equal(freshLogin.ok, true);
    },
  },
  {
    name: '11. Fails closed on unsafe admin role promotion (503) while keeping safe demotion, no-store headers, and offline exclusion',
    run: async () => {
      assert.equal(isAuthApiPath('/api/profiles/user-verified-001/reset-password'), true);
      assert.equal(isAuthApiPath('/api/profiles/user-verified-001/role'), true);

      const harness = buildRecoveryHarness();

      // Google-only target still returns specific 403 identity rejection first
      const googlePromo = await runBoth(harness, 'PUT', '/api/profiles/user-google-only/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(googlePromo.exp.status, 403);
      assert.equal(googlePromo.exp.body.code, 'ADMIN_PROMOTION_OAUTH_ONLY_FORBIDDEN');
      assert.equal(googlePromo.exp.headers['cache-control'], 'no-store');
      assert.equal(googlePromo.wrk.headers['cache-control'], 'no-store');

      // Verified email/password target fails closed (503) until fresh-session enforcement exists
      const unsafePromo = await runBoth(harness, 'PUT', '/api/profiles/user-verified-001/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(unsafePromo.exp.status, 503);
      assert.equal(unsafePromo.exp.body.code, 'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED');
      assert.equal(harness.state.profileRoleUpdateCalls.length, 0);

      // Safe demotion (admin -> user) remains allowed
      const demote = await runBoth(harness, 'PUT', '/api/profiles/admin-002/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'user' },
      });
      assert.equal(demote.exp.status, 200);
      assert.equal(demote.exp.body.role, 'user');
    },
  },
  {
    name: '12. Preserves self-service password change and confirms zero speculative `auth.sessions` SQL or password logging',
    run: async () => {
      const harness = buildRecoveryHarness();
      const selfChange = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(selfChange.exp.status, 200);
      assert.equal(harness.state.selfUpdateUserCalls, 2);
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);

      for (const relPath of [
        'shared/authSecurity.ts',
        'server/routers/profiles.ts',
        'worker/routes/profiles.ts',
        'src/components/Users.tsx',
      ]) {
        const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
        assert.equal(
          /DELETE\s+FROM\s+auth\.sessions/i.test(src),
          false,
          `${relPath} must not contain speculative SQL against auth.sessions`
        );
        assert.equal(
          /console\.(log|warn|error)\([^)]*(admin_current_password|new_password|confirm_password|ownership_verification_token)/i.test(
            src
          ),
          false,
          `${relPath} must never log passwords or recovery tokens`
        );
      }
    },
  },
];

async function main() {
  console.log('=== WSD APP Phase 03.2.4D.2.4 — Account Recovery & Admin Reset Security Test Suite ===');
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    try {
      await t.run();
      console.log(`  [PASS] ${t.name}`);
      passed += 1;
    } catch (err) {
      console.error(`  [FAIL] ${t.name}`);
      console.error(err);
      failed += 1;
    }
  }

  console.log(`Summary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
