/**
 * WSD APP — Phase 03.2.4D.2.2 Automated Security Regression Suite
 * Admin OAuth & Privilege Protection (Express & Cloudflare Worker Parity)
 * -----------------------------------------------------------------------
 * Uses strictly isolated in-memory mocks and synthetic JWT fixtures ONLY.
 * Zero live account creation, zero live role changes, zero DB writes, zero Production access.
 *
 * Run with: npx tsx scripts/test-admin-oauth-protection.ts
 */

import assert from 'node:assert/strict';
import express from 'express';
import { Hono } from 'hono';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import {
  authorizeAdminUser,
  clearAuthStorageKeys,
  evaluateAdminSessionPolicy,
  isAuthFailure,
  isVerifiedAdminSession,
  parseVerifiedSupabaseAmr,
} from '../shared/authSecurity';
import {
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
} from '../shared/supabaseIsolation';
import {
  GOOGLE_OAUTH_CALLBACK_PATH,
  evaluateServerGoogleOAuthConfig,
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
} from '../shared/googleOAuth';
import {
  clearPkceVerifierStorage,
  completeGoogleOAuthCallback,
  resetGoogleOAuthRuntimeGuards,
} from '../src/lib/googleOAuth';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createAuthRouter } from '../server/auth/routes';
import { createWorkerAuthRoutes } from '../worker/routes/auth';
import { createFinancialRouter } from '../server/routers/financial';
import { createWorkerFinancialRoutes } from '../worker/routes/financial';
import { createEventsRouter } from '../server/routers/events';
import { createWorkerEventsRoutes } from '../worker/routes/events';

const EXPECTED_DEV_REF = DEV_SUPABASE_PROJECT_REF;
const FIXED_NOW = 1_800_000_000;
const VALID_DEV_ORIGIN =
  'https://ais-dev-4sfzvv7hyhpjkhw3pizckg-654766106751.asia-southeast1.run.app';
const VALID_PUBLISHABLE_KEY = 'sb_publishable_dev_synthetic_test_key_0123456789';
const MOCK_WORKER_ENV = {} as WorkerEnv;

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function makeSyntheticJwt(payload: Record<string, any>): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = toBase64Url(JSON.stringify(payload));
  return `${header}.${body}.synthetic_sig`;
}

function makeDevJwt(sub: string, extraClaims: Record<string, any> = {}): string {
  return makeSyntheticJwt({
    sub,
    iss: `${DEV_SUPABASE_URL}/auth/v1`,
    ref: EXPECTED_DEV_REF,
    aud: 'authenticated',
    role: 'authenticated',
    session_id: `sess-${sub}-default`,
    exp: FIXED_NOW + 3600,
    ...extraClaims,
  });
}

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

interface HttpResult {
  status: number;
  body: any;
}

async function runExpress(
  app: express.Express,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { headers?: Record<string, string>; body?: any } = {}
): Promise<HttpResult> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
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

async function runWorker(
  app: Hono<HonoBindings>,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { headers?: Record<string, string>; body?: any } = {}
): Promise<HttpResult> {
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

function createMockDbClient() {
  const tables: Record<string, any[]> = {
    seil_periods: [
      { id: 'seil-1', name: 'សីលទី១', date_range_text: 'ឧសភា ២០២៦', previous_balance: 10000, created_at: '2026-05-01T00:00:00Z' },
    ],
    financial_records: [
      {
        id: 'fin-pub-1',
        seil_id: 'seil-1',
        type: 'income',
        description: 'Public Donor',
        amount: 100000,
        record_date: '2026-05-10',
        note: 'Public',
        is_high_level: true,
        notify_public: true,
        created_at: '2026-05-10T00:00:00Z',
      },
      {
        id: 'fin-priv-1',
        seil_id: 'seil-1',
        type: 'income',
        description: 'Private Confidential Record',
        amount: 999999,
        record_date: '2026-05-11',
        note: 'Secret',
        is_high_level: true,
        notify_public: false,
        created_at: '2026-05-11T00:00:00Z',
      },
    ],
    monastery_events: [
      {
        id: 'evt-1',
        title: 'ពិធីបុណ្យ',
        event_type: 'ceremony',
        host_name: 'វត្តស្នាយដួច',
        location: 'សាលាឆាន់',
        event_date: '2026-06-01',
        event_time: '08:00',
        monks_count: 5,
        description: 'Public desc',
        phone: '012-999-888-PRIVATE',
        is_completed: false,
        created_at: '2026-05-01T00:00:00Z',
        updated_at: '2026-05-01T00:00:00Z',
      },
    ],
  };

  return {
    from(table: string) {
      let rows = [...(tables[table] || [])];
      const builder: any = {
        select() {
          return builder;
        },
        range(from:number,to:number) {
          return {data:rows.slice(from,to+1),count:rows.length,error:null};
        },
        order() {
          return builder;
        },
        eq(col: string, val: any) {
          rows = rows.filter((r) => r[col] === val);
          return builder;
        },
        then(resolve: any) {
          resolve({ data: rows, error: null });
        },
      };
      return builder;
    },
  };
}

function buildParityRuntimes(scenario: {
  getUserByToken: (token: string) => Promise<{ user: any; error: any }>;
  getProfileById: (userId: string) => Promise<{ profile: any; error: any }>;
  authClient?: {
    signUp?: (params: any) => Promise<{ data: any; error: any }>;
    verifyOtp?: (params: any) => Promise<{ data: any; error: any }>;
    signInWithPassword?: (params: any) => Promise<{ data: any; error: any }>;
    refreshSession?: (params: any) => Promise<{ data: any; error: any }>;
  };
  onBackfill?: (userId: string, fields: any) => void;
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

  const oauthCfg = evaluateServerGoogleOAuthConfig('true', {
    isolationOk: true,
    environment: 'dev',
    supabaseProjectRef: EXPECTED_DEV_REF,
  });
  const mockDb = createMockDbClient();

  const mockCheckSessionSecurity = async () => ({
    state: {
      has_pin: false,
      is_session_revoked: false,
      session_valid_after: null,
      admin_fresh_auth_after: null,
    },
    error: null,
  });

  // Express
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
      updateNonPrivilegedProfileFields: async (userId, fields) => {
        scenario.onBackfill?.(userId, fields);
      },
      getGoogleOAuthConfig: () => oauthCfg,
      nowSeconds: () => FIXED_NOW,
    })
  );
  expressApp.use(
    '/api',
    createFinancialRouter({
      getAdminClient: () => mockDb,
      getDirectClient: () => mockDb,
      requireAuth: expressMw.requireAuth,
      requireAdmin: expressMw.requireAdmin,
      resolveOptionalAuth: expressMw.resolveOptionalAuth,
    })
  );
  expressApp.use(
    '/api/events',
    createEventsRouter({
      getAdminClient: () => mockDb,
      getDirectClient: () => mockDb,
      requireAuth: expressMw.requireAuth,
      requireAdmin: expressMw.requireAdmin,
      resolveOptionalAuth: expressMw.resolveOptionalAuth,
    })
  );
  expressApp.get('/api/protected-user', expressMw.requireAuth, (req, res) => {
    res.json({ ok: true, user: req.user });
  });
  expressApp.post('/api/protected-admin', expressMw.requireAuth, expressMw.requireAdmin, (req, res) => {
    res.json({ ok: true, user: req.user });
  });

  // Cloudflare Worker (Hono)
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
        scenario.onBackfill?.(userId, fields);
      },
      getGoogleOAuthConfig: () => oauthCfg,
      nowSeconds: () => FIXED_NOW,
    })
  );
  workerApp.route(
    '/api',
    createWorkerFinancialRoutes({
      getAdminClient: () => mockDb,
      getDirectClient: () => mockDb,
      requireAuth: workerMw.requireAuth,
      requireAdmin: workerMw.requireAdmin,
      resolveOptionalAuth: workerMw.resolveOptionalAuth,
    })
  );
  workerApp.route(
    '/api/events',
    createWorkerEventsRoutes({
      getAdminClient: () => mockDb,
      getDirectClient: () => mockDb,
      requireAuth: workerMw.requireAuth,
      requireAdmin: workerMw.requireAdmin,
      resolveOptionalAuth: workerMw.resolveOptionalAuth,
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

interface TestCase {
  name: string;
  run: () => Promise<void> | void;
}

const tests: TestCase[] = [
  {
    name: '1. Standard user Google Login succeeds on /api/auth/oauth/verify, /api/auth/me, and protected user routes with Express/Worker parity',
    run: async () => {
      const userOAuthJwt = makeDevJwt('std-user-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 10 }],
        is_anonymous: false,
      });
      const backfills: any[] = [];
      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async (token) =>
          token === userOAuthJwt
            ? {
                user: {
                  id: 'std-user-1',
                  email: 'devotee@example.test',
                  is_anonymous: false,
                  app_metadata: { provider: 'google', providers: ['google'] },
                  identities: [{ provider: 'google' }],
                  user_metadata: { full_name: 'សុខ ដារ៉ា', role: 'admin' },
                },
                error: null,
              }
            : { user: null, error: { message: 'Invalid token' } },
        getProfileById: async () => ({
          profile: {
            id: 'std-user-1',
            email: 'devotee@example.test',
            role: 'user',
            full_name: null,
            avatar_url: null,
          },
          error: null,
        }),
        onBackfill: (userId, fields) => backfills.push({ userId, fields }),
      });

      const expOAuth = await runExpress(expressApp, 'POST', '/api/auth/oauth/verify', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      const wrkOAuth = await runWorker(workerApp, 'POST', '/api/auth/oauth/verify', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      assert.equal(expOAuth.status, 200);
      assert.equal(wrkOAuth.status, 200);
      assert.equal(expOAuth.body.user.role, 'user');
      assert.equal(wrkOAuth.body.user.role, 'user');
      assert.equal(backfills.length, 2);

      const expUser = await runExpress(expressApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      const wrkUser = await runWorker(workerApp, 'GET', '/api/protected-user', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      assert.equal(expUser.status, 200);
      assert.equal(wrkUser.status, 200);
      assert.equal(expUser.body.user.role, 'user');
      assert.equal(expUser.body.user.admin_session_verified, false);
      assert.equal(wrkUser.body.user.admin_session_verified, false);

      // Standard user still rejected on admin routes with FORBIDDEN_ADMIN_REQUIRED
      const expAdmin = await runExpress(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      const wrkAdmin = await runWorker(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${userOAuthJwt}` },
      });
      assert.equal(expAdmin.status, 403);
      assert.equal(wrkAdmin.status, 403);
      assert.equal(expAdmin.body.code, 'FORBIDDEN_ADMIN_REQUIRED');
      assert.equal(wrkAdmin.body.code, 'FORBIDDEN_ADMIN_REQUIRED');
    },
  },
  {
    name: '2. Valid password-authenticated administrator (pure password and password+TOTP MFA) succeeds across login, refresh, admin routes, and privileged financial/event reads',
    run: async () => {
      const adminPasswordJwt = makeDevJwt('admin-1', {
        amr: [{ method: 'password', timestamp: FIXED_NOW - 30 }],
        is_anonymous: false,
      });
      const adminPasswordMfaJwt = makeDevJwt('admin-1', {
        amr: [
          { method: 'password', timestamp: FIXED_NOW - 60 },
          { method: 'mfa/totp', timestamp: FIXED_NOW - 10 },
        ],
        is_anonymous: false,
      });
      const adminAuthUser = {
        id: 'admin-1',
        email: 'admin@wsd.local',
        is_anonymous: false,
        app_metadata: { provider: 'email', providers: ['email', 'google'] },
        identities: [{ provider: 'email' }, { provider: 'google' }],
        user_metadata: { role: 'user' },
      };

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async (token) =>
          token === adminPasswordJwt || token === adminPasswordMfaJwt
            ? { user: adminAuthUser, error: null }
            : { user: null, error: { message: 'Invalid token' } },
        getProfileById: async () => ({
          profile: {
            id: 'admin-1',
            email: 'admin@wsd.local',
            role: 'admin',
            full_name: 'Verified Admin',
          },
          error: null,
        }),
        authClient: {
          signInWithPassword: async () => ({
            data: {
              session: { access_token: adminPasswordJwt, refresh_token: 'valid-pwd-refresh' },
              user: adminAuthUser,
            },
            error: null,
          }),
          refreshSession: async () => ({
            data: {
              session: { access_token: adminPasswordJwt, refresh_token: 'valid-pwd-refresh-2' },
              user: adminAuthUser,
            },
            error: null,
          }),
        },
      });

      // Login
      const expLogin = await runExpress(expressApp, 'POST', '/api/auth/login', {
        body: { email: 'admin@wsd.local', password: 'synthetic-password-1234' },
      });
      const wrkLogin = await runWorker(workerApp, 'POST', '/api/auth/login', {
        body: { email: 'admin@wsd.local', password: 'synthetic-password-1234' },
      });
      assert.equal(expLogin.status, 200);
      assert.equal(wrkLogin.status, 200);
      assert.equal(expLogin.body.user.role, 'admin');
      assert.equal(wrkLogin.body.user.role, 'admin');

      // Refresh
      const expRefresh = await runExpress(expressApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'valid-pwd-refresh' },
      });
      const wrkRefresh = await runWorker(workerApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'valid-pwd-refresh' },
      });
      assert.equal(expRefresh.status, 200);
      assert.equal(wrkRefresh.status, 200);

      // Admin route & privileged optional-auth financial/event endpoints (both pure password & password+MFA)
      for (const token of [adminPasswordJwt, adminPasswordMfaJwt]) {
        const expAdmin = await runExpress(expressApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrkAdmin = await runWorker(workerApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(expAdmin.status, 200);
        assert.equal(wrkAdmin.status, 200);
        assert.equal(expAdmin.body.user.admin_session_verified, true);
        assert.equal(wrkAdmin.body.user.admin_session_verified, true);

        const expFin = await runExpress(expressApp, 'GET', '/api/financial-records?scope=all', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrkFin = await runWorker(workerApp, 'GET', '/api/financial-records?scope=all', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(expFin.status, 200);
        assert.equal(wrkFin.status, 200);
        assert.equal(expFin.body.length, 2);
        assert.equal(wrkFin.body.length, 2);

        const expEvt = await runExpress(expressApp, 'GET', '/api/events', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrkEvt = await runWorker(workerApp, 'GET', '/api/events', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(expEvt.status, 200);
        assert.equal(wrkEvt.status, 200);
        assert.equal(expEvt.body[0].phone, '012-999-888-PRIVATE');
        assert.equal(wrkEvt.body[0].phone, '012-999-888-PRIVATE');
      }
    },
  },
  {
    name: '3. Administrator OAuth session is rejected with 403 ADMIN_OAUTH_FORBIDDEN across OAuth verify, /me, protected routes, and optional-auth financial/event routes',
    run: async () => {
      const adminOAuthJwt = makeDevJwt('admin-linked-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 10 }],
        is_anonymous: false,
      });
      let backfillCount = 0;

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-linked-1',
            email: 'linked-admin@example.test',
            is_anonymous: false,
            app_metadata: { provider: 'email', providers: ['email', 'google'] },
            identities: [{ provider: 'email' }, { provider: 'google' }],
            user_metadata: { full_name: 'Google Name' },
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: {
            id: 'admin-linked-1',
            email: 'linked-admin@example.test',
            role: 'admin',
            full_name: null,
          },
          error: null,
        }),
        onBackfill: () => {
          backfillCount += 1;
        },
      });

      const endpoints: Array<{ method: 'GET' | 'POST'; path: string }> = [
        { method: 'POST', path: '/api/auth/oauth/verify' },
        { method: 'GET', path: '/api/auth/me' },
        { method: 'GET', path: '/api/protected-user' },
        { method: 'POST', path: '/api/protected-admin' },
        { method: 'GET', path: '/api/financial-records' },
        { method: 'GET', path: '/api/financial-records?scope=all' },
        { method: 'GET', path: '/api/financial-summary' },
        { method: 'GET', path: '/api/events' },
      ];

      for (const ep of endpoints) {
        const exp = await runExpress(expressApp, ep.method, ep.path, {
          headers: { Authorization: `Bearer ${adminOAuthJwt}` },
        });
        const wrk = await runWorker(workerApp, ep.method, ep.path, {
          headers: { Authorization: `Bearer ${adminOAuthJwt}` },
        });
        assert.equal(exp.status, 403, `Express ${ep.method} ${ep.path} must return 403`);
        assert.equal(wrk.status, 403, `Worker ${ep.method} ${ep.path} must return 403`);
        assert.equal(exp.body.code, 'ADMIN_OAUTH_FORBIDDEN');
        assert.equal(wrk.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      }

      // Admin profile must never be backfilled by OAuth verify
      assert.equal(backfillCount, 0);
    },
  },
  {
    name: '4. Administrator OTP-only, magiclink, recovery, invite, and anonymous sessions are rejected with 403 ADMIN_AUTH_METHOD_FORBIDDEN',
    run: async () => {
      const otpJwt = makeDevJwt('admin-1', { amr: [{ method: 'otp', timestamp: FIXED_NOW - 5 }] });
      const magicLinkJwt = makeDevJwt('admin-1', { amr: [{ method: 'magiclink', timestamp: FIXED_NOW - 5 }] });
      const recoveryJwt = makeDevJwt('admin-1', { amr: [{ method: 'recovery', timestamp: FIXED_NOW - 5 }] });
      const inviteJwt = makeDevJwt('admin-1', { amr: [{ method: 'invite', timestamp: FIXED_NOW - 5 }] });
      const anonAmrJwt = makeDevJwt('admin-1', { amr: [{ method: 'anonymous', timestamp: FIXED_NOW - 5 }] });
      const anonFlagJwt = makeDevJwt('admin-1', {
        amr: [{ method: 'password', timestamp: FIXED_NOW - 5 }],
        is_anonymous: true,
      });

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-1',
            email: 'admin@wsd.local',
            is_anonymous: false,
            app_metadata: { provider: 'email', providers: ['email'] },
            identities: [{ provider: 'email' }],
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: { id: 'admin-1', email: 'admin@wsd.local', role: 'admin', full_name: 'Admin' },
          error: null,
        }),
        authClient: {
          verifyOtp: async () => ({
            data: {
              session: { access_token: otpJwt, refresh_token: 'otp-ref' },
              user: { id: 'admin-1', email: 'admin@wsd.local' },
            },
            error: null,
          }),
        },
      });

      // POST /api/auth/verify-otp rejects admin OTP login without returning tokens
      const expOtpLogin = await runExpress(expressApp, 'POST', '/api/auth/verify-otp', {
        body: { email: 'admin@wsd.local', otp: '123456' },
      });
      const wrkOtpLogin = await runWorker(workerApp, 'POST', '/api/auth/verify-otp', {
        body: { email: 'admin@wsd.local', otp: '123456' },
      });
      assert.equal(expOtpLogin.status, 403);
      assert.equal(wrkOtpLogin.status, 403);
      assert.equal(expOtpLogin.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      assert.equal(wrkOtpLogin.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      assert.equal(expOtpLogin.body.access_token, undefined);
      assert.equal(wrkOtpLogin.body.access_token, undefined);

      // Direct protected routes reject all non-password admin methods
      for (const badToken of [otpJwt, magicLinkJwt, recoveryJwt, inviteJwt, anonAmrJwt, anonFlagJwt]) {
        const exp = await runExpress(expressApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${badToken}` },
        });
        const wrk = await runWorker(workerApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${badToken}` },
        });
        assert.equal(exp.status, 403);
        assert.equal(wrk.status, 403);
        assert.equal(exp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
        assert.equal(wrk.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      }
    },
  },
  {
    name: '5. Missing, empty, malformed, or ambiguous AMR claims are rejected fail-closed with 403 ADMIN_AUTH_METHOD_FORBIDDEN',
    run: async () => {
      const ambiguousTokens = [
        makeDevJwt('admin-1', {}), // missing amr
        makeDevJwt('admin-1', { amr: null }),
        makeDevJwt('admin-1', { amr: [] }),
        makeDevJwt('admin-1', { amr: 'password' }),
        makeDevJwt('admin-1', { amr: ['password'] }), // bare string instead of Supabase AMREntry object
        makeDevJwt('admin-1', { amr: [{ method: 'password' }] }), // missing timestamp
        makeDevJwt('admin-1', { amr: [{ method: 'password', timestamp: 0 }] }),
        makeDevJwt('admin-1', { amr: [{ method: 'password', timestamp: -100 }] }),
        makeDevJwt('admin-1', { amr: [{ method: 'password', timestamp: '1700000000' }] }),
        makeDevJwt('admin-1', { amr: [{ method: '', timestamp: FIXED_NOW }] }),
        makeDevJwt('admin-1', { amr: [{ method: 'totp', timestamp: FIXED_NOW }] }), // MFA alone without password
        makeDevJwt('admin-1', { amr: [{ method: 'unsupported_grant', timestamp: FIXED_NOW }] }),
      ];

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-1',
            email: 'admin@wsd.local',
            app_metadata: { provider: 'email', providers: ['email'] },
            identities: [{ provider: 'email' }],
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: { id: 'admin-1', email: 'admin@wsd.local', role: 'admin' },
          error: null,
        }),
      });

      for (const token of ambiguousTokens) {
        const exp = await runExpress(expressApp, 'GET', '/api/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrk = await runWorker(workerApp, 'GET', '/api/auth/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(exp.status, 403);
        assert.equal(wrk.status, 403);
        assert.equal(exp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
        assert.equal(wrk.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      }

      assert.equal(parseVerifiedSupabaseAmr(undefined).ok, false);
      assert.equal(parseVerifiedSupabaseAmr(['password']).ok, false);
    },
  },
  {
    name: '6. Mixed authentication methods (password+oauth, oauth+password, password+sso/saml, password+otp, password+magiclink, password+anonymous, password+unknown) are rejected with 403',
    run: async () => {
      const oauthMixedCases = [
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'oauth', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'oauth', timestamp: FIXED_NOW - 50 },
          { method: 'password', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'oauth_provider/authorization_code', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'sso/saml', timestamp: FIXED_NOW - 10 },
        ],
      ];

      const nonOAuthMixedCases = [
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'otp', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'magiclink', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'recovery', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'anonymous', timestamp: FIXED_NOW - 10 },
        ],
        [
          { method: 'password', timestamp: FIXED_NOW - 50 },
          { method: 'custom_unknown', timestamp: FIXED_NOW - 10 },
        ],
      ];

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async () => ({
          user: {
            id: 'admin-1',
            email: 'admin@wsd.local',
            app_metadata: { provider: 'email', providers: ['email'] },
            identities: [{ provider: 'email' }],
          },
          error: null,
        }),
        getProfileById: async () => ({
          profile: { id: 'admin-1', email: 'admin@wsd.local', role: 'admin' },
          error: null,
        }),
      });

      for (const amr of oauthMixedCases) {
        const token = makeDevJwt('admin-1', { amr });
        const exp = await runExpress(expressApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrk = await runWorker(workerApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(exp.status, 403);
        assert.equal(wrk.status, 403);
        assert.equal(exp.body.code, 'ADMIN_OAUTH_FORBIDDEN');
        assert.equal(wrk.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      }

      for (const amr of nonOAuthMixedCases) {
        const token = makeDevJwt('admin-1', { amr });
        const exp = await runExpress(expressApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const wrk = await runWorker(workerApp, 'POST', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(exp.status, 403);
        assert.equal(wrk.status, 403);
        assert.equal(exp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
        assert.equal(wrk.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      }
    },
  },
  {
    name: '7. Refreshed administrator OAuth and OTP tokens are rejected on POST /api/auth/refresh with 403 and zero tokens returned; standard user OAuth refresh succeeds',
    run: async () => {
      const refreshedAdminOAuthJwt = makeDevJwt('admin-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 1200 }],
      });
      const refreshedAdminOtpJwt = makeDevJwt('admin-1', {
        amr: [{ method: 'otp', timestamp: FIXED_NOW - 1200 }],
      });
      const refreshedStdOAuthJwt = makeDevJwt('std-user-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 1200 }],
      });

      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async () => ({ user: null, error: null }),
        getProfileById: async (userId) => ({
          profile:
            userId === 'admin-1'
              ? { id: 'admin-1', email: 'admin@example.test', role: 'admin' }
              : { id: 'std-user-1', email: 'user@example.test', role: 'user' },
          error: null,
        }),
        authClient: {
          refreshSession: async ({ refresh_token }) => {
            if (refresh_token === 'admin-oauth-refresh') {
              return {
                data: {
                  session: { access_token: refreshedAdminOAuthJwt, refresh_token: 'new-admin-oauth-ref' },
                  user: { id: 'admin-1', email: 'admin@example.test' },
                },
                error: null,
              };
            }
            if (refresh_token === 'admin-otp-refresh') {
              return {
                data: {
                  session: { access_token: refreshedAdminOtpJwt, refresh_token: 'new-admin-otp-ref' },
                  user: { id: 'admin-1', email: 'admin@example.test' },
                },
                error: null,
              };
            }
            return {
              data: {
                session: { access_token: refreshedStdOAuthJwt, refresh_token: 'new-user-oauth-ref' },
                user: { id: 'std-user-1', email: 'user@example.test' },
              },
              error: null,
            };
          },
        },
      });

      // Admin OAuth refresh -> 403 ADMIN_OAUTH_FORBIDDEN, NO tokens returned
      const expAdminOAuth = await runExpress(expressApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'admin-oauth-refresh' },
      });
      const wrkAdminOAuth = await runWorker(workerApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'admin-oauth-refresh' },
      });
      assert.equal(expAdminOAuth.status, 403);
      assert.equal(wrkAdminOAuth.status, 403);
      assert.equal(expAdminOAuth.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(wrkAdminOAuth.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(expAdminOAuth.body.access_token, undefined);
      assert.equal(wrkAdminOAuth.body.access_token, undefined);

      // Admin OTP refresh -> 403 ADMIN_AUTH_METHOD_FORBIDDEN, NO tokens returned
      const expAdminOtp = await runExpress(expressApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'admin-otp-refresh' },
      });
      const wrkAdminOtp = await runWorker(workerApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'admin-otp-refresh' },
      });
      assert.equal(expAdminOtp.status, 403);
      assert.equal(wrkAdminOtp.status, 403);
      assert.equal(expAdminOtp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      assert.equal(wrkAdminOtp.body.code, 'ADMIN_AUTH_METHOD_FORBIDDEN');
      assert.equal(expAdminOtp.body.access_token, undefined);
      assert.equal(wrkAdminOtp.body.access_token, undefined);

      // Standard user OAuth refresh -> 200 OK
      const expUserOAuth = await runExpress(expressApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'user-oauth-refresh' },
      });
      const wrkUserOAuth = await runWorker(workerApp, 'POST', '/api/auth/refresh', {
        body: { refresh_token: 'user-oauth-refresh' },
      });
      assert.equal(expUserOAuth.status, 200);
      assert.equal(wrkUserOAuth.status, 200);
      assert.equal(expUserOAuth.body.user.role, 'user');
      assert.equal(wrkUserOAuth.body.user.role, 'user');
    },
  },
  {
    name: '8. Forged claims, tampered signatures, user_metadata manipulation, and Google-only server identities are rejected fail-closed',
    run: async () => {
      // (a) Forged user_metadata.amr='password' cannot override verified JWT oauth amr
      const oauthJwtWithMetadataSpoof = makeDevJwt('admin-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 10 }],
      });
      const policyA = evaluateAdminSessionPolicy({
        role: 'admin',
        claims: { amr: [{ method: 'oauth', timestamp: FIXED_NOW - 10 }] },
        authUser: {
          id: 'admin-1',
          email: 'admin@example.test',
          user_metadata: {
            role: 'admin',
            amr: [{ method: 'password', timestamp: FIXED_NOW }],
            auth_method: 'password',
          },
          app_metadata: { provider: 'email', providers: ['email', 'google'] },
          identities: [{ provider: 'email' }, { provider: 'google' }],
        },
      });
      assert.equal(policyA.ok, false);
      if (isAuthFailure(policyA)) assert.equal(policyA.code, 'ADMIN_OAUTH_FORBIDDEN');

      // (b) Server-side Google-only identities/app_metadata reject admin even if JWT has password AMR
      const googleOnlyPolicy = evaluateAdminSessionPolicy({
        role: 'admin',
        claims: { amr: [{ method: 'password', timestamp: FIXED_NOW - 10 }] },
        authUser: {
          id: 'admin-google-only',
          email: 'google-only@example.test',
          app_metadata: { provider: 'google', providers: ['google'] },
          identities: [{ provider: 'google' }],
        },
      });
      assert.equal(googleOnlyPolicy.ok, false);
      if (isAuthFailure(googleOnlyPolicy)) assert.equal(googleOnlyPolicy.code, 'ADMIN_OAUTH_FORBIDDEN');

      // (c) Tampered JWT claiming password AMR fails signature check in getUserByToken -> 401
      const tamperedJwt = makeDevJwt('admin-1', {
        amr: [{ method: 'password', timestamp: FIXED_NOW - 10 }],
      });
      const { expressApp, workerApp } = buildParityRuntimes({
        getUserByToken: async (token) => {
          if (token === tamperedJwt) {
            return { user: null, error: { message: 'invalid JWT: signature is invalid', status: 401 } };
          }
          return {
            user: {
              id: 'admin-1',
              email: 'admin@example.test',
              user_metadata: { amr: [{ method: 'password', timestamp: FIXED_NOW }] },
            },
            error: null,
          };
        },
        getProfileById: async () => ({
          profile: { id: 'admin-1', email: 'admin@example.test', role: 'admin' },
          error: null,
        }),
      });

      const expTampered = await runExpress(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${tamperedJwt}` },
      });
      const wrkTampered = await runWorker(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${tamperedJwt}` },
      });
      assert.equal(expTampered.status, 401);
      assert.equal(wrkTampered.status, 401);
      assert.equal(expTampered.body.code, 'AUTH_TOKEN_INVALID');
      assert.equal(wrkTampered.body.code, 'AUTH_TOKEN_INVALID');

      const expSpoof = await runExpress(expressApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${oauthJwtWithMetadataSpoof}` },
      });
      const wrkSpoof = await runWorker(workerApp, 'POST', '/api/protected-admin', {
        headers: { Authorization: `Bearer ${oauthJwtWithMetadataSpoof}` },
      });
      assert.equal(expSpoof.status, 403);
      assert.equal(wrkSpoof.status, 403);
      assert.equal(expSpoof.body.code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(wrkSpoof.body.code, 'ADMIN_OAUTH_FORBIDDEN');

      // (d) Direct authorizeAdminUser & isVerifiedAdminSession reject unverified admin object
      assert.equal(isVerifiedAdminSession({ role: 'admin', admin_session_verified: false }), false);
      const authzOAuth = authorizeAdminUser({
        role: 'admin',
        auth_methods: ['oauth'],
        admin_session_verified: false,
      });
      assert.equal(authzOAuth.ok, false);
      if (isAuthFailure(authzOAuth)) {
        assert.equal(authzOAuth.status, 403);
        assert.equal(authzOAuth.code, 'ADMIN_OAUTH_FORBIDDEN');
      }
    },
  },
  {
    name: '9. Frontend Google OAuth callback handles 403 ADMIN_OAUTH_FORBIDDEN by clearing session tokens and returning GOOGLE_OAUTH_ADMIN_FORBIDDEN',
    run: async () => {
      resetGoogleOAuthRuntimeGuards();
      const localStore = new MemoryStorage();
      const sessionStore = new MemoryStorage();
      let clearCalls = 0;

      const adminOAuthJwt = makeDevJwt('admin-linked-1', {
        amr: [{ method: 'oauth', timestamp: FIXED_NOW - 5 }],
      });

      const res = await completeGoogleOAuthCallback({
        frontendEnabled: true,
        isolationOk: true,
        environment: 'dev',
        expectedProjectRef: EXPECTED_DEV_REF,
        supabaseUrl: DEV_SUPABASE_URL,
        publishableKey: VALID_PUBLISHABLE_KEY,
        isNative: false,
        isEmbeddedIframe: false,
        origin: VALID_DEV_ORIGIN,
        search: '?code=admin_oauth_attempt_code',
        hash: '',
        fetchServerOAuthConfig: async () => ({
          google_oauth_enabled: true,
          environment: 'dev',
          callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
          native_supported: false,
          blocked_code: null,
        }),
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async () => ({
              data: {
                session: { access_token: adminOAuthJwt, refresh_token: 'admin_oauth_ref' },
                user: { id: 'admin-linked-1', email: 'linked-admin@example.test' },
              },
              error: null,
            }),
          },
        }),
        verifyAccessTokenWithBackend: async () => ({
          ok: false,
          status: 403,
          code: 'ADMIN_OAUTH_FORBIDDEN',
          detail: 'Administrator accounts cannot access WSD APP using OAuth authentication',
        }),
        localStorage: localStore,
        sessionStorage: sessionStore,
        clearSession: async () => {
          clearCalls += 1;
          clearAuthStorageKeys(localStore);
          clearPkceVerifierStorage(sessionStore);
        },
        replaceHistoryUrl: () => {},
        nowSeconds: () => FIXED_NOW,
      });

      assert.equal(isGoogleOAuthFailure(res), true);
      if (isGoogleOAuthFailure(res)) {
        assert.equal(res.code, 'GOOGLE_OAUTH_ADMIN_FORBIDDEN');
        assert.ok(getGoogleOAuthErrorMessage(res.code, true).includes('អ្នកគ្រប់គ្រង'));
        assert.ok(getGoogleOAuthErrorMessage(res.code, false).includes('Administrator'));
      }
      assert.equal(clearCalls, 1);
      assert.equal(localStore.getItem('access_token'), null);
      assert.equal(localStore.getItem('refresh_token'), null);
      assert.equal(localStore.getItem('cached_user_profile'), null);
    },
  },
];

async function main() {
  let passed = 0;
  let failed = 0;
  console.log('=== WSD APP Phase 03.2.4D.2.2 — Admin OAuth & Privilege Protection Test Suite ===');
  for (const tc of tests) {
    try {
      await tc.run();
      passed += 1;
      console.log(`  [PASS] ${tc.name}`);
    } catch (err: any) {
      failed += 1;
      console.error(`  [FAIL] ${tc.name}`);
      console.error(`         ${err?.stack || err?.message || err}`);
    }
  }
  console.log(`\nSummary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Unexpected error running admin OAuth protection tests:', err);
  process.exit(1);
});
