/**
 * Automated Test Suite — Phase 03.2.4B.3C: DEV Payment Safety & Isolation
 *
 * Uses mocked dependencies and synthetic fixtures ONLY.
 * Zero real bank accounts, zero real QR generation, zero external network requests.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { Hono } from 'hono';
import {
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
} from '../shared/supabaseIsolation';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  DEV_PAYMENTS_DISABLED_MESSAGE_KM,
  PAYMENT_CONFIG_UNAVAILABLE_CODE,
  evaluateFrontendPaymentSafety,
  evaluateServerPaymentSafety,
  isPaymentApiPath,
  isPaymentStorageKey,
  sanitizeDonationConfigForSafety,
} from '../shared/paymentSafety';
import { createDonationsRouter } from '../server/routers/donations';
import { createWorkerDonationsRoutes } from '../worker/routes/donations';
import type { HonoBindings } from '../worker/types';
import { getServerPaymentSafety } from '../server/config';
import {
  purgeStalePaymentStorageKeys,
  reconcileProjectSessionAndCache,
  resolveFrontendPaymentSafety,
  type StorageLike,
} from '../src/lib/envIsolation';
import {
  DEFAULT_KHQR_CONFIG,
  EMPTY_KHQR_CONFIG,
  buildDynamicKhqrPayload,
} from '../src/lib/khqr';
import workerApp from '../worker/index';
import type { WorkerEnv } from '../worker/types';

// Synthetic test-only placeholder banking values (NOT real accounts)
const SYNTHETIC_DB_ACTIVE_ROW = {
  id: 'default',
  is_active: true,
  payments_enabled: true,
  bakong_account_id: 'synthetic_test@bank',
  merchant_name: 'SYNTHETIC TEST MERCHANT',
  merchant_city: 'Phnom Penh',
  phone_number: '000000000',
  acleda_account: '000000000',
  raw_static_khqr: '',
  raw_static_khqr_khr: '',
  raw_static_khqr_usd: '',
};

const SYNTHETIC_DEV_PUBLISHABLE = 'sb_publishable_dev_synthetic_0123456789abcdef';
const SYNTHETIC_DEV_SECRET = 'sb_secret_dev_synthetic_0123456789abcdef';
const SYNTHETIC_PROD_URL = 'https://syntheticprodref0001.supabase.co';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  length: number;
  key: (i: number) => string | null;
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

async function withExpressServer<T>(
  router: express.Router,
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const app = express();
  app.use(express.json());
  app.use('/api/donations', router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeMockSupabaseClient(behavior: 'active_row' | 'missing_row' | 'unavailable_throw' | 'unavailable_error') {
  let callCount = 0;
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    limit: () => builder,
    insert: () => builder,
    update: () => builder,
    upsert: () => builder,
    delete: () => builder,
    maybeSingle: async () => {
      callCount += 1;
      if (behavior === 'unavailable_throw') {
        throw new Error('Synthetic Supabase connection refused');
      }
      if (behavior === 'unavailable_error') {
        return { data: null, error: { message: 'Synthetic DB outage', code: '08006' } };
      }
      if (behavior === 'missing_row') {
        return { data: null, error: null };
      }
      return { data: SYNTHETIC_DB_ACTIVE_ROW, error: null };
    },
    then: (resolve: (val: any) => void, reject: (err: any) => void) => {
      callCount += 1;
      if (behavior === 'unavailable_throw') {
        return Promise.reject(new Error('Synthetic Supabase connection refused')).then(resolve, reject);
      }
      if (behavior === 'unavailable_error') {
        return Promise.resolve({ data: null, error: { message: 'Synthetic DB outage', code: '08006' } }).then(
          resolve,
          reject
        );
      }
      if (behavior === 'missing_row') {
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: [SYNTHETIC_DB_ACTIVE_ROW], error: null }).then(resolve, reject);
    },
  };

  return {
    getCallCount: () => callCount,
    client: {
      from: () => {
        callCount += 1;
        return builder;
      },
    },
  };
}

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('Running Phase 03.2.4B.3C DEV Payment Safety & Isolation Tests...');

  const devEnv = {
    NODE_ENV: 'development',
    WSD_APP_ENV: 'dev',
    WSD_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
    SUPABASE_URL: DEV_SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
    SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
  };
  const devSafety = getServerPaymentSafety(devEnv);

  const prodSafety = evaluateServerPaymentSafety(
    {
      NODE_ENV: 'production',
      WSD_APP_ENV: 'production',
      SUPABASE_URL: SYNTHETIC_PROD_URL,
    },
    { isolationOk: true, resolvedProjectRef: 'syntheticprodref0001' }
  );

  await test('1. Disabled in DEV when Supabase is available & DB claims payments are active (zero DB read, sanitized config)', async () => {
    assert.equal(devSafety.paymentsEnabled, false);
    assert.equal(devSafety.code, DEV_PAYMENTS_DISABLED_CODE);

    const mockDb = makeMockSupabaseClient('active_row');
    let authCalled = false;

    const router = createDonationsRouter({
      getPaymentSafety: () => devSafety,
      getAdminClient: () => mockDb.client,
      authMiddleware: (_req, _res, next) => {
        authCalled = true;
        next();
      },
    });

    await withExpressServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/donations/config`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.is_active, false);
      assert.equal(body.payments_enabled, false);
      assert.equal(body.disabled_code, DEV_PAYMENTS_DISABLED_CODE);
      assert.equal(body.message, DEV_PAYMENTS_DISABLED_MESSAGE_KM);
      assert.equal(body.bakong_account_id, '');
      assert.equal(body.merchant_name, '');
      assert.equal(body.merchant_city, '');
      assert.equal(body.phone_number, '');
      assert.equal(body.acleda_account, '');
      assert.equal(body.raw_static_khqr, '');
      assert.equal(body.raw_static_khqr_khr, '');
      assert.equal(body.raw_static_khqr_usd, '');
      assert.equal(mockDb.getCallCount(), 0);
      assert.equal(authCalled, false);
    });
  });

  await test('2. Disabled when Supabase is unavailable (both DEV and fail-closed Production without MockDB fallback)', async () => {
    const devDownDb = makeMockSupabaseClient('unavailable_throw');
    const devRouter = createDonationsRouter({
      getPaymentSafety: () => devSafety,
      getAdminClient: () => devDownDb.client,
    });

    await withExpressServer(devRouter, async (baseUrl) => {
      const cfgRes = await fetch(`${baseUrl}/api/donations/config`);
      assert.equal(cfgRes.status, 200);
      const cfg = await cfgRes.json();
      assert.equal(cfg.is_active, false);
      assert.equal(cfg.payments_enabled, false);
      assert.equal(cfg.acleda_account, '');
      assert.equal(cfg.bakong_account_id, '');

      const postRes = await fetch(`${baseUrl}/api/donations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(postRes.status, 403);
      const postBody = await postRes.json();
      assert.equal(postBody.code, DEV_PAYMENTS_DISABLED_CODE);
    });

    // Even in Production, Supabase outage must fail closed (never fall back to MockDB or hardcoded banking defaults)
    assert.equal(prodSafety.paymentsEnabled, true);
    const prodDownDb = makeMockSupabaseClient('unavailable_throw');
    const prodRouter = createDonationsRouter({
      getPaymentSafety: () => prodSafety,
      getAdminClient: () => prodDownDb.client,
      authMiddleware: (req, _res, next) => {
        req.user = { id: 'u1', email: 'test@example.com', role: 'user' } as any;
        next();
      },
    });

    await withExpressServer(prodRouter, async (baseUrl) => {
      const cfgRes = await fetch(`${baseUrl}/api/donations/config`);
      assert.equal(cfgRes.status, 200);
      const cfg = await cfgRes.json();
      assert.equal(cfg.is_active, false);
      assert.equal(cfg.payments_enabled, false);
      assert.equal(cfg.bakong_account_id, '');
      assert.equal(cfg.acleda_account, '');

      const submitRes = await fetch(`${baseUrl}/api/donations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fund_key: 'electricity',
          fund_label: 'Test',
          amount: 10000,
          currency: 'KHR',
          donor_name: 'Synthetic Tester',
        }),
      });
      assert.equal(submitRes.status, 503);
      const submitBody = await submitRes.json();
      assert.equal(submitBody.code, 'DONATION_SUBMIT_FAILED');
    });
  });

  await test('3. Disabled when payment configuration is missing (no hardcoded fallback defaults)', async () => {
    assert.deepEqual(DEFAULT_KHQR_CONFIG, EMPTY_KHQR_CONFIG);
    assert.equal(EMPTY_KHQR_CONFIG.bakongAccountId, '');
    assert.equal(EMPTY_KHQR_CONFIG.acledaAccount, '');
    assert.equal(EMPTY_KHQR_CONFIG.merchantName, '');

    const missingDb = makeMockSupabaseClient('missing_row');
    const prodRouter = createDonationsRouter({
      getPaymentSafety: () => prodSafety,
      getAdminClient: () => missingDb.client,
    });

    await withExpressServer(prodRouter, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/donations/config`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.is_active, false);
      assert.equal(body.payments_enabled, false);
      assert.equal(body.bakong_account_id, '');
      assert.equal(body.acleda_account, '');
    });

    // Empty config produces empty KHQR string even if Production safety is passed
    const qrMissing = buildDynamicKhqrPayload({
      config: EMPTY_KHQR_CONFIG,
      amount: 20000,
      currency: 'KHR',
      billNumber: 'WSD-TEST-1',
      paymentSafety: prodSafety,
    });
    assert.equal(qrMissing, '');
  });

  await test('4. Disabled in DEV even when DB config claims active (sanitizer + KHQR generator both fail closed)', () => {
    const sanitized = sanitizeDonationConfigForSafety(SYNTHETIC_DB_ACTIVE_ROW, devSafety);
    assert.equal(sanitized.is_active, false);
    assert.equal(sanitized.payments_enabled, false);
    assert.equal(sanitized.disabled_code, DEV_PAYMENTS_DISABLED_CODE);
    assert.equal(sanitized.bakong_account_id, '');
    assert.equal(sanitized.acleda_account, '');

    const qrInDev = buildDynamicKhqrPayload({
      config: {
        isActive: true,
        paymentsEnabled: true,
        bakongAccountId: 'synthetic_test@bank',
        merchantName: 'SYNTHETIC TEST',
        merchantCity: 'Phnom Penh',
        phoneNumber: '000000000',
        acledaAccount: '000000000',
      },
      amount: 50000,
      currency: 'KHR',
      billNumber: 'WSD-TEST-2',
      paymentSafety: devSafety,
    });
    assert.equal(qrInDev, '');
  });

  await test('5. Stale production payment config in browser cache is invalidated & excluded without deleting non-payment prefs', async () => {
    assert.equal(isPaymentApiPath('/api/donations/config'), true);
    assert.equal(isPaymentApiPath('/api/donations?scope=mine'), true);
    assert.equal(isPaymentApiPath('/api/seil-periods'), false);
    assert.equal(isPaymentStorageKey('cached_donation_config'), true);
    assert.equal(isPaymentStorageKey('wsd_khqr_config'), true);
    assert.equal(isPaymentStorageKey('app_language'), false);

    const storage = createMemoryStorage({
      cached_donation_config: JSON.stringify(SYNTHETIC_DB_ACTIVE_ROW),
      cached_khqr_config: JSON.stringify(SYNTHETIC_DB_ACTIVE_ROW),
      donation_khqr_config: JSON.stringify(SYNTHETIC_DB_ACTIVE_ROW),
      app_language: 'km',
      app_theme: 'light',
    });

    const removed = purgeStalePaymentStorageKeys(storage);
    assert.equal(removed.includes('cached_donation_config'), true);
    assert.equal(removed.includes('cached_khqr_config'), true);
    assert.equal(removed.includes('donation_khqr_config'), true);
    assert.equal(storage.getItem('cached_donation_config'), null);
    assert.equal(storage.getItem('cached_khqr_config'), null);
    assert.equal(storage.getItem('donation_khqr_config'), null);
    assert.equal(storage.getItem('app_language'), 'km');
    assert.equal(storage.getItem('app_theme'), 'light');

    // Cross-project reconcile also strips stale payment storage keys
    const crossStorage = createMemoryStorage({
      wsd_active_project_scope: 'production:vstwhhuqgeimssqxfmij',
      cached_donation_config: JSON.stringify(SYNTHETIC_DB_ACTIVE_ROW),
      app_theme: 'dark',
    });
    const rec = await reconcileProjectSessionAndCache({
      storage: crossStorage,
      activeScope: `dev:${DEV_SUPABASE_PROJECT_REF}`,
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
    });
    assert.equal(rec.cleared, true);
    assert.equal(crossStorage.getItem('cached_donation_config'), null);
    assert.equal(crossStorage.getItem('app_theme'), 'dark');
  });

  await test('6. Admin attempting to enable payments or update config/status in DEV is blocked BEFORE auth & DB', async () => {
    const mockDb = makeMockSupabaseClient('active_row');
    let authCalled = false;
    let adminCalled = false;

    const router = createDonationsRouter({
      getPaymentSafety: () => devSafety,
      getAdminClient: () => mockDb.client,
      authMiddleware: (req, _res, next) => {
        authCalled = true;
        req.user = { id: 'admin-1', email: 'admin@example.com', role: 'admin' } as any;
        next();
      },
      adminMiddleware: (_req, _res, next) => {
        adminCalled = true;
        next();
      },
    });

    await withExpressServer(router, async (baseUrl) => {
      const putConfig = await fetch(`${baseUrl}/api/donations/config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer synthetic_admin_token',
        },
        body: JSON.stringify({
          bakong_account_id: 'synthetic_test@bank',
          merchant_name: 'SYNTHETIC TEST',
          merchant_city: 'Phnom Penh',
          acleda_account: '000000000',
          is_active: true,
          payments_enabled: true,
        }),
      });
      assert.equal(putConfig.status, 403);
      const putConfigBody = await putConfig.json();
      assert.equal(putConfigBody.code, DEV_PAYMENTS_DISABLED_CODE);
      assert.equal(putConfigBody.payments_enabled, false);

      const putStatus = await fetch(`${baseUrl}/api/donations/synthetic-id-1/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer synthetic_admin_token',
        },
        body: JSON.stringify({ status: 'approved' }),
      });
      assert.equal(putStatus.status, 403);
      const putStatusBody = await putStatus.json();
      assert.equal(putStatusBody.code, DEV_PAYMENTS_DISABLED_CODE);

      assert.equal(authCalled, false);
      assert.equal(adminCalled, false);
      assert.equal(mockDb.getCallCount(), 0);
    });
  });

  await test('7. Environment variable override attempts CANNOT enable payments in DEV (server & frontend)', () => {
    const serverOverrideAttempt = evaluateServerPaymentSafety(
      {
        ...devEnv,
        ENABLE_DEV_PAYMENTS: 'true',
        ALLOW_PAYMENTS_IN_DEV: 'true',
        PAYMENTS_ENABLED: 'true',
        FORCE_PAYMENTS: '1',
        BYPASS_PAYMENT_GUARD: 'true',
      },
      { isolationOk: true, resolvedProjectRef: DEV_SUPABASE_PROJECT_REF }
    );
    assert.equal(serverOverrideAttempt.paymentsEnabled, false);
    assert.equal(serverOverrideAttempt.code, DEV_PAYMENTS_DISABLED_CODE);

    // Even if NODE_ENV=production & WSD_APP_ENV=production, DEV project ref STILL blocks payments
    const prodLabelWithDevRef = evaluateServerPaymentSafety(
      {
        NODE_ENV: 'production',
        WSD_APP_ENV: 'production',
        SUPABASE_URL: DEV_SUPABASE_URL,
      },
      { isolationOk: true, resolvedProjectRef: DEV_SUPABASE_PROJECT_REF }
    );
    assert.equal(prodLabelWithDevRef.paymentsEnabled, false);
    assert.equal(prodLabelWithDevRef.reason, 'DEV_PROJECT_REF');

    // Even if NODE_ENV=production & WSD_APP_ENV=production, AI Studio preview APP_URL STILL blocks payments
    const prodLabelWithAiStudioUrl = evaluateServerPaymentSafety(
      {
        NODE_ENV: 'production',
        WSD_APP_ENV: 'production',
        APP_URL: 'https://ais-dev-example.run.app',
        SUPABASE_URL: SYNTHETIC_PROD_URL,
      },
      { isolationOk: true, resolvedProjectRef: 'syntheticprodref0001' }
    );
    assert.equal(prodLabelWithAiStudioUrl.paymentsEnabled, false);
    assert.equal(prodLabelWithAiStudioUrl.reason, 'DEV_HOST_OR_URL');

    // Frontend override env vars cannot bypass DEV
    const frontendOverrideEnv = {
      DEV: false,
      MODE: 'production',
      VITE_APP_ENV: 'dev',
      VITE_SUPABASE_URL: DEV_SUPABASE_URL,
      VITE_ENABLE_PAYMENTS: 'true',
      VITE_ALLOW_DEV_PAYMENTS: 'true',
      VITE_FORCE_PAYMENTS: '1',
    };
    const frontendOverrideAttempt = evaluateFrontendPaymentSafety(
      frontendOverrideEnv,
      { hostname: 'watsnaydouch.site' },
      true
    );
    assert.equal(frontendOverrideAttempt.paymentsEnabled, false);
    assert.equal(frontendOverrideAttempt.code, DEV_PAYMENTS_DISABLED_CODE);

    // Frontend DEV hostname blocks even if VITE_APP_ENV=production
    const frontendDevHost = resolveFrontendPaymentSafety(
      {
        DEV: false,
        MODE: 'production',
        VITE_APP_ENV: 'production',
        VITE_SUPABASE_URL: SYNTHETIC_PROD_URL,
      },
      { isNative: false, hostname: 'ais-dev-preview.run.app' },
      true
    );
    assert.equal(frontendDevHost.paymentsEnabled, false);
    assert.equal(frontendDevHost.reason, 'DEV_HOST_OR_URL');
  });

  await test('8. Direct payment API requests bypassing frontend are blocked on BOTH Express and Cloudflare Worker', async () => {
    const mockDb = makeMockSupabaseClient('active_row');
    const expressRouter = createDonationsRouter({
      getPaymentSafety: () => devSafety,
      getAdminClient: () => mockDb.client,
    });

    await withExpressServer(expressRouter, async (baseUrl) => {
      for (const reqSpec of [
        { method: 'GET', path: '/api/donations' },
        { method: 'POST', path: '/api/donations' },
        { method: 'PUT', path: '/api/donations/config' },
        { method: 'PUT', path: '/api/donations/rec-1/status' },
        { method: 'DELETE', path: '/api/donations/rec-1' },
        { method: 'POST', path: '/api/donations/initiate' },
      ]) {
        const res = await fetch(`${baseUrl}${reqSpec.path}`, {
          method: reqSpec.method,
          headers: { 'Content-Type': 'application/json' },
          body: reqSpec.method === 'GET' || reqSpec.method === 'DELETE' ? undefined : JSON.stringify({}),
        });
        assert.equal(res.status, 403, `Express ${reqSpec.method} ${reqSpec.path} should return 403`);
        const body = await res.json();
        assert.equal(body.code, DEV_PAYMENTS_DISABLED_CODE);
      }
      assert.equal(mockDb.getCallCount(), 0);
    });

    // Cloudflare Worker direct request tests (ensures Worker donation routes NEVER fall through)
    const workerDevEnv: WorkerEnv = {
      WSD_APP_ENV: 'dev',
      WSD_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
      SUPABASE_URL: DEV_SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
      SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
    };

    const wCfgRes = await workerApp.fetch(
      new Request('https://worker.example.dev/api/donations/config', { method: 'GET' }),
      workerDevEnv
    );
    assert.equal(wCfgRes.status, 200);
    const wCfg = await wCfgRes.json();
    assert.equal(wCfg.is_active, false);
    assert.equal(wCfg.payments_enabled, false);
    assert.equal(wCfg.disabled_code, DEV_PAYMENTS_DISABLED_CODE);
    assert.equal(wCfg.bakong_account_id, '');

    for (const reqSpec of [
      { method: 'GET', path: '/api/donations' },
      { method: 'POST', path: '/api/donations' },
      { method: 'PUT', path: '/api/donations/config' },
      { method: 'PUT', path: '/api/donations/rec-1/status' },
      { method: 'DELETE', path: '/api/donations/rec-1' },
    ]) {
      const wRes = await workerApp.fetch(
        new Request(`https://worker.example.dev${reqSpec.path}`, {
          method: reqSpec.method,
          headers: { 'Content-Type': 'application/json' },
          body: reqSpec.method === 'GET' || reqSpec.method === 'DELETE' ? undefined : JSON.stringify({}),
        }),
        workerDevEnv
      );
      assert.equal(wRes.status, 403, `Worker ${reqSpec.method} ${reqSpec.path} should return 403`);
      const wBody = await wRes.json();
      assert.equal(wBody.code, DEV_PAYMENTS_DISABLED_CODE);
    }
  });

  await test('9. Unknown, missing, or conflicting environments fail closed on server, frontend, and KHQR generator', () => {
    const unknownCases = [
      evaluateServerPaymentSafety({}),
      evaluateServerPaymentSafety({ WSD_APP_ENV: 'qa', SUPABASE_URL: SYNTHETIC_PROD_URL }),
      evaluateServerPaymentSafety({ APP_ENV: 'sandbox', SUPABASE_URL: SYNTHETIC_PROD_URL }),
      evaluateServerPaymentSafety({ NODE_ENV: 'custom_env', SUPABASE_URL: SYNTHETIC_PROD_URL }),
      evaluateServerPaymentSafety({
        WSD_APP_ENV: 'dev',
        VITE_APP_ENV: 'production',
        SUPABASE_URL: SYNTHETIC_PROD_URL,
      }),
      evaluateServerPaymentSafety(
        { WSD_APP_ENV: 'production', SUPABASE_URL: SYNTHETIC_PROD_URL },
        { isolationOk: false, resolvedProjectRef: 'syntheticprodref0001' }
      ),
      evaluateServerPaymentSafety(
        { WSD_APP_ENV: 'production' },
        { isolationOk: true, resolvedProjectRef: null }
      ),
      evaluateFrontendPaymentSafety({}, { hostname: 'watsnaydouch.site' }, true),
      evaluateFrontendPaymentSafety(
        { DEV: false, MODE: 'staging', VITE_APP_ENV: 'staging' },
        { hostname: 'watsnaydouch.site' },
        true
      ),
      evaluateFrontendPaymentSafety(
        { DEV: false, MODE: 'production', VITE_APP_ENV: 'unknown_env' },
        { hostname: 'watsnaydouch.site' },
        true
      ),
    ];

    for (const decision of unknownCases) {
      assert.equal(decision.paymentsEnabled, false);
      assert.equal(decision.code, DEV_PAYMENTS_DISABLED_CODE);

      const qr = buildDynamicKhqrPayload({
        config: {
          isActive: true,
          paymentsEnabled: true,
          bakongAccountId: 'synthetic_test@bank',
          merchantName: 'SYNTHETIC TEST',
          merchantCity: 'Phnom Penh',
          phoneNumber: '000000000',
          acledaAccount: '000000000',
        },
        amount: 10000,
        currency: 'KHR',
        billNumber: 'WSD-TEST-UNK',
        paymentSafety: decision,
      });
      assert.equal(qr, '');
    }
  });

  await test('10. Worker Donation API (Production mode): all 6 endpoints, KHR/USD KHQR, missing-config bootstrap & private no-store', async () => {
    let configRow: Record<string, any> | null = null;
    const donationsStore: Record<string, any>[] = [];
    const notificationsStore: Record<string, any>[] = [];
    let dbCallCount = 0;

    const createStatefulMockDb = () => ({
      from: (table: string) => {
        dbCallCount += 1;
        const filters: Array<{ col: string; val: any }> = [];
        let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
        let payload: any = null;

        const execute = async () => {
          if (table === 'donation_khqr_config') {
            if (op === 'upsert') {
              const row = Array.isArray(payload) ? payload[0] : payload;
              configRow = { ...row };
              return { data: configRow, error: null };
            }
            const idFilter = filters.find((f) => f.col === 'id');
            const match = configRow && (!idFilter || configRow.id === idFilter.val) ? configRow : null;
            return { data: match, error: null };
          }
          if (table === 'app_notifications') {
            if (op === 'insert') {
              const rows = Array.isArray(payload) ? payload : [payload];
              notificationsStore.push(...rows);
              return { data: rows, error: null };
            }
            return { data: notificationsStore, error: null };
          }
          if (table === 'online_donations') {
            if (op === 'insert') {
              const rows = (Array.isArray(payload) ? payload : [payload]).map((r, i) => ({
                id: `don-${donationsStore.length + i + 1}`,
                ...r,
              }));
              donationsStore.unshift(...rows);
              return { data: rows, error: null };
            }
            if (op === 'update') {
              const matched = donationsStore.filter((r) => filters.every((f) => r[f.col] === f.val));
              for (const row of matched) {
                Object.assign(row, payload);
              }
              return { data: matched.map((r) => ({ ...r })), error: null };
            }
            if (op === 'delete') {
              const deleted: any[] = [];
              for (let i = donationsStore.length - 1; i >= 0; i -= 1) {
                if (filters.every((f) => donationsStore[i][f.col] === f.val)) {
                  deleted.push({ id: donationsStore[i].id });
                  donationsStore.splice(i, 1);
                }
              }
              return { data: deleted, error: null };
            }
            const matched = donationsStore.filter((r) => filters.every((f) => r[f.col] === f.val));
            return { data: matched.map((r) => ({ ...r })), error: null };
          }
          return { data: null, error: null };
        };

        const chain: any = {
          select: () => chain,
          eq: (col: string, val: any) => {
            filters.push({ col, val });
            return chain;
          },
          order: () => chain,
          limit: () => chain,
          insert: (rows: any) => {
            op = 'insert';
            payload = rows;
            return chain;
          },
          update: (upd: any) => {
            op = 'update';
            payload = upd;
            return chain;
          },
          upsert: (rows: any) => {
            op = 'upsert';
            payload = rows;
            return chain;
          },
          delete: () => {
            op = 'delete';
            return chain;
          },
          maybeSingle: async () => {
            const res = await execute();
            if (Array.isArray(res.data)) {
              return { data: res.data[0] ?? null, error: res.error };
            }
            return res;
          },
          then: (resolve: any, reject: any) => execute().then(resolve, reject),
        };
        return chain;
      },
    });

    const prodSafety = evaluateServerPaymentSafety(
      {
        WSD_APP_ENV: 'production',
        WSD_EXPECTED_SUPABASE_REF: 'syntheticprodref0001',
        SUPABASE_URL: SYNTHETIC_PROD_URL,
      },
      { isolationOk: true, resolvedProjectRef: 'syntheticprodref0001' }
    );
    assert.equal(prodSafety.paymentsEnabled, true);

    const USERS: Record<string, any> = {
      'tok-admin': { id: 'admin-1', email: 'admin@synthetic.test', role: 'admin', admin_session_verified: true },
      'tok-user-a': { id: 'user-a', email: 'a@synthetic.test', role: 'user' },
      'tok-user-b': { id: 'user-b', email: 'b@synthetic.test', role: 'user' },
    };

    const mockAuth = async (c: any, next: any) => {
      const token = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
      const u = USERS[token];
      if (!u) return c.json({ detail: 'Unauthorized' }, 401);
      c.set('user', u);
      return next();
    };
    const mockAdmin = async (c: any, next: any) => {
      const u = c.get('user');
      if (!u || u.role !== 'admin') return c.json({ detail: 'Forbidden' }, 403);
      return next();
    };

    const app = new Hono<HonoBindings>();
    app.route(
      '/api/donations',
      createWorkerDonationsRoutes({
        getPaymentSafety: () => prodSafety,
        getAdminClient: () => createStatefulMockDb(),
        requireAuth: mockAuth,
        requireAdmin: mockAdmin,
      })
    );

    const req = (path: string, init: RequestInit = {}) =>
      app.fetch(new Request(`https://prod.example.test${path}`, init), {} as WorkerEnv);

    // 1. Missing Production DB config returns PAYMENT_CONFIG_UNAVAILABLE (NOT DEV_PAYMENTS_DISABLED)
    const missingCfgRes = await req('/api/donations/config');
    assert.equal(missingCfgRes.status, 200);
    const missingCfg = await missingCfgRes.json();
    assert.equal(missingCfg.is_active, false);
    assert.equal(missingCfg.payments_enabled, false);
    assert.equal(missingCfg.disabled_code, PAYMENT_CONFIG_UNAVAILABLE_CODE);

    // 1b. Direct POST /api/donations CANNOT bypass missing or inactive payment config (503 PAYMENT_CONFIG_UNAVAILABLE)
    const bypassPostRes = await req('/api/donations', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fund_key: 'electricity',
        fund_label: 'Electricity',
        amount: 20000,
        currency: 'KHR',
        donor_name: 'Bypass Attempt',
      }),
    });
    assert.equal(bypassPostRes.status, 503);
    assert.equal((await bypassPostRes.json()).code, PAYMENT_CONFIG_UNAVAILABLE_CODE);
    assert.equal(donationsStore.length, 0, 'Zero receipts may be inserted when KHQR config is unavailable');

    // 2. Non-admin cannot PUT /config (403); Admin CAN bootstrap missing Production config
    const userCfgRes = await req('/api/donations/config', {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bakong_account_id: 'synthetic_temple@aclb',
        merchant_name: 'SYNTHETIC MONASTERY',
        merchant_city: 'Phnom Penh',
        acleda_account: '000000000',
      }),
    });
    assert.equal(userCfgRes.status, 403);

    const adminCfgRes = await req('/api/donations/config', {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bakong_account_id: 'synthetic_temple@aclb',
        merchant_name: 'SYNTHETIC MONASTERY',
        merchant_city: 'Phnom Penh',
        phone_number: '000000000',
        acleda_account: '000000000',
      }),
    });
    assert.equal(adminCfgRes.status, 200);
    assert.ok((adminCfgRes.headers.get('cache-control') || '').includes('private'));
    assert.ok((adminCfgRes.headers.get('cache-control') || '').includes('no-store'));
    const savedCfg = await adminCfgRes.json();
    assert.equal(savedCfg.is_active, true);
    assert.equal(savedCfg.payments_enabled, true);

    // Verify GET /config now returns active config & KHR/USD dynamic KHQR generation succeeds
    const activeCfgRes = await req('/api/donations/config');
    const activeCfg = await activeCfgRes.json();
    assert.equal(activeCfg.is_active, true);
    assert.equal(activeCfg.payments_enabled, true);

    const qrConfig = {
      isActive: true,
      paymentsEnabled: true,
      bakongAccountId: activeCfg.bakong_account_id,
      merchantName: activeCfg.merchant_name,
      merchantCity: activeCfg.merchant_city,
      phoneNumber: activeCfg.phone_number,
      acledaAccount: activeCfg.acleda_account,
    };
    const khrQr = buildDynamicKhqrPayload({
      config: qrConfig,
      amount: 20000,
      currency: 'KHR',
      billNumber: 'WSD-SYN-KHR',
      paymentSafety: prodSafety,
    });
    const usdQr = buildDynamicKhqrPayload({
      config: qrConfig,
      amount: 12.5,
      currency: 'USD',
      billNumber: 'WSD-SYN-USD',
      paymentSafety: prodSafety,
    });
    assert.ok(khrQr.includes('5303116'), 'KHR KHQR must encode currency 116');
    assert.ok(khrQr.includes('540520000'), 'KHR KHQR must encode exact Tag 54 amount 20000');
    assert.ok(usdQr.includes('5303840'), 'USD KHQR must encode currency 840');
    assert.ok(usdQr.includes('540512.50'), 'USD KHQR must encode exact Tag 54 amount 12.50');

    // 3. Slip image validation rejects invalid data URL (400)
    const badSlipRes = await req('/api/donations', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fund_key: 'electricity',
        fund_label: 'ភ្លើង',
        amount: 20000,
        currency: 'KHR',
        donor_name: 'Donor A',
        slip_image: 'data:text/html;base64,PHNjcmlwdD4=',
      }),
    });
    assert.equal(badSlipRes.status, 400);

    // 4. POST /api/donations succeeds for all 4 fund categories (KHR & USD) with valid slip
    const validSlip = 'data:image/png;base64,iVBORw0KGgo=';
    const createdIds: string[] = [];
    for (const [idx, fund] of (['electricity', 'food', 'construction', 'supplies'] as const).entries()) {
      const token = idx < 2 ? 'tok-user-a' : 'tok-user-b';
      const postRes = await req('/api/donations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fund_key: fund,
          fund_label: fund,
          amount: idx % 2 === 0 ? 50000 : 12.5,
          currency: idx % 2 === 0 ? 'KHR' : 'USD',
          donor_name: `Synthetic Donor ${idx + 1}`,
          slip_image: validSlip,
        }),
      });
      assert.equal(postRes.status, 201);
      assert.ok((postRes.headers.get('cache-control') || '').includes('private'));
      assert.ok((postRes.headers.get('cache-control') || '').includes('no-store'));
      const rec = await postRes.json();
      assert.equal(rec.status, 'pending');
      createdIds.push(rec.id);
    }

    // 5. Cross-user receipt isolation on GET /api/donations (even with ?scope=all)
    const userAListRes = await req('/api/donations?scope=all', {
      headers: { Authorization: 'Bearer tok-user-a' },
    });
    assert.equal(userAListRes.status, 200);
    assert.ok((userAListRes.headers.get('cache-control') || '').includes('private'));
    assert.ok((userAListRes.headers.get('cache-control') || '').includes('no-store'));
    const userAList = await userAListRes.json();
    assert.equal(userAList.length, 2);
    assert.ok(userAList.every((r: any) => r.user_id === 'user-a'));

    const adminListRes = await req('/api/donations?scope=all', {
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminListRes.status, 200);
    assert.equal((await adminListRes.json()).length, 4);

    // 6. PUT /:id/status: non-admin denied (403); admin approves user-a's first donation (200)
    const nonAdminStatus = await req(`/api/donations/${createdIds[0]}/status`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-user-a', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(nonAdminStatus.status, 403);

    const adminApprove = await req(`/api/donations/${createdIds[0]}/status`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved', admin_note: 'Verified synthetic' }),
    });
    assert.equal(adminApprove.status, 200);
    assert.ok((adminApprove.headers.get('cache-control') || '').includes('no-store'));
    assert.equal((await adminApprove.json()).status, 'approved');

    //    - Concurrent / duplicate transition on already-finalized receipt MUST return 409
    const duplicateTransition = await req(`/api/donations/${createdIds[0]}/status`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'rejected', admin_note: 'Race overwrite attempt' }),
    });
    assert.equal(duplicateTransition.status, 409);
    assert.equal((await duplicateTransition.json()).code, 'DONATION_STATUS_ALREADY_FINALIZED');

    //    - Non-existent receipt ID returns 404
    const missingTransition = await req('/api/donations/does-not-exist/status', {
      method: 'PUT',
      headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(missingTransition.status, 404);

    // 7. Atomic conditional DELETE /:id:
    //    - User A CANNOT delete their own already-approved donation (403)
    const delApproved = await req(`/api/donations/${createdIds[0]}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-user-a' },
    });
    assert.equal(delApproved.status, 403);

    //    - User A CANNOT delete User B's pending donation (403)
    const delOtherUser = await req(`/api/donations/${createdIds[2]}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-user-a' },
    });
    assert.equal(delOtherUser.status, 403);

    //    - User A CAN delete their own still-pending donation (200)
    const delOwnPending = await req(`/api/donations/${createdIds[1]}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-user-a' },
    });
    assert.equal(delOwnPending.status, 200);
    assert.ok((delOwnPending.headers.get('cache-control') || '').includes('private'));

    //    - Admin CAN delete an approved donation (200)
    const adminDel = await req(`/api/donations/${createdIds[0]}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok-admin' },
    });
    assert.equal(adminDel.status, 200);

    assert.ok(dbCallCount > 0);
  });

  await test('11. Worker Donation API (DEV mode): zero DB calls across all 6 endpoints', async () => {
    let devDbCalls = 0;
    const devSafety = evaluateServerPaymentSafety({
      WSD_APP_ENV: 'dev',
      SUPABASE_URL: DEV_SUPABASE_URL,
      WSD_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
    });
    const app = new Hono<HonoBindings>();
    app.route(
      '/api/donations',
      createWorkerDonationsRoutes({
        getPaymentSafety: () => devSafety,
        getAdminClient: () => {
          devDbCalls += 1;
          throw new Error('DB must never be called in DEV mode');
        },
      })
    );

    const cfgRes = await app.fetch(new Request('https://dev.example.test/api/donations/config'), {} as WorkerEnv);
    assert.equal(cfgRes.status, 200);
    const cfg = await cfgRes.json();
    assert.equal(cfg.disabled_code, DEV_PAYMENTS_DISABLED_CODE);
    assert.equal(cfg.is_active, false);

    for (const [method, path] of [
      ['PUT', '/api/donations/config'],
      ['GET', '/api/donations'],
      ['POST', '/api/donations'],
      ['PUT', '/api/donations/don-1/status'],
      ['DELETE', '/api/donations/don-1'],
    ] as const) {
      const res = await app.fetch(
        new Request(`https://dev.example.test${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({}),
        }),
        {} as WorkerEnv
      );
      assert.equal(res.status, 403, `DEV Worker ${method} ${path} must return 403`);
      assert.equal((await res.json()).code, DEV_PAYMENTS_DISABLED_CODE);
    }
    assert.equal(devDbCalls, 0, 'Zero DB calls permitted in DEV mode');
  });

  console.log(`\nAll ${passed} DEV Payment Safety & Isolation tests passed.`);
}

runTests().catch((err) => {
  console.error('DEV Payment Safety test failed:', err);
  process.exit(1);
});
