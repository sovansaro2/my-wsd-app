/**
 * Automated Authentication & Authorization Security Verification Suite (Phase 03.2.4B.4)
 * --------------------------------------------------------------------------------------
 * Uses strictly isolated mocks and synthetic JWT fixtures ONLY.
 * Zero live account creation, zero live login calls, zero real credentials.
 *
 * Verifies:
 * 1. Complete removal of auth bypasses (fallback_admin_, emergency-admin, email admin shortcuts)
 * 2. Fail-closed Supabase JWT pre-validation + mandatory server verification (401/403/503)
 * 3. Trusted role authorization strictly from public.profiles.role (ignoring user_metadata/email)
 * 4. 100% Express <-> Cloudflare Worker middleware and auth route parity
 * 5. Self-role modification prevention (PUT /api/profiles/me mass assignment blocked with 403)
 * 6. Signup safety (no auto-confirm, default role='user', duplicate email protection)
 * 7. Logout & session-expiry cleanup preserving unrelated offline data
 */

import assert from 'node:assert/strict';
import express from 'express';
import { Hono } from 'hono';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import {
  ALLOWED_APP_ROLES,
  authorizeAdminUser,
  clearAuthStorageKeys,
  isAuthApiPath,
  isAuthFailure,
  isValidAppRole,
  preValidateSupabaseAccessToken,
  sanitizeSelfProfileUpdatePayload,
} from '../shared/authSecurity';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createAuthRouter } from '../server/auth/routes';
import { createWorkerAuthRoutes } from '../worker/routes/auth';

const EXPECTED_DEV_REF = 'nsneeisugsqdymbadkeh';
const FOREIGN_PROD_REF = 'vstwhhuqgeimssqxfmij';
const FIXED_NOW = 1_800_000_000;

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function makeSyntheticJwt(
  payload: Record<string, any>,
  header: Record<string, any> = { alg: 'HS256', typ: 'JWT' }
): string {
  return `${toBase64Url(JSON.stringify(header))}.${toBase64Url(JSON.stringify(payload))}.synthetic_sig`;
}

const VALID_DEV_USER_TOKEN = makeSyntheticJwt({
  sub: 'user-synthetic-001',
  iss: `https://${EXPECTED_DEV_REF}.supabase.co/auth/v1`,
  ref: EXPECTED_DEV_REF,
  aud: 'authenticated',
  session_id: 'sess-dev-user-001',
  amr: [{ method: 'password', timestamp: FIXED_NOW - 10 }],
  exp: FIXED_NOW + 3600,
});

const VALID_DEV_ADMIN_TOKEN = makeSyntheticJwt({
  sub: 'admin-synthetic-001',
  iss: `https://${EXPECTED_DEV_REF}.supabase.co/auth/v1`,
  ref: EXPECTED_DEV_REF,
  aud: 'authenticated',
  session_id: 'sess-dev-admin-001',
  amr: [{ method: 'password', timestamp: FIXED_NOW - 10 }],
  exp: FIXED_NOW + 3600,
});

const EXPIRED_DEV_TOKEN = makeSyntheticJwt({
  sub: 'user-synthetic-001',
  iss: `https://${EXPECTED_DEV_REF}.supabase.co/auth/v1`,
  ref: EXPECTED_DEV_REF,
  aud: 'authenticated',
  exp: FIXED_NOW - 60,
});

const FOREIGN_PROJECT_TOKEN = makeSyntheticJwt({
  sub: 'user-synthetic-001',
  iss: `https://${FOREIGN_PROD_REF}.supabase.co/auth/v1`,
  ref: FOREIGN_PROD_REF,
  aud: 'authenticated',
  exp: FIXED_NOW + 3600,
});

const UNSIGNED_ALG_NONE_TOKEN = makeSyntheticJwt(
  {
    sub: 'admin-synthetic-001',
    iss: `https://${EXPECTED_DEV_REF}.supabase.co/auth/v1`,
    ref: EXPECTED_DEV_REF,
    exp: FIXED_NOW + 3600,
  },
  { alg: 'none', typ: 'JWT' }
);

const MOCK_WORKER_ENV = {} as WorkerEnv;

interface MockResponse {
  status: number;
  body: any;
}

async function runExpressRequest(
  app: express.Express,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { headers?: Record<string, string>; body?: any } = {}
): Promise<MockResponse> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, body: parsed };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runWorkerRequest(
  app: Hono<HonoBindings>,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { headers?: Record<string, string>; body?: any } = {}
): Promise<MockResponse> {
  const req = new Request(`http://worker.local${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await app.fetch(req, MOCK_WORKER_ENV);
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, body: parsed };
}

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

function buildTestRuntimes(scenario: {
  getUserByToken: (token: string) => Promise<{ user: any; error: any }>;
  getProfileById: (userId: string) => Promise<{ profile: any; error: any }>;
  updateNonPrivilegedProfileFields?: (userId: string, fields: Record<string, any>) => Promise<void>;
  authClient?: {
    signUp?: (params: any) => Promise<{ data: any; error: any }>;
    verifyOtp?: (params: any) => Promise<{ data: any; error: any }>;
    signInWithPassword?: (params: any) => Promise<{ data: any; error: any }>;
    refreshSession?: (params: any) => Promise<{ data: any; error: any }>;
  };
}) {
  const mockAuthClient = {
    auth: {
      signUp:
        scenario.authClient?.signUp ||
        (async () => ({ data: null, error: { message: 'Not stubbed' } })),
      verifyOtp:
        scenario.authClient?.verifyOtp ||
        (async () => ({ data: null, error: { message: 'Not stubbed' } })),
      signInWithPassword:
        scenario.authClient?.signInWithPassword ||
        (async () => ({ data: null, error: { message: 'Invalid login credentials' } })),
      refreshSession:
        scenario.authClient?.refreshSession ||
        (async () => ({ data: null, error: { message: 'Invalid refresh token' } })),
    },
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
    getExpectedProjectRef: () => EXPECTED_DEV_REF,
    getUserByToken: scenario.getUserByToken,
    getProfileById: scenario.getProfileById,
    checkSessionSecurity: mockCheckSessionSecurity,
    nowSeconds: () => FIXED_NOW,
  });
  expressApp.use(
    '/api/auth',
    createAuthRouter({
      getExpectedProjectRef: () => EXPECTED_DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken: scenario.getUserByToken,
      getProfileById: scenario.getProfileById,
      checkSessionSecurity: mockCheckSessionSecurity,
      updateNonPrivilegedProfileFields:
        scenario.updateNonPrivilegedProfileFields || (async () => {}),
      nowSeconds: () => FIXED_NOW,
    })
  );
  expressApp.get('/api/protected-user', expressMw.requireAuth, (req, res) => {
    res.json({ ok: true, user: req.user });
  });
  expressApp.post('/api/protected-admin', expressMw.requireAuth, expressMw.requireAdmin, (req, res) => {
    res.json({ ok: true, user: req.user });
  });

  // Cloudflare Worker (Hono) app
  const workerApp = new Hono<HonoBindings>();
  const workerMw = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => EXPECTED_DEV_REF,
    getUserByToken: (_env, token) => scenario.getUserByToken(token),
    getProfileById: (_env, userId) => scenario.getProfileById(userId),
    checkSessionSecurity: async () => mockCheckSessionSecurity(),
    nowSeconds: () => FIXED_NOW,
  });
  workerApp.route(
    '/api/auth',
    createWorkerAuthRoutes({
      getExpectedProjectRef: () => EXPECTED_DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken: (_env, token) => scenario.getUserByToken(token),
      getProfileById: (_env, userId) => scenario.getProfileById(userId),
      checkSessionSecurity: async () => mockCheckSessionSecurity(),
      updateNonPrivilegedProfileFields: async (_env, userId, fields) => {
        if (scenario.updateNonPrivilegedProfileFields) {
          await scenario.updateNonPrivilegedProfileFields(userId, fields);
        }
      },
      nowSeconds: () => FIXED_NOW,
    })
  );
  workerApp.get('/api/protected-user', workerMw.requireAuth, (c) => {
    return c.json({ ok: true, user: c.get('user') });
  });
  workerApp.post('/api/protected-admin', workerMw.requireAuth, workerMw.requireAdmin, (c) => {
    return c.json({ ok: true, user: c.get('user') });
  });

  return { expressApp, workerApp };
}

const tests: TestCase[] = [
  {
    name: '1. Rejects missing Authorization header with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('Should not be called without token');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      for (const path of ['/api/protected-user', '/api/auth/me']) {
        const exp = await runExpressRequest(expressApp, 'GET', path);
        const wrk = await runWorkerRequest(workerApp, 'GET', path);
        assert.equal(exp.status, 401);
        assert.equal(wrk.status, 401);
        assert.equal(exp.body.code, 'AUTH_TOKEN_MISSING');
        assert.equal(wrk.body.code, 'AUTH_TOKEN_MISSING');
      }
    },
  },
  {
    name: '2. Rejects malformed and unsigned (alg:none) JWT tokens with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('Malformed/unsigned JWT must fail before Supabase call');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      for (const badToken of ['not-a-jwt', 'a.b', UNSIGNED_ALG_NONE_TOKEN]) {
        const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${badToken}` },
        });
        const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${badToken}` },
        });
        assert.equal(exp.status, 401);
        assert.equal(wrk.status, 401);
        assert.equal(exp.body.code, 'AUTH_TOKEN_MALFORMED');
        assert.equal(wrk.body.code, 'AUTH_TOKEN_MALFORMED');
      }
    },
  },
  {
    name: '3. Rejects legacy fallback_admin_ tokens on middleware, /me, and /refresh with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('Legacy bypass token must never reach Supabase');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      const forgedToken = 'fallback_admin_c3ludGhldGljOjE3MDAwMDAwMDA=';

      for (const path of ['/api/protected-user', '/api/auth/me']) {
        const exp = await runExpressRequest(expressApp, 'GET', path, {
          headers: { Authorization: `Bearer ${forgedToken}` },
        });
        const wrk = await runWorkerRequest(workerApp, 'GET', path, {
          headers: { Authorization: `Bearer ${forgedToken}` },
        });
        assert.equal(exp.status, 401);
        assert.equal(wrk.status, 401);
        assert.equal(exp.body.code, 'AUTH_BYPASS_TOKEN_REJECTED');
        assert.equal(wrk.body.code, 'AUTH_BYPASS_TOKEN_REJECTED');
      }

      const expAdmin = await runExpressRequest(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${forgedToken}` },
      });
      const wrkAdmin = await runWorkerRequest(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${forgedToken}` },
      });
      assert.equal(expAdmin.status, 401);
      assert.equal(wrkAdmin.status, 401);

      const expRef = await runExpressRequest(expressApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: forgedToken },
      });
      const wrkRef = await runWorkerRequest(workerApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: forgedToken },
      });
      assert.equal(expRef.status, 401);
      assert.equal(wrkRef.status, 401);
      assert.equal(expRef.body.code, 'AUTH_BYPASS_TOKEN_REJECTED');
      assert.equal(wrkRef.body.code, 'AUTH_BYPASS_TOKEN_REJECTED');
    },
  },
  {
    name: '4. Rejects foreign-project (Production ref) JWT in DEV with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('Foreign-project JWT must be blocked before verification');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${FOREIGN_PROJECT_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${FOREIGN_PROJECT_TOKEN}` },
      });
      assert.equal(exp.status, 401);
      assert.equal(wrk.status, 401);
      assert.equal(exp.body.code, 'AUTH_FOREIGN_PROJECT_TOKEN');
      assert.equal(wrk.body.code, 'AUTH_FOREIGN_PROJECT_TOKEN');
    },
  },
  {
    name: '5. Rejects expired JWT with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('Expired JWT should fail fast');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/auth/me', {
        headers: { Authorization: `Bearer ${EXPIRED_DEV_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/auth/me', {
        headers: { Authorization: `Bearer ${EXPIRED_DEV_TOKEN}` },
      });
      assert.equal(exp.status, 401);
      assert.equal(wrk.status, 401);
      assert.equal(exp.body.code, 'AUTH_TOKEN_EXPIRED');
      assert.equal(wrk.body.code, 'AUTH_TOKEN_EXPIRED');
    },
  },
  {
    name: '6. Rejects locally valid-looking JWT when Supabase getUser rejects signature/revocation (401)',
    run: async () => {
      let supabaseVerifyCalled = 0;
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          supabaseVerifyCalled++;
          return { user: null, error: { message: 'invalid JWT: signature is invalid', status: 401 } };
        },
        getProfileById: async () => ({
          profile: { id: 'admin-synthetic-001', role: 'admin' },
          error: null,
        }),
      });

      const exp = await runExpressRequest(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      assert.equal(supabaseVerifyCalled, 2);
      assert.equal(exp.status, 401);
      assert.equal(wrk.status, 401);
      assert.equal(exp.body.code, 'AUTH_TOKEN_INVALID');
      assert.equal(wrk.body.code, 'AUTH_TOKEN_INVALID');
    },
  },
  {
    name: '7. Fails closed with 503 when Supabase Auth verification service is unreachable',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => {
          throw new Error('fetch failed: ECONNREFUSED');
        },
        getProfileById: async () => ({ profile: null, error: null }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      assert.equal(exp.status, 503);
      assert.equal(wrk.status, 503);
      assert.equal(exp.body.code, 'AUTH_SERVICE_UNAVAILABLE');
      assert.equal(wrk.body.code, 'AUTH_SERVICE_UNAVAILABLE');
    },
  },
  {
    name: '8. Login fails closed with 503 during network outage (NO passwordless emergency admin fallback)',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({ user: null, error: null }),
        getProfileById: async () => ({ profile: null, error: null }),
        authClient: {
          signInWithPassword: async () => ({
            data: null,
            error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 },
          }),
        },
      });

      for (const testEmail of ['admin@example.test', 'sovansaro@example.test']) {
        const exp = await runExpressRequest(expressApp, 'POST', '/api/auth/login', {
          body: { email: testEmail, password: 'synthetic-password-123' },
        });
        const wrk = await runWorkerRequest(workerApp, 'POST', '/api/auth/login', {
          body: { email: testEmail, password: 'synthetic-password-123' },
        });
        assert.equal(exp.status, 503);
        assert.equal(wrk.status, 503);
        assert.equal(exp.body.access_token, undefined);
        assert.equal(wrk.body.access_token, undefined);
        assert.equal(exp.body.code, 'AUTH_SERVICE_UNAVAILABLE');
        assert.equal(wrk.body.code, 'AUTH_SERVICE_UNAVAILABLE');
      }
    },
  },
  {
    name: '9. Login rejects invalid credentials with 401 in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({ user: null, error: null }),
        getProfileById: async () => ({ profile: null, error: null }),
        authClient: {
          signInWithPassword: async () => ({
            data: { user: null, session: null },
            error: { message: 'Invalid login credentials', status: 400 },
          }),
        },
      });

      const exp = await runExpressRequest(expressApp, 'POST', '/api/auth/login', {
        body: { email: 'user@example.test', password: 'wrong-password' },
      });
      const wrk = await runWorkerRequest(workerApp, 'POST', '/api/auth/login', {
        body: { email: 'user@example.test', password: 'wrong-password' },
      });
      assert.equal(exp.status, 401);
      assert.equal(wrk.status, 401);
      assert.equal(exp.body.code, 'AUTH_INVALID_CREDENTIALS');
      assert.equal(wrk.body.code, 'AUTH_INVALID_CREDENTIALS');
    },
  },
  {
    name: '10. Fails closed with 503 when public.profiles DB lookup fails during auth',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-synthetic-001',
            email: 'admin@example.test',
            user_metadata: { role: 'admin' },
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: null,
          error: { code: '08006', message: 'connection failure' },
        }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      assert.equal(exp.status, 503);
      assert.equal(wrk.status, 503);
      assert.equal(exp.body.code, 'PROFILE_LOOKUP_FAILED');
      assert.equal(wrk.body.code, 'PROFILE_LOOKUP_FAILED');
    },
  },
  {
    name: '11. Fails closed with 403 when public.profiles row is missing (PGRST116 / null)',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'user-synthetic-001',
            email: 'user@example.test',
            user_metadata: { role: 'admin' },
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: null,
          error: { code: 'PGRST116', message: 'No rows found' },
        }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      assert.equal(exp.status, 403);
      assert.equal(wrk.status, 403);
      assert.equal(exp.body.code, 'PROFILE_NOT_FOUND');
      assert.equal(wrk.body.code, 'PROFILE_NOT_FOUND');
    },
  },
  {
    name: '12. Fails closed with 403 when public.profiles.role is invalid/unsupported',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({
          user: { id: 'user-synthetic-001', email: 'user@example.test' },
          error: null,
        }),
        getProfileById: async () => ({
          profile: { id: 'user-synthetic-001', email: 'user@example.test', role: 'superadmin' },
          error: null,
        }),
      });

      const exp = await runExpressRequest(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      const wrk = await runWorkerRequest(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      assert.equal(exp.status, 403);
      assert.equal(wrk.status, 403);
      assert.equal(exp.body.code, 'INVALID_PROFILE_ROLE');
      assert.equal(wrk.body.code, 'INVALID_PROFILE_ROLE');
    },
  },
  {
    name: '13. Ignores forged user_metadata.role="admin" and admin email; uses public.profiles.role="user" -> 403 on admin route',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'user-synthetic-001',
            email: 'admin-impersonator@example.test',
            user_metadata: { role: 'admin' },
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: {
            id: 'user-synthetic-001',
            email: 'admin-impersonator@example.test',
            role: 'user',
            full_name: 'Normal User',
          },
          error: null,
        }),
      });

      // Normal authenticated endpoint succeeds with role='user'
      const expMe = await runExpressRequest(expressApp, 'GET', '/api/auth/me', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      const wrkMe = await runWorkerRequest(workerApp, 'GET', '/api/auth/me', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      assert.equal(expMe.status, 200);
      assert.equal(wrkMe.status, 200);
      assert.equal(expMe.body.role, 'user');
      assert.equal(wrkMe.body.role, 'user');

      // Admin endpoint returns 403 Forbidden
      const expAdmin = await runExpressRequest(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      const wrkAdmin = await runWorkerRequest(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_USER_TOKEN}` },
      });
      assert.equal(expAdmin.status, 403);
      assert.equal(wrkAdmin.status, 403);
      assert.equal(expAdmin.body.code, 'FORBIDDEN_ADMIN_REQUIRED');
      assert.equal(wrkAdmin.body.code, 'FORBIDDEN_ADMIN_REQUIRED');
    },
  },
  {
    name: '14. Allows verified public.profiles.role="admin" on admin-only routes in Express & Worker',
    run: async () => {
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-synthetic-001',
            email: 'verified-admin@example.test',
            user_metadata: { role: 'user' }, // intentionally mismatched metadata; profiles.role wins
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: {
            id: 'admin-synthetic-001',
            email: 'verified-admin@example.test',
            role: 'admin',
            full_name: 'Verified Admin',
          },
          error: null,
        }),
      });

      const expAdmin = await runExpressRequest(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      const wrkAdmin = await runWorkerRequest(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${VALID_DEV_ADMIN_TOKEN}` },
      });
      assert.equal(expAdmin.status, 200);
      assert.equal(wrkAdmin.status, 200);
      assert.equal(expAdmin.body.user.role, 'admin');
      assert.equal(wrkAdmin.body.user.role, 'admin');
    },
  },
  {
    name: '15. Blocks self-role escalation and protected field mutation in PUT /api/profiles/me payload sanitizer',
    run: () => {
      for (const malicious of [
        { full_name: 'Test', role: 'admin' },
        { is_admin: true },
        { id: 'another-user-id' },
        { email_confirm: true },
        { app_metadata: { role: 'admin' } },
      ]) {
        const res = sanitizeSelfProfileUpdatePayload(malicious);
        assert.equal(res.ok, false);
        if (isAuthFailure(res)) {
          assert.equal(res.status, 403);
          assert.equal(res.code, 'ROLE_MODIFICATION_FORBIDDEN');
        }
      }

      const safe = sanitizeSelfProfileUpdatePayload({
        full_name: 'Sok Dara',
        phone_number: '012000000',
        unknown_extra_field: 'ignored',
      });
      assert.equal(safe.ok, true);
      if (!isAuthFailure(safe)) {
        assert.equal(safe.updates.full_name, 'Sok Dara');
        assert.equal(safe.updates.phone_number, '012000000');
        assert.equal('unknown_extra_field' in safe.updates, false);
        assert.equal('role' in safe.updates, false);
      }
    },
  },
  {
    name: '16. Signup never auto-confirms unverified emails, defaults to role="user", prevents enumeration, and never mutates duplicate profiles',
    run: async () => {
      let signUpArgs: any = null;
      const profileUpdateCalls: Array<{ userId: string; fields: Record<string, any> }> = [];
      const { expressApp, workerApp } = buildTestRuntimes({
        getUserByToken: async () => ({ user: null, error: null }),
        getProfileById: async () => ({ profile: null, error: null }),
        updateNonPrivilegedProfileFields: async (userId, fields) => {
          profileUpdateCalls.push({ userId, fields });
        },
        authClient: {
          signUp: async (params: any) => {
            signUpArgs = params;
            if (params.email === 'duplicate@example.test') {
              return {
                data: { user: { id: 'dup-id', email: params.email, identities: [] }, session: null },
                error: null,
              };
            }
            return {
              data: {
                user: { id: 'new-user-001', email: params.email, identities: [{ id: 'id-1' }] },
                session: null,
              },
              error: null,
            };
          },
        },
      });

      const expNew = await runExpressRequest(expressApp, 'POST', '/api/auth/signup', {
        body: {
          email: 'newuser@example.test',
          password: 'synthetic-password-123',
          full_name: 'New Member',
          role: 'admin', // attacker attempt in signup body must be ignored
        },
      });
      assert.equal(expNew.status, 201);
      assert.equal(expNew.body.requires_email_verification, true);
      assert.equal(expNew.body.user.role, 'user');
      assert.equal(expNew.body.user.id, undefined, 'Signup must not leak internal user ID');
      assert.equal(expNew.body.access_token, undefined);
      assert.equal(signUpArgs?.email_confirm, undefined);
      assert.equal(signUpArgs?.options?.data?.role, undefined);

      const wrkNew = await runWorkerRequest(workerApp, 'POST', '/api/auth/signup', {
        body: {
          email: 'newuser@example.test',
          password: 'synthetic-password-123',
          full_name: 'New Member',
          role: 'admin',
        },
      });
      assert.equal(wrkNew.status, 201);
      assert.equal(wrkNew.body.requires_email_verification, true);
      assert.equal(wrkNew.body.user.role, 'user');
      assert.equal(wrkNew.body.user.id, undefined);
      assert.equal(profileUpdateCalls.length, 2, 'New signups backfill non-privileged profile fields');

      const callsBeforeDuplicate = profileUpdateCalls.length;
      const expDup = await runExpressRequest(expressApp, 'POST', '/api/auth/signup', {
        body: {
          email: 'duplicate@example.test',
          password: 'synthetic-password-123',
          full_name: 'Duplicate User',
        },
      });
      const wrkDup = await runWorkerRequest(workerApp, 'POST', '/api/auth/signup', {
        body: {
          email: 'duplicate@example.test',
          password: 'synthetic-password-123',
          full_name: 'Duplicate User',
        },
      });
      // Phase 03.2.4D.2.5 anti-enumeration: identical non-enumerating 201 response, zero access token, zero profile mutation
      assert.equal(expDup.status, 201);
      assert.equal(wrkDup.status, 201);
      assert.equal(expDup.body.requires_email_verification, true);
      assert.equal(wrkDup.body.requires_email_verification, true);
      assert.equal(expDup.body.user.id, undefined);
      assert.equal(wrkDup.body.user.id, undefined);
      assert.equal(expDup.body.access_token, undefined);
      assert.equal(wrkDup.body.access_token, undefined);
      assert.equal(expDup.body.message, expNew.body.message);
      assert.equal(wrkDup.body.message, wrkNew.body.message);
      assert.equal(
        profileUpdateCalls.length,
        callsBeforeDuplicate,
        'Duplicate signup must never mutate existing user profile'
      );
    },
  },
  {
    name: '17. Role allowlist & admin authorization guard reject unexpected roles',
    run: () => {
      assert.deepEqual([...ALLOWED_APP_ROLES], ['user', 'admin']);
      assert.equal(isValidAppRole('user'), true);
      assert.equal(isValidAppRole('admin'), true);
      assert.equal(isValidAppRole('owner'), false);
      assert.equal(isValidAppRole(''), false);
      assert.equal(isValidAppRole(null), false);

      assert.equal(
        authorizeAdminUser({
          role: 'admin',
          auth_methods: ['password'],
          admin_session_verified: true,
        }).ok,
        true
      );
      const unverifiedAdminRes = authorizeAdminUser({ role: 'admin' });
      assert.equal(unverifiedAdminRes.ok, false);
      if (isAuthFailure(unverifiedAdminRes)) {
        assert.equal(unverifiedAdminRes.status, 403);
        assert.equal(unverifiedAdminRes.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      }
      const userRes = authorizeAdminUser({ role: 'user' });
      assert.equal(userRes.ok, false);
      if (isAuthFailure(userRes)) assert.equal(userRes.status, 403);
    },
  },
  {
    name: '18. Logout cleanup removes access_token, refresh_token, cached_user_profile while preserving unrelated offline data; expired tokens fail pre-check',
    run: () => {
      const store = new Map<string, string>([
        ['access_token', VALID_DEV_ADMIN_TOKEN],
        ['refresh_token', 'synthetic-refresh-token'],
        ['cached_user_profile', JSON.stringify({ id: 'admin-synthetic-001', role: 'admin' })],
        ['cached_seil_periods', JSON.stringify([{ id: 'seil-1' }])],
        ['cached_financial_records', JSON.stringify([{ id: 'fin-1' }])],
        ['saved_login_identifier', 'member@example.test'],
        ['has_seen_welcome_v1', 'true'],
      ]);
      const fakeStorage = {
        removeItem: (key: string) => {
          store.delete(key);
        },
      };

      const removed = clearAuthStorageKeys(fakeStorage);
      assert.deepEqual(removed.sort(), ['access_token', 'cached_user_profile', 'refresh_token']);
      assert.equal(store.has('access_token'), false);
      assert.equal(store.has('refresh_token'), false);
      assert.equal(store.has('cached_user_profile'), false);
      // Unrelated offline data & preferences remain intact
      assert.equal(store.has('cached_seil_periods'), true);
      assert.equal(store.has('cached_financial_records'), true);
      assert.equal(store.has('saved_login_identifier'), true);
      assert.equal(store.has('has_seen_welcome_v1'), true);

      // Auth endpoints must never be cached in IndexedDB api_cache, while public reads remain cacheable
      assert.equal(isAuthApiPath('/api/auth/me'), true);
      assert.equal(isAuthApiPath('/api/profiles/me'), true);
      assert.equal(isAuthApiPath('/api/seil-periods'), false);
      assert.equal(isAuthApiPath('/api/events'), false);

      // Expired / legacy tokens fail pre-validation so cached admin state can never persist
      assert.equal(preValidateSupabaseAccessToken(EXPIRED_DEV_TOKEN, EXPECTED_DEV_REF, FIXED_NOW).ok, false);
      assert.equal(
        preValidateSupabaseAccessToken('fallback_admin_abc', EXPECTED_DEV_REF, FIXED_NOW).ok,
        false
      );
      assert.equal(
        preValidateSupabaseAccessToken(VALID_DEV_ADMIN_TOKEN, EXPECTED_DEV_REF, FIXED_NOW).ok,
        true
      );
    },
  },
];

async function main() {
  let passed = 0;
  let failed = 0;

  console.log('=== WSD APP Authentication Security Verification Suite (Phase 03.2.4B.4) ===');
  for (const tc of tests) {
    try {
      await tc.run();
      passed++;
      console.log(`  [PASS] ${tc.name}`);
    } catch (err: any) {
      failed++;
      console.error(`  [FAIL] ${tc.name}`);
      console.error(`         ${err?.stack || err?.message || err}`);
    }
  }

  console.log(`\nSummary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Unexpected error running auth security tests:', err);
  process.exit(1);
});
