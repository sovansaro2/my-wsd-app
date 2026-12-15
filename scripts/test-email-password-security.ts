/**
 * Phase 03.2.4D.2.3 — Email & Password Change Security Regression Test Suite
 * --------------------------------------------------------------------------
 * Verifies Express & Cloudflare Worker parity for:
 *  1. Valid user-scoped self-service password change (no service-role admin.updateUserById)
 *  2. Missing or incorrect current password rejection (exact Khmer message)
 *  3. New password shorter than 8 characters & same-as-current rejection
 *  4. Password confirmation mismatch rejection
 *  5. Expired session rejection & Supabase nonce-based reauthentication flow
 *  6. Google-only password injection rejection (and email-domain independence)
 *  7. Direct email & password modification rejection on PUT /api/profiles/me
 *  8. Ordinary profile updates remain functional without touching email or role
 *  9. Cross-account credential & session substitution rejection
 * 10. Google-only / unverified / passwordless administrator promotion rejection & silent-elevation block
 * 11. Offline cache exclusion for password endpoints, Admin OAuth rejection, and static service-role guard
 *
 * Strictly DEV / in-memory unit & HTTP integration tests — ZERO live Supabase mutations.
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
  isAuthApiPath,
  NON_REFRESHABLE_SESSION_SENTINEL,
  type ProfileRowLike,
  type SupabaseAuthUserLike,
  type UserScopedAuthClientLike,
} from '../shared/authSecurity';

const DEV_REF = 'nsneeisugsqdymbadkeh';
const NOW = Math.floor(Date.now() / 1000);
const FUTURE_EXP = NOW + 3600;
const PAST_EXP = NOW - 600;

function makeJwt(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64(header)}.${b64(payload)}.synthetic_sig`;
}

const USER_PWD_TOKEN = makeJwt({
  sub: 'user-pwd-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  session_id: 'sess-user-pwd-001',
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 120 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const USER_PWD_EXPIRED_TOKEN = makeJwt({
  sub: 'user-pwd-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  session_id: 'sess-user-pwd-exp',
  exp: PAST_EXP,
  amr: [{ method: 'password', timestamp: NOW - 7200 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const USER_GOOGLE_ONLY_TOKEN = makeJwt({
  sub: 'user-google-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  session_id: 'sess-user-google-001',
  exp: FUTURE_EXP,
  amr: [{ method: 'oauth', timestamp: NOW - 60 }],
  app_metadata: { provider: 'google', providers: ['google'] },
});

const ADMIN_PWD_TOKEN = makeJwt({
  sub: 'admin-pwd-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  session_id: 'sess-admin-pwd-001',
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 60 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_OAUTH_TOKEN = makeJwt({
  sub: 'admin-pwd-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  aud: 'authenticated',
  role: 'authenticated',
  session_id: 'sess-admin-oauth-001',
  exp: FUTURE_EXP,
  amr: [{ method: 'oauth', timestamp: NOW - 60 }],
  app_metadata: { provider: 'google', providers: ['email', 'google'] },
});

const WORKER_DEV_ENV: WorkerEnv = {
  WSD_APP_ENV: 'dev',
  SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_synthetic_test_key',
  SUPABASE_SECRET_KEY: 'sb_secret_dev_synthetic_test_key',
};

interface TestState {
  adminUpdateUserByIdCalls: Array<{ id: string; attributes: Record<string, unknown> }>;
  profileUpdateCalls: Array<{ id: string; updates: Record<string, unknown> }>;
  setSessionCalls: Array<{ access_token: string; refresh_token: string }>;
  updateUserCalls: Array<{ password: string; current_password?: string; nonce?: string }>;
  reauthenticateCalls: number;
}

interface HarnessOptions {
  authUsersByToken?: Record<string, SupabaseAuthUserLike | null>;
  authUsersById?: Record<string, { user: SupabaseAuthUserLike | null; error?: unknown }>;
  profilesById?: Record<string, ProfileRowLike | null>;
  setSessionImpl?: UserScopedAuthClientLike['auth']['setSession'];
  updateUserImpl?: UserScopedAuthClientLike['auth']['updateUser'];
  reauthenticateImpl?: UserScopedAuthClientLike['auth']['reauthenticate'];
  freshAdminSessionEnforcementAvailable?: boolean;
}

function buildProfilesHarness(options: HarnessOptions = {}) {
  const state: TestState = {
    adminUpdateUserByIdCalls: [],
    profileUpdateCalls: [],
    setSessionCalls: [],
    updateUserCalls: [],
    reauthenticateCalls: 0,
  };

  const defaultAuthUsersByToken: Record<string, SupabaseAuthUserLike> = {
    [USER_PWD_TOKEN]: {
      id: 'user-pwd-001',
      email: 'member@gmail.com', // intentionally @gmail.com to prove email domain is NOT treated as Google-only
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email', id: 'id-email-1' }],
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
    },
    [USER_GOOGLE_ONLY_TOKEN]: {
      id: 'user-google-001',
      email: 'google-only@temple.org', // intentionally non-gmail domain to prove provider check is authoritative
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'google', id: 'id-google-1' }],
      app_metadata: { provider: 'google', providers: ['google'] },
      user_metadata: { has_password: true }, // attacker-spoofed metadata must be ignored
    },
    [ADMIN_PWD_TOKEN]: {
      id: 'admin-pwd-001',
      email: 'admin@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email', id: 'id-admin-1' }],
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: {},
    },
    [ADMIN_OAUTH_TOKEN]: {
      id: 'admin-pwd-001',
      email: 'admin@example.test',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      identities: [{ provider: 'email' }, { provider: 'google' }],
      app_metadata: { provider: 'email', providers: ['email', 'google'] },
      user_metadata: {},
    },
  };

  const defaultProfilesById: Record<string, ProfileRowLike> = {
    'user-pwd-001': {
      id: 'user-pwd-001',
      email: 'member@gmail.com',
      full_name: 'Sok Dara',
      latin_name: 'Sok Dara',
      role: 'user',
      gender: 'Male',
      phone_number: '012345678',
      address: 'Phnom Penh',
      date_of_birth: '1995-05-10',
      user_code: 'WSD-1005-5',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    'user-google-001': {
      id: 'user-google-001',
      email: 'google-only@temple.org',
      full_name: 'Google Member',
      latin_name: 'Google Member',
      role: 'user',
      gender: 'Female',
      phone_number: null,
      address: null,
      date_of_birth: null,
      user_code: 'WSD-0810',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    'admin-pwd-001': {
      id: 'admin-pwd-001',
      email: 'admin@example.test',
      full_name: 'Temple Admin',
      latin_name: 'Temple Admin',
      role: 'admin',
      gender: 'Male',
      phone_number: null,
      address: null,
      date_of_birth: null,
      user_code: 'WSD-0001',
      avatar_url: null,
      created_at: '2026-01-01T00:00:00Z',
    },
    'target-verified-pwd': {
      id: 'target-verified-pwd',
      email: 'eligible@example.test',
      full_name: 'Eligible Staff',
      role: 'user',
      created_at: '2026-01-01T00:00:00Z',
    },
  };

  const authUsersByToken = { ...defaultAuthUsersByToken, ...(options.authUsersByToken || {}) };
  const profilesById: Record<string, ProfileRowLike | null> = {
    ...defaultProfilesById,
    ...(options.profilesById || {}),
  };

  const mockSupabaseAdmin: any = {
    auth: {
      admin: {
        updateUserById: async (id: string, attributes: Record<string, unknown>) => {
          state.adminUpdateUserByIdCalls.push({ id, attributes });
          return { data: { user: { id } }, error: null };
        },
        getUserById: async (id: string) => {
          const entry = options.authUsersById?.[id];
          if (entry) {
            return { data: { user: entry.user }, error: entry.error ?? null };
          }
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
          order: async () => ({ data: Object.values(profilesById).filter(Boolean), error: null }),
        }),
        update: (updates: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => ({
            select: () => ({
              single: async () => {
                state.profileUpdateCalls.push({ id, updates: { ...updates } });
                const current = profilesById[id];
                if (!current) {
                  return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
                }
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
        state.setSessionCalls.push(session);
        if (options.setSessionImpl) {
          return options.setSessionImpl(session);
        }
        const matchedUser = authUsersByToken[session.access_token];
        if (!matchedUser) {
          return { data: null, error: { code: 'bad_jwt', message: 'Invalid JWT', status: 401 } };
        }
        return {
          data: {
            user: { id: matchedUser.id },
            session: { access_token: session.access_token },
          },
          error: null,
        };
      },
      updateUser: async (attributes) => {
        state.updateUserCalls.push(attributes);
        if (options.updateUserImpl) {
          return options.updateUserImpl(attributes);
        }
        const lastToken = state.setSessionCalls[state.setSessionCalls.length - 1]?.access_token;
        const matchedUser = lastToken ? authUsersByToken[lastToken] : null;
        return {
          data: { user: { id: matchedUser?.id ?? 'user-pwd-001' } },
          error: null,
        };
      },
      reauthenticate: async () => {
        state.reauthenticateCalls += 1;
        if (options.reauthenticateImpl) {
          return options.reauthenticateImpl();
        }
        return { data: { user: null, session: null }, error: null };
      },
    },
  });

  const getUserByToken = async (token: string) => {
    const user = authUsersByToken[token] ?? null;
    return {
      user,
      error: user ? null : { message: 'Invalid token', status: 401 },
    };
  };

  const getProfileById = async (userId: string) => {
    const profile = profilesById[userId] ?? null;
    return {
      profile,
      error: profile ? null : { code: 'PGRST116', message: 'Not found' },
    };
  };

  const getAuthUserById = async (userId: string) => {
    const entry = options.authUsersById?.[userId];
    if (entry) {
      return { user: entry.user, error: entry.error ?? null };
    }
    return { user: null, error: { message: 'User not found', status: 404 } };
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
): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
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
): Promise<{ status: number; body: any; headers: Record<string, string> }> {
  const req = new Request(`https://worker.test${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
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
  harness: ReturnType<typeof buildProfilesHarness>,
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

const tests: Array<{ name: string; run: () => Promise<void> | void }> = [
  {
    name: '1. Valid self-service password change uses isolated user-scoped client (zero service-role admin.updateUserById)',
    run: async () => {
      const harness = buildProfilesHarness();
      const { exp, wrk } = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });

      assert.equal(exp.status, 200);
      assert.equal(wrk.status, 200);
      assert.equal(exp.body.success, true);
      assert.equal(exp.headers['cache-control'], 'no-store');
      assert.equal(wrk.headers['cache-control'], 'no-store');
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
      assert.equal(harness.state.setSessionCalls.length, 2);
      assert.equal(harness.state.setSessionCalls[0].refresh_token, NON_REFRESHABLE_SESSION_SENTINEL);
      assert.equal(harness.state.updateUserCalls.length, 2);
      assert.deepEqual(harness.state.updateUserCalls[0], {
        password: 'NewStrongPassword456!',
        current_password: 'OldPassword123!',
      });

      // Also succeeds for a verified password-authenticated admin
      const adminRes = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: {
          current_password: 'AdminOldPassword123!',
          new_password: 'AdminNewPassword456!',
          confirm_password: 'AdminNewPassword456!',
        },
      });
      assert.equal(adminRes.exp.status, 200);
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
    },
  },
  {
    name: '2. Rejects missing or incorrect current password with exact Khmer message',
    run: async () => {
      const harnessMissing = buildProfilesHarness();
      const missingRes = await runBoth(harnessMissing, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(missingRes.exp.status, 400);
      assert.equal(missingRes.exp.body.code, 'CURRENT_PASSWORD_REQUIRED');
      assert.equal(harnessMissing.state.updateUserCalls.length, 0);

      const harnessWrong = buildProfilesHarness({
        updateUserImpl: async () => ({
          data: null,
          error: { code: 'invalid_credentials', message: 'Invalid current password', status: 400 },
        }),
      });
      const wrongRes = await runBoth(harnessWrong, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'WrongPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(wrongRes.exp.status, 400);
      assert.equal(wrongRes.exp.body.code, 'CURRENT_PASSWORD_INVALID');
      assert.equal(wrongRes.exp.body.detail, 'ពាក្យសម្ងាត់បច្ចុប្បន្នមិនត្រឹមត្រូវ។');
      assert.equal(wrongRes.wrk.body.detail, 'ពាក្យសម្ងាត់បច្ចុប្បន្នមិនត្រឹមត្រូវ។');
    },
  },
  {
    name: '3. Enforces minimum 8-character password length and rejects same-as-current password',
    run: async () => {
      const harness = buildProfilesHarness();
      for (const shortPwd of ['123456', '1234567']) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
          headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
          body: {
            current_password: 'OldPassword123!',
            new_password: shortPwd,
            confirm_password: shortPwd,
          },
        });
        assert.equal(res.exp.status, 400);
        assert.equal(res.exp.body.code, 'PASSWORD_TOO_SHORT');
        assert.equal(res.exp.body.detail, 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។');
      }

      const sameRes = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'SamePassword123!',
          new_password: 'SamePassword123!',
          confirm_password: 'SamePassword123!',
        },
      });
      assert.equal(sameRes.exp.status, 400);
      assert.equal(sameRes.exp.body.code, 'PASSWORD_SAME_AS_CURRENT');
      assert.equal(harness.state.updateUserCalls.length, 0);
    },
  },
  {
    name: '4. Rejects missing or mismatched password confirmation before calling Supabase Auth',
    run: async () => {
      const harness = buildProfilesHarness();
      const res = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'DifferentPassword789!',
        },
      });
      assert.equal(res.exp.status, 400);
      assert.equal(res.exp.body.code, 'PASSWORD_CONFIRMATION_MISMATCH');
      assert.equal(harness.state.updateUserCalls.length, 0);
    },
  },
  {
    name: '5. Enforces expired session rejection and Supabase nonce-based reauthentication requirements',
    run: async () => {
      // Expired JWT rejected with 401 AUTH_TOKEN_EXPIRED
      const expiredHarness = buildProfilesHarness();
      const expRes = await runBoth(expiredHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_EXPIRED_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(expRes.exp.status, 401);
      assert.equal(expRes.exp.body.code, 'AUTH_TOKEN_EXPIRED');
      assert.equal(expiredHarness.state.updateUserCalls.length, 0);

      // Secure password change requiring reauthentication nonce (never bypassed with service_role)
      const reauthHarness = buildProfilesHarness({
        updateUserImpl: async (attrs) => {
          if (!attrs.nonce) {
            return {
              data: null,
              error: {
                code: 'reauthentication_needed',
                message: 'Password update requires reauthentication',
                status: 400,
              },
            };
          }
          if (attrs.nonce !== '654321') {
            return {
              data: null,
              error: { code: 'reauthentication_not_valid', message: 'Invalid nonce', status: 400 },
            };
          }
          return { data: { user: { id: 'user-pwd-001' } }, error: null };
        },
      });

      const needsNonce = await runBoth(reauthHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(needsNonce.exp.status, 403);
      assert.equal(needsNonce.exp.body.code, 'PASSWORD_REAUTHENTICATION_REQUIRED');
      assert.equal(reauthHarness.state.adminUpdateUserByIdCalls.length, 0);

      // Trigger nonce reauthentication
      const triggerRes = await runBoth(reauthHarness, 'POST', '/api/profiles/me/password/reauthenticate', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {},
      });
      assert.equal(triggerRes.exp.status, 200);
      assert.equal(triggerRes.exp.body.reauthentication_sent, true);
      assert.equal(reauthHarness.state.reauthenticateCalls, 2);

      // Wrong nonce rejected
      const badNonce = await runBoth(reauthHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
          nonce: '000000',
        },
      });
      assert.equal(badNonce.exp.status, 400);
      assert.equal(badNonce.exp.body.code, 'PASSWORD_REAUTHENTICATION_INVALID');

      // Valid nonce succeeds
      const goodNonce = await runBoth(reauthHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
          nonce: '654321',
        },
      });
      assert.equal(goodNonce.exp.status, 200);
      assert.equal(goodNonce.exp.body.success, true);
    },
  },
  {
    name: '6. Rejects Google-only password creation/reauth and exposes accurate server-verified flags on GET /me',
    run: async () => {
      const harness = buildProfilesHarness();

      // Google-only user blocked on password change
      const pwdRes = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_GOOGLE_ONLY_TOKEN}` },
        body: {
          current_password: 'AnyPassword123!',
          new_password: 'InjectedPassword456!',
          confirm_password: 'InjectedPassword456!',
        },
      });
      assert.equal(pwdRes.exp.status, 403);
      assert.equal(pwdRes.exp.body.code, 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY');

      // Google-only user blocked on reauthenticate
      const reauthRes = await runBoth(harness, 'POST', '/api/profiles/me/password/reauthenticate', {
        headers: { Authorization: `Bearer ${USER_GOOGLE_ONLY_TOKEN}` },
        body: {},
      });
      assert.equal(reauthRes.exp.status, 403);
      assert.equal(reauthRes.exp.body.code, 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY');
      assert.equal(harness.state.updateUserCalls.length, 0);
      assert.equal(harness.state.reauthenticateCalls, 0);
      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);

      // GET /api/profiles/me reports accurate server-verified eligibility (not email domain!)
      const meGoogle = await runBoth(harness, 'GET', '/api/profiles/me', {
        headers: { Authorization: `Bearer ${USER_GOOGLE_ONLY_TOKEN}` },
      });
      assert.equal(meGoogle.exp.status, 200);
      assert.equal(meGoogle.exp.body.is_google_only, true);
      assert.equal(meGoogle.exp.body.has_password_identity, false);

      const mePwd = await runBoth(harness, 'GET', '/api/profiles/me', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
      });
      assert.equal(mePwd.exp.status, 200);
      assert.equal(mePwd.exp.body.is_google_only, false);
      assert.equal(mePwd.exp.body.has_password_identity, true);
    },
  },
  {
    name: '7. Rejects direct email and password modification attempts via PUT /api/profiles/me',
    run: async () => {
      const harness = buildProfilesHarness();

      for (const payload of [
        { full_name: 'Updated Name', email: 'hijacked@example.test' },
        { email: 'member@gmail.com' },
        { new_email: 'hijacked@example.test' },
      ]) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/me', {
          headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
          body: payload,
        });
        assert.equal(res.exp.status, 403);
        assert.equal(res.exp.body.code, 'EMAIL_MODIFICATION_FORBIDDEN');
      }

      for (const payload of [
        { password: 'BypassedPassword123!' },
        { new_password: 'BypassedPassword123!' },
        { current_password: 'Old', new_password: 'NewPassword123!' },
      ]) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/me', {
          headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
          body: payload,
        });
        assert.equal(res.exp.status, 403);
        assert.equal(res.exp.body.code, 'PASSWORD_MODIFICATION_FORBIDDEN');
      }

      assert.equal(harness.state.adminUpdateUserByIdCalls.length, 0);
      assert.equal(harness.state.profileUpdateCalls.length, 0);
      assert.equal(harness.profilesById['user-pwd-001']?.email, 'member@gmail.com');
    },
  },
  {
    name: '8. Ordinary profile updates remain functional and preserve verified email & role',
    run: async () => {
      const harness = buildProfilesHarness();
      const res = await runBoth(harness, 'PUT', '/api/profiles/me', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          full_name: 'សុខ តារា',
          latin_name: 'Sok Dara Updated',
          phone_number: '099888777',
          address: 'Battambang',
          gender: 'Male',
          date_of_birth: '1995-05-10',
        },
      });
      assert.equal(res.exp.status, 200);
      assert.equal(res.exp.body.full_name, 'សុខ តារា');
      assert.equal(res.exp.body.phone_number, '099888777');
      assert.equal(res.exp.body.email, 'member@gmail.com');
      assert.equal(res.exp.body.role, 'user');
      // Verify admin.updateUserById was NEVER called with email or password
      for (const call of harness.state.adminUpdateUserByIdCalls) {
        assert.equal('email' in call.attributes, false);
        assert.equal('password' in call.attributes, false);
      }
    },
  },
  {
    name: '9. Rejects cross-account credential substitution and session swapping during password change',
    run: async () => {
      const harness = buildProfilesHarness();
      for (const maliciousBody of [
        {
          email: 'victim@example.test',
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
        {
          user_id: 'admin-pwd-001',
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
        {
          refresh_token: 'stolen_refresh_token',
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
        {
          access_token: ADMIN_PWD_TOKEN,
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      ]) {
        const res = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
          headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
          body: maliciousBody,
        });
        assert.equal(res.exp.status, 403);
        assert.equal(res.exp.body.code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN');
      }
      assert.equal(harness.state.setSessionCalls.length, 0);
      assert.equal(harness.state.updateUserCalls.length, 0);

      // Simulated session identity swap inside setSession
      const swappedSessionHarness = buildProfilesHarness({
        setSessionImpl: async () => ({
          data: {
            user: { id: 'admin-pwd-001' }, // DIFFERENT user ID than authenticated caller!
            session: { access_token: USER_PWD_TOKEN },
          },
          error: null,
        }),
      });
      const swapRes = await runBoth(swappedSessionHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(swapRes.exp.status, 401);
      assert.equal(swapRes.exp.body.code, 'AUTH_SESSION_MISMATCH');
      assert.equal(swappedSessionHarness.state.updateUserCalls.length, 0);

      // Simulated account mismatch returned by updateUser
      const swappedUpdateHarness = buildProfilesHarness({
        updateUserImpl: async () => ({
          data: { user: { id: 'admin-pwd-001' } },
          error: null,
        }),
      });
      const updateSwapRes = await runBoth(swappedUpdateHarness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${USER_PWD_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(updateSwapRes.exp.status, 403);
      assert.equal(updateSwapRes.exp.body.code, 'AUTH_SESSION_MISMATCH');
    },
  },
  {
    name: '10. Rejects Google-only, unverified, anonymous, and passwordless admin promotions while allowing verified email/password targets',
    run: async () => {
      const harness = buildProfilesHarness({
        authUsersById: {
          'user-google-001': {
            user: {
              id: 'user-google-001',
              email: 'google-only@temple.org',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              identities: [{ provider: 'google' }],
              app_metadata: { provider: 'google', providers: ['google'] },
              user_metadata: { role: 'admin', has_password: true },
            },
          },
          'target-no-identity': {
            user: {
              id: 'target-no-identity',
              email: 'noid@example.test',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              identities: [],
              app_metadata: { providers: [] },
            },
          },
          'target-unverified': {
            user: {
              id: 'target-unverified',
              email: 'unverified@example.test',
              email_confirmed_at: null,
              identities: [{ provider: 'email' }],
              app_metadata: { provider: 'email', providers: ['email'] },
            },
          },
          'target-anon': {
            user: {
              id: 'target-anon',
              email: null,
              is_anonymous: true,
              identities: [],
            },
          },
          'target-verified-pwd': {
            user: {
              id: 'target-verified-pwd',
              email: 'eligible@example.test',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              identities: [{ provider: 'email' }],
              app_metadata: { provider: 'email', providers: ['email'] },
            },
          },
        },
      });

      // 1. Google-only target rejected
      const googlePromo = await runBoth(harness, 'PUT', '/api/profiles/user-google-001/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(googlePromo.exp.status, 403);
      assert.equal(googlePromo.exp.body.code, 'ADMIN_PROMOTION_OAUTH_ONLY_FORBIDDEN');

      // 2. Empty identities rejected
      const noIdPromo = await runBoth(harness, 'PUT', '/api/profiles/target-no-identity/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(noIdPromo.exp.status, 403);
      assert.equal(noIdPromo.exp.body.code, 'ADMIN_PROMOTION_PASSWORD_REQUIRED');

      // 3. Unverified email rejected
      const unverifiedPromo = await runBoth(harness, 'PUT', '/api/profiles/target-unverified/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(unverifiedPromo.exp.status, 403);
      assert.equal(unverifiedPromo.exp.body.code, 'ADMIN_PROMOTION_EMAIL_UNVERIFIED');

      // 4. Anonymous account rejected
      const anonPromo = await runBoth(harness, 'PUT', '/api/profiles/target-anon/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(anonPromo.exp.status, 403);
      assert.equal(anonPromo.exp.body.code, 'ADMIN_PROMOTION_INELIGIBLE');

      assert.equal(harness.state.profileUpdateCalls.length, 0);

      // 5. Default runtime fails closed on unsafe admin promotion until fresh-session enforcement exists
      const defaultFailClosedPromo = await runBoth(harness, 'PUT', '/api/profiles/target-verified-pwd/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(defaultFailClosedPromo.exp.status, 503);
      assert.equal(
        defaultFailClosedPromo.exp.body.code,
        'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED'
      );
      assert.equal(harness.state.profileUpdateCalls.length, 0);

      // 6. Verified email/password target passes eligibility when fresh-session enforcement is active
      const enabledHarness = buildProfilesHarness({
        freshAdminSessionEnforcementAvailable: true,
        authUsersById: {
          'target-verified-pwd': {
            user: {
              id: 'target-verified-pwd',
              email: 'eligible@example.test',
              email_confirmed_at: '2026-01-01T00:00:00Z',
              identities: [{ provider: 'email' }],
              app_metadata: { provider: 'email', providers: ['email'] },
            },
          },
        },
      });
      const validPromo = await runBoth(enabledHarness, 'PUT', '/api/profiles/target-verified-pwd/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'admin' },
      });
      assert.equal(validPromo.exp.status, 200);
      assert.equal(validPromo.exp.body.role, 'admin');

      // 7. Demotion to 'user' succeeds cleanly
      const demoteRes = await runBoth(enabledHarness, 'PUT', '/api/profiles/target-verified-pwd/role', {
        headers: { Authorization: `Bearer ${ADMIN_PWD_TOKEN}` },
        body: { role: 'user' },
      });
      assert.equal(demoteRes.exp.status, 200);
      assert.equal(demoteRes.exp.body.role, 'user');
    },
  },
  {
    name: '11. Preserves Admin OAuth rejection, excludes password routes from offline cache, and removes service-role email/password writes from PUT /me',
    run: async () => {
      assert.equal(isAuthApiPath('/api/profiles/me'), true);
      assert.equal(isAuthApiPath('/api/profiles/me/password'), true);
      assert.equal(isAuthApiPath('/api/profiles/me/password/reauthenticate'), true);

      // Admin OAuth session is still rejected on password change endpoint (Phase 03.2.4D.2.2 preserved)
      const harness = buildProfilesHarness();
      const adminOAuthRes = await runBoth(harness, 'PUT', '/api/profiles/me/password', {
        headers: { Authorization: `Bearer ${ADMIN_OAUTH_TOKEN}` },
        body: {
          current_password: 'OldPassword123!',
          new_password: 'NewStrongPassword456!',
          confirm_password: 'NewStrongPassword456!',
        },
      });
      assert.equal(adminOAuthRes.exp.status, 403);
      assert.equal(adminOAuthRes.exp.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(harness.state.updateUserCalls.length, 0);

      // Static source guardrail: PUT /me in Express and Worker must NEVER call admin.updateUserById with email or password
      for (const relPath of ['server/routers/profiles.ts', 'worker/routes/profiles.ts']) {
        const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
        assert.equal(
          src.includes('email_confirm: false'),
          false,
          `${relPath} must not perform service-role email changes`
        );
        assert.equal(
          src.includes('requestedPassword'),
          false,
          `${relPath} must not perform service-role self password changes`
        );
        assert.equal(
          src.includes('requestedEmail'),
          false,
          `${relPath} must not accept self email changes`
        );
      }
    },
  },
];

async function main() {
  console.log('=== WSD APP Phase 03.2.4D.2.3 — Email & Password Change Security Test Suite ===');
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
