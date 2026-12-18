/**
 * Backend Security, Data Privacy, Storage Safety & Express/Worker Parity Regression Suite
 * ---------------------------------------------------------------------------------------
 * Uses strictly isolated in-memory mocks and synthetic fixtures.
 * Never mutates live Supabase DEV or Production databases or Storage buckets.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { Hono } from 'hono';

import type { HonoBindings, WorkerEnv } from '../worker/types';
import { createExpressAuthMiddleware } from '../server/auth/dependencies';
import { createWorkerAuthMiddleware } from '../worker/middleware/auth';
import { createFinancialRouter } from '../server/routers/financial';
import { createWorkerFinancialRoutes } from '../worker/routes/financial';
import { createNameListsRouter } from '../server/routers/name_lists';
import { createWorkerNameListsRoutes } from '../worker/routes/nameLists';
import { createEventsRouter } from '../server/routers/events';
import { createWorkerEventsRoutes } from '../worker/routes/events';
import { createNotificationsRouter } from '../server/routers/notifications';
import { createWorkerNotificationsRoutes } from '../worker/routes/notifications';
import { createStructureRouter } from '../server/routers/structure';
import { createWorkerStructureRoutes } from '../worker/routes/structure';
import { createStorageRouter } from '../server/routers/storage';
import { createWorkerStorageRoutes } from '../worker/routes/storage';
import {
  ACCESS_SCOPE_HEADER,
  ACCESS_SCOPE_PRIVILEGED,
  ACCESS_SCOPE_PUBLIC,
  DB_SERVICE_UNAVAILABLE_CODE,
  clearPrivilegedFinancialStorageKeys,
  payloadContainsPrivateFinancialData,
  shouldAllowOfflineCaching,
  stripPrivateSeilPeriodFieldsList,
} from '../shared/dataPrivacy';
import {
  STORAGE_BUCKET_MISSING_CODE,
  buildSafeStorageFileName,
  detectImageMimeFromBytes,
  validateBase64ImageDataUrl,
  validateImageUpload,
  validateStoragePath,
} from '../shared/storageValidation';
import {
  issuePinAuthorizationToken,
  PIN_AUTH_HEADER,
  resolveBalancePinPepper,
} from '../shared/balancePinSecurity';

const DEV_REF = 'nsneeisugsqdymbadkeh';
const SYNTHETIC_TEST_PEPPER = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';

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

const FUTURE_EXP = Math.floor(Date.now() / 1000) + 3600;

const ADMIN_TOKEN = makeSyntheticJwt({
  sub: 'user-admin-001',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-privacy-admin-001',
  amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 60 }],
  exp: FUTURE_EXP,
});

const REGULAR_USER_TOKEN = makeSyntheticJwt({
  sub: 'user-regular-002',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-privacy-user-002',
  amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 60 }],
  exp: FUTURE_EXP,
});

const SPOOFED_METADATA_USER_TOKEN = makeSyntheticJwt({
  sub: 'user-spoofed-003',
  iss: `https://${DEV_REF}.supabase.co/auth/v1`,
  ref: DEV_REF,
  session_id: 'sess-privacy-spoof-003',
  amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - 60 }],
  exp: FUTURE_EXP,
});

const SYNTHETIC_USERS: Record<string, { id: string; email: string; user_metadata?: Record<string, any> }> = {
  [ADMIN_TOKEN]: { id: 'user-admin-001', email: 'admin@example.test' },
  [REGULAR_USER_TOKEN]: { id: 'user-regular-002', email: 'member@example.test' },
  [SPOOFED_METADATA_USER_TOKEN]: {
    id: 'user-spoofed-003',
    email: 'spoof@example.test',
    user_metadata: { role: 'admin' },
  },
};

const SYNTHETIC_PROFILES: Record<string, { id: string; email: string; role: string; full_name: string }> = {
  'user-admin-001': { id: 'user-admin-001', email: 'admin@example.test', role: 'admin', full_name: 'Admin' },
  'user-regular-002': { id: 'user-regular-002', email: 'member@example.test', role: 'user', full_name: 'Member' },
  'user-spoofed-003': { id: 'user-spoofed-003', email: 'spoof@example.test', role: 'user', full_name: 'Spoofed' },
};

// Minimal valid 1x1 PNG (magic bytes 89 50 4E 47 0D 0A 1A 0A + valid header length >= 12 bytes)
const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);
const VALID_PNG_DATA_URL = `data:image/png;base64,${Buffer.from(VALID_PNG_BYTES).toString('base64')}`;
const SPOOFED_HTML_AS_JPEG_BYTES = new TextEncoder().encode('<html><script>alert(1)</script></html>');
const SPOOFED_HTML_DATA_URL = `data:image/jpeg;base64,${Buffer.from(SPOOFED_HTML_AS_JPEG_BYTES).toString('base64')}`;

interface MockDbOptions {
  failDb?: boolean;
  missingBucket?: boolean;
  failStorageUpload?: boolean;
  structureTableMissing?: boolean;
}

function createMockSupabaseClient(options: MockDbOptions = {}) {
  let createBucketCalledCount = 0;
  const manifestStore: Record<string, any> = {
    'monk-1': {
      member_key: 'monk-1',
      member_name: 'Synthetic Monk',
      role_title: 'Abbot',
      photo_url: `https://${DEV_REF}.supabase.co/storage/v1/object/public/structure_portraits/monk-1_100.png`,
      storage_path: 'monk-1_100.png',
      updated_by: 'secret-admin@example.test',
      updated_at: '2026-01-10T00:00:00.000Z',
    },
  };

  const tables: Record<string, any[]> = {
    seil_periods: [
      {
        id: 'seil-1',
        name: 'សីលទី១',
        date_range_text: 'ឧសភា ២០២៦',
        previous_balance: 50000,
        created_at: '2026-05-01T00:00:00.000Z',
        updated_at: '2026-05-01T00:00:00.000Z',
        internal_secret: 'should-not-leak',
      },
    ],
    financial_records: [
      {
        id: 'fin-pub-1',
        seil_id: 'seil-1',
        type: 'income',
        description: 'Public Donor A',
        amount: 200000,
        record_date: '2026-05-10',
        note: 'Phnom Penh',
        is_high_level: true,
        notify_public: true,
        created_at: '2026-05-10T00:00:00.000Z',
        internal_email: 'private-leak@example.test',
      },
      {
        id: 'fin-priv-1',
        seil_id: 'seil-1',
        type: 'income',
        description: 'Private Confidential Donor B',
        amount: 900000,
        record_date: '2026-05-11',
        note: 'Confidential',
        is_high_level: true,
        notify_public: false,
        created_at: '2026-05-11T00:00:00.000Z',
        internal_email: 'secret-donor@example.test',
      },
      {
        id: 'fin-priv-2',
        seil_id: 'seil-1',
        type: 'expense',
        description: 'Private Expense C',
        amount: 400000,
        record_date: '2026-05-12',
        note: 'Internal only',
        is_high_level: false,
        notify_public: null,
        created_at: '2026-05-12T00:00:00.000Z',
      },
    ],
    name_list_categories: [
      {
        id: 'cat-1',
        name: 'បុណ្យកឋិន',
        description: 'Public festival',
        created_at: '2026-05-01T00:00:00.000Z',
        internal_admin_note: 'secret-note',
      },
    ],
    name_list_records: [
      {
        id: 'nl-1',
        category_id: 'cat-1',
        name: 'Public Supporter',
        amount: 150000,
        note: 'Takeo',
        referrer: 'Monk A',
        is_100k_donor: true,
        metadata: { phone: '012999888', email: 'supporter@example.test' },
        created_at: '2026-05-05T00:00:00.000Z',
      },
    ],
    monastery_events: [
      {
        id: 'ev-1',
        title: 'បុណ្យភ្ជុំបិណ្ឌ',
        event_type: 'ceremony',
        host_name: 'Host Family',
        phone: '012-345-678',
        email: 'host@example.test',
        location: 'Sala Chan',
        event_date: '2026-10-01',
        event_time: '08:00',
        monks_count: 9,
        description: 'Public event',
        is_completed: false,
        created_at: '2026-05-01T00:00:00.000Z',
        updated_at: '2026-05-02T00:00:00.000Z',
      },
    ],
    app_notifications: [
      {
        id: 'notif-1',
        title: 'Public Notice',
        message: 'Temple schedule updated',
        type: 'info',
        target_tab: 'home',
        is_read: false,
        internal_user_id: 'uid-secret',
        created_at: '2026-05-01T00:00:00.000Z',
      },
    ],
    monastery_structure_portraits: [
      {
        member_key: 'monk-1',
        member_name: 'Synthetic Monk',
        role_title: 'Abbot',
        photo_url: `https://${DEV_REF}.supabase.co/storage/v1/object/public/structure_portraits/monk-1_100.png`,
        storage_path: 'monk-1_100.png',
        updated_by: 'secret-admin@example.test',
        updated_at: '2026-01-10T00:00:00.000Z',
      },
    ],
    profiles: [
      { id: 'user-admin-001', avatar_url: null },
    ],
  };

  function makeBuilder(table: string) {
    const eqFilters: Array<[string, any]> = [];
    const gteFilters: Array<[string, any]> = [];
    let mode: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
    let writePayload: any = null;

    const execute = async () => {
      if (options.failDb) {
        return { data: null, error: { message: 'fetch failed: ECONNREFUSED', code: 'ECONNREFUSED' } };
      }
      if (table === 'monastery_structure_portraits' && options.structureTableMissing) {
        return {
          data: null,
          error: { code: '42P01', message: 'relation "public.monastery_structure_portraits" does not exist' },
        };
      }

      const rows = tables[table] || [];
      const applyFilters = (list: any[]) =>
        list.filter((row) => {
          for (const [k, v] of eqFilters) {
            if (row[k] !== v) return false;
          }
          for (const [k, v] of gteFilters) {
            if (Number(row[k]) < Number(v)) return false;
          }
          return true;
        });

      if (mode === 'select') {
        return { data: applyFilters(rows), error: null };
      }
      if (mode === 'insert') {
        const inserted = (Array.isArray(writePayload) ? writePayload : [writePayload]).map((r, i) => ({
          id: r.id || `new-${table}-${i + 1}`,
          ...r,
        }));
        tables[table] = [...rows, ...inserted];
        return { data: inserted, error: null };
      }
      if (mode === 'upsert') {
        const items = Array.isArray(writePayload) ? writePayload : [writePayload];
        return { data: items, error: null };
      }
      if (mode === 'update') {
        const matched = applyFilters(rows);
        const updated = matched.map((r) => ({ ...r, ...writePayload }));
        return { data: updated, error: null };
      }
      if (mode === 'delete') {
        return { data: applyFilters(rows), error: null };
      }
      return { data: [], error: null };
    };

    const builder: any = {
      select: () => builder,
      insert: (payload: any) => {
        mode = 'insert';
        writePayload = payload;
        return builder;
      },
      upsert: (payload: any) => {
        mode = 'upsert';
        writePayload = payload;
        return builder;
      },
      update: (payload: any) => {
        mode = 'update';
        writePayload = payload;
        return builder;
      },
      delete: () => {
        mode = 'delete';
        return builder;
      },
      eq: (col: string, val: any) => {
        eqFilters.push([col, val]);
        return builder;
      },
      neq: () => builder,
      gte: (col: string, val: any) => {
        gteFilters.push([col, val]);
        return builder;
      },
      order: () => builder,
      range: async (from:number,to:number) => {
        const result = await execute();
        if (result.error || !Array.isArray(result.data)) return result;
        return {...result,count:result.data.length,data:result.data.slice(from,to+1)};
      },
      limit: () => builder,
      single: async () => {
        const res = await execute();
        if (res.error) return res;
        return { data: Array.isArray(res.data) ? res.data[0] ?? null : res.data, error: null };
      },
      then: (resolve: any, reject: any) => execute().then(resolve, reject),
    };
    return builder;
  }

  const client = {
    getCreateBucketCalls: () => createBucketCalledCount,
    from: (table: string) => makeBuilder(table),
    storage: {
      getBucket: async (name: string) => {
        if (options.failDb) {
          return { data: null, error: { message: 'fetch failed', statusCode: 503 } };
        }
        if (options.missingBucket) {
          return { data: null, error: { message: `Bucket not found: ${name}`, statusCode: 404 } };
        }
        return { data: { id: name, name, public: true }, error: null };
      },
      createBucket: async () => {
        createBucketCalledCount += 1;
        throw new Error('SECURITY VIOLATION: runtime createBucket must never be called');
      },
      from: (bucket: string) => ({
        download: async (path: string) => {
          if (options.missingBucket) {
            return { data: null, error: { message: 'Bucket not found', statusCode: 404 } };
          }
          if (path === '_portraits_manifest.json') {
            return {
              data: { text: async () => JSON.stringify(manifestStore) },
              error: null,
            };
          }
          return { data: null, error: { message: 'Object not found', statusCode: 404 } };
        },
        upload: async (path: string, data: any) => {
          if (options.missingBucket) {
            return { data: null, error: { message: 'Bucket not found', statusCode: 404 } };
          }
          if (options.failStorageUpload) {
            return { data: null, error: { message: 'Storage backend outage', statusCode: 503 } };
          }
          if (path === '_portraits_manifest.json') {
            const text =
              typeof data === 'string'
                ? data
                : new TextDecoder().decode(data instanceof Uint8Array ? data : new Uint8Array(data));
            const parsed = JSON.parse(text);
            for (const k of Object.keys(manifestStore)) delete manifestStore[k];
            Object.assign(manifestStore, parsed);
          }
          return { data: { path }, error: null };
        },
        remove: async () => ({ data: [], error: null }),
        getPublicUrl: (path: string) => ({
          data: {
            publicUrl: `https://${DEV_REF}.supabase.co/storage/v1/object/public/${bucket}/${path}`,
          },
        }),
      }),
    },
  };

  return client;
}

async function startExpressApp(options: MockDbOptions = {}) {
  const mockClient = createMockSupabaseClient(options);
  const auth = createExpressAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: async (token) => {
      const user = SYNTHETIC_USERS[token] ?? null;
      return { user, error: user ? null : { message: 'Invalid JWT' } };
    },
    getProfileById: async (userId) => {
      const profile = SYNTHETIC_PROFILES[userId] ?? null;
      return { profile, error: profile ? null : { code: 'PGRST116' } };
    },
    checkSessionSecurity: async ({ userId }) => ({
      state: {
        is_session_revoked: false,
        session_valid_after: null,
        admin_fresh_auth_after: null,
        has_pin: userId === 'user-admin-001',
        pin_version: userId === 'user-admin-001' ? 1 : 0,
        pin_auth_generation: userId === 'user-admin-001' ? 1 : 0,
        pin_locked_until: null,
      },
      error: null,
    }),
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(
    '/api',
    createFinancialRouter({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      resolveOptionalAuth: auth.resolveOptionalAuth,
      getBalancePinPepper: () => SYNTHETIC_TEST_PEPPER,
      auditLog: async () => {},
    })
  );
  app.use(
    '/api/name-lists',
    createNameListsRouter({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );
  app.use(
    '/api/events',
    createEventsRouter({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      resolveOptionalAuth: auth.resolveOptionalAuth,
    })
  );
  app.use(
    '/api/notifications',
    createNotificationsRouter({
      getAdminClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      useInMemoryCache: false,
    })
  );
  app.use(
    '/api/structure',
    createStructureRouter({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );
  app.use(
    '/api/upload',
    createStorageRouter({
      getAdminClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    mockClient,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function createWorkerApp(options: MockDbOptions = {}) {
  const mockClient = createMockSupabaseClient(options);
  const auth = createWorkerAuthMiddleware({
    getExpectedProjectRef: () => DEV_REF,
    getUserByToken: async (_env, token) => {
      const user = SYNTHETIC_USERS[token] ?? null;
      return { user, error: user ? null : { message: 'Invalid JWT' } };
    },
    getProfileById: async (_env, userId) => {
      const profile = SYNTHETIC_PROFILES[userId] ?? null;
      return { profile, error: profile ? null : { code: 'PGRST116' } };
    },
    checkSessionSecurity: async (_env, { userId }) => ({
      state: {
        is_session_revoked: false,
        session_valid_after: null,
        admin_fresh_auth_after: null,
        has_pin: userId === 'user-admin-001',
        pin_version: userId === 'user-admin-001' ? 1 : 0,
        pin_auth_generation: userId === 'user-admin-001' ? 1 : 0,
        pin_locked_until: null,
      },
      error: null,
    }),
  });

  const app = new Hono<HonoBindings>();
  app.route(
    '/api',
    createWorkerFinancialRoutes({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      resolveOptionalAuth: auth.resolveOptionalAuth,
      getBalancePinPepper: () => SYNTHETIC_TEST_PEPPER,
      auditLog: async () => {},
    })
  );
  app.route(
    '/api/name-lists',
    createWorkerNameListsRoutes({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );
  app.route(
    '/api/events',
    createWorkerEventsRoutes({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      resolveOptionalAuth: auth.resolveOptionalAuth,
    })
  );
  app.route(
    '/api/notifications',
    createWorkerNotificationsRoutes({
      getAdminClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
      useInMemoryCache: false,
    })
  );
  app.route(
    '/api/structure',
    createWorkerStructureRoutes({
      getAdminClient: () => mockClient,
      getDirectClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );
  app.route(
    '/api/upload',
    createWorkerStorageRoutes({
      getAdminClient: () => mockClient,
      requireAuth: auth.requireAuth,
      requireAdmin: auth.requireAdmin,
    })
  );

  const env = {} as WorkerEnv;
  return {
    mockClient,
    request: (path: string, init?: RequestInit) => app.fetch(new Request(`https://worker.test${path}`, init), env),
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
  const srv = await startExpressApp();
  const worker = createWorkerApp();

  try {
    await runTest('1. Public GET /api/financial-records excludes private records (Express & Worker)', async () => {
      for (const [label, res] of [
        ['Express', await fetch(`${srv.baseUrl}/api/financial-records`)],
        ['Worker', await worker.request('/api/financial-records')],
      ] as const) {
        assert.equal(res.status, 200, label);
        assert.equal(res.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PUBLIC, label);
        const rows = (await res.json()) as any[];
        assert.equal(rows.length, 1, `${label} must return only 1 notify_public=true record`);
        assert.equal(rows[0].id, 'fin-pub-1', label);
        assert.equal(rows[0].notify_public, true, label);
        assert.equal('internal_email' in rows[0], false, `${label} must strip unexpected columns`);
      }
    });

    await runTest('2. GET /api/financial-summary requires Admin + Balance PIN (Express & Worker)', async () => {
      for (const [label, requester] of [
        ['Express', (p: string, init?: RequestInit) => fetch(`${srv.baseUrl}${p}`, init)],
        ['Worker', (p: string, init?: RequestInit) => worker.request(p, init)],
      ] as const) {
        // Unauthenticated -> 401
        const unauthRes = await requester('/api/financial-summary?year=2026');
        assert.equal(unauthRes.status, 401, `${label} unauthenticated financial-summary must return 401`);

        // Non-admin -> 403
        const userRes = await requester('/api/financial-summary?year=2026', {
          headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        });
        assert.equal(userRes.status, 403, `${label} non-admin financial-summary must return 403`);

        // Spoofed metadata non-admin -> 403
        const spoofRes = await requester('/api/financial-summary?year=2026', {
          headers: { Authorization: `Bearer ${SPOOFED_METADATA_USER_TOKEN}` },
        });
        assert.equal(spoofRes.status, 403, `${label} spoofed-admin financial-summary must return 403`);

        // Admin without PIN -> 403 PIN_AUTH_REQUIRED
        const adminNoPinRes = await requester('/api/financial-summary?year=2026', {
          headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(adminNoPinRes.status, 403, `${label} admin without PIN must return 403`);
        const adminNoPinBody = (await adminNoPinRes.json()) as any;
        assert.equal(adminNoPinBody.code, 'PIN_AUTH_REQUIRED', `${label} must require PIN authorization`);
      }
    });

    await runTest('2b. Public GET /api/seil-periods omits previous_balance while ?scope=private requires Admin + PIN (Express & Worker)', async () => {
      const pepperRes = resolveBalancePinPepper(SYNTHETIC_TEST_PEPPER);
      assert.equal(pepperRes.ok, true);
      const issuedPinAuth = await issuePinAuthorizationToken({
        userId: 'user-admin-001',
        sessionId: 'sess-privacy-admin-001',
        pinAuthGeneration: 1,
        pinVersion: 1,
        pepperBytes: pepperRes.pepperBytes,
      });

      for (const [label, requester] of [
        ['Express', (p: string, init?: RequestInit) => fetch(`${srv.baseUrl}${p}`, init)],
        ['Worker', (p: string, init?: RequestInit) => worker.request(p, init)],
      ] as const) {
        // Default public seil-periods: 200, public metadata only, NO previous_balance
        const pubRes = await requester('/api/seil-periods');
        assert.equal(pubRes.status, 200, label);
        assert.equal(pubRes.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PUBLIC, label);
        const pubRows = (await pubRes.json()) as any[];
        assert.ok(pubRows.length > 0, `${label} must return public seil periods`);
        assert.equal(pubRows[0].name, 'សីលទី១', label);
        assert.equal('previous_balance' in pubRows[0], false, `${label} public seil-periods must omit previous_balance`);
        assert.equal('internal_secret' in pubRows[0], false, `${label} public seil-periods must strip internal columns`);

        // Private scope: unauthenticated -> 401
        const privUnauth = await requester('/api/seil-periods?scope=private');
        assert.equal(privUnauth.status, 401, `${label} unauthenticated private seil-periods must return 401`);

        // Private scope: non-admin -> 403
        const privUser = await requester('/api/seil-periods?scope=private', {
          headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        });
        assert.equal(privUser.status, 403, `${label} non-admin private seil-periods must return 403`);

        // Private scope: admin without PIN -> 403 PIN_AUTH_REQUIRED
        const privAdminNoPin = await requester('/api/seil-periods?scope=private', {
          headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(privAdminNoPin.status, 403, `${label} admin without PIN must return 403`);
        assert.equal(((await privAdminNoPin.json()) as any).code, 'PIN_AUTH_REQUIRED', label);

        // Private scope: PIN-authorized admin -> 200 with previous_balance + no-store
        const privAdminOk = await requester('/api/seil-periods?scope=private', {
          headers: {
            Authorization: `Bearer ${ADMIN_TOKEN}`,
            [PIN_AUTH_HEADER]: issuedPinAuth.token,
          },
        });
        assert.equal(privAdminOk.status, 200, `${label} PIN-authorized admin private seil-periods must return 200`);
        assert.equal(privAdminOk.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PRIVILEGED, label);
        assert.ok((privAdminOk.headers.get('cache-control') || '').includes('no-store'), label);
        const privRows = (await privAdminOk.json()) as any[];
        assert.equal(privRows[0].previous_balance, 50000, `${label} PIN-authorized admin must receive previous_balance`);
        assert.equal('internal_secret' in privRows[0], false, `${label} private seil-periods must strip internal columns`);
      }
    });

    await runTest('3. Unauthorized callers & spoofed query/metadata cannot access private financial records', async () => {
      // Unauthenticated explicit private scope -> 401
      const unauthPriv = await fetch(`${srv.baseUrl}/api/financial-records?include_private=true`);
      assert.equal(unauthPriv.status, 401);

      const workerUnauthPriv = await worker.request('/api/financial-summary?scope=all');
      assert.equal(workerUnauthPriv.status, 401);

      // Client-provided ?role=admin query param is ignored -> public only
      const spoofedQuery = await fetch(`${srv.baseUrl}/api/financial-records?role=admin`);
      assert.equal(spoofedQuery.status, 200);
      const spoofedRows = (await spoofedQuery.json()) as any[];
      assert.equal(spoofedRows.length, 1);
      assert.equal(spoofedRows[0].id, 'fin-pub-1');

      // Regular user token asking for private scope -> 403
      const userPriv = await fetch(`${srv.baseUrl}/api/financial-records?scope=all`, {
        headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
      });
      assert.equal(userPriv.status, 403);

      // User with spoofed user_metadata.role='admin' (but profiles.role='user') -> 403 on private scope, public-only on default
      const spoofMetaPriv = await worker.request('/api/financial-summary?include_private=true', {
        headers: { Authorization: `Bearer ${SPOOFED_METADATA_USER_TOKEN}` },
      });
      assert.equal(spoofMetaPriv.status, 403);

      const spoofMetaDefault = await worker.request('/api/financial-records', {
        headers: { Authorization: `Bearer ${SPOOFED_METADATA_USER_TOKEN}` },
      });
      assert.equal(spoofMetaDefault.status, 200);
      assert.equal(((await spoofMetaDefault.json()) as any[]).length, 1);
    });

    await runTest('4. Verified admin accesses full financial records & summary with no-store privileged headers', async () => {
      const pepperRes = resolveBalancePinPepper(SYNTHETIC_TEST_PEPPER);
      assert.equal(pepperRes.ok, true);
      const issuedPinAuth = await issuePinAuthorizationToken({
        userId: 'user-admin-001',
        sessionId: 'sess-privacy-admin-001',
        pinAuthGeneration: 1,
        pinVersion: 1,
        pepperBytes: pepperRes.pepperBytes,
      });

      for (const [label, recRes, sumRes] of [
        [
          'Express',
          await fetch(`${srv.baseUrl}/api/financial-records`, {
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
          }),
          await fetch(`${srv.baseUrl}/api/financial-summary?year=2026`, {
            headers: {
              Authorization: `Bearer ${ADMIN_TOKEN}`,
              [PIN_AUTH_HEADER]: issuedPinAuth.token,
            },
          }),
        ],
        [
          'Worker',
          await worker.request('/api/financial-records', {
            headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
          }),
          await worker.request('/api/financial-summary?year=2026', {
            headers: {
              Authorization: `Bearer ${ADMIN_TOKEN}`,
              [PIN_AUTH_HEADER]: issuedPinAuth.token,
            },
          }),
        ],
      ] as const) {
        assert.equal(recRes.status, 200, label);
        assert.equal(recRes.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PRIVILEGED, label);
        assert.ok((recRes.headers.get('cache-control') || '').includes('no-store'), label);
        const rows = (await recRes.json()) as any[];
        assert.equal(rows.length, 3, `${label} admin sees all 3 records`);

        assert.equal(sumRes.status, 200, label);
        assert.equal(sumRes.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PRIVILEGED, label);
        assert.ok((sumRes.headers.get('cache-control') || '').includes('no-store'), label);
        const sum = (await sumRes.json()) as any;
        assert.equal(sum.total_income, 1100000, label);
        assert.equal(sum.total_expense, 400000, label);
        assert.equal(sum.total_records_count, 3, label);
      }
    });

    await runTest('5. Public donor endpoints exclude private financial records (Express & Worker)', async () => {
      for (const [label, d100Res, topRes, searchRes] of [
        [
          'Express',
          await fetch(`${srv.baseUrl}/api/name-lists/donors-100k`),
          await fetch(`${srv.baseUrl}/api/name-lists/top-benefactors`),
          await fetch(`${srv.baseUrl}/api/name-lists/search-donors?q=Confidential`),
        ],
        [
          'Worker',
          await worker.request('/api/name-lists/donors-100k'),
          await worker.request('/api/name-lists/top-benefactors'),
          await worker.request('/api/name-lists/search-donors?q=Confidential'),
        ],
      ] as const) {
        assert.equal(d100Res.status, 200, label);
        const d100 = (await d100Res.json()) as any[];
        assert.equal(
          d100.some((d) => String(d.name).includes('Private Confidential Donor')),
          false,
          `${label} donors-100k must exclude private financial records`
        );

        assert.equal(topRes.status, 200, label);
        const top = (await topRes.json()) as any;
        assert.equal(
          top.donors.some((d: any) => String(d.name).includes('Private Confidential Donor')),
          false,
          `${label} top-benefactors must exclude private financial records`
        );

        assert.equal(searchRes.status, 200, label);
        const search = (await searchRes.json()) as any;
        assert.equal(search.total_donors_found, 0, `${label} search-donors must not expose private records`);
      }
    });

    await runTest('6. Public APIs strip sensitive fields (phone, email, metadata, updated_by, storage_path)', async () => {
      // Events public vs admin
      const pubEventsRes = await fetch(`${srv.baseUrl}/api/events`);
      assert.equal(pubEventsRes.status, 200);
      const pubEvents = (await pubEventsRes.json()) as any[];
      assert.equal('phone' in pubEvents[0], false, 'Public events must exclude phone');
      assert.equal('email' in pubEvents[0], false, 'Public events must exclude email');

      const adminEventsRes = await worker.request('/api/events', {
        headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
      });
      assert.equal(adminEventsRes.status, 200);
      assert.equal(adminEventsRes.headers.get(ACCESS_SCOPE_HEADER), ACCESS_SCOPE_PRIVILEGED);
      const adminEvents = (await adminEventsRes.json()) as any[];
      assert.equal(adminEvents[0].phone, '012-345-678', 'Verified admin retains phone for editing');

      // Name list records exclude metadata
      const nlRes = await worker.request('/api/name-lists/records');
      assert.equal(nlRes.status, 200);
      const nlRows = (await nlRes.json()) as any[];
      assert.equal('metadata' in nlRows[0], false, 'Public name_list_records must exclude metadata');

      // Notifications exclude unexpected internal columns
      const notifRes = await fetch(`${srv.baseUrl}/api/notifications`);
      assert.equal(notifRes.status, 200);
      const notifs = (await notifRes.json()) as any[];
      assert.equal('internal_user_id' in notifs[0], false);
      assert.equal('is_read' in notifs[0], false);

      // Structure portraits exclude updated_by (admin email) & storage_path
      for (const [label, res] of [
        ['Express', await fetch(`${srv.baseUrl}/api/structure/portraits`)],
        ['Worker', await worker.request('/api/structure/portraits')],
      ] as const) {
        assert.equal(res.status, 200, label);
        const body = (await res.json()) as any;
        assert.ok(body.portraits['monk-1'], label);
        assert.equal('updated_by' in body.items[0], false, `${label} must not expose updated_by email`);
        assert.equal('storage_path' in body.items[0], false, `${label} must not expose storage_path`);
      }
    });

    await runTest('7. Privileged financial responses are blocked from shared offline caches & purged on logout', () => {
      // Blocked via privileged header
      assert.equal(
        shouldAllowOfflineCaching({
          path: '/api/financial-records',
          data: [{ id: '1', notify_public: true }],
          accessScopeHeader: ACCESS_SCOPE_PRIVILEGED,
          cacheControlHeader: 'private, no-store',
        }),
        false
      );
      // Blocked via private item in payload even without header
      assert.equal(
        payloadContainsPrivateFinancialData('/api/financial-records', [
          { id: '1', notify_public: true },
          { id: '2', notify_public: false },
        ]),
        true
      );
      // Public financial records remain cacheable
      assert.equal(
        shouldAllowOfflineCaching({
          path: '/api/financial-records',
          data: [{ id: '1', notify_public: true }],
          accessScopeHeader: ACCESS_SCOPE_PUBLIC,
          cacheControlHeader: '',
        }),
        true
      );
      // Logout cleanup removes privileged financial keys while preserving public seil periods
      const store = new Map<string, string>([
        ['cached_financial_records', '[1]'],
        ['cached_financials', '[2]'],
        ['cached_seil_periods', '[3]'],
      ]);
      clearPrivilegedFinancialStorageKeys({
        removeItem: (k: string) => {
          store.delete(k);
        },
      });
      assert.equal(store.has('cached_financial_records'), false);
      assert.equal(store.has('cached_financials'), false);
      assert.equal(store.has('cached_seil_periods'), true);
    });

    await runTest('8. Supabase DB outage returns HTTP 503 across all endpoints (NO MockDB or silent [])', async () => {
      const brokenSrv = await startExpressApp({ failDb: true });
      const brokenWorker = createWorkerApp({ failDb: true });
      try {
        const readPaths = [
          '/api/seil-periods',
          '/api/financial-records',
          '/api/name-lists/categories',
          '/api/name-lists/records',
          '/api/name-lists/donors-100k',
          '/api/name-lists/top-benefactors',
          '/api/name-lists/search-donors?q=a',
          '/api/events',
          '/api/notifications',
          '/api/structure/portraits',
        ];
        for (const p of readPaths) {
          const eRes = await fetch(`${brokenSrv.baseUrl}${p}`);
          assert.equal(eRes.status, 503, `Express ${p} must return 503 on DB outage`);
          const eBody = (await eRes.json()) as any;
          assert.equal(eBody.code, DB_SERVICE_UNAVAILABLE_CODE, `Express ${p} code`);

          const wRes = await brokenWorker.request(p);
          assert.equal(wRes.status, 503, `Worker ${p} must return 503 on DB outage`);
          const wBody = (await wRes.json()) as any;
          assert.equal(wBody.code, DB_SERVICE_UNAVAILABLE_CODE, `Worker ${p} code`);
        }
      } finally {
        await brokenSrv.close();
      }
    });

    await runTest('9. Mutations NEVER report false success on DB outage (Express & Worker)', async () => {
      const brokenSrv = await startExpressApp({ failDb: true });
      const brokenWorker = createWorkerApp({ failDb: true });
      try {
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        };

        const ePostEv = await fetch(`${brokenSrv.baseUrl}/api/events`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ title: 'Test Event' }),
        });
        assert.equal(ePostEv.status, 503);

        const eDelEv = await fetch(`${brokenSrv.baseUrl}/api/events/ev-1`, {
          method: 'DELETE',
          headers,
        });
        assert.equal(eDelEv.status, 503);

        const wPostFin = await brokenWorker.request('/api/financial-records', {
          method: 'POST',
          headers,
          body: JSON.stringify({ seil_id: 'seil-1', type: 'income', description: 'X', amount: 1000 }),
        });
        assert.equal(wPostFin.status, 503);

        const wDelStruct = await brokenWorker.request('/api/structure/portraits/monk-1', {
          method: 'DELETE',
          headers,
        });
        assert.equal(wDelStruct.status, 503);
      } finally {
        await brokenSrv.close();
      }
    });

    await runTest('10. Missing Storage bucket fails closed (503 STORAGE_BUCKET_MISSING) & NEVER calls createBucket', async () => {
      const missingSrv = await startExpressApp({ missingBucket: true, structureTableMissing: true });
      const missingWorker = createWorkerApp({ missingBucket: true, structureTableMissing: true });
      try {
        const headers = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        };

        const eGet = await fetch(`${missingSrv.baseUrl}/api/structure/portraits`);
        assert.equal(eGet.status, 503);
        assert.equal(((await eGet.json()) as any).code, STORAGE_BUCKET_MISSING_CODE);

        const ePut = await fetch(`${missingSrv.baseUrl}/api/structure/portraits/monk-1`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ member_name: 'Monk', image_data: VALID_PNG_DATA_URL }),
        });
        assert.equal(ePut.status, 503);
        assert.equal(((await ePut.json()) as any).code, STORAGE_BUCKET_MISSING_CODE);
        assert.equal(missingSrv.mockClient.getCreateBucketCalls(), 0, 'Express must NEVER call createBucket');

        const wPut = await missingWorker.request('/api/structure/portraits/monk-1', {
          method: 'PUT',
          headers,
          body: JSON.stringify({ member_name: 'Monk', image_data: VALID_PNG_DATA_URL }),
        });
        assert.equal(wPut.status, 503);
        assert.equal(((await wPut.json()) as any).code, STORAGE_BUCKET_MISSING_CODE);
        assert.equal(missingWorker.mockClient.getCreateBucketCalls(), 0, 'Worker must NEVER call createBucket');
      } finally {
        await missingSrv.close();
      }
    });

    await runTest('11. Storage validation rejects oversized files, bad MIME, spoofed magic bytes & path traversal', () => {
      // Valid PNG detected via magic bytes
      assert.equal(detectImageMimeFromBytes(VALID_PNG_BYTES), 'image/png');
      const okRes = validateImageUpload({
        bucket: 'avatars',
        bytes: VALID_PNG_BYTES,
        claimedMimeType: 'image/png',
      });
      assert.equal(okRes.ok, true);

      // Oversized file (> 2 MiB for structure_portraits) -> 413
      const huge = new Uint8Array(2 * 1024 * 1024 + 100);
      huge.set(VALID_PNG_BYTES, 0);
      const tooBig = validateImageUpload({
        bucket: 'structure_portraits',
        bytes: huge,
        claimedMimeType: 'image/png',
      });
      assert.equal(tooBig.ok, false);
      if (!tooBig.ok) assert.equal(tooBig.status, 413);

      // Unsupported MIME -> 415
      const badMime = validateImageUpload({
        bucket: 'avatars',
        bytes: VALID_PNG_BYTES,
        claimedMimeType: 'image/svg+xml',
      });
      assert.equal(badMime.ok, false);
      if (!badMime.ok) assert.equal(badMime.status, 415);

      // Spoofed magic bytes (HTML disguised as JPEG) -> 415
      const spoofed = validateBase64ImageDataUrl({
        bucket: 'structure_portraits',
        dataUrl: SPOOFED_HTML_DATA_URL,
      });
      assert.equal(spoofed.ok, false);
      if (!spoofed.ok) assert.equal(spoofed.status, 415);

      // Unsafe / traversal storage paths -> rejected
      for (const badPath of ['../secret.png', '/etc/passwd.png', 'dir\\file.jpg', 'evil.svg', 'a//b.png', 'a.png?x=1']) {
        const pRes = validateStoragePath(badPath);
        assert.equal(pRes.ok, false, `Path "${badPath}" must be rejected`);
      }

      const safeName = buildSafeStorageFileName('monk-1/../../evil', 'png', '12345');
      assert.equal(validateStoragePath(safeName).ok, true);
      assert.equal(safeName.includes('..'), false);
    });

    await runTest('12. Express & Cloudflare Worker /api/structure parity (auth, admin, spoofed upload, valid upload)', async () => {
      // Unauthenticated PUT -> 401
      const eUnauth = await fetch(`${srv.baseUrl}/api/structure/portraits/monk-1`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(eUnauth.status, 401);

      const wUnauth = await worker.request('/api/structure/portraits/monk-1', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(wUnauth.status, 401);

      // Non-admin PUT -> 403
      const eNonAdmin = await fetch(`${srv.baseUrl}/api/structure/portraits/monk-1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${REGULAR_USER_TOKEN}`,
        },
        body: JSON.stringify({ image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(eNonAdmin.status, 403);

      const wNonAdmin = await worker.request('/api/structure/portraits/monk-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${REGULAR_USER_TOKEN}`,
        },
        body: JSON.stringify({ image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(wNonAdmin.status, 403);

      // Admin spoofed HTML disguised as JPEG -> 415 on BOTH Express & Worker
      const eSpoof = await fetch(`${srv.baseUrl}/api/structure/portraits/monk-1`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ image_data: SPOOFED_HTML_DATA_URL }),
      });
      assert.equal(eSpoof.status, 415);

      const wSpoof = await worker.request('/api/structure/portraits/monk-1', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ image_data: SPOOFED_HTML_DATA_URL }),
      });
      assert.equal(wSpoof.status, 415);

      // Admin valid PNG upload -> 200 on BOTH Express & Worker
      const eValid = await fetch(`${srv.baseUrl}/api/structure/portraits/monk-2`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ member_name: 'Monk 2', role_title: 'Deputy', image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(eValid.status, 200);
      const eValidBody = (await eValid.json()) as any;
      assert.equal(eValidBody.member_key, 'monk-2');
      assert.ok(eValidBody.photo_url.includes('structure_portraits'));

      const wValid = await worker.request('/api/structure/portraits/monk-2', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ADMIN_TOKEN}`,
        },
        body: JSON.stringify({ member_name: 'Monk 2', role_title: 'Deputy', image_data: VALID_PNG_DATA_URL }),
      });
      assert.equal(wValid.status, 200);
      const wValidBody = (await wValid.json()) as any;
      assert.equal(wValidBody.member_key, 'monk-2');
      assert.ok(wValidBody.photo_url.includes('structure_portraits'));
    });

    await runTest('13. Express & Worker multipart /api/upload/avatar rejects spoofed image content (415)', async () => {
      const form1 = new FormData();
      form1.append('file', new Blob([SPOOFED_HTML_AS_JPEG_BYTES], { type: 'image/jpeg' }), '../../evil.jpg');
      const eUpload = await fetch(`${srv.baseUrl}/api/upload/avatar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        body: form1,
      });
      assert.equal(eUpload.status, 415);

      const form2 = new FormData();
      form2.append('file', new Blob([SPOOFED_HTML_AS_JPEG_BYTES], { type: 'image/jpeg' }), '../../evil.jpg');
      const wUpload = await worker.request('/api/upload/avatar', {
        method: 'POST',
        headers: { Authorization: `Bearer ${REGULAR_USER_TOKEN}` },
        body: form2,
      });
      assert.equal(wUpload.status, 415);
    });

    await runTest('14. Offline cache privacy guards reject financial-summary & previous_balance and scrub legacy seil caches', async () => {
      assert.equal(
        payloadContainsPrivateFinancialData('/api/financial-summary?year=2026', { total_income: 100 }),
        true,
        'financial-summary must never be cacheable'
      );
      assert.equal(
        payloadContainsPrivateFinancialData('/api/seil-periods?scope=private', [{ id: 's1', name: 'P1' }]),
        true,
        'private seil-periods query must never be cacheable'
      );
      assert.equal(
        payloadContainsPrivateFinancialData('/api/seil-periods', [{ id: 's1', name: 'P1', previous_balance: 500000 }]),
        true,
        'seil-periods payload with previous_balance must be rejected'
      );
      assert.equal(
        payloadContainsPrivateFinancialData('cached_seils', [{ id: 's1', name: 'P1', previous_balance: 0 }]),
        true,
        'cached_seils with previous_balance must be rejected'
      );

      const scrubbed = stripPrivateSeilPeriodFieldsList([
        { id: 's1', name: 'P1', date_range_text: 'Apr 2026', previous_balance: 500000, created_at: '2026-04-01' },
      ]);
      assert.equal('previous_balance' in scrubbed[0], false, 'scrubbed seil period must omit previous_balance');
      assert.equal(scrubbed[0].name, 'P1');
      assert.equal(
        payloadContainsPrivateFinancialData('/api/seil-periods', scrubbed),
        false,
        'sanitized public seil-periods without previous_balance remains cacheable'
      );
      assert.equal(
        shouldAllowOfflineCaching({
          path: '/api/seil-periods',
          data: scrubbed,
          accessScopeHeader: ACCESS_SCOPE_PUBLIC,
          cacheControlHeader: 'public, max-age=60',
        }),
        true
      );
    });
  } finally {
    await srv.close();
  }

  console.log(`\nBackend Privacy & Storage Safety Regression Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
