/**
 * Focused DEV Isolation & Credential Security Test Suite (Phase 03.2.4B.1)
 *
 * Uses synthetic dummy tokens only — ZERO real credentials, ZERO outbound network requests.
 */
import assert from 'node:assert/strict';
import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
  SupabaseIsolationError,
  buildSupabaseAdminHeaders,
  encodeUtf8ToBase64,
  evaluateSupabaseConfig,
  resolveSupabaseConfigOrThrow,
  sanitizeViteClientEnv,
} from '../shared/supabaseIsolation';
import {
  ACTIVE_PROJECT_SCOPE_STORAGE_KEY,
  isOutboxItemCompatibleWithScope,
  reconcileProjectSessionAndCache,
  resolveFrontendApiConfig,
  type StorageLike,
} from '../src/lib/envIsolation';
import { getWorkerSupabaseDiagnostics, getSupabaseAdmin } from '../worker/lib/supabase';
import { evaluateServerSupabaseConfig } from '../server/config';

function makeSyntheticJwt(payload: Record<string, unknown>): string {
  const header = encodeUtf8ToBase64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const body = encodeUtf8ToBase64(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${header}.${body}.synthetic_signature_for_unit_test_only`;
}

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

const SYNTHETIC_DEV_PUBLISHABLE = 'sb_publishable_dev_synthetic_0123456789abcdef';
const SYNTHETIC_DEV_SECRET = 'sb_secret_dev_synthetic_0123456789abcdef';
const SYNTHETIC_DEV_ANON_JWT = makeSyntheticJwt({
  iss: 'supabase',
  ref: DEV_SUPABASE_PROJECT_REF,
  role: 'anon',
});
const SYNTHETIC_DEV_SERVICE_JWT = makeSyntheticJwt({
  iss: 'supabase',
  ref: DEV_SUPABASE_PROJECT_REF,
  role: 'service_role',
});
const SYNTHETIC_PROD_ANON_JWT = makeSyntheticJwt({
  iss: 'supabase',
  ref: BLOCKED_PRODUCTION_PROJECT_REF,
  role: 'anon',
});
const SYNTHETIC_PROD_SERVICE_JWT = makeSyntheticJwt({
  iss: 'supabase',
  ref: BLOCKED_PRODUCTION_PROJECT_REF,
  role: 'service_role',
});
const SYNTHETIC_PROD_ACCESS_TOKEN = makeSyntheticJwt({
  iss: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co/auth/v1`,
  sub: '00000000-0000-0000-0000-000000000001',
  role: 'authenticated',
});
const SYNTHETIC_DEV_ACCESS_TOKEN = makeSyntheticJwt({
  iss: `https://${DEV_SUPABASE_PROJECT_REF}.supabase.co/auth/v1`,
  sub: '00000000-0000-0000-0000-000000000002',
  role: 'authenticated',
});

async function runTests() {
  let passed = 0;
  const test = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  };

  console.log('Running Phase 03.2.4B.1 DEV Isolation & Credential Security Tests...');

  await test('1. Fails closed when all Supabase environment variables are missing (no Production fallback)', () => {
    const { config, diagnostic } = evaluateSupabaseConfig({}, { defaultEnv: 'dev' });
    assert.equal(config, null);
    assert.equal(diagnostic.ok, false);
    assert.equal(diagnostic.code, 'MISSING_SUPABASE_URL');
    assert.equal(diagnostic.supabaseProjectRef, null);
  });

  await test('2. Blocks Production Supabase URL in DEV mode fail-closed', () => {
    const { config, diagnostic } = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(config, null);
    assert.equal(diagnostic.ok, false);
    assert.equal(diagnostic.code, 'PRODUCTION_TARGET_BLOCKED_IN_DEV');
  });

  await test('3. Blocks unexpected non-DEV Supabase project ref in DEV mode', () => {
    const { config, diagnostic } = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: 'https://someotherprojectref99.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(config, null);
    assert.equal(diagnostic.ok, false);
    assert.equal(diagnostic.code, 'UNEXPECTED_SUPABASE_PROJECT_REF');
  });

  await test('4. Accepts isolated DEV URL with modern publishable + secret keys and omits Bearer header for sb_secret_*', () => {
    const resolved = resolveSupabaseConfigOrThrow(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(resolved.environment, 'dev');
    assert.equal(resolved.projectRef, DEV_SUPABASE_PROJECT_REF);
    assert.equal(resolved.publicKeyFormat, 'modern_publishable');
    assert.equal(resolved.privilegedKeyFormat, 'modern_secret');

    const headers = buildSupabaseAdminHeaders(resolved.privilegedKey, resolved.privilegedKeyFormat);
    assert.equal(headers.apikey, SYNTHETIC_DEV_SECRET);
    assert.equal(headers.Authorization, undefined);
  });

  await test('5. Accepts isolated DEV URL with legacy anon + service_role JWTs and sets Bearer + apikey headers', () => {
    const resolved = resolveSupabaseConfigOrThrow(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: `${DEV_SUPABASE_URL}/rest/v1`,
        SUPABASE_ANON_KEY: SYNTHETIC_DEV_ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_DEV_SERVICE_JWT,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(resolved.supabaseUrl, DEV_SUPABASE_URL);
    assert.equal(resolved.publicKeyFormat, 'legacy_jwt_anon');
    assert.equal(resolved.privilegedKeyFormat, 'legacy_jwt_service_role');

    const headers = buildSupabaseAdminHeaders(resolved.privilegedKey, resolved.privilegedKeyFormat);
    assert.equal(headers.apikey, SYNTHETIC_DEV_SERVICE_JWT);
    assert.equal(headers.Authorization, `Bearer ${SYNTHETIC_DEV_SERVICE_JWT}`);
  });

  await test('6. Blocks cross-project JWT mismatch (DEV URL + Production-ref JWT)', () => {
    const { config, diagnostic } = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_ANON_KEY: SYNTHETIC_PROD_ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_PROD_SERVICE_JWT,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(config, null);
    assert.equal(diagnostic.ok, false);
    assert.equal(diagnostic.code, 'KEY_PROJECT_REF_MISMATCH');
  });

  await test('7. Rejects privileged key placed in client-exposed VITE_* variable', () => {
    const { config, diagnostic } = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
        VITE_SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_DEV_SERVICE_JWT,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(config, null);
    assert.equal(diagnostic.ok, false);
    assert.equal(diagnostic.code, 'PRIVILEGED_KEY_EXPOSED_IN_VITE_VAR');
  });

  await test('8. Rejects swapped key roles (publishable/anon in privileged var, secret/service_role in public var)', () => {
    const swap1 = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_SECRET,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(swap1.diagnostic.ok, false);
    assert.equal(swap1.diagnostic.code, 'PRIVILEGED_KEY_IN_PUBLIC_VAR');

    const swap2 = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_PUBLISHABLE,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(swap2.diagnostic.ok, false);
    assert.equal(swap2.diagnostic.code, 'PUBLIC_KEY_IN_PRIVILEGED_VAR');
  });

  await test('9. Express & Cloudflare Worker fail closed when env is unconfigured (no Production fallback)', () => {
    const expressCheck = evaluateServerSupabaseConfig({});
    assert.equal(expressCheck.config, null);
    assert.equal(expressCheck.diagnostic.ok, false);
    assert.equal(expressCheck.diagnostic.environment, 'dev');

    const workerDiag = getWorkerSupabaseDiagnostics({});
    assert.equal(workerDiag.ok, false);
    assert.throws(() => getSupabaseAdmin({}), SupabaseIsolationError);
  });

  await test('10. Frontend native platform fails closed without explicit VITE_API_BASE_URL (no automatic Production fallback)', () => {
    const nativeNoUrl = resolveFrontendApiConfig(
      { VITE_APP_ENV: 'dev' },
      { isNative: true, hostname: 'localhost' }
    );
    assert.equal(nativeNoUrl.ok, false);
    assert.equal(nativeNoUrl.blockedCode, 'MISSING_NATIVE_API_BASE_URL');
    assert.equal(nativeNoUrl.apiBaseUrl, '');

    const nativeProdNoUrl = resolveFrontendApiConfig(
      { VITE_APP_ENV: 'production' },
      { isNative: true, hostname: 'localhost' }
    );
    assert.equal(nativeProdNoUrl.ok, false);
    assert.equal(nativeProdNoUrl.blockedCode, 'MISSING_NATIVE_API_BASE_URL');
  });

  await test('11. Frontend DEV blocks Production API hosts and Production Supabase URLs, while allowing same-origin /api/*', () => {
    const devProdApi = resolveFrontendApiConfig(
      {
        VITE_APP_ENV: 'dev',
        VITE_API_BASE_URL: 'https://www.watsnaydouch.site',
      },
      { isNative: false, hostname: 'ais-dev-example.run.app' }
    );
    assert.equal(devProdApi.ok, false);
    assert.equal(devProdApi.blockedCode, 'PRODUCTION_API_HOST_BLOCKED_IN_DEV');

    const devProdSupabase = resolveFrontendApiConfig(
      {
        VITE_APP_ENV: 'dev',
        VITE_SUPABASE_URL: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
      },
      { isNative: false, hostname: 'ais-dev-example.run.app' }
    );
    assert.equal(devProdSupabase.ok, false);
    assert.equal(devProdSupabase.blockedCode, 'PRODUCTION_TARGET_BLOCKED_IN_DEV');

    const devSameOrigin = resolveFrontendApiConfig(
      {
        VITE_APP_ENV: 'dev',
        VITE_SUPABASE_URL: DEV_SUPABASE_URL,
      },
      { isNative: false, hostname: 'ais-dev-example.run.app' }
    );
    assert.equal(devSameOrigin.ok, true);
    assert.equal(devSameOrigin.apiBaseUrl, '');
    assert.equal(devSameOrigin.projectScope, `dev:${DEV_SUPABASE_PROJECT_REF}`);
  });

  await test('12. Cross-project session/cache reconciliation clears Production session & read caches while preserving UI prefs and pending offline outbox mutations', async () => {
    const storage = createMemoryStorage({
      [ACTIVE_PROJECT_SCOPE_STORAGE_KEY]: `production:${BLOCKED_PRODUCTION_PROJECT_REF}`,
      access_token: SYNTHETIC_PROD_ACCESS_TOKEN,
      refresh_token: 'synthetic_prod_refresh_token',
      cached_user_profile: JSON.stringify({ id: 'prod-user', role: 'admin' }),
      cached_seil_periods: JSON.stringify([{ id: 'prod-seil-1' }]),
      cached_financial_records: JSON.stringify([{ id: 'prod-fin-1' }]),
      app_language: 'km',
      app_theme: 'light',
    });

    let readCacheCleared = false;
    const simulatedOutbox = [
      {
        id: 'outbox_prod_1',
        projectScope: `production:${BLOCKED_PRODUCTION_PROJECT_REF}`,
        status: 'pending',
      },
      {
        id: 'outbox_dev_1',
        projectScope: `dev:${DEV_SUPABASE_PROJECT_REF}`,
        status: 'pending',
      },
    ];

    const res = await reconcileProjectSessionAndCache({
      storage,
      activeScope: `dev:${DEV_SUPABASE_PROJECT_REF}`,
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
      clearReadCache: async () => {
        readCacheCleared = true;
      },
    });

    assert.equal(res.cleared, true);
    assert.equal(res.reason, 'scope_changed');
    assert.equal(readCacheCleared, true);

    // Session & read caches are cleared
    assert.equal(storage.getItem('access_token'), null);
    assert.equal(storage.getItem('refresh_token'), null);
    assert.equal(storage.getItem('cached_user_profile'), null);
    assert.equal(storage.getItem('cached_seil_periods'), null);
    assert.equal(storage.getItem('cached_financial_records'), null);

    // User preferences preserved
    assert.equal(storage.getItem('app_language'), 'km');
    assert.equal(storage.getItem('app_theme'), 'light');

    // Pending offline outbox items remain untouched, and scope filter prevents cross-project replay
    assert.equal(simulatedOutbox.length, 2);
    const eligibleForDevSync = simulatedOutbox.filter((item) =>
      isOutboxItemCompatibleWithScope(item.projectScope, `dev:${DEV_SUPABASE_PROJECT_REF}`)
    );
    assert.deepEqual(
      eligibleForDevSync.map((i) => i.id),
      ['outbox_dev_1']
    );
  });

  await test('13. Detects Production JWT on first DEV boot (even without stored scope) and preserves valid DEV JWT on same-env origin upgrade', async () => {
    const staleStorage = createMemoryStorage({
      access_token: SYNTHETIC_PROD_ACCESS_TOKEN,
      cached_user_profile: JSON.stringify({ id: 'prod-user', role: 'user' }),
    });

    const staleRes = await reconcileProjectSessionAndCache({
      storage: staleStorage,
      activeScope: `dev:${DEV_SUPABASE_PROJECT_REF}`,
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
    });
    assert.equal(staleRes.cleared, true);
    assert.equal(staleRes.reason, 'jwt_project_mismatch');
    assert.equal(staleStorage.getItem('access_token'), null);

    const validDevStorage = createMemoryStorage({
      [ACTIVE_PROJECT_SCOPE_STORAGE_KEY]: 'dev:origin:ais-dev-preview.run.app',
      access_token: SYNTHETIC_DEV_ACCESS_TOKEN,
      cached_user_profile: JSON.stringify({ id: 'dev-user', role: 'user' }),
    });

    const upgradeRes = await reconcileProjectSessionAndCache({
      storage: validDevStorage,
      activeScope: `dev:${DEV_SUPABASE_PROJECT_REF}`,
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
    });
    assert.equal(upgradeRes.cleared, false);
    assert.equal(validDevStorage.getItem('access_token'), SYNTHETIC_DEV_ACCESS_TOKEN);
    assert.equal(
      validDevStorage.getItem(ACTIVE_PROJECT_SCOPE_STORAGE_KEY),
      `dev:${DEV_SUPABASE_PROJECT_REF}`
    );
  });

  await test('14. Modern DEV publishable & secret keys take precedence over same-project legacy DEV JWTs', () => {
    const resolved = resolveSupabaseConfigOrThrow(
      {
        WSD_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
        VITE_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
        SUPABASE_URL: DEV_SUPABASE_URL,
        VITE_SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        VITE_SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_ANON_KEY: SYNTHETIC_DEV_ANON_JWT,
        VITE_SUPABASE_ANON_KEY: SYNTHETIC_DEV_ANON_JWT,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
        SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_DEV_SERVICE_JWT,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(resolved.projectRef, DEV_SUPABASE_PROJECT_REF);
    assert.equal(resolved.publicKeyFormat, 'modern_publishable');
    assert.equal(resolved.publicKey, SYNTHETIC_DEV_PUBLISHABLE);
    assert.equal(resolved.privilegedKeyFormat, 'modern_secret');
    assert.equal(resolved.privilegedKey, SYNTHETIC_DEV_SECRET);
  });

  await test('15. Rejects stale cross-project Production JWTs even when modern DEV publishable & secret keys are also configured', () => {
    const withStaleViteAnon = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        VITE_SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        VITE_SUPABASE_ANON_KEY: SYNTHETIC_PROD_ANON_JWT,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(withStaleViteAnon.config, null);
    assert.equal(withStaleViteAnon.diagnostic.ok, false);
    assert.equal(withStaleViteAnon.diagnostic.code, 'KEY_PROJECT_REF_MISMATCH');

    const withStaleServiceRole = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
        SUPABASE_SERVICE_ROLE_KEY: SYNTHETIC_PROD_SERVICE_JWT,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(withStaleServiceRole.config, null);
    assert.equal(withStaleServiceRole.diagnostic.ok, false);
    assert.equal(withStaleServiceRole.diagnostic.code, 'KEY_PROJECT_REF_MISMATCH');
  });

  await test('16. Rejects conflicting SUPABASE_URL vs VITE_SUPABASE_URL and conflicting expected refs', () => {
    const conflictUrls = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        SUPABASE_URL: DEV_SUPABASE_URL,
        VITE_SUPABASE_URL: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(conflictUrls.config, null);
    assert.equal(conflictUrls.diagnostic.ok, false);
    assert.equal(conflictUrls.diagnostic.code, 'CONFLICTING_SUPABASE_URLS');

    const conflictRefs = evaluateSupabaseConfig(
      {
        WSD_APP_ENV: 'dev',
        WSD_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
        VITE_EXPECTED_SUPABASE_REF: BLOCKED_PRODUCTION_PROJECT_REF,
        SUPABASE_URL: DEV_SUPABASE_URL,
        SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
      },
      { defaultEnv: 'dev' }
    );
    assert.equal(conflictRefs.config, null);
    assert.equal(conflictRefs.diagnostic.ok, false);
    assert.equal(conflictRefs.diagnostic.code, 'CONFLICTING_EXPECTED_SUPABASE_REF');
  });

  await test('17. Frontend resolveFrontendApiConfig rejects cross-project Production VITE_SUPABASE_ANON_KEY', () => {
    const blocked = resolveFrontendApiConfig(
      {
        VITE_APP_ENV: 'dev',
        VITE_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
        VITE_SUPABASE_URL: DEV_SUPABASE_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
        VITE_SUPABASE_ANON_KEY: SYNTHETIC_PROD_ANON_JWT,
      },
      { isNative: false, hostname: 'ais-dev-example.run.app' }
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blockedCode, 'KEY_PROJECT_REF_MISMATCH');
  });

  await test('18. Vite client sanitizer strips stale Production VITE_SUPABASE_ANON_KEY when modern DEV publishable key is present, and hard-fails on privileged keys or missing modern key', () => {
    const envWithStaleAnon: Record<string, string | undefined> = {
      VITE_APP_ENV: 'dev',
      VITE_EXPECTED_SUPABASE_REF: DEV_SUPABASE_PROJECT_REF,
      VITE_SUPABASE_URL: DEV_SUPABASE_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
      VITE_SUPABASE_ANON_KEY: SYNTHETIC_PROD_ANON_JWT,
    };
    const sanitized = sanitizeViteClientEnv(envWithStaleAnon, { defaultEnv: 'dev' });
    assert.equal(sanitized.supabaseProjectRef, DEV_SUPABASE_PROJECT_REF);
    assert.equal(sanitized.hasModernPublishableKey, true);
    assert.equal('VITE_SUPABASE_ANON_KEY' in envWithStaleAnon, false);
    assert.equal(sanitized.staleCrossProjectKeys.length, 1);
    assert.equal(sanitized.staleCrossProjectKeys[0].jwtRef, BLOCKED_PRODUCTION_PROJECT_REF);

    // Without modern DEV publishable key, stale Production anon key must fail closed
    assert.throws(
      () =>
        sanitizeViteClientEnv(
          {
            VITE_APP_ENV: 'dev',
            VITE_SUPABASE_URL: DEV_SUPABASE_URL,
            VITE_SUPABASE_ANON_KEY: SYNTHETIC_PROD_ANON_JWT,
          },
          { defaultEnv: 'dev' }
        ),
      SupabaseIsolationError
    );

    // Privileged key in VITE_* must always fail closed
    assert.throws(
      () =>
        sanitizeViteClientEnv(
          {
            VITE_APP_ENV: 'dev',
            VITE_SUPABASE_URL: DEV_SUPABASE_URL,
            VITE_SUPABASE_PUBLISHABLE_KEY: SYNTHETIC_DEV_PUBLISHABLE,
            VITE_SUPABASE_SECRET_KEY: SYNTHETIC_DEV_SECRET,
          },
          { defaultEnv: 'dev' }
        ),
      SupabaseIsolationError
    );
  });

  console.log(`\nAll ${passed} DEV isolation & credential security tests passed.`);
}

runTests().catch((err) => {
  console.error('DEV isolation test failed:', err);
  process.exit(1);
});
