/**
 * Automated Session & Logout Security Regression Suite (Phase 03.2.4E.2B)
 * -----------------------------------------------------------------------
 * Uses strictly isolated mocks, synthetic JWT fixtures, and pure unit checks ONLY.
 * Zero live account mutations, zero real credentials, zero production access.
 *
 * Verifies Express <-> Cloudflare Worker parity + Frontend Session Coordinator:
 *  1. Normal password login, Google OAuth login & legacy `@wsd.local` username login compatibility
 *  2. Cache-Control: no-store enforced on all /api/auth/* responses
 *  3. Authenticated POST /api/auth/logout persists permanent DB revocation + calls local signOut
 *  4. Revoked-token replay rejected (401 AUTH_SESSION_REVOKED) across routes, optional auth, /me, /oauth/verify, /verify-password & /refresh
 *  5. Supabase signOut failure still preserves permanent DB revocation and blocks replay/refresh
 *  6. DB revocation failure returns 503 AUTH_LOGOUT_REVOCATION_FAILED (never falsely reports success) while client still clears local state
 *  7. Unrelated device sessions remain active when one session is logged out (`scope: 'local'`)
 *  8. `session_valid_after` enforced via trusted original `amr` timestamp (blocks refreshed tokens with newer `iat`)
 *  9. `admin_fresh_auth_after` enforced via trusted password `amr` timestamp (blocks refreshed admin tokens with newer `iat`)
 * 10. Missing/invalid/ambiguous `session_id` or `amr` rejected fail-closed (401 AUTH_SESSION_INVALID)
 * 11. Unavailable/failing/malformed `wsd_check_session_security` fails closed (503 AUTH_SECURITY_STATE_UNAVAILABLE)
 * 12. Cross-account refresh substitution blocked (403 ACCOUNT_SUBSTITUTION_FORBIDDEN) on backend & client
 * 13. Single-flight refresh coalescing, refresh-vs-logout race protection, cross-tab coordination & no-cache hygiene
 * 14. Security audit log RPC metadata sanitization (strict 14-key allowlist; zero secrets/tokens/emails/PINs/passwords)
 * 15. DEV isolation (nsneeisugsqdymbadkeh only) & Payment Kill Switch remain intact
 */

import assert from 'node:assert/strict';
import express from 'express';
import { Hono } from 'hono';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import {
  isAuthApiPath,
  isAuthFailure,
  sanitizeSecurityAuditMetadata,
  type ProfileRowLike,
  type SecurityAuditEvent,
  type SessionSecurityState,
  type SupabaseAuthUserLike,
} from '../shared/authSecurity';
import { createSupabaseSecurityRpcAdapter } from '../shared/securityRpc';
import {
  AUTH_LOGOUT_SIGNAL_KEY,
  createSessionCoordinator,
  shouldAttemptTokenRefresh,
  type StorageLike,
} from '../shared/sessionCoordinator';
import { shouldAllowOfflineCaching } from '../shared/dataPrivacy';
import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  evaluateSupabaseConfig,
} from '../shared/supabaseIsolation';
import { evaluateServerPaymentSafety } from '../shared/paymentSafety';
import { evaluateServerGoogleOAuthConfig } from '../shared/googleOAuth';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createAuthRouter } from '../server/auth/routes';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createWorkerAuthRoutes } from '../worker/routes/auth';

const DEV_REF = 'nsneeisugsqdymbadkeh';
const NOW = 1_800_000_000;
const FUTURE_EXP = NOW + 3600;
const MOCK_WORKER_ENV = {} as WorkerEnv;

function makeJwt(payload: Record<string, unknown>): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.synthetic_sig`;
}

class MemoryStorage implements StorageLike {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  snapshot(): Record<string, string> {
    return Object.fromEntries(this.data.entries());
  }
}

interface HttpResult {
  status: number;
  body: any;
  headers: Record<string, string>;
}

async function runExpress(
  app: express.Express,
  method: 'GET' | 'POST',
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
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { status: res.status, body: parsed, headers };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runWorker(
  app: Hono<HonoBindings>,
  method: 'GET' | 'POST',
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
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });
  return { status: res.status, body: parsed, headers };
}

interface SecurityStoreOptions {
  revocationDbFails?: boolean;
  supabaseSignOutFails?: boolean;
  securityCheckFails?: boolean;
  securityCheckReturnsMalformed?: boolean;
  userCutoffs?: Record<string, { session_valid_after?: string | null; admin_fresh_auth_after?: string | null }>;
  refreshTokenResponses?: Record<string, { access_token: string; refresh_token: string; user: SupabaseAuthUserLike }>;
  loginResponses?: Record<string, { access_token: string; refresh_token: string; user: SupabaseAuthUserLike }>;
}

function buildSessionParityHarness(
  usersByToken: Record<string, SupabaseAuthUserLike>,
  profilesById: Record<string, ProfileRowLike>,
  opts: SecurityStoreOptions = {}
) {
  const revokedSessions = new Map<
    string,
    {
      userId: string;
      sessionId: string;
      revokedAt: string;
      permanentInvalidationConfirmed: boolean;
      invalidationSource: string | null;
    }
  >();
  const signOutCalls: Array<{ token: string; scope: string }> = [];
  const auditEvents: SecurityAuditEvent[] = [];

  const getUserByToken = async (token: string) => {
    const user = usersByToken[token] ?? null;
    return { user, error: user ? null : { message: 'Invalid JWT', status: 401 } };
  };

  const getProfileById = async (userId: string) => {
    const profile = profilesById[userId] ?? null;
    return { profile, error: profile ? null : { code: 'PGRST116', message: 'Not found' } };
  };

  const checkSessionSecurity = async ({
    userId,
    sessionId,
  }: {
    userId: string;
    sessionId: string;
  }): Promise<{ state: SessionSecurityState | null; error: unknown | null }> => {
    if (opts.securityCheckFails) {
      return { state: null, error: { code: '08006', message: 'Database connection failure' } };
    }
    if (opts.securityCheckReturnsMalformed) {
      return { state: { bad_field: 123 } as any, error: null };
    }
    const key = `${userId}:${sessionId}`;
    const cutoff = opts.userCutoffs?.[userId];
    return {
      state: {
        has_pin: false,
        is_session_revoked: revokedSessions.has(key),
        session_valid_after: cutoff?.session_valid_after ?? null,
        admin_fresh_auth_after: cutoff?.admin_fresh_auth_after ?? null,
      },
      error: null,
    };
  };

  const revokeUserSession = async ({
    userId,
    sessionId,
    permanentInvalidationConfirmed = false,
    invalidationSource = null,
  }: {
    userId: string;
    sessionId: string;
    reason?: string;
    permanentInvalidationConfirmed?: boolean;
    invalidationSource?: string | null;
  }) => {
    if (opts.revocationDbFails) {
      return { row: null, error: { code: '57P01', message: 'DB unavailable' } };
    }
    const key = `${userId}:${sessionId}`;
    const existing = revokedSessions.get(key);
    const confirmed = existing?.permanentInvalidationConfirmed || permanentInvalidationConfirmed;
    const nowIso = new Date(NOW * 1000).toISOString();
    const record = {
      userId,
      sessionId,
      revokedAt: existing?.revokedAt || nowIso,
      permanentInvalidationConfirmed: confirmed,
      invalidationSource: confirmed
        ? existing?.invalidationSource || invalidationSource || 'supabase_signout_verified'
        : null,
    };
    revokedSessions.set(key, record);
    return {
      row: {
        session_id: sessionId,
        revoked_at: record.revokedAt,
        permanent_invalidation_confirmed: record.permanentInvalidationConfirmed,
        permanent_invalidation_confirmed_at: record.permanentInvalidationConfirmed ? nowIso : null,
      },
      error: null,
    };
  };

  const signOutLocalSession = async (token: string) => {
    signOutCalls.push({ token, scope: 'local' });
    if (opts.supabaseSignOutFails) {
      return { error: { status: 503, message: 'Supabase Auth signOut unavailable' } };
    }
    return { error: null };
  };

  const auditLog = async (event: SecurityAuditEvent) => {
    auditEvents.push(event);
  };

  const mockAuthClient = {
    auth: {
      signUp: async () => ({ data: null, error: { message: 'Not stubbed' } }),
      verifyOtp: async () => ({ data: null, error: { message: 'Not stubbed' } }),
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        const hit = opts.loginResponses?.[`${email}:${password}`];
        if (!hit) {
          return { data: null, error: { message: 'Invalid login credentials', status: 400 } };
        }
        return {
          data: {
            user: hit.user,
            session: {
              access_token: hit.access_token,
              refresh_token: hit.refresh_token,
            },
          },
          error: null,
        };
      },
      refreshSession: async ({ refresh_token }: { refresh_token: string }) => {
        const hit = opts.refreshTokenResponses?.[refresh_token];
        if (!hit) {
          return { data: null, error: { message: 'Invalid refresh token', status: 401 } };
        }
        return {
          data: {
            user: hit.user,
            session: {
              access_token: hit.access_token,
              refresh_token: hit.refresh_token,
            },
          },
          error: null,
        };
      },
    },
  };

  const oauthCfg = evaluateServerGoogleOAuthConfig('true', {
    isolationOk: true,
    environment: 'dev',
    supabaseProjectRef: DEV_REF,
  });

  // Express app
  const expressApp = express();
  expressApp.use(express.json());
  const expressMw = createExpressAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken,
    getProfileById,
    checkSessionSecurity,
    auditLog,
    nowSeconds: () => NOW,
  });
  expressApp.use(
    '/api/auth',
    createAuthRouter({
      getExpectedProjectRef: () => DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken,
      getProfileById,
      updateNonPrivilegedProfileFields: async () => {},
      getGoogleOAuthConfig: () => oauthCfg,
      checkSessionSecurity,
      revokeUserSession,
      signOutLocalSession,
      auditLog,
      nowSeconds: () => NOW,
    })
  );
  expressApp.get('/api/protected-user', expressMw.requireAuth, (req, res) => {
    res.json({ ok: true, user: req.user });
  });
  expressApp.get('/api/protected-admin', expressMw.requireAuth, expressMw.requireAdmin, (req, res) => {
    res.json({ ok: true, user: req.user });
  });
  expressApp.get('/api/optional-public', async (req, res) => {
    const opt = await expressMw.resolveOptionalAuth(req);
    if (isAuthFailure(opt)) {
      return res.status(opt.status).json({ detail: opt.detail, code: opt.code });
    }
    return res.json({ ok: true, authed: Boolean('user' in opt && opt.user) });
  });

  // Worker app
  const workerApp = new Hono<HonoBindings>();
  const workerMw = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: (_env, t) => getUserByToken(t),
    getProfileById: (_env, uid) => getProfileById(uid),
    checkSessionSecurity: (_env, p) => checkSessionSecurity(p),
    auditLog: (_env, ev) => auditLog(ev),
    nowSeconds: () => NOW,
  });
  workerApp.route(
    '/api/auth',
    createWorkerAuthRoutes({
      getExpectedProjectRef: () => DEV_REF,
      createAuthClient: () => mockAuthClient,
      getUserByToken: (_env, t) => getUserByToken(t),
      getProfileById: (_env, uid) => getProfileById(uid),
      updateNonPrivilegedProfileFields: async () => {},
      getGoogleOAuthConfig: () => oauthCfg,
      checkSessionSecurity: (_env, p) => checkSessionSecurity(p),
      revokeUserSession: (_env, p) => revokeUserSession(p),
      signOutLocalSession: (_env, t) => signOutLocalSession(t),
      auditLog: (_env, ev) => auditLog(ev),
      nowSeconds: () => NOW,
    })
  );
  workerApp.get('/api/protected-user', workerMw.requireAuth, (c) => {
    return c.json({ ok: true, user: c.get('user') });
  });
  workerApp.get('/api/protected-admin', workerMw.requireAuth, workerMw.requireAdmin, (c) => {
    return c.json({ ok: true, user: c.get('user') });
  });
  workerApp.get('/api/optional-public', async (c) => {
    const opt = await workerMw.resolveOptionalAuth(c);
    if (isAuthFailure(opt)) {
      return c.json({ detail: opt.detail, code: opt.code }, opt.status);
    }
    return c.json({ ok: true, authed: Boolean('user' in opt && opt.user) });
  });

  return {
    expressApp,
    workerApp,
    revokedSessions,
    signOutCalls,
    auditEvents,
  };
}

// Synthetic fixtures
const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const LEGACY_ID = '33333333-3333-4333-8333-333333333333';
const GOOGLE_ID = '44444444-4444-4444-8444-444444444444';
const ADMIN_ID = '55555555-5555-4555-8555-555555555555';

const USER_A_DEVICE_1_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-user-a-device-1',
  iat: NOW - 120,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 120 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const USER_A_DEVICE_2_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-user-a-device-2',
  iat: NOW - 90,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 90 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const USER_A_DEVICE_1_REFRESHED_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-user-a-device-1',
  iat: NOW - 5, // refreshed iat is newer!
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 600 }], // original login was 10 minutes ago!
  app_metadata: { provider: 'email', providers: ['email'] },
});

const USER_B_TOKEN = makeJwt({
  sub: USER_B_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-user-b-device-1',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 30 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const LEGACY_USER_TOKEN = makeJwt({
  sub: LEGACY_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-legacy-0001',
  iat: NOW - 30,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 30 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const GOOGLE_USER_TOKEN = makeJwt({
  sub: GOOGLE_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-google-0001',
  iat: NOW - 20,
  exp: FUTURE_EXP,
  amr: [{ method: 'oauth', timestamp: NOW - 20 }],
  app_metadata: { provider: 'google', providers: ['google'] },
});

const ADMIN_STALE_REFRESHED_TOKEN = makeJwt({
  sub: ADMIN_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-admin-stale-01',
  iat: NOW - 5, // refreshed 5 seconds ago
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 600 }], // original password auth predates cutoff!
  app_metadata: { provider: 'email', providers: ['email'] },
});

const ADMIN_FRESH_TOKEN = makeJwt({
  sub: ADMIN_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-admin-fresh-01',
  iat: NOW - 10,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 10 }],
  app_metadata: { provider: 'email', providers: ['email'] },
});

const MISSING_SESSION_ID_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  iat: NOW - 20,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 20 }],
});

const SHORT_SESSION_ID_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'short',
  iat: NOW - 20,
  exp: FUTURE_EXP,
  amr: [{ method: 'password', timestamp: NOW - 20 }],
});

const MISSING_AMR_TOKEN = makeJwt({
  sub: USER_A_ID,
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-user-a-no-amr',
  iat: NOW - 5,
  exp: FUTURE_EXP,
});

const BASE_USERS: Record<string, SupabaseAuthUserLike> = {
  [USER_A_DEVICE_1_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [USER_A_DEVICE_2_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [USER_A_DEVICE_1_REFRESHED_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [USER_B_TOKEN]: {
    id: USER_B_ID,
    email: 'member-b@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [LEGACY_USER_TOKEN]: {
    id: LEGACY_ID,
    email: '736f6b6861@wsd.local',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [GOOGLE_USER_TOKEN]: {
    id: GOOGLE_ID,
    email: 'google-user@gmail.com',
    identities: [{ provider: 'google' }],
    app_metadata: { provider: 'google', providers: ['google'] },
  },
  [ADMIN_STALE_REFRESHED_TOKEN]: {
    id: ADMIN_ID,
    email: 'admin@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [ADMIN_FRESH_TOKEN]: {
    id: ADMIN_ID,
    email: 'admin@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [MISSING_SESSION_ID_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [SHORT_SESSION_ID_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
  [MISSING_AMR_TOKEN]: {
    id: USER_A_ID,
    email: 'member-a@example.test',
    identities: [{ provider: 'email' }],
    app_metadata: { provider: 'email', providers: ['email'] },
  },
};

const BASE_PROFILES: Record<string, ProfileRowLike> = {
  [USER_A_ID]: { id: USER_A_ID, email: 'member-a@example.test', full_name: 'Member A', role: 'user' },
  [USER_B_ID]: { id: USER_B_ID, email: 'member-b@example.test', full_name: 'Member B', role: 'user' },
  [LEGACY_ID]: { id: LEGACY_ID, email: '736f6b6861@wsd.local', full_name: 'Legacy User', role: 'user' },
  [GOOGLE_ID]: { id: GOOGLE_ID, email: 'google-user@gmail.com', full_name: 'Google User', role: 'user' },
  [ADMIN_ID]: { id: ADMIN_ID, email: 'admin@example.test', full_name: 'Temple Admin', role: 'admin' },
};

const tests: Array<{ name: string; run: () => Promise<void> | void }> = [
  {
    name: '1. Normal password login, legacy @wsd.local login & Google OAuth verify work with Cache-Control: no-store (Express & Worker)',
    run: async () => {
      const { expressApp, workerApp } = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
        loginResponses: {
          'member-a@example.test:Password123!': {
            access_token: USER_A_DEVICE_1_TOKEN,
            refresh_token: 'rt-user-a-1',
            user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
          },
          '736f6b6861@wsd.local:LegacyPass123!': {
            access_token: LEGACY_USER_TOKEN,
            refresh_token: 'rt-legacy-1',
            user: BASE_USERS[LEGACY_USER_TOKEN],
          },
        },
      });

      for (const runner of [
        (m: 'GET' | 'POST', p: string, o?: any) => runExpress(expressApp, m, p, o),
        (m: 'GET' | 'POST', p: string, o?: any) => runWorker(workerApp, m, p, o),
      ]) {
        const pwdLogin = await runner('POST', '/api/auth/login', {
          body: { email: 'member-a@example.test', password: 'Password123!' },
        });
        assert.equal(pwdLogin.status, 200);
        assert.equal(pwdLogin.headers['cache-control'], 'no-store');
        assert.equal(pwdLogin.body.user.id, USER_A_ID);

        const legacyLogin = await runner('POST', '/api/auth/login', {
          body: { email: '736f6b6861@wsd.local', password: 'LegacyPass123!' },
        });
        assert.equal(legacyLogin.status, 200);
        assert.equal(legacyLogin.headers['cache-control'], 'no-store');
        assert.equal(legacyLogin.body.user.is_legacy_synthetic_email, true);

        const oauthVerify = await runner('POST', '/api/auth/oauth/verify', {
          headers: { Authorization: `Bearer ${GOOGLE_USER_TOKEN}` },
        });
        assert.equal(oauthVerify.status, 200);
        assert.equal(oauthVerify.headers['cache-control'], 'no-store');
        assert.equal(oauthVerify.body.user.is_google_only, true);
      }
    },
  },
  {
    name: '2. Secure logout requires Bearer token, persists DB revocation, calls local signOut & blocks revoked-token replay across all routes (Express & Worker)',
    run: async () => {
      for (const runtime of ['express', 'worker'] as const) {
        const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
          loginResponses: {
            'member-a@example.test:Password123!': {
              access_token: USER_A_DEVICE_1_TOKEN,
              refresh_token: 'rt-user-a-1',
              user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
            },
          },
          refreshTokenResponses: {
            'rt-user-a-1': {
              access_token: USER_A_DEVICE_1_REFRESHED_TOKEN,
              refresh_token: 'rt-user-a-1-rot',
              user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
            },
          },
        });
        const call = (m: 'GET' | 'POST', p: string, o?: any) =>
          runtime === 'express' ? runExpress(harness.expressApp, m, p, o) : runWorker(harness.workerApp, m, p, o);

        // Missing token rejected
        const unauthLogout = await call('POST', '/api/auth/logout');
        assert.equal(unauthLogout.status, 401);
        assert.equal(unauthLogout.body.server_revoked, false);
        assert.equal(unauthLogout.headers['cache-control'], 'no-store');

        // Active session works before logout
        const beforeMe = await call('GET', '/api/auth/me', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(beforeMe.status, 200);

        // Authenticated logout succeeds and confirms DB + Supabase local signOut
        const logoutRes = await call('POST', '/api/auth/logout', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(logoutRes.status, 200);
        assert.equal(logoutRes.headers['cache-control'], 'no-store');
        assert.equal(logoutRes.body.success, true);
        assert.equal(logoutRes.body.server_revoked, true);
        assert.equal(logoutRes.body.supabase_signout_confirmed, true);
        assert.equal(harness.signOutCalls.length, 1);
        assert.equal(harness.signOutCalls[0].scope, 'local');
        assert.equal(harness.revokedSessions.get(`${USER_A_ID}:sess-user-a-device-1`)?.permanentInvalidationConfirmed, true);

        // Replay rejected on protected route, optional auth, /me, /verify-password, AND /refresh
        const authHdr = { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` };
        for (const [m, p, body] of [
          ['GET', '/api/protected-user', undefined],
          ['GET', '/api/optional-public', undefined],
          ['GET', '/api/auth/me', undefined],
          ['POST', '/api/auth/verify-password', { password: 'Password123!' }],
        ] as const) {
          const replay = await call(m, p, { headers: authHdr, body });
          assert.equal(replay.status, 401, `${runtime} ${p} must reject revoked token with 401`);
          assert.equal(replay.body.code, 'AUTH_SESSION_REVOKED');
        }

        const refreshReplay = await call('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-user-a-1' },
        });
        assert.equal(refreshReplay.status, 401);
        assert.equal(refreshReplay.body.code, 'AUTH_SESSION_REVOKED');
        assert.equal(refreshReplay.headers['cache-control'], 'no-store');

        // Audit logs recorded logout & revoked replay
        assert.ok(harness.auditEvents.some((e) => e.eventType === 'session_logout' && e.outcome === 'revoked'));
        assert.ok(harness.auditEvents.some((e) => e.eventType === 'session_revoked_replay' && e.outcome === 'blocked'));
      }
    },
  },
  {
    name: '3. Supabase signOut failure preserves permanent DB revocation and still rejects replay & refresh (Express & Worker)',
    run: async () => {
      for (const runtime of ['express', 'worker'] as const) {
        const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
          supabaseSignOutFails: true,
          refreshTokenResponses: {
            'rt-user-a-1': {
              access_token: USER_A_DEVICE_1_REFRESHED_TOKEN,
              refresh_token: 'rt-user-a-1-rot',
              user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
            },
          },
        });
        const call = (m: 'GET' | 'POST', p: string, o?: any) =>
          runtime === 'express' ? runExpress(harness.expressApp, m, p, o) : runWorker(harness.workerApp, m, p, o);

        const logoutRes = await call('POST', '/api/auth/logout', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(logoutRes.status, 200);
        assert.equal(logoutRes.body.server_revoked, true);
        assert.equal(logoutRes.body.supabase_signout_confirmed, false);

        const stored = harness.revokedSessions.get(`${USER_A_ID}:sess-user-a-device-1`);
        assert.ok(stored, 'DB revocation must remain persisted even when Supabase signOut fails');
        assert.equal(stored.permanentInvalidationConfirmed, false);

        // Even though Supabase signOut failed, replay and refresh MUST stay permanently blocked
        const replay = await call('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(replay.status, 401);
        assert.equal(replay.body.code, 'AUTH_SESSION_REVOKED');

        const refreshRes = await call('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-user-a-1' },
        });
        assert.equal(refreshRes.status, 401);
        assert.equal(refreshRes.body.code, 'AUTH_SESSION_REVOKED');
        assert.ok(
          harness.auditEvents.some((e) => e.reasonCode === 'SUPABASE_SIGNOUT_FAILED_DB_REVOKED')
        );
      }
    },
  },
  {
    name: '4. DB revocation failure returns 503 AUTH_LOGOUT_REVOCATION_FAILED (never falsely reports success) while client still clears local state',
    run: async () => {
      for (const runtime of ['express', 'worker'] as const) {
        const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
          revocationDbFails: true,
        });
        const call = (m: 'GET' | 'POST', p: string, o?: any) =>
          runtime === 'express' ? runExpress(harness.expressApp, m, p, o) : runWorker(harness.workerApp, m, p, o);

        const logoutRes = await call('POST', '/api/auth/logout', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(logoutRes.status, 503);
        assert.equal(logoutRes.body.success, false);
        assert.equal(logoutRes.body.server_revoked, false);
        assert.equal(logoutRes.body.code, 'AUTH_LOGOUT_REVOCATION_FAILED');
        assert.equal(harness.signOutCalls.length, 0, 'Must not pretend success or skip DB persistence check');
      }

      // Client coordinator receives 503, reports serverRevoked: false honestly, AND still clears local tokens
      const storage = new MemoryStorage();
      storage.setItem('access_token', USER_A_DEVICE_1_TOKEN);
      storage.setItem('refresh_token', 'rt-user-a-1');
      storage.setItem('cached_user_profile', JSON.stringify(BASE_PROFILES[USER_A_ID]));
      let localSensitiveCleared = false;

      const coordinator = createSessionCoordinator({
        getStorage: () => storage,
        getApiBaseUrl: () => 'http://local.test',
        isOnline: () => true,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              success: false,
              server_revoked: false,
              code: 'AUTH_LOGOUT_REVOCATION_FAILED',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          ),
        onClearLocalSensitiveState: async () => {
          localSensitiveCleared = true;
        },
      });

      const result = await coordinator.performLogout();
      assert.equal(result.localCleared, true);
      assert.equal(result.serverRevoked, false);
      assert.equal(result.status, 503);
      assert.equal(result.code, 'AUTH_LOGOUT_REVOCATION_FAILED');
      assert.equal(localSensitiveCleared, true);
      assert.equal(storage.getItem('access_token'), null);
      assert.equal(storage.getItem('refresh_token'), null);
      assert.equal(storage.getItem('cached_user_profile'), null);
    },
  },
  {
    name: '5. Logging out Device 1 preserves unrelated Device 2 session for the same user (Express & Worker)',
    run: async () => {
      for (const runtime of ['express', 'worker'] as const) {
        const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
          refreshTokenResponses: {
            'rt-user-a-2': {
              access_token: USER_A_DEVICE_2_TOKEN,
              refresh_token: 'rt-user-a-2-rot',
              user: BASE_USERS[USER_A_DEVICE_2_TOKEN],
            },
          },
        });
        const call = (m: 'GET' | 'POST', p: string, o?: any) =>
          runtime === 'express' ? runExpress(harness.expressApp, m, p, o) : runWorker(harness.workerApp, m, p, o);

        // Logout Device 1
        const logoutDev1 = await call('POST', '/api/auth/logout', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(logoutDev1.status, 200);

        // Device 1 is revoked
        const dev1Check = await call('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
        });
        assert.equal(dev1Check.status, 401);
        assert.equal(dev1Check.body.code, 'AUTH_SESSION_REVOKED');

        // Device 2 remains completely operational for routes & refresh
        const dev2Check = await call('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_2_TOKEN}` },
        });
        assert.equal(dev2Check.status, 200);
        assert.equal(dev2Check.body.user.session_id, 'sess-user-a-device-2');

        const dev2Refresh = await call('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-user-a-2', expected_user_id: USER_A_ID },
        });
        assert.equal(dev2Refresh.status, 200);
        assert.equal(dev2Refresh.headers['cache-control'], 'no-store');
      }
    },
  },
  {
    name: '6. session_valid_after blocks pre-cutoff sessions even when refreshed JWT has newer iat (enforces trusted amr timestamp)',
    run: async () => {
      const cutoffIso = new Date((NOW - 60) * 1000).toISOString();
      const postCutoffUserToken = makeJwt({
        sub: USER_A_ID,
        iss: `https://${DEV_REF}.supabase.co/auth/v1`,
        ref: DEV_REF,
        session_id: 'sess-user-a-fresh',
        iat: NOW - 10,
        exp: FUTURE_EXP,
        amr: [{ method: 'password', timestamp: NOW - 10 }],
        app_metadata: { provider: 'email', providers: ['email'] },
      });

      const harness = buildSessionParityHarness(
        {
          ...BASE_USERS,
          [postCutoffUserToken]: BASE_USERS[USER_A_DEVICE_1_TOKEN],
        },
        BASE_PROFILES,
        {
          userCutoffs: {
            [USER_A_ID]: { session_valid_after: cutoffIso },
          },
          refreshTokenResponses: {
            'rt-pre-cutoff': {
              access_token: USER_A_DEVICE_1_REFRESHED_TOKEN, // iat = NOW-5 (newer!), amr = NOW-600 (older!)
              refresh_token: 'rt-pre-cutoff-2',
              user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
            },
          },
        }
      );

      for (const runner of [
        (m: 'GET' | 'POST', p: string, o?: any) => runExpress(harness.expressApp, m, p, o),
        (m: 'GET' | 'POST', p: string, o?: any) => runWorker(harness.workerApp, m, p, o),
      ]) {
        // Refreshed token with newer iat MUST still be rejected because original amr predates cutoff
        const staleReq = await runner('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_REFRESHED_TOKEN}` },
        });
        assert.equal(staleReq.status, 401);
        assert.equal(staleReq.body.code, 'SESSION_CUTOFF_EXCEEDED');

        // Refreshing that pre-cutoff session MUST also be blocked
        const staleRefresh = await runner('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-pre-cutoff' },
        });
        assert.equal(staleRefresh.status, 401);
        assert.equal(staleRefresh.body.code, 'SESSION_CUTOFF_EXCEEDED');

        // Missing amr while cutoff is active MUST fail closed
        const missingAmrReq = await runner('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${MISSING_AMR_TOKEN}` },
        });
        assert.equal(missingAmrReq.status, 401);
        assert.equal(missingAmrReq.body.code, 'AUTH_SESSION_INVALID');

        // Fresh post-cutoff login IS allowed
        const freshReq = await runner('GET', '/api/protected-user', {
          headers: { Authorization: `Bearer ${postCutoffUserToken}` },
        });
        assert.equal(freshReq.status, 200);
      }
    },
  },
  {
    name: '7. admin_fresh_auth_after blocks pre-cutoff refreshed admin password sessions while allowing fresh admin login (Express & Worker)',
    run: async () => {
      const adminCutoffIso = new Date((NOW - 60) * 1000).toISOString();
      const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
        userCutoffs: {
          [ADMIN_ID]: { admin_fresh_auth_after: adminCutoffIso },
        },
        refreshTokenResponses: {
          'rt-admin-stale': {
            access_token: ADMIN_STALE_REFRESHED_TOKEN, // iat = NOW-5, amr password = NOW-600
            refresh_token: 'rt-admin-stale-2',
            user: BASE_USERS[ADMIN_STALE_REFRESHED_TOKEN],
          },
          'rt-admin-fresh': {
            access_token: ADMIN_FRESH_TOKEN,
            refresh_token: 'rt-admin-fresh-2',
            user: BASE_USERS[ADMIN_FRESH_TOKEN],
          },
        },
      });

      for (const runner of [
        (m: 'GET' | 'POST', p: string, o?: any) => runExpress(harness.expressApp, m, p, o),
        (m: 'GET' | 'POST', p: string, o?: any) => runWorker(harness.workerApp, m, p, o),
      ]) {
        const staleAdmin = await runner('GET', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${ADMIN_STALE_REFRESHED_TOKEN}` },
        });
        assert.equal(staleAdmin.status, 401);
        assert.equal(staleAdmin.body.code, 'ADMIN_FRESH_AUTH_REQUIRED');

        const staleAdminRefresh = await runner('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-admin-stale' },
        });
        assert.equal(staleAdminRefresh.status, 401);
        assert.equal(staleAdminRefresh.body.code, 'ADMIN_FRESH_AUTH_REQUIRED');

        const freshAdmin = await runner('GET', '/api/protected-admin', {
          headers: { Authorization: `Bearer ${ADMIN_FRESH_TOKEN}` },
        });
        assert.equal(freshAdmin.status, 200);

        const freshAdminRefresh = await runner('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-admin-fresh' },
        });
        assert.equal(freshAdminRefresh.status, 200);
      }
    },
  },
  {
    name: '8. Missing/invalid session_id fails closed (401 AUTH_SESSION_INVALID) and unavailable/malformed security state fails closed (503)',
    run: async () => {
      const normalHarness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
        refreshTokenResponses: {
          'rt-no-sid': {
            access_token: MISSING_SESSION_ID_TOKEN,
            refresh_token: 'rt-no-sid-2',
            user: BASE_USERS[MISSING_SESSION_ID_TOKEN],
          },
        },
      });

      for (const runner of [
        (m: 'GET' | 'POST', p: string, o?: any) => runExpress(normalHarness.expressApp, m, p, o),
        (m: 'GET' | 'POST', p: string, o?: any) => runWorker(normalHarness.workerApp, m, p, o),
      ]) {
        for (const badToken of [MISSING_SESSION_ID_TOKEN, SHORT_SESSION_ID_TOKEN]) {
          const res = await runner('GET', '/api/protected-user', {
            headers: { Authorization: `Bearer ${badToken}` },
          });
          assert.equal(res.status, 401);
          assert.equal(res.body.code, 'AUTH_SESSION_INVALID');

          const logoutRes = await runner('POST', '/api/auth/logout', {
            headers: { Authorization: `Bearer ${badToken}` },
          });
          assert.equal(logoutRes.status, 401);
          assert.equal(logoutRes.body.code, 'AUTH_SESSION_INVALID');
        }

        const refreshNoSid = await runner('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-no-sid' },
        });
        assert.equal(refreshNoSid.status, 401);
        assert.equal(refreshNoSid.body.code, 'AUTH_SESSION_INVALID');
      }

      // Security-state RPC error & malformed row BOTH fail closed with 503
      for (const mode of [
        { securityCheckFails: true },
        { securityCheckReturnsMalformed: true },
      ]) {
        const failHarness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
          ...mode,
          refreshTokenResponses: {
            'rt-ok': {
              access_token: USER_A_DEVICE_1_TOKEN,
              refresh_token: 'rt-ok-2',
              user: BASE_USERS[USER_A_DEVICE_1_TOKEN],
            },
          },
        });
        for (const runner of [
          (m: 'GET' | 'POST', p: string, o?: any) => runExpress(failHarness.expressApp, m, p, o),
          (m: 'GET' | 'POST', p: string, o?: any) => runWorker(failHarness.workerApp, m, p, o),
        ]) {
          const protRes = await runner('GET', '/api/protected-user', {
            headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
          });
          assert.equal(protRes.status, 503);
          assert.equal(protRes.body.code, 'AUTH_SECURITY_STATE_UNAVAILABLE');

          const meRes = await runner('GET', '/api/auth/me', {
            headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
          });
          assert.equal(meRes.status, 503);
          assert.equal(meRes.body.code, 'AUTH_SECURITY_STATE_UNAVAILABLE');

          const refRes = await runner('POST', '/api/auth/refresh', {
            body: { refresh_token: 'rt-ok' },
          });
          assert.equal(refRes.status, 503);
          assert.equal(refRes.body.code, 'AUTH_SECURITY_STATE_UNAVAILABLE');
        }
      }
    },
  },
  {
    name: '9. Cross-account refresh substitution is rejected on backend (403 ACCOUNT_SUBSTITUTION_FORBIDDEN) in Express & Worker',
    run: async () => {
      const harness = buildSessionParityHarness(BASE_USERS, BASE_PROFILES, {
        refreshTokenResponses: {
          'rt-user-b': {
            access_token: USER_B_TOKEN,
            refresh_token: 'rt-user-b-rot',
            user: BASE_USERS[USER_B_TOKEN],
          },
        },
      });

      for (const runner of [
        (m: 'GET' | 'POST', p: string, o?: any) => runExpress(harness.expressApp, m, p, o),
        (m: 'GET' | 'POST', p: string, o?: any) => runWorker(harness.workerApp, m, p, o),
      ]) {
        // Explicit expected_user_id mismatch
        const bodyMismatch = await runner('POST', '/api/auth/refresh', {
          body: { refresh_token: 'rt-user-b', expected_user_id: USER_A_ID },
        });
        assert.equal(bodyMismatch.status, 403);
        assert.equal(bodyMismatch.body.code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN');

        // Bearer subject mismatch
        const bearerMismatch = await runner('POST', '/api/auth/refresh', {
          headers: { Authorization: `Bearer ${USER_A_DEVICE_1_TOKEN}` },
          body: { refresh_token: 'rt-user-b' },
        });
        assert.equal(bearerMismatch.status, 403);
        assert.equal(bearerMismatch.body.code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN');
      }
    },
  },
  {
    name: '10. Client single-flight refresh coalesces concurrent 401s, prevents logout-vs-refresh resurrection, blocks cross-account substitution & coordinates across tabs',
    run: async () => {
      // 10a. Single-flight deduplication: 3 simultaneous refreshes trigger ONLY 1 POST /api/auth/refresh
      const storage = new MemoryStorage();
      storage.setItem('access_token', USER_A_DEVICE_1_TOKEN);
      storage.setItem('refresh_token', 'rt-initial');
      let refreshNetworkCalls = 0;

      const rotatedToken = makeJwt({
        sub: USER_A_ID,
        iss: `https://${DEV_REF}.supabase.co/auth/v1`,
        ref: DEV_REF,
        session_id: 'sess-user-a-device-1',
        iat: NOW,
        exp: FUTURE_EXP,
        amr: [{ method: 'password', timestamp: NOW - 120 }],
      });

      const coord1 = createSessionCoordinator({
        getStorage: () => storage,
        getApiBaseUrl: () => 'http://local.test',
        isOnline: () => true,
        fetchFn: async (_url, init) => {
          refreshNetworkCalls += 1;
          assert.equal(init?.cache, 'no-store');
          await new Promise((r) => setTimeout(r, 25));
          return new Response(
            JSON.stringify({
              access_token: rotatedToken,
              refresh_token: 'rt-rotated',
              user: BASE_PROFILES[USER_A_ID],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
        onClearLocalSensitiveState: async () => {},
      });

      const [r1, r2, r3] = await Promise.all([
        coord1.refreshSessionSingleFlight({ failedAccessToken: USER_A_DEVICE_1_TOKEN }),
        coord1.refreshSessionSingleFlight({ failedAccessToken: USER_A_DEVICE_1_TOKEN }),
        coord1.refreshSessionSingleFlight({ failedAccessToken: USER_A_DEVICE_1_TOKEN }),
      ]);
      assert.equal(refreshNetworkCalls, 1, '3 concurrent 401 refreshes MUST coalesce into 1 network request');
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.equal(r3.ok, true);
      assert.equal(storage.getItem('access_token'), rotatedToken);
      assert.equal(storage.getItem('refresh_token'), 'rt-rotated');

      // 10b. Refresh-vs-logout race: stale refresh completing AFTER logout MUST NOT restore tokens!
      const raceStorage = new MemoryStorage();
      raceStorage.setItem('access_token', USER_A_DEVICE_1_TOKEN);
      raceStorage.setItem('refresh_token', 'rt-race');
      let resolveSlowRefresh!: (res: Response) => void;
      const slowRefreshPromise = new Promise<Response>((resolve) => {
        resolveSlowRefresh = resolve;
      });
      let logoutSentBearer = false;

      const raceCoord = createSessionCoordinator({
        getStorage: () => raceStorage,
        getApiBaseUrl: () => 'http://local.test',
        isOnline: () => true,
        fetchFn: async (url, init) => {
          if (url.endsWith('/api/auth/refresh')) {
            return slowRefreshPromise;
          }
          if (url.endsWith('/api/auth/logout')) {
            const headers = init?.headers as Record<string, string>;
            logoutSentBearer = headers?.Authorization === `Bearer ${USER_A_DEVICE_1_TOKEN}`;
            return new Response(
              JSON.stringify({
                success: true,
                server_revoked: true,
                supabase_signout_confirmed: true,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          throw new Error(`Unexpected URL ${url}`);
        },
        onClearLocalSensitiveState: async () => {},
      });

      const inFlightRefresh = raceCoord.refreshSessionSingleFlight({
        failedAccessToken: USER_A_DEVICE_1_TOKEN,
      });
      const logoutRes = await raceCoord.performLogout();
      assert.equal(logoutSentBearer, true, 'Client logout MUST send Authorization: Bearer token');
      assert.equal(logoutRes.serverRevoked, true);
      assert.equal(raceStorage.getItem('access_token'), null);

      // Now the slow refresh resolves late with new tokens — MUST be discarded!
      resolveSlowRefresh(
        new Response(
          JSON.stringify({
            access_token: rotatedToken,
            refresh_token: 'rt-resurrected',
            user: BASE_PROFILES[USER_A_ID],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      const staleRefreshResult = await inFlightRefresh;
      assert.equal(staleRefreshResult.ok, false);
      assert.equal(staleRefreshResult.staleEpoch, true);
      assert.equal(raceStorage.getItem('access_token'), null, 'Stale refresh must NEVER resurrect logged-out session');
      assert.equal(raceStorage.getItem('refresh_token'), null);

      // 10c. Client cross-account substitution detection
      const subStorage = new MemoryStorage();
      subStorage.setItem('access_token', USER_A_DEVICE_1_TOKEN);
      subStorage.setItem('refresh_token', 'rt-sub');
      let clearedOnSub = false;
      const subCoord = createSessionCoordinator({
        getStorage: () => subStorage,
        getApiBaseUrl: () => 'http://local.test',
        isOnline: () => true,
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              access_token: USER_B_TOKEN, // Different user subject!
              refresh_token: 'rt-user-b',
              user: BASE_PROFILES[USER_B_ID],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
        onClearLocalSensitiveState: async () => {
          clearedOnSub = true;
          subStorage.removeItem('access_token');
          subStorage.removeItem('refresh_token');
        },
      });
      const subResult = await subCoord.refreshSessionSingleFlight({
        failedAccessToken: USER_A_DEVICE_1_TOKEN,
      });
      assert.equal(subResult.ok, false);
      assert.equal(subResult.code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN');
      assert.equal(clearedOnSub, true);

      // 10d. Cross-tab coordination: reuse rotated token from sibling tab + react to logout signal
      const tabStorage = new MemoryStorage();
      tabStorage.setItem('access_token', rotatedToken); // Sibling tab already rotated token
      tabStorage.setItem('refresh_token', 'rt-rotated');
      let tabRefreshCalls = 0;
      const tabCoord = createSessionCoordinator({
        getStorage: () => tabStorage,
        getApiBaseUrl: () => 'http://local.test',
        isOnline: () => true,
        fetchFn: async () => {
          tabRefreshCalls += 1;
          throw new Error('Should not hit network when sibling tab already rotated token');
        },
        onClearLocalSensitiveState: async () => {},
      });
      const reused = await tabCoord.refreshSessionSingleFlight({
        failedAccessToken: USER_A_DEVICE_1_TOKEN,
      });
      assert.equal(reused.ok, true);
      assert.equal(reused.reusedFromOtherTab, true);
      assert.equal(tabRefreshCalls, 0);

      const epochBefore = tabCoord.getEpoch();
      assert.equal(
        tabCoord.handleCrossTabStorageEvent({
          key: AUTH_LOGOUT_SIGNAL_KEY,
          oldValue: null,
          newValue: String(Date.now()),
        }),
        'logout'
      );
      assert.ok(tabCoord.getEpoch() > epochBefore);
      assert.equal(
        tabCoord.handleCrossTabStorageEvent({
          key: 'access_token',
          oldValue: USER_A_DEVICE_1_TOKEN,
          newValue: USER_B_TOKEN,
        }),
        'account_changed'
      );

      // 10e. Non-refreshable 401 codes & cache/outbox hygiene
      assert.equal(shouldAttemptTokenRefresh('AUTH_SESSION_REVOKED'), false);
      assert.equal(shouldAttemptTokenRefresh('SESSION_CUTOFF_EXCEEDED'), false);
      assert.equal(shouldAttemptTokenRefresh('ADMIN_FRESH_AUTH_REQUIRED'), false);
      assert.equal(shouldAttemptTokenRefresh('AUTH_TOKEN_EXPIRED'), true);
      assert.equal(isAuthApiPath('/api/auth/logout'), true);
      assert.equal(isAuthApiPath('/api/auth/refresh'), true);
      assert.equal(
        shouldAllowOfflineCaching({
          path: '/api/auth/me',
          data: { id: USER_A_ID },
          cacheControlHeader: 'no-store',
        }),
        false
      );
    },
  },
  {
    name: '11. Supabase Security RPC adapter invokes exact E.2A RPCs, uses local signOut scope, and strips all secrets from audit metadata',
    run: async () => {
      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      const signOutCalls: Array<{ jwt: string; scope: unknown }> = [];

      const fakeAdmin = {
        rpc: async (fn: string, args: Record<string, unknown> = {}) => {
          rpcCalls.push({ fn, args });
          if (fn === 'wsd_check_session_security') {
            return {
              data: [
                {
                  out_has_pin: false,
                  out_is_session_revoked: false,
                  out_session_valid_after: null,
                  out_admin_fresh_auth_after: null,
                },
              ],
              error: null,
            };
          }
          if (fn === 'wsd_revoke_user_session') {
            return {
              data: [
                {
                  out_session_id: args.p_session_id,
                  out_revoked_at: new Date(NOW * 1000).toISOString(),
                  out_permanent_invalidation_confirmed: Boolean(args.p_permanent_invalidation_confirmed),
                  out_permanent_invalidation_confirmed_at: args.p_permanent_invalidation_confirmed
                    ? new Date(NOW * 1000).toISOString()
                    : null,
                },
              ],
              error: null,
            };
          }
          if (fn === 'wsd_write_security_audit_log') {
            return { data: 1, error: null };
          }
          return { data: null, error: { message: 'Unknown RPC' } };
        },
        auth: {
          admin: {
            signOut: async (jwt: string, scope?: 'global' | 'local' | 'others') => {
              signOutCalls.push({ jwt, scope });
              return { error: null };
            },
          },
        },
      };

      const adapter = createSupabaseSecurityRpcAdapter(fakeAdmin, 'express');

      const sec = await adapter.checkSessionSecurity({
        userId: USER_A_ID,
        sessionId: 'sess-rpc-check-01',
      });
      assert.equal(sec.error, null);
      assert.equal(sec.state?.is_session_revoked, false);

      const rev = await adapter.revokeUserSession({
        userId: USER_A_ID,
        sessionId: 'sess-rpc-check-01',
        reason: 'logout',
        permanentInvalidationConfirmed: true,
        invalidationSource: 'supabase_signout_verified',
      });
      assert.equal(rev.error, null);
      assert.equal(rev.row?.permanent_invalidation_confirmed, true);

      const so = await adapter.signOutLocalSession('jwt-value-for-signout');
      assert.equal(so.error, null);
      assert.equal(signOutCalls.length, 1);
      assert.equal(signOutCalls[0].scope, 'local');

      await adapter.writeSecurityAuditLog({
        eventType: 'session_logout',
        outcome: 'revoked',
        actorUserId: USER_A_ID,
        sessionId: 'sess-rpc-check-01',
        reasonCode: 'LOGOUT_CONFIRMED',
        metadata: {
          scope: 'local',
          http_status: 200,
          password: 'SECRET_PASSWORD',
          pin: '123456',
          access_token: 'SECRET_TOKEN',
          refresh_token: 'SECRET_RT',
          email: 'leak@example.com',
          otp: '999999',
        },
      });

      const auditCall = rpcCalls.find((c) => c.fn === 'wsd_write_security_audit_log');
      assert.ok(auditCall);
      const sentMeta = auditCall!.args.p_metadata as Record<string, unknown>;
      assert.deepEqual(sentMeta, { scope: 'local', http_status: 200 });
      assert.equal(
        Object.keys(
          sanitizeSecurityAuditMetadata({
            password: 'x',
            pin: 'y',
            token: 'z',
            email: 'a@b.c',
          })
        ).length,
        0
      );
    },
  },
  {
    name: '12. DEV isolation (nsneeisugsqdymbadkeh only) & DEV Payment Kill Switch remain intact',
    run: () => {
      const devCfg = evaluateSupabaseConfig({
        WSD_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: DEV_REF,
        SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_synthetic_key_1234567890',
        SUPABASE_SECRET_KEY: 'sb_secret_dev_synthetic_key_1234567890',
      });
      assert.equal(devCfg.diagnostic.ok, true);
      assert.equal(devCfg.config?.projectRef, DEV_REF);

      const prodBlocked = evaluateSupabaseConfig({
        WSD_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: DEV_REF,
        SUPABASE_URL: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_prod_synthetic_key_1234567890',
        SUPABASE_SECRET_KEY: 'sb_secret_prod_synthetic_key_1234567890',
      });
      assert.equal(prodBlocked.diagnostic.ok, false);
      assert.equal(prodBlocked.config, null);
      assert.equal(prodBlocked.diagnostic.code, 'PRODUCTION_TARGET_BLOCKED_IN_DEV');

      const paySafety = evaluateServerPaymentSafety({
        WSD_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: DEV_REF,
        SUPABASE_URL: `https://${DEV_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dev_synthetic_key_1234567890',
        SUPABASE_SECRET_KEY: 'sb_secret_dev_synthetic_key_1234567890',
      });
      assert.equal(paySafety.paymentsEnabled, false);
    },
  },
];

async function main() {
  let passed = 0;
  let failed = 0;

  console.log('\n=== WSD APP — Phase 03.2.4E.2B Session & Logout Security Test Suite ===\n');
  for (const t of tests) {
    try {
      await t.run();
      passed += 1;
      console.log(`PASS  ${t.name}`);
    } catch (err: any) {
      failed += 1;
      console.error(`FAIL  ${t.name}`);
      console.error(`      ${err?.stack || err}`);
    }
  }

  console.log(`\nSummary: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main();
