/**
 * Phase 03.2.4E.2C — Balance PIN Security Regression Suite
 * --------------------------------------------------------
 * Strictly uses in-memory mocks and synthetic fixtures.
 * Never mutates live Supabase DEV or Production accounts, PINs, or data.
 *
 * Covers Express AND Cloudflare Worker parity for:
 *  1. PBKDF2-HMAC-SHA256 hash compatibility (100,000 iterations, random 16-byte salt,
 *     256-bit pepper, constant-time compare, strict 4-digit validation, Express === Worker).
 *  2. Missing/weak/placeholder BALANCE_PIN_PEPPER fails closed (503 PIN_PEPPER_UNAVAILABLE).
 *  3. Legacy `user_metadata.balance_pin_hash` is NEVER trusted, NEVER migrated, and requires
 *     verified fresh password reauthentication before setting a new PIN.
 *  4. Incorrect PIN atomic attempt tracking, 5-attempt lockout (429 PIN_LOCKED_OUT + Retry-After),
 *     and distributed rate limiting (`wsd_consume_rate_limit`).
 *  5. Concurrency & replay protection: parallel superseded attempt, expired attempt,
 *     replayed consumed attempt, and PIN-version mismatch after replacement NEVER grant
 *     PIN authorization and NEVER clear newer failed attempts or lockouts.
 *  6. Short-lived PIN authorization token binding (user, session_id, pin_auth_generation,
 *     pin_version), expiry, cross-device rejection, logout/session revocation invalidation,
 *     and immediate invalidation after PIN replacement/reset.
 *  7. Direct API bypass blocked on `/api/financial-balance` and privileged `/api/financial-summary`
 *     while intentionally public transparency endpoints remain accessible without PIN.
 *  8. Google-only accounts blocked from password injection / PIN setup & reset (fail closed 403),
 *     legacy `@wsd.local` username accounts remain compatible, and account substitution is rejected.
 *  9. Audit log sanitization (zero PIN/hash/salt/pepper/password/token leakage) & offline/cache
 *     protection (`Cache-Control: private, no-store`, `shouldAllowOfflineCaching === false`,
 *     Workbox `NetworkOnly`).
 * 10. Protected controls preserved: DEV isolation, admin reset/role promotion remain disabled (503).
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { Hono } from 'hono';

import type { HonoBindings, WorkerEnv } from '../worker/types';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createProfilesRouter } from '../server/routers/profiles';
import { createWorkerProfilesRoutes } from '../worker/routes/profiles';
import { createFinancialRouter } from '../server/routers/financial';
import { createWorkerFinancialRoutes } from '../worker/routes/financial';
import { createAuthRouter } from '../server/auth/routes';
import { createWorkerAuthRoutes } from '../worker/routes/auth';
import {
  ACCESS_SCOPE_HEADER,
  ACCESS_SCOPE_PRIVILEGED,
  ACCESS_SCOPE_PUBLIC,
  shouldAllowOfflineCaching,
} from '../shared/dataPrivacy';
import {
  constantTimeEqualBytes,
  deriveBalancePinHashHex,
  generateRandomPinSaltHex,
  isValidFourDigitPin,
  PIN_AUTH_HEADER,
  PIN_HASH_ALGORITHM,
  PIN_LOCKOUT_SECONDS,
  PIN_MAX_ATTEMPTS,
  PIN_PBKDF2_ITERATIONS,
  resolveBalancePinPepper,
  verifyBalancePinHash,
  type BeginPinAttemptResult,
  type CompletePinSuccessResult,
  type PinRateLimitResult,
  type PinSecurityRpcDeps,
  type SetUserPinResult,
} from '../shared/balancePinSecurity';
import {
  sanitizeSecurityAuditMetadata,
  type SecurityAuditEvent,
  type SessionSecurityState,
} from '../shared/authSecurity';
import {
  createSessionCoordinator,
  type StorageLike,
} from '../shared/sessionCoordinator';

const DEV_REF = 'nsneeisugsqdymbadkeh';
const VALID_PEPPER = '4a8f1c9e2b7d0365e1f4a8c2d9b703654a8f1c9e2b7d0365e1f4a8c2d9b70365';

function toBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function makeSyntheticJwt(claims: Record<string, any>): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = toBase64Url(JSON.stringify(claims));
  return `${header}.${payload}.synthetic_sig`;
}

interface MockPinRow {
  has_pin: boolean;
  pin_hash: string | null;
  pin_salt: string | null;
  pin_hash_algorithm: string | null;
  pin_iterations: number | null;
  pin_version: number;
  pin_auth_generation: number;
  pin_failed_attempts: number;
  pin_locked_until_ms: number | null;
  active_attempt_id: string | null;
  active_attempt_version: number | null;
  active_attempt_expires_at_ms: number | null;
  active_attempt_consumed: boolean;
}

class InMemorySecurityDb {
  nowSec: number;
  pinRows = new Map<string, MockPinRow>();
  revokedSessions = new Set<string>();
  rateLimitCounts = new Map<string, number>();
  auditLogs: SecurityAuditEvent[] = [];
  rateLimitMaxOverride: number | null = null;
  beginHook: ((userId: string) => Promise<void> | void) | null = null;

  constructor(nowSec: number) {
    this.nowSec = nowSec;
  }

  getRow(userId: string): MockPinRow {
    let row = this.pinRows.get(userId);
    if (!row) {
      row = {
        has_pin: false,
        pin_hash: null,
        pin_salt: null,
        pin_hash_algorithm: null,
        pin_iterations: null,
        pin_version: 0,
        pin_auth_generation: 0,
        pin_failed_attempts: 0,
        pin_locked_until_ms: null,
        active_attempt_id: null,
        active_attempt_version: null,
        active_attempt_expires_at_ms: null,
        active_attempt_consumed: false,
      };
      this.pinRows.set(userId, row);
    }
    return row;
  }

  getSessionSecurityState(userId: string, sessionId: string): SessionSecurityState {
    const row = this.getRow(userId);
    return {
      is_session_revoked: this.revokedSessions.has(`${userId}:${sessionId}`),
      session_valid_after: null,
      admin_fresh_auth_after: null,
      has_pin: row.has_pin,
      pin_version: row.pin_version,
      pin_auth_generation: row.pin_auth_generation,
      pin_locked_until:
        row.pin_locked_until_ms && row.pin_locked_until_ms > this.nowSec * 1000
          ? new Date(row.pin_locked_until_ms).toISOString()
          : null,
    };
  }

  createRpcDeps(): PinSecurityRpcDeps {
    return {
      consumeRateLimit: async ({ bucketKey, maxAttempts, lockoutSeconds }) => {
        const cap = this.rateLimitMaxOverride ?? maxAttempts;
        const count = (this.rateLimitCounts.get(bucketKey) ?? 0) + 1;
        this.rateLimitCounts.set(bucketKey, count);
        const allowed = count <= cap;
        const row: PinRateLimitResult = {
          allowed,
          attempt_count: count,
          remaining_attempts: Math.max(0, cap - count),
          retry_after_seconds: allowed ? 0 : lockoutSeconds,
          locked_until: allowed ? null : new Date((this.nowSec + lockoutSeconds) * 1000).toISOString(),
        };
        return { row, error: null };
      },

      beginPinAttempt: async ({
        userId,
        maxAttempts = PIN_MAX_ATTEMPTS,
        lockoutSeconds = PIN_LOCKOUT_SECONDS,
        attemptTtlSeconds = 30,
      }) => {
        const row = this.getRow(userId);
        const nowMs = this.nowSec * 1000;

        if (!row.has_pin || !row.pin_hash) {
          const out: BeginPinAttemptResult = {
            allowed: false,
            has_pin: false,
            attempt_id: null,
            pin_version: null,
            pin_hash: null,
            pin_salt: null,
            pin_hash_algorithm: null,
            pin_iterations: null,
            failed_attempts: row.pin_failed_attempts,
            locked_until: null,
            retry_after_seconds: 0,
          };
          return { row: out, error: null };
        }

        if (row.pin_locked_until_ms && row.pin_locked_until_ms > nowMs) {
          const out: BeginPinAttemptResult = {
            allowed: false,
            has_pin: true,
            attempt_id: null,
            pin_version: row.pin_version,
            pin_hash: null,
            pin_salt: null,
            pin_hash_algorithm: null,
            pin_iterations: null,
            failed_attempts: row.pin_failed_attempts,
            locked_until: new Date(row.pin_locked_until_ms).toISOString(),
            retry_after_seconds: Math.max(1, Math.ceil((row.pin_locked_until_ms - nowMs) / 1000)),
          };
          return { row: out, error: null };
        }

        if (row.pin_locked_until_ms && row.pin_locked_until_ms <= nowMs) {
          row.pin_failed_attempts = 0;
          row.pin_locked_until_ms = null;
        }

        row.pin_failed_attempts += 1;
        if (row.pin_failed_attempts >= maxAttempts) {
          row.pin_locked_until_ms = nowMs + lockoutSeconds * 1000;
        }

        const attemptId = crypto.randomUUID();
        row.active_attempt_id = attemptId;
        row.active_attempt_version = row.pin_version;
        row.active_attempt_expires_at_ms = nowMs + attemptTtlSeconds * 1000;
        row.active_attempt_consumed = false;

        const out: BeginPinAttemptResult = {
          allowed: true,
          has_pin: true,
          attempt_id: attemptId,
          pin_version: row.pin_version,
          pin_hash: row.pin_hash,
          pin_salt: row.pin_salt,
          pin_hash_algorithm: row.pin_hash_algorithm,
          pin_iterations: row.pin_iterations,
          failed_attempts: row.pin_failed_attempts,
          locked_until: row.pin_locked_until_ms ? new Date(row.pin_locked_until_ms).toISOString() : null,
          retry_after_seconds: row.pin_locked_until_ms
            ? Math.max(1, Math.ceil((row.pin_locked_until_ms - nowMs) / 1000))
            : 0,
        };

        if (this.beginHook) {
          await this.beginHook(userId);
        }

        return { row: out, error: null };
      },

      completePinSuccess: async ({ userId, attemptId, pinVersion }) => {
        const row = this.getRow(userId);
        const nowMs = this.nowSec * 1000;

        if (!row.has_pin || !row.pin_hash) {
          return {
            row: { completed: false, reason_code: 'PIN_NOT_CONFIGURED', pin_version: null, pin_auth_generation: null },
            error: null,
          };
        }
        if (row.pin_version !== pinVersion) {
          return {
            row: { completed: false, reason_code: 'PIN_VERSION_MISMATCH', pin_version: row.pin_version, pin_auth_generation: row.pin_auth_generation },
            error: null,
          };
        }
        if (row.active_attempt_id !== attemptId || row.active_attempt_version !== pinVersion) {
          return {
            row: { completed: false, reason_code: 'PIN_ATTEMPT_STALE_OR_SUPERSEDED', pin_version: row.pin_version, pin_auth_generation: row.pin_auth_generation },
            error: null,
          };
        }
        if (row.active_attempt_consumed) {
          return {
            row: { completed: false, reason_code: 'PIN_ATTEMPT_ALREADY_CONSUMED', pin_version: row.pin_version, pin_auth_generation: row.pin_auth_generation },
            error: null,
          };
        }
        if (!row.active_attempt_expires_at_ms || row.active_attempt_expires_at_ms <= nowMs) {
          return {
            row: { completed: false, reason_code: 'PIN_ATTEMPT_EXPIRED', pin_version: row.pin_version, pin_auth_generation: row.pin_auth_generation },
            error: null,
          };
        }

        row.pin_failed_attempts = 0;
        row.pin_locked_until_ms = null;
        row.active_attempt_consumed = true;

        const out: CompletePinSuccessResult = {
          completed: true,
          reason_code: 'OK',
          pin_version: row.pin_version,
          pin_auth_generation: row.pin_auth_generation,
        };
        return { row: out, error: null };
      },

      setUserPin: async ({ userId, pinHash, pinSalt, pinIterations, pinHashAlgorithm = PIN_HASH_ALGORITHM }) => {
        const row = this.getRow(userId);
        row.has_pin = true;
        row.pin_hash = pinHash;
        row.pin_salt = pinSalt;
        row.pin_hash_algorithm = pinHashAlgorithm;
        row.pin_iterations = pinIterations;
        row.pin_version += 1;
        row.pin_auth_generation += 1;
        row.pin_failed_attempts = 0;
        row.pin_locked_until_ms = null;
        row.active_attempt_id = null;
        row.active_attempt_version = null;
        row.active_attempt_expires_at_ms = null;
        row.active_attempt_consumed = false;

        const out: SetUserPinResult = {
          pin_version: row.pin_version,
          pin_auth_generation: row.pin_auth_generation,
        };
        return { row: out, error: null };
      },

      writeSecurityAuditLog: async (event) => {
        this.auditLogs.push({
          ...event,
          metadata: sanitizeSecurityAuditMetadata(event.metadata),
        });
      },
    };
  }
}

function createMockFinancialDb() {
  const tables: Record<string, any[]> = {
    seil_periods: [
      { id: 'seil-2', name: 'សីល ២', date_range_text: 'មិថុនា 2026', previous_balance: 500000, created_at: '2026-06-15T00:00:00Z' },
      { id: 'seil-1', name: 'សីល ១', date_range_text: 'ឧសភា 2026', previous_balance: 100000, created_at: '2026-05-15T00:00:00Z' },
    ],
    financial_records: [
      { id: 'f-pub-1', seil_id: 'seil-2', type: 'income', description: 'Public Offering', amount: 200000, record_date: '2026-06-16', note: null, is_high_level: false, notify_public: true, created_at: '2026-06-16T00:00:00Z' },
      { id: 'f-priv-2', seil_id: 'seil-2', type: 'income', description: 'Private Reserve', amount: 800000, record_date: '2026-06-17', note: null, is_high_level: false, notify_public: false, created_at: '2026-06-17T00:00:00Z' },
      { id: 'f-priv-3', seil_id: 'seil-2', type: 'expense', description: 'Private Utility', amount: 150000, record_date: '2026-06-18', note: null, is_high_level: false, notify_public: false, created_at: '2026-06-18T00:00:00Z' },
    ],
    profiles: [
      { id: 'admin-1', email: 'admin@watsnaydouch.test', role: 'admin', full_name: 'Admin One', created_at: '2026-01-01T00:00:00Z' },
      { id: 'legacy-1', email: 'monk_legacy@wsd.local', role: 'admin', full_name: 'Legacy Admin', created_at: '2026-01-01T00:00:00Z' },
      { id: 'google-1', email: 'googleuser@gmail.com', role: 'user', full_name: 'Google User', created_at: '2026-01-01T00:00:00Z' },
    ],
  };

  function makeBuilder(table: string) {
    const eqFilters: Array<[string, any]> = [];
    const execute = async () => {
      const rows = (tables[table] || []).filter((r) => eqFilters.every(([k, v]) => r[k] === v));
      return { data: rows, error: null };
    };
    const builder: any = {
      select: () => builder,
      eq: (col: string, val: any) => {
        eqFilters.push([col, val]);
        return builder;
      },
      order: () => builder,
      range: async (from:number,to:number) => {
        const result = await execute();
        if (result.error || !Array.isArray(result.data)) return result;
        return {...result,count:result.data.length,data:result.data.slice(from,to+1)};
      },
      maybeSingle: async () => {
        const res = await execute();
        return { data: res.data[0] ?? null, error: null };
      },
      single: async () => {
        const res = await execute();
        return { data: res.data[0] ?? null, error: null };
      },
      then: (resolve: any, reject: any) => execute().then(resolve, reject),
    };
    return builder;
  }

  return {
    from: (table: string) => makeBuilder(table),
    auth: {
      admin: {
        updateUserById: async () => ({ data: {}, error: null }),
      },
    },
  };
}

interface TestHarnessConfig {
  secDb: InMemorySecurityDb;
  pepper: () => string | undefined;
  passwords: Record<string, { userId: string; password: string }>;
  usersByToken: Record<string, any>;
  profilesById: Record<string, any>;
}

async function buildExpressHarness(cfg: TestHarnessConfig) {
  const finDb = createMockFinancialDb();
  const rpcDeps = cfg.secDb.createRpcDeps();

  const authMw = createExpressAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: async (token) => {
      const u = cfg.usersByToken[token] ?? null;
      return { user: u, error: u ? null : { message: 'Invalid token' } };
    },
    getProfileById: async (userId) => {
      const p = cfg.profilesById[userId] ?? null;
      return { profile: p, error: p ? null : { code: 'PGRST116' } };
    },
    checkSessionSecurity: async ({ userId, sessionId }) => ({
      state: cfg.secDb.getSessionSecurityState(userId, sessionId),
      error: null,
    }),
    auditLog: rpcDeps.writeSecurityAuditLog,
    nowSeconds: () => cfg.secDb.nowSec,
  });

  const app = express();
  app.use(express.json());
  app.use(
    '/api/auth',
    createAuthRouter({
      getExpectedProjectRef: () => DEV_REF,
      getUserByToken: async (token) => {
        const u = cfg.usersByToken[token] ?? null;
        return { user: u, error: u ? null : { message: 'Invalid token' } };
      },
      getProfileById: async (userId) => {
        const p = cfg.profilesById[userId] ?? null;
        return { profile: p, error: p ? null : { code: 'PGRST116' } };
      },
      checkSessionSecurity: async ({ userId, sessionId }) => ({
        state: cfg.secDb.getSessionSecurityState(userId, sessionId),
        error: null,
      }),
      revokeUserSession: async ({ userId, sessionId }) => {
        cfg.secDb.revokedSessions.add(`${userId}:${sessionId}`);
        return {
          row: {
            session_id: sessionId,
            revoked_at: new Date(cfg.secDb.nowSec * 1000).toISOString(),
            permanent_invalidation_confirmed: true,
            permanent_invalidation_confirmed_at: new Date(cfg.secDb.nowSec * 1000).toISOString(),
          },
          error: null,
        };
      },
      signOutLocalSession: async () => ({ error: null }),
      auditLog: rpcDeps.writeSecurityAuditLog,
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );
  app.use(
    '/api/profiles',
    createProfilesRouter({
      requireAuth: authMw.requireAuth,
      requireAdmin: authMw.requireAdmin,
      getSupabaseAdmin: () => finDb as any,
      getAuthUserById: async (userId) => {
        const found = Object.values(cfg.usersByToken).find((u) => u?.id === userId) ?? null;
        return { user: found, error: found ? null : { message: 'User not found', status: 404 } };
      },
      getBalancePinPepper: () => cfg.pepper(),
      getPinSecurityRpc: () => rpcDeps,
      verifyPasswordForUser: async ({ email, password }) => {
        const entry = cfg.passwords[email];
        if (!entry || entry.password !== password) {
          return { verifiedUserId: null, error: { message: 'Invalid login credentials', status: 400 } };
        }
        return { verifiedUserId: entry.userId, error: null };
      },
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );
  app.use(
    '/api',
    createFinancialRouter({
      getAdminClient: () => finDb,
      getDirectClient: () => finDb,
      requireAuth: authMw.requireAuth,
      requireAdmin: authMw.requireAdmin,
      resolveOptionalAuth: authMw.resolveOptionalAuth as any,
      getBalancePinPepper: () => cfg.pepper(),
      auditLog: rpcDeps.writeSecurityAuditLog,
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    request: (p: string, init?: RequestInit) => fetch(`${baseUrl}${p}`, init),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function buildWorkerHarness(cfg: TestHarnessConfig) {
  const finDb = createMockFinancialDb();
  const rpcDeps = cfg.secDb.createRpcDeps();

  const authMw = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: async (_env, token) => {
      const u = cfg.usersByToken[token] ?? null;
      return { user: u, error: u ? null : { message: 'Invalid token' } };
    },
    getProfileById: async (_env, userId) => {
      const p = cfg.profilesById[userId] ?? null;
      return { profile: p, error: p ? null : { code: 'PGRST116' } };
    },
    checkSessionSecurity: async (_env, { userId, sessionId }) => ({
      state: cfg.secDb.getSessionSecurityState(userId, sessionId),
      error: null,
    }),
    auditLog: async (_env, ev) => {
      await rpcDeps.writeSecurityAuditLog?.(ev);
    },
    nowSeconds: () => cfg.secDb.nowSec,
  });

  const app = new Hono<HonoBindings>();
  app.route(
    '/api/auth',
    createWorkerAuthRoutes({
      getExpectedProjectRef: () => DEV_REF,
      getUserByToken: async (_env, token) => {
        const u = cfg.usersByToken[token] ?? null;
        return { user: u, error: u ? null : { message: 'Invalid token' } };
      },
      getProfileById: async (_env, userId) => {
        const p = cfg.profilesById[userId] ?? null;
        return { profile: p, error: p ? null : { code: 'PGRST116' } };
      },
      checkSessionSecurity: async (_env, { userId, sessionId }) => ({
        state: cfg.secDb.getSessionSecurityState(userId, sessionId),
        error: null,
      }),
      revokeUserSession: async (_env, { userId, sessionId }) => {
        cfg.secDb.revokedSessions.add(`${userId}:${sessionId}`);
        return {
          row: {
            session_id: sessionId,
            revoked_at: new Date(cfg.secDb.nowSec * 1000).toISOString(),
            permanent_invalidation_confirmed: true,
            permanent_invalidation_confirmed_at: new Date(cfg.secDb.nowSec * 1000).toISOString(),
          },
          error: null,
        };
      },
      signOutLocalSession: async () => ({ error: null }),
      auditLog: async (_env, ev) => {
        await rpcDeps.writeSecurityAuditLog?.(ev);
      },
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );
  app.route(
    '/api/profiles',
    createWorkerProfilesRoutes({
      requireAuth: authMw.requireAuth,
      requireAdmin: authMw.requireAdmin,
      getSupabaseAdmin: () => finDb as any,
      getAuthUserById: async (_env, userId) => {
        const found = Object.values(cfg.usersByToken).find((u) => u?.id === userId) ?? null;
        return { user: found, error: found ? null : { message: 'User not found', status: 404 } };
      },
      getBalancePinPepper: () => cfg.pepper(),
      getPinSecurityRpc: () => rpcDeps,
      verifyPasswordForUser: async (_env, { email, password }) => {
        const entry = cfg.passwords[email];
        if (!entry || entry.password !== password) {
          return { verifiedUserId: null, error: { message: 'Invalid login credentials', status: 400 } };
        }
        return { verifiedUserId: entry.userId, error: null };
      },
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );
  app.route(
    '/api',
    createWorkerFinancialRoutes({
      getAdminClient: () => finDb,
      getDirectClient: () => finDb,
      requireAuth: authMw.requireAuth,
      requireAdmin: authMw.requireAdmin,
      resolveOptionalAuth: authMw.resolveOptionalAuth as any,
      getBalancePinPepper: () => cfg.pepper(),
      auditLog: async (_env, ev) => {
        await rpcDeps.writeSecurityAuditLog?.(ev);
      },
      nowSeconds: () => cfg.secDb.nowSec,
    })
  );

  const env = {} as WorkerEnv;
  return {
    request: (p: string, init?: RequestInit) => app.fetch(new Request(`https://worker.test${p}`, init), env),
  };
}

let passed = 0;
let failed = 0;

async function runTest(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error('  ', err?.stack || err?.message || err);
  }
}

async function main() {
  const baseNow = Math.floor(Date.now() / 1000);
  const exp = baseNow + 3600;

  const ADMIN_DEV1_TOKEN = makeSyntheticJwt({
    sub: 'admin-1',
    iss: `https://${DEV_REF}.supabase.co/auth/v1`,
    ref: DEV_REF,
    session_id: 'sess-admin-dev1',
    amr: [{ method: 'password', timestamp: baseNow - 60 }],
    exp,
  });
  const ADMIN_DEV2_TOKEN = makeSyntheticJwt({
    sub: 'admin-1',
    iss: `https://${DEV_REF}.supabase.co/auth/v1`,
    ref: DEV_REF,
    session_id: 'sess-admin-dev2',
    amr: [{ method: 'password', timestamp: baseNow - 60 }],
    exp,
  });
  const LEGACY_ADMIN_TOKEN = makeSyntheticJwt({
    sub: 'legacy-1',
    iss: `https://${DEV_REF}.supabase.co/auth/v1`,
    ref: DEV_REF,
    session_id: 'sess-legacy-1',
    amr: [{ method: 'password', timestamp: baseNow - 60 }],
    exp,
  });
  const GOOGLE_USER_TOKEN = makeSyntheticJwt({
    sub: 'google-1',
    iss: `https://${DEV_REF}.supabase.co/auth/v1`,
    ref: DEV_REF,
    session_id: 'sess-google-1',
    amr: [{ method: 'oauth', timestamp: baseNow - 60 }],
    exp,
  });

  const legacySha256Hash = crypto.createHash('sha256').update('legacy-1:1234').digest('hex');

  const usersByToken: Record<string, any> = {
    [ADMIN_DEV1_TOKEN]: {
      id: 'admin-1',
      email: 'admin@watsnaydouch.test',
      app_metadata: { provider: 'email', providers: ['email'] },
      identities: [{ provider: 'email', user_id: 'admin-1' }],
      user_metadata: {},
    },
    [ADMIN_DEV2_TOKEN]: {
      id: 'admin-1',
      email: 'admin@watsnaydouch.test',
      app_metadata: { provider: 'email', providers: ['email'] },
      identities: [{ provider: 'email', user_id: 'admin-1' }],
      user_metadata: {},
    },
    [LEGACY_ADMIN_TOKEN]: {
      id: 'legacy-1',
      email: 'monk_legacy@wsd.local',
      app_metadata: { provider: 'email', providers: ['email'] },
      identities: [{ provider: 'email', user_id: 'legacy-1' }],
      // Untrusted legacy SHA-256 hash stored in user_metadata
      user_metadata: { balance_pin_hash: legacySha256Hash },
    },
    [GOOGLE_USER_TOKEN]: {
      id: 'google-1',
      email: 'googleuser@gmail.com',
      app_metadata: { provider: 'google', providers: ['google'] },
      identities: [{ provider: 'google', user_id: 'google-1' }],
      user_metadata: {},
    },
  };

  const profilesById: Record<string, any> = {
    'admin-1': { id: 'admin-1', email: 'admin@watsnaydouch.test', role: 'admin', full_name: 'Admin One' },
    'legacy-1': { id: 'legacy-1', email: 'monk_legacy@wsd.local', role: 'admin', full_name: 'Legacy Admin' },
    'google-1': { id: 'google-1', email: 'googleuser@gmail.com', role: 'user', full_name: 'Google User' },
  };

  // Test 1: PBKDF2-HMAC-SHA256 hash compatibility, 4-digit enforcement & constant-time compare
  await runTest('1. PBKDF2-HMAC-SHA256 100k iterations, random salt, 256-bit pepper & 4-digit enforcement', async () => {
    assert.equal(PIN_PBKDF2_ITERATIONS, 100_000);
    assert.equal(isValidFourDigitPin('0429'), true);
    assert.equal(isValidFourDigitPin('123'), false);
    assert.equal(isValidFourDigitPin('12345'), false);
    assert.equal(isValidFourDigitPin('12a4'), false);
    assert.equal(isValidFourDigitPin('១២៣៤'), false);
    assert.equal(isValidFourDigitPin(1234 as any), false);

    const pepperRes = resolveBalancePinPepper(VALID_PEPPER);
    assert.equal(pepperRes.ok, true);
    const salt1 = generateRandomPinSaltHex();
    const salt2 = generateRandomPinSaltHex();
    assert.match(salt1, /^[0-9a-f]{32}$/);
    assert.notEqual(salt1, salt2);

    const hashA = await deriveBalancePinHashHex({
      userId: 'admin-1',
      pin: '2580',
      saltHex: salt1,
      iterations: PIN_PBKDF2_ITERATIONS,
      pepperBytes: pepperRes.pepperBytes,
    });
    const hashB = await deriveBalancePinHashHex({
      userId: 'admin-1',
      pin: '2580',
      saltHex: salt1,
      iterations: PIN_PBKDF2_ITERATIONS,
      pepperBytes: pepperRes.pepperBytes,
    });
    assert.match(hashA, /^[0-9a-f]{64}$/);
    assert.equal(hashA, hashB, 'Deterministic PBKDF2 output for Express & Worker parity');

    // Cross-check against Node native crypto.pbkdf2Sync to guarantee pure Web Crypto fidelity
    const hmacKey = crypto
      .createHmac('sha256', Buffer.from(pepperRes.pepperBytes))
      .update('wsd:balance-pin:v1:admin-1:2580')
      .digest();
    const nativeDerived = crypto
      .pbkdf2Sync(hmacKey, Buffer.from(salt1, 'hex'), 100_000, 32, 'sha256')
      .toString('hex');
    assert.equal(hashA, nativeDerived, 'Web Crypto PBKDF2 must match native PBKDF2-HMAC-SHA256 byte-for-byte');

    const okCheck = await verifyBalancePinHash({
      userId: 'admin-1',
      pin: '2580',
      storedHashHex: hashA,
      storedSaltHex: salt1,
      algorithm: PIN_HASH_ALGORITHM,
      iterations: 100_000,
      pepperBytes: pepperRes.pepperBytes,
    });
    assert.equal(okCheck.ok && okCheck.matched, true);

    const badCheck = await verifyBalancePinHash({
      userId: 'admin-1',
      pin: '2581',
      storedHashHex: hashA,
      storedSaltHex: salt1,
      algorithm: PIN_HASH_ALGORITHM,
      iterations: 100_000,
      pepperBytes: pepperRes.pepperBytes,
    });
    assert.equal(badCheck.ok && badCheck.matched, false);

    // Unsupported >100k iteration count fails closed
    const unsupportedIter = await verifyBalancePinHash({
      userId: 'admin-1',
      pin: '2580',
      storedHashHex: hashA,
      storedSaltHex: salt1,
      algorithm: PIN_HASH_ALGORITHM,
      iterations: 200_000,
      pepperBytes: pepperRes.pepperBytes,
    });
    assert.equal(unsupportedIter.ok, false);

    assert.equal(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
    assert.equal(constantTimeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
    assert.equal(constantTimeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false);
  });

  // Test 2: Missing / weak / placeholder pepper fails closed across Express & Worker
  await runTest('2. Missing, weak, or placeholder BALANCE_PIN_PEPPER fails closed (503) on Express & Worker', async () => {
    assert.equal(resolveBalancePinPepper(undefined).ok, false);
    assert.equal(resolveBalancePinPepper('').ok, false);
    assert.equal(resolveBalancePinPepper('short-pepper').ok, false);
    assert.equal(resolveBalancePinPepper('replace_with_64_char_random_hex_secret_1234567890abcdef12345678').ok, false);
    assert.equal(resolveBalancePinPepper('a'.repeat(64)).ok, false);

    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => undefined,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'Password123!' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const resVerify = await requester('/api/profiles/me/verify-pin', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '1234' }),
        });
        assert.equal(resVerify.status, 503, label);
        assert.equal(((await resVerify.json()) as any).code, 'PIN_PEPPER_UNAVAILABLE', label);

        const resSet = await requester('/api/profiles/me/balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_password: 'Password123!', new_pin: '1234' }),
        });
        assert.equal(resSet.status, 503, label);
        assert.equal(((await resSet.json()) as any).code, 'PIN_PEPPER_UNAVAILABLE', label);

        const resBal = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(resBal.status, 503, label);
        assert.equal(((await resBal.json()) as any).code, 'PIN_PEPPER_UNAVAILABLE', label);
      }
    } finally {
      await srv.close();
    }
  });

  // Test 3: Legacy user_metadata.balance_pin_hash is never trusted or auto-migrated
  await runTest('3. Legacy user_metadata.balance_pin_hash is never trusted/auto-migrated; legacy @wsd.local sets new PIN with fresh password reauth', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'monk_legacy@wsd.local': { userId: 'legacy-1', password: 'LegacyPass!99' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const meRes = await requester('/api/auth/me', {
          headers: { Authorization: `Bearer ${LEGACY_ADMIN_TOKEN}` },
        });
        assert.equal(meRes.status, 200, label);
        const me = (await meRes.json()) as any;
        assert.equal(me.has_balance_pin, false, `${label} must NOT trust user_metadata.balance_pin_hash`);
        assert.equal(me.legacy_pin_replacement_required, true, label);

        // Attempting to verify legacy PIN '1234' fails closed with PIN_NOT_CONFIGURED
        const verifyOld = await requester('/api/profiles/me/verify-pin', {
          method: 'POST',
          headers: { Authorization: `Bearer ${LEGACY_ADMIN_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '1234' }),
        });
        assert.equal(verifyOld.status, 403, label);
        assert.equal(((await verifyOld.json()) as any).code, 'PIN_NOT_CONFIGURED', label);

        // Setting new PIN without current_password fails closed
        const setNoPwd = await requester('/api/profiles/me/balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${LEGACY_ADMIN_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ new_pin: '4321' }),
        });
        assert.equal(setNoPwd.status, 400, label);
        assert.equal(((await setNoPwd.json()) as any).code, 'CURRENT_PASSWORD_REQUIRED', label);
      }

      // Legacy @wsd.local account succeeds with verified fresh password reauth
      const setOk = await srv.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${LEGACY_ADMIN_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'LegacyPass!99', new_pin: '4321' }),
      });
      assert.equal(setOk.status, 200);
      const savedBody = (await setOk.json()) as any;
      assert.equal(savedBody.has_balance_pin, true);
      assert.equal(savedBody.pin_version, 1);

      // Verify on Worker that the Express-derived PBKDF2 hash validates cleanly (Express <-> Worker hash compatibility!)
      const workerVerify = await worker.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${LEGACY_ADMIN_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '4321' }),
      });
      assert.equal(workerVerify.status, 200, 'Worker must verify PBKDF2 hash created by Express');
      const vBody = (await workerVerify.json()) as any;
      assert.equal(vBody.valid, true);
      assert.ok(typeof vBody.pin_auth_token === 'string' && vBody.pin_auth_token.includes('.'));
    } finally {
      await srv.close();
    }
  });

  // Test 4: Incorrect PIN, 5-attempt lockout, Retry-After, and distributed rate limit
  await runTest('4. Incorrect PIN increments atomic attempts, triggers 5-attempt lockout (429 + Retry-After) & distributed rate limit', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'Password123!' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      const setupRes = await worker.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'Password123!', new_pin: '7788' }),
      });
      assert.equal(setupRes.status, 200);

      for (let i = 1; i <= 4; i += 1) {
        const res = await srv.request('/api/profiles/me/verify-pin', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: '0000' }),
        });
        assert.equal(res.status, 401);
        const body = (await res.json()) as any;
        assert.equal(body.code, 'PIN_INCORRECT');
        assert.equal(body.remaining_attempts, 5 - i);
      }

      // 5th wrong attempt triggers lockout immediately
      const fifth = await worker.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' }),
      });
      assert.equal(fifth.status, 429);
      assert.ok(Number(fifth.headers.get('retry-after')) > 0);
      assert.equal(((await fifth.json()) as any).code, 'PIN_LOCKED_OUT');

      // Even the CORRECT PIN is blocked while locked out
      const lockedCorrect = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '7788' }),
      });
      assert.equal(lockedCorrect.status, 429);
      assert.equal(((await lockedCorrect.json()) as any).code, 'PIN_LOCKED_OUT');

      // Advance clock past lockout -> distributed rate limit also enforces independently when exceeded
      secDb.nowSec += PIN_LOCKOUT_SECONDS + 10;
      secDb.rateLimitMaxOverride = 1;
      secDb.rateLimitCounts.clear();
      const firstAfter = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '7788' }),
      });
      assert.equal(firstAfter.status, 200);

      const secondRateLimited = await worker.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '7788' }),
      });
      assert.equal(secondRateLimited.status, 429);
      assert.equal(((await secondRateLimited.json()) as any).code, 'PIN_RATE_LIMITED');
    } finally {
      await srv.close();
    }
  });

  // Test 5: Concurrency, superseded attempt, expired attempt, replay & PIN replacement version mismatch
  await runTest('5. Parallel superseded attempt, expired attempt, replay & version mismatch never grant PIN auth or clear newer failures', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'Password123!' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    try {
      await srv.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'Password123!', new_pin: '1357' }),
      });

      // 5a. Simulate concurrent newer failed attempt superseding an in-flight correct attempt
      let injected = false;
      secDb.beginHook = async (uid) => {
        if (injected) return;
        injected = true;
        // Concurrent request supersedes active_attempt_id and adds a newer failed attempt
        const row = secDb.getRow(uid);
        row.active_attempt_id = crypto.randomUUID();
        row.pin_failed_attempts += 1;
      };
      const supersededRes = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1357' }),
      });
      secDb.beginHook = null;
      assert.equal(supersededRes.status, 409);
      const supBody = (await supersededRes.json()) as any;
      assert.equal(supBody.code, 'PIN_ATTEMPT_STALE_OR_SUPERSEDED');
      assert.equal(supBody.pin_auth_token, undefined);
      assert.equal(secDb.getRow('admin-1').pin_failed_attempts, 2, 'Newer failed attempts MUST NOT be cleared');

      // 5b. Simulate attempt expiring before completion
      secDb.beginHook = async () => {
        secDb.nowSec += 45; // past 30s attempt TTL
      };
      const expiredAttemptRes = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1357' }),
      });
      secDb.beginHook = null;
      assert.equal(expiredAttemptRes.status, 409);
      assert.equal(((await expiredAttemptRes.json()) as any).code, 'PIN_ATTEMPT_EXPIRED');

      // 5c. Simulate PIN replaced mid-verification -> PIN_VERSION_MISMATCH
      secDb.beginHook = async (uid) => {
        secDb.getRow(uid).pin_version += 1;
      };
      const versionMismatchRes = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1357' }),
      });
      secDb.beginHook = null;
      assert.equal(versionMismatchRes.status, 409);
      assert.equal(((await versionMismatchRes.json()) as any).code, 'PIN_VERSION_MISMATCH');

      // 5d. Direct replay of already-consumed attempt_id is rejected
      const rpc = secDb.createRpcDeps();
      const row = secDb.getRow('admin-1');
      row.pin_failed_attempts = 0;
      row.pin_locked_until_ms = null;
      const begun = await rpc.beginPinAttempt({ userId: 'admin-1' });
      assert.ok(begun.row?.attempt_id && begun.row.pin_version !== null);
      const comp1 = await rpc.completePinSuccess({
        userId: 'admin-1',
        attemptId: begun.row.attempt_id,
        pinVersion: begun.row.pin_version,
      });
      assert.equal(comp1.row?.completed, true);
      const compReplay = await rpc.completePinSuccess({
        userId: 'admin-1',
        attemptId: begun.row.attempt_id,
        pinVersion: begun.row.pin_version,
      });
      assert.equal(compReplay.row?.completed, false);
      assert.equal(compReplay.row?.reason_code, 'PIN_ATTEMPT_ALREADY_CONSUMED');
    } finally {
      await srv.close();
    }
  });

  // Test 6 & 7: Direct API bypass blocked, short-lived token binding, cross-device/expiry/logout/PIN-change invalidation, public data preserved
  await runTest('6. Direct API bypass blocked; PIN token bound to user/session/generation & invalidated by expiry, logout & PIN replacement; public transparency preserved', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'Password123!' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      // Setup PIN 2468
      const setRes = await srv.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'Password123!', new_pin: '2468' }),
      });
      assert.equal(setRes.status, 200);

      // Direct API bypass without X-WSD-Pin-Auth fails closed (403) on BOTH Express & Worker
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const bypassBal = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(bypassBal.status, 403, `${label} /api/financial-balance must block missing PIN`);
        assert.equal(((await bypassBal.json()) as any).code, 'PIN_AUTH_REQUIRED', label);

        const bypassSum = await requester('/api/financial-summary?year=2026', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(bypassSum.status, 403, `${label} admin /api/financial-summary must block missing PIN`);
        assert.equal(((await bypassSum.json()) as any).code, 'PIN_AUTH_REQUIRED', label);

        // Unauthenticated financial-summary MUST fail closed (401) — never expose private balances
        const unauthSum = await requester('/api/financial-summary?year=2026');
        assert.equal(unauthSum.status, 401, `${label} unauthenticated financial-summary must return 401`);

        // Public seil-periods omits previous_balance while ?scope=private requires Admin + PIN
        const publicSeils = await requester('/api/seil-periods');
        assert.equal(publicSeils.status, 200, `${label} public seil-periods must remain accessible`);
        assert.equal(publicSeils.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PUBLIC, label);
        const seilRows = (await publicSeils.json()) as any[];
        assert.ok(seilRows.length > 0, label);
        assert.equal('previous_balance' in seilRows[0], false, `${label} public seil-periods must omit previous_balance`);

        const bypassSeilsPriv = await requester('/api/seil-periods?scope=private', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(bypassSeilsPriv.status, 403, `${label} admin private seil-periods must block missing PIN`);
        assert.equal(((await bypassSeilsPriv.json()) as any).code, 'PIN_AUTH_REQUIRED', label);
      }

      // Verify PIN on Device 1 -> obtain short-lived token
      const verifyRes = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '2468' }),
      });
      assert.equal(verifyRes.status, 200);
      const { pin_auth_token: dev1PinToken } = (await verifyRes.json()) as any;

      // Authorized balance & summary succeed on BOTH Express & Worker with private, no-store headers
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const balOk = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, [PIN_AUTH_HEADER]: dev1PinToken },
        });
        assert.equal(balOk.status, 200, label);
        assert.equal(balOk.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PRIVILEGED, label);
        assert.ok((balOk.headers.get('cache-control') || '').includes('no-store'), label);
        const balBody = (await balOk.json()) as any;
        assert.equal(balBody.balance, 500000 + 200000 + 800000 - 150000, label);
        assert.equal(balBody.total_income, 1000000, label);
        assert.equal(balBody.total_expense, 150000, label);

        // Reusing Device 1's PIN token on Device 2 (different session_id) MUST FAIL
        const crossDev = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV2_TOKEN}`, [PIN_AUTH_HEADER]: dev1PinToken },
        });
        assert.equal(crossDev.status, 403, `${label} must reject cross-session PIN token`);
        assert.equal(((await crossDev.json()) as any).code, 'PIN_AUTH_SESSION_MISMATCH', label);
      }

      // Replacing PIN invalidates existing PIN token immediately (pin_auth_generation incremented)
      const changeRes = await worker.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_pin: '2468', new_pin: '9090' }),
      });
      assert.equal(changeRes.status, 200);

      const afterReplace = await srv.request('/api/financial-balance', {
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, [PIN_AUTH_HEADER]: dev1PinToken },
      });
      assert.equal(afterReplace.status, 403);
      assert.equal(((await afterReplace.json()) as any).code, 'PIN_AUTH_REVOKED');

      // Re-verify with new PIN '9090', then test TTL expiry
      const verifyNew = await worker.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '9090' }),
      });
      assert.equal(verifyNew.status, 200);
      const { pin_auth_token: token2 } = (await verifyNew.json()) as any;

      secDb.nowSec += 130; // past 120s TTL
      const afterExpiry = await worker.request('/api/financial-balance', {
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, [PIN_AUTH_HEADER]: token2 },
      });
      assert.equal(afterExpiry.status, 403);
      assert.equal(((await afterExpiry.json()) as any).code, 'PIN_AUTH_EXPIRED');

      // Fresh PIN token, then logout Device 1 -> revoked session immediately blocks balance access (401)
      const verify3 = await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '9090' }),
      });
      const { pin_auth_token: token3 } = (await verify3.json()) as any;
      const logoutRes = await srv.request('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
      });
      assert.equal(logoutRes.status, 200);

      const afterLogout = await worker.request('/api/financial-balance', {
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, [PIN_AUTH_HEADER]: token3 },
      });
      assert.equal(afterLogout.status, 401);
      assert.equal(((await afterLogout.json()) as any).code, 'AUTH_SESSION_REVOKED');
    } finally {
      await srv.close();
    }
  });

  // Test 7: Google-only fail-closed & account substitution protection
  await runTest('7. Google-only accounts fail closed without password injection; account substitution is rejected (Express & Worker)', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: {
        // Deliberately mismatched verifiedUserId to simulate account substitution attack!
        'admin@watsnaydouch.test': { userId: 'legacy-1', password: 'WrongUserPassword!' },
      },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const gSetup = await requester('/api/profiles/me/balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${GOOGLE_USER_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_password: 'AnyPassword123!', new_pin: '1122' }),
        });
        assert.equal(gSetup.status, 403, label);
        assert.equal(((await gSetup.json()) as any).code, 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY', label);

        const gReset = await requester('/api/profiles/me/reset-balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${GOOGLE_USER_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'AnyPassword123!', new_pin: '1122' }),
        });
        assert.equal(gReset.status, 403, label);
        assert.equal(((await gReset.json()) as any).code, 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY', label);

        const subReset = await requester('/api/profiles/me/reset-balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'WrongUserPassword!', new_pin: '5566' }),
        });
        assert.equal(subReset.status, 403, label);
        assert.equal(((await subReset.json()) as any).code, 'ACCOUNT_SUBSTITUTION_FORBIDDEN', label);
      }
    } finally {
      await srv.close();
    }
  });

  // Test 8: Audit log hygiene, offline cache & Workbox NetworkOnly guards, and preserved disabled admin endpoints
  await runTest('8. Zero secret/PIN leakage in audit logs, offline/Workbox cache guards active, and disabled admin endpoints preserved', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'SuperSecretPassword!42' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    try {
      await srv.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'SuperSecretPassword!42', new_pin: '6194' }),
      });
      await srv.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '6194' }),
      });

      assert.ok(secDb.auditLogs.length >= 2);
      const serializedLogs = JSON.stringify(secDb.auditLogs);
      assert.equal(serializedLogs.includes('6194'), false, 'PIN must never appear in audit logs');
      assert.equal(serializedLogs.includes('SuperSecretPassword!42'), false, 'Password must never appear in audit logs');
      assert.equal(serializedLogs.includes(VALID_PEPPER), false, 'Pepper must never appear in audit logs');
      const row = secDb.getRow('admin-1');
      assert.equal(serializedLogs.includes(row.pin_hash!), false, 'PIN hash must never appear in audit logs');
      assert.equal(serializedLogs.includes(row.pin_salt!), false, 'PIN salt must never appear in audit logs');

      // Offline cache guard blocks /api/financial-balance unconditionally
      assert.equal(
        shouldAllowOfflineCaching({
          path: '/api/financial-balance',
          data: { balance: 12345 },
          accessScopeHeader: ACCESS_SCOPE_PUBLIC,
          cacheControlHeader: '',
        }),
        false
      );

      // Workbox NetworkOnly & Vite VITE_BALANCE_PIN_PEPPER block exist in vite.config.ts
      const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
      assert.ok(viteCfg.includes('/api/financial-balance'));
      assert.ok(viteCfg.includes('/api/profiles/me/'));
      assert.ok(viteCfg.includes('VITE_BALANCE_PIN_PEPPER'));

      const verifiedUserToken = makeSyntheticJwt({
        sub: 'verified-user-1',
        iss: `https://${DEV_REF}.supabase.co/auth/v1`,
        ref: DEV_REF,
        session_id: 'sess-verified-user-1',
        amr: [{ method: 'password', timestamp: baseNow - 60 }],
        exp,
      });
      cfg.usersByToken[verifiedUserToken] = {
        id: 'verified-user-1',
        email: 'member@watsnaydouch.test',
        email_confirmed_at: new Date(baseNow * 1000).toISOString(),
        app_metadata: { provider: 'email', providers: ['email'] },
        identities: [{ provider: 'email', user_id: 'verified-user-1' }],
        user_metadata: {},
      };
      cfg.profilesById['verified-user-1'] = {
        id: 'verified-user-1',
        email: 'member@watsnaydouch.test',
        role: 'user',
        full_name: 'Verified Member',
      };

      // Disabled admin role promotion & reset-password remain fail-closed
      const googleRoleRes = await srv.request('/api/profiles/google-1/role', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      });
      assert.equal(googleRoleRes.status, 403);

      const verifiedRoleRes = await srv.request('/api/profiles/verified-user-1/role', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'admin' }),
      });
      assert.equal(verifiedRoleRes.status, 503);

      const resetRes = await srv.request('/api/profiles/verified-user-1/reset-password', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          admin_current_password: 'SuperSecretPassword!42',
          new_password: 'NewPassword!999',
          confirm_password: 'NewPassword!999',
          ownership_verification_token: 'verified-ticket-xyz-999',
          ownership_verification_method: 'signed_challenge',
        }),
      });
      assert.equal(resetRes.status, 503);
    } finally {
      await srv.close();
    }
  });

  // Test 9 (Phase 03.3.2): Newly-provisioned admin Show-button full lifecycle (no PIN -> setup -> verify -> balance)
  await runTest('9. Newly-provisioned admin without PIN transitions cleanly through /api/auth/me -> secure PIN setup -> verify-pin -> protected balance (Express & Worker)', async () => {
    const secDb = new InMemorySecurityDb(baseNow);
    const cfg: TestHarnessConfig = {
      secDb,
      pepper: () => VALID_PEPPER,
      passwords: { 'admin@watsnaydouch.test': { userId: 'admin-1', password: 'AdminPassword!332' } },
      usersByToken,
      profilesById,
    };
    const srv = await buildExpressHarness(cfg);
    const worker = buildWorkerHarness(cfg);
    try {
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        // 1. /api/auth/me reports admin with no Balance PIN yet + password identity eligible
        const meBefore = await requester('/api/auth/me', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(meBefore.status, 200, label);
        const meBeforeBody = (await meBefore.json()) as any;
        assert.equal(meBeforeBody.role, 'admin', label);
        assert.equal(meBeforeBody.has_balance_pin, false, label);
        assert.equal(meBeforeBody.has_password_identity, true, label);
        assert.equal(meBeforeBody.is_google_only, false, label);

        // 2. Balance endpoint fails closed before PIN setup
        const balBefore = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(balBefore.status, 403, label);
        assert.equal(((await balBefore.json()) as any).code, 'PIN_NOT_CONFIGURED', label);

        // 3. PIN setup rejects wrong password and preserves has_balance_pin = false
        const wrongPwdSetup = await requester('/api/profiles/me/balance-pin', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_password: 'WrongPassword!', new_pin: '2580' }),
        });
        assert.equal(wrongPwdSetup.status, 401, label);
        assert.equal(((await wrongPwdSetup.json()) as any).code, 'CURRENT_PASSWORD_INVALID', label);
      }

      // 4. Secure initial PIN setup succeeds with correct password (never returns pin_auth_token directly)
      const setupOk = await srv.request('/api/profiles/me/balance-pin', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: 'AdminPassword!332', new_pin: '2580' }),
      });
      assert.equal(setupOk.status, 200);
      const setupBody = (await setupOk.json()) as any;
      assert.equal(setupBody.has_balance_pin, true);
      assert.equal(setupBody.pin_auth_token, undefined, 'Setup alone must not bypass verify-pin authorization');

      // 5. /api/auth/me now reports has_balance_pin: true, while /api/financial-balance STILL requires verify-pin
      for (const [label, requester] of [
        ['Express', srv.request],
        ['Worker', worker.request],
      ] as const) {
        const meAfter = await requester('/api/auth/me', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(meAfter.status, 200, label);
        assert.equal(((await meAfter.json()) as any).has_balance_pin, true, label);

        const balUnverified = await requester('/api/financial-balance', {
          headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}` },
        });
        assert.equal(balUnverified.status, 403, label);
        assert.equal(((await balUnverified.json()) as any).code, 'PIN_AUTH_REQUIRED', label);
      }

      // 6. Server-side PIN verification grants short-lived token and unlocks protected balance
      const verifyOk = await worker.request('/api/profiles/me/verify-pin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '2580' }),
      });
      assert.equal(verifyOk.status, 200);
      const { pin_auth_token: token } = (await verifyOk.json()) as any;
      assert.ok(typeof token === 'string' && token.length > 10);

      const balUnlocked = await srv.request('/api/financial-balance', {
        headers: { Authorization: `Bearer ${ADMIN_DEV1_TOKEN}`, [PIN_AUTH_HEADER]: token },
      });
      assert.equal(balUnlocked.status, 200);
      const balBody = (await balUnlocked.json()) as any;
      assert.equal(balBody.balance, 500000 + 200000 + 800000 - 150000);
    } finally {
      await srv.close();
    }
  });

  // Test 10 (Phase 03.3.2): Show button flow, Hooks order, PinPad single-fire, and Security API timeout guards
  await runTest('10. FinancialOverviewCard Show flow, PinPad step reset, and apiClient security timeout guards are intact', async () => {
    const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FinancialOverviewCard.tsx'), 'utf8');
    const pinPadSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/PinPad.tsx'), 'utf8');
    const apiClientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/apiClient.ts'), 'utf8');

    // Admin-only guard preserved AND placed strictly AFTER React hooks (no Rules of Hooks violation)
    const hookIdx = cardSrc.indexOf('useLanguage()');
    const guardReturnIdx = cardSrc.indexOf('if (isNonAdmin) {\n    return null;');
    assert.ok(hookIdx > 0 && guardReturnIdx > hookIdx, 'Admin early return must come after React hooks');

    // Show button is not blocked by background seilCount loading and directly launches BalancePinSetupSheet when !has_balance_pin
    assert.equal(cardSrc.includes('disabled={loading || isPinLoading}'), false, 'Show button must not be blocked by seilCount loading');
    assert.ok(cardSrc.includes('setPinSetupMode(\'setup\')'), 'Show button must open secure PIN setup when no PIN exists');
    assert.ok(cardSrc.includes('api.verifyBalancePin(pin)'), 'Balance unlock must verify PIN server-side');
    assert.ok(cardSrc.includes('api.getFinancialBalance()'), 'Balance numbers must be fetched only after PIN verification');
    assert.ok(cardSrc.includes('setStatusError('), 'Show button must surface error feedback instead of failing silently');

    // PinPad resets digits on step/title change and does NOT re-trigger onComplete via useEffect([pin, isLoading, onComplete])
    assert.equal(pinPadSrc.includes('[pin, isLoading, onComplete]'), false, 'PinPad must not re-fire onComplete on re-renders');
    assert.ok(pinPadSrc.includes('[stepKey, title]'), 'PinPad must reset entered digits when PIN step changes');

    // apiClient applies extended timeout (>=15s) to auth, profile security, and PIN-protected endpoints
    assert.ok(apiClientSrc.includes('isSecurityOrPinPath'), 'apiClient must differentiate security/PIN timeout');
    assert.ok(apiClientSrc.includes('15000'), 'apiClient must allow >=15s for multi-step auth/PIN RPC calls');
  });

  // Test 11 (Phase 03.3.2): OverlayPortal layering above bottom nav, safe-area & keyboard viewport handling
  await runTest('11. All PIN & security sheets render via OverlayPortal above floating bottom nav with safe-area & keyboard viewport support', async () => {
    const setupSheetSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/BalancePinSetupSheet.tsx'), 'utf8');
    const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FinancialOverviewCard.tsx'), 'utf8');
    const accountSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AccountProfile.tsx'), 'utf8');
    const summarySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FinancialSummaryReport.tsx'), 'utf8');

    for (const [name, src] of [
      ['BalancePinSetupSheet', setupSheetSrc],
      ['FinancialOverviewCard', cardSrc],
      ['AccountProfile', accountSrc],
      ['FinancialSummaryReport', summarySrc],
    ] as const) {
      assert.ok(src.includes('OverlayPortal'), `${name} must use OverlayPortal to escape z-10 stacking contexts`);
      assert.ok(src.includes('z-[9100]'), `${name} must layer security overlays cleanly above z-40 bottom nav and z-50 header`);
      assert.ok(src.includes('--wsd-vvh'), `${name} must bind sheet height to visualViewport (--wsd-vvh) for mobile keyboard handling`);
      assert.ok(src.includes('safe-area-inset-bottom'), `${name} must respect env(safe-area-inset-bottom)`);
    }

    // Legacy inline non-portaled bottom-sheet trap must be completely eliminated
    assert.equal(accountSrc.includes('fixed bottom-0 left-0 right-0 z-[101]'), false, 'Inline z-[101] PIN sheet must be removed from AccountProfile');
    assert.equal(cardSrc.includes('fixed inset-0 z-[100]'), false, 'Inline z-[100] PIN modal must be removed from FinancialOverviewCard');
    assert.equal(summarySrc.includes('fixed inset-0 z-[100]'), false, 'Inline z-[100] PIN modal must be removed from FinancialSummaryReport');

    // Admin-only Balance Card visibility remains preserved in AccountProfile
    assert.ok(accountSrc.includes('const isAdmin = userRole === \'admin\';'));
    assert.ok(accountSrc.includes('{isAdmin && ('));
  });

  // Test 12 (Phase 03.3.2.1): SessionCoordinator bounds hung refresh requests, prevents deadlock, and isolates caller aborts
  await runTest('12. SessionCoordinator bounds hung /api/auth/refresh requests, recovers cleanly, and isolates caller aborts', async () => {
    const makeMemoryStorage = (initial: Record<string, string>): StorageLike & { data: Map<string, string> } => {
      const data = new Map<string, string>(Object.entries(initial));
      return {
        data,
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => {
          data.set(k, String(v));
        },
        removeItem: (k) => {
          data.delete(k);
        },
      };
    };

    const storage = makeMemoryStorage({
      access_token: ADMIN_DEV1_TOKEN,
      refresh_token: 'valid-refresh-token',
      user_profile: JSON.stringify({ id: 'admin-1', role: 'admin' }),
    });
    let fetchCount = 0;
    let clearCount = 0;
    let mode: 'hang_forever' | 'succeed' = 'hang_forever';

    const coordinator = createSessionCoordinator({
      getStorage: () => storage,
      getApiBaseUrl: () => '',
      isOnline: () => true,
      onClearLocalSensitiveState: async () => {
        clearCount += 1;
        storage.removeItem('access_token');
        storage.removeItem('refresh_token');
      },
      refreshTimeoutMs: 80,
      fetchFn: async (_url, _init) => {
        fetchCount += 1;
        if (mode === 'hang_forever') {
          // Deliberately ignore AbortSignal and never resolve to simulate stalled network / hung proxy
          return await new Promise<Response>(() => {});
        }
        return new Response(
          JSON.stringify({
            access_token: ADMIN_DEV2_TOKEN,
            refresh_token: 'fresh-refresh-token',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: 'admin-1', role: 'admin' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    // 12a. Permanently pending /api/auth/refresh settles cleanly within bounded timeout without clearing session
    const startedAt = Date.now();
    const timedOutRes = await coordinator.refreshSessionSingleFlight({ timeoutMs: 80 });
    const elapsedMs = Date.now() - startedAt;
    assert.equal(timedOutRes.ok, false);
    assert.equal(timedOutRes.code, 'AUTH_REFRESH_TIMEOUT');
    assert.equal(clearCount, 0, 'Transient refresh timeout must not wipe stored session');
    assert.ok(elapsedMs < 1000, `Expected bounded refresh timeout (<1000ms), got ${elapsedMs}ms`);
    assert.equal(storage.getItem('refresh_token'), 'valid-refresh-token', 'Stored refresh token must remain intact after timeout');

    // 12b. Subsequent refresh MUST NOT deadlock (inFlightRefresh was cleared in finally) and succeeds once network recovers
    mode = 'succeed';
    const recoveredRes = await coordinator.refreshSessionSingleFlight({ timeoutMs: 200 });
    assert.equal(recoveredRes.ok, true);
    assert.equal(recoveredRes.accessToken, ADMIN_DEV2_TOKEN);
    assert.equal(storage.getItem('access_token'), ADMIN_DEV2_TOKEN);
    assert.equal(fetchCount, 2, 'Should issue a fresh network refresh after prior hung refresh timed out');

    // 12c. Aborting one caller's AbortSignal cancels only that caller without poisoning the shared refresh
    let releaseSlowRefresh!: () => void;
    const slowStorage = makeMemoryStorage({
      access_token: ADMIN_DEV1_TOKEN,
      refresh_token: 'rt-2',
      user_profile: JSON.stringify({ id: 'admin-1', role: 'admin' }),
    });
    const slowCoordinator = createSessionCoordinator({
      getStorage: () => slowStorage,
      getApiBaseUrl: () => '',
      isOnline: () => true,
      onClearLocalSensitiveState: async () => {},
      refreshTimeoutMs: 500,
      fetchFn: async () => {
        await new Promise<void>((resolve) => {
          releaseSlowRefresh = resolve;
        });
        return new Response(
          JSON.stringify({
            access_token: ADMIN_DEV2_TOKEN,
            refresh_token: 'rt-3',
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: 'admin-1', role: 'admin' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const callerAController = new AbortController();
    const pA = slowCoordinator.refreshSessionSingleFlight({ signal: callerAController.signal, timeoutMs: 500 });
    const pB = slowCoordinator.refreshSessionSingleFlight({ timeoutMs: 500 });
    callerAController.abort();
    const resA = await pA;
    assert.equal(resA.ok, false);
    assert.equal(resA.code, 'REQUEST_CANCELLED');
    releaseSlowRefresh();
    const resB = await pB;
    assert.equal(resB.ok, true);
    assert.equal(resB.accessToken, ADMIN_DEV2_TOKEN);
  });

  // Test 13 (Phase 03.3.2.1): Strict boolean PIN status handling, bounded cleanup, signal composition & upstream DB timeout
  await runTest('13. Balance PIN status check enforces strict boolean check, AbortController/watchdog cleanup, bounded IndexedDB purge & upstream timeout', async () => {
    const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FinancialOverviewCard.tsx'), 'utf8');
    const apiClientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/apiClient.ts'), 'utf8');
    const dbSrc = fs.readFileSync(path.resolve(process.cwd(), 'server/database.ts'), 'utf8');

    // FinancialOverviewCard strictly requires explicit boolean has_balance_pin (never assumes false on error/null/malformed)
    assert.ok(cardSrc.includes("typeof profile.has_balance_pin !== 'boolean'"), 'Must reject missing/non-boolean has_balance_pin');
    assert.ok(cardSrc.includes('profile.has_balance_pin === false'), 'Must open setup ONLY on verified boolean false');
    assert.ok(cardSrc.includes('throwOnError: true'), 'Show button must propagate /api/auth/me errors instead of swallowing into null');
    assert.ok(cardSrc.includes('retries: 0'), 'Show button must not multiply wait time via blind retries');
    assert.ok(cardSrc.includes('pinStatusAbortRef'), 'Show button must own an AbortController for cancellation/timeout');
    assert.ok(cardSrc.includes('PIN_STATUS_WATCHDOG_TIMEOUT_MS'), 'Show button must enforce a bounded watchdog timer');
    assert.ok(cardSrc.includes('cancelPendingPinStatusCheck'), 'Pending PIN status check must cancel on unmount/visibility/session clear');

    // apiClient properly composes caller signal + timeout AbortController and bounds IndexedDB purge
    assert.equal(apiClientSrc.includes('signal: options.signal || controller.signal'), false, 'apiFetch must not drop timeout when caller signal is provided');
    assert.ok(apiClientSrc.includes('purgeAuthCachesBounded'), 'clearClientAuthSession must bound IndexedDB cache purge');
    assert.ok(apiClientSrc.includes('raceWithSignal'), 'apiFetch must race fetch & body reads against composed AbortSignal');

    // Express Supabase clients enforce upstream fetch timeout so dead keep-alive sockets cannot hang /api/auth/me forever
    assert.ok(dbSrc.includes('createTimedSupabaseFetch'), 'server/database.ts must wrap Supabase fetch with bounded timeout');
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
