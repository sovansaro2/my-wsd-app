/**
 * WSD APP — Phase 03.2.4C.1 Automated Google OAuth (PKCE) Security Test Suite
 * ---------------------------------------------------------------------------
 * Uses strictly mocked OAuth responses & synthetic JWT/profile fixtures.
 * Zero live Google logins, zero DEV database writes, zero Production access.
 *
 * Run with: npx tsx scripts/test-google-oauth.ts
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
  encodeUtf8ToBase64,
} from '../shared/supabaseIsolation';
import { clearAuthStorageKeys } from '../shared/authSecurity';
import {
  GOOGLE_OAUTH_CALLBACK_PATH,
  GOOGLE_OAUTH_PKCE_STORAGE_KEY,
  GOOGLE_OAUTH_PROCESSED_CODE_PREFIX,
  buildNonDestructiveGoogleProfileBackfill,
  evaluateGoogleOAuthAvailability,
  evaluateServerGoogleOAuthConfig,
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
  isGoogleOAuthFeatureEnabled,
  parseOAuthCallbackParams,
  validateOAuthCallbackOrigin,
} from '../shared/googleOAuth';
import {
  clearPkceVerifierStorage,
  completeGoogleOAuthCallback,
  createPkceOnlyStorageAdapter,
  devLanOAuthOrigins,
  initiateGoogleOAuth,
  resetGoogleOAuthRuntimeGuards,
  type GoogleOAuthRuntimeDeps,
  type OAuthClientAdapter,
} from '../src/lib/googleOAuth';
import { createAuthRouter } from '../server/auth/routes';
import { createWorkerAuthRoutes } from '../worker/routes/auth';
import type { WorkerEnv } from '../worker/types';

function toBase64Url(input: string): string {
  return encodeUtf8ToBase64(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeSyntheticJwt(payload: Record<string, any>, alg = 'HS256'): string {
  const header = toBase64Url(JSON.stringify({ alg, typ: 'JWT' }));
  const body = toBase64Url(JSON.stringify(payload));
  return `${header}.${body}.synthetic_sig`;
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
  keys(): string[] {
    return Array.from(this.map.keys());
  }
}

const NOW_SEC = Math.floor(Date.now() / 1000);
const VALID_DEV_ORIGIN = 'https://ais-dev-4sfzvv7hyhpjkhw3pizckg-654766106751.asia-southeast1.run.app';
const VALID_PUBLISHABLE_KEY = 'sb_publishable_dev_synthetic_test_key_0123456789';

const DEV_USER_JWT = makeSyntheticJwt({
  sub: 'user-oauth-1',
  iss: `${DEV_SUPABASE_URL}/auth/v1`,
  ref: DEV_SUPABASE_PROJECT_REF,
  role: 'authenticated',
  session_id: 'sess-oauth-user-001',
  amr: [{ method: 'oauth', timestamp: NOW_SEC - 10 }],
  exp: NOW_SEC + 3600,
});

const PROD_FOREIGN_JWT = makeSyntheticJwt({
  sub: 'user-prod-99',
  iss: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co/auth/v1`,
  ref: BLOCKED_PRODUCTION_PROJECT_REF,
  role: 'authenticated',
  exp: NOW_SEC + 3600,
});

const EXPIRED_DEV_JWT = makeSyntheticJwt({
  sub: 'user-oauth-expired',
  iss: `${DEV_SUPABASE_URL}/auth/v1`,
  ref: DEV_SUPABASE_PROJECT_REF,
  role: 'authenticated',
  exp: NOW_SEC - 120,
});

function createBaseDeps(
  overrides: Partial<GoogleOAuthRuntimeDeps> = {}
): {
  deps: GoogleOAuthRuntimeDeps;
  localStore: MemoryStorage;
  sessionStore: MemoryStorage;
  historyUrls: string[];
  clearCalls: { count: number };
} {
  const localStore = new MemoryStorage();
  const sessionStore = new MemoryStorage();
  const historyUrls: string[] = [];
  const clearCalls = { count: 0 };

  const defaultClient: OAuthClientAdapter = {
    auth: {
      signInWithOAuth: async ({ options }) => ({
        data: { url: `${DEV_SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(options?.redirectTo || '')}` },
        error: null,
      }),
      exchangeCodeForSession: async () => ({
        data: {
          session: {
            access_token: DEV_USER_JWT,
            refresh_token: 'synthetic_refresh_token_dev',
          },
          user: {
            id: 'user-oauth-1',
            email: 'devotee@example.com',
            user_metadata: { full_name: 'សុខ ដារ៉ា', role: 'admin' },
          },
        },
        error: null,
      }),
    },
  };

  const deps: GoogleOAuthRuntimeDeps = {
    frontendEnabled: true,
    isolationOk: true,
    environment: 'dev',
    expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
    supabaseUrl: DEV_SUPABASE_URL,
    publishableKey: VALID_PUBLISHABLE_KEY,
    isNative: false,
    isEmbeddedIframe: false,
    origin: VALID_DEV_ORIGIN,
    search: '?code=auth_code_pkce_001&sb_flow_id=flow_abc123',
    hash: '',
    fetchServerOAuthConfig: async () => ({
      google_oauth_enabled: true,
      environment: 'dev',
      callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
      native_supported: false,
      blocked_code: null,
    }),
    getOAuthClient: () => defaultClient,
    verifyAccessTokenWithBackend: async () => ({
      ok: true,
      user: {
        id: 'user-oauth-1',
        email: 'devotee@example.com',
        full_name: 'សុខ ដារ៉ា',
        role: 'user',
      },
    }),
    localStorage: localStore,
    sessionStorage: sessionStore,
    clearSession: async () => {
      clearCalls.count += 1;
      clearAuthStorageKeys(localStore);
      clearPkceVerifierStorage(sessionStore);
    },
    replaceHistoryUrl: (url: string) => {
      historyUrls.push(url);
    },
    nowSeconds: () => NOW_SEC,
    ...overrides,
  };

  return { deps, localStore, sessionStore, historyUrls, clearCalls };
}

async function withExpressServer<T>(
  app: express.Express,
  run: (baseUrl: string) => Promise<T>
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  resetGoogleOAuthRuntimeGuards();
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    throw err;
  }
}

async function runAll() {
  console.log('=== WSD APP Phase 03.2.4C.1 — Google OAuth (PKCE) Security Test Suite ===');

  // 1. OAuth initiation (PKCE + single-in-flight lock)
  await test('1. OAuth initiation calls signInWithOAuth with fixed /auth/callback and blocks rapid double-click', async () => {
    let callCount = 0;
    let capturedRedirect = '';
    let releaseFirst!: () => void;
    const firstPending = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const { deps } = createBaseDeps({
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async ({ provider, options }) => {
            callCount += 1;
            assert.equal(provider, 'google');
            capturedRedirect = options?.redirectTo || '';
            assert.equal(options?.skipBrowserRedirect, false);
            await firstPending;
            return { data: { url: 'https://nsneeisugsqdymbadkeh.supabase.co/auth/v1/authorize' }, error: null };
          },
          exchangeCodeForSession: async () => ({ data: null, error: null }),
        },
      }),
    });

    const p1 = initiateGoogleOAuth(deps);
    const p2 = initiateGoogleOAuth(deps);
    const secondResult = await p2;
    assert.equal(isGoogleOAuthFailure(secondResult), true);
    if (isGoogleOAuthFailure(secondResult)) {
      assert.equal(secondResult.code, 'GOOGLE_OAUTH_IN_PROGRESS');
    }

    releaseFirst();
    const firstResult = await p1;
    assert.equal(firstResult.ok, true);
    assert.equal(callCount, 1);
    assert.equal(capturedRedirect, `${VALID_DEV_ORIGIN}/auth/callback`);
  });

  // 2. Invalid environment rejection
  await test('2. Rejects Production Supabase URL, broken isolation, and secret keys in DEV', async () => {
    const prodTarget = evaluateGoogleOAuthAvailability({
      frontendEnabled: true,
      backendEnabled: true,
      isolationOk: true,
      environment: 'dev',
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
      supabaseUrl: `https://${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
      publishableKey: VALID_PUBLISHABLE_KEY,
      isNative: false,
      isEmbeddedIframe: false,
      origin: VALID_DEV_ORIGIN,
    });
    assert.equal(isGoogleOAuthFailure(prodTarget), true);
    if (isGoogleOAuthFailure(prodTarget)) assert.equal(prodTarget.code, 'GOOGLE_OAUTH_ENV_INVALID');

    const secretKeyCheck = evaluateGoogleOAuthAvailability({
      frontendEnabled: true,
      backendEnabled: true,
      isolationOk: true,
      environment: 'dev',
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
      supabaseUrl: DEV_SUPABASE_URL,
      publishableKey: 'sb_secret_never_allowed_in_browser_1234567890',
      isNative: false,
      isEmbeddedIframe: false,
      origin: VALID_DEV_ORIGIN,
    });
    assert.equal(isGoogleOAuthFailure(secretKeyCheck), true);
    if (isGoogleOAuthFailure(secretKeyCheck)) assert.equal(secretKeyCheck.code, 'GOOGLE_OAUTH_ENV_INVALID');

    const isolationFailed = evaluateGoogleOAuthAvailability({
      frontendEnabled: true,
      backendEnabled: true,
      isolationOk: false,
      environment: 'dev',
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
      supabaseUrl: DEV_SUPABASE_URL,
      publishableKey: VALID_PUBLISHABLE_KEY,
      isNative: false,
      isEmbeddedIframe: false,
      origin: VALID_DEV_ORIGIN,
    });
    assert.equal(isGoogleOAuthFailure(isolationFailed), true);
    if (isGoogleOAuthFailure(isolationFailed)) assert.equal(isolationFailed.code, 'GOOGLE_OAUTH_ENV_INVALID');
  });

  // 3. Invalid callback origin rejection & open redirect prevention
  await test('3. Enforces callback origin allowlist and blocks Production/unknown/open-redirect origins', () => {
    const allowedDev = validateOAuthCallbackOrigin({ origin: VALID_DEV_ORIGIN, environment: 'dev' });
    assert.equal(allowedDev.ok, true);
    if (allowedDev.ok) {
      assert.equal(allowedDev.redirectTo, `${VALID_DEV_ORIGIN}/auth/callback`);
    }

    const allowedLocal = validateOAuthCallbackOrigin({ origin: 'http://localhost:3000', environment: 'dev' });
    assert.equal(allowedLocal.ok, true);

    for (const badOrigin of [
      'https://watsnaydouch.site',
      'https://wsd-app.anajak.cloud',
      'https://evil.example.com',
      'http://ais-dev-demo.run.app',
      'javascript:alert(1)',
      'https://ais-dev-demo.run.app?next=https://evil.com',
    ]) {
      const res = validateOAuthCallbackOrigin({ origin: badOrigin, environment: 'dev' });
      assert.equal(isGoogleOAuthFailure(res), true, `Expected ${badOrigin} to be rejected`);
      if (isGoogleOAuthFailure(res)) {
        assert.equal(res.code, 'GOOGLE_OAUTH_ORIGIN_BLOCKED');
      }
    }

    // Production rejects localhost & dev previews
    const localInProd = validateOAuthCallbackOrigin({ origin: 'http://localhost:3000', environment: 'production' });
    assert.equal(isGoogleOAuthFailure(localInProd), true);
    const prodWeb = validateOAuthCallbackOrigin({ origin: 'https://watsnaydouch.site', environment: 'production' });
    assert.equal(prodWeb.ok, true);
  });

  await test('A configured private HTTPS origin permits only its exact DEV callback', () => {
    const origin = 'https://192.168.8.15:3443';
    const extraAllowedDevOrigins = devLanOAuthOrigins(origin);
    assert.deepEqual(validateOAuthCallbackOrigin({ origin, environment: 'dev', extraAllowedDevOrigins }),
      { ok: true, origin, redirectTo: origin + '/auth/callback' });
    assert.equal(validateOAuthCallbackOrigin({ origin, environment: 'dev' }).ok, false);
    assert.equal(validateOAuthCallbackOrigin({ origin, environment: 'production', extraAllowedDevOrigins }).ok, false);
    assert.equal(validateOAuthCallbackOrigin({ origin: 'https://192.168.8.16:3443', environment: 'dev', extraAllowedDevOrigins }).ok, false);
    for (const bad of ['http://192.168.8.15:3443', origin + '/more', origin + '?next=/',
      'https://192.168.008.15:3443', 'https://8.8.8.8', 'https://watsnaydouch.site']) {
      assert.deepEqual(devLanOAuthOrigins(bad), []);
    }
  });

  // 4. Missing authorization code & implicit flow rejection
  await test('4. Rejects missing authorization code and implicit #access_token fragments', async () => {
    const missing = parseOAuthCallbackParams('?next=https://evil.com', '');
    assert.equal(isGoogleOAuthFailure(missing), true);
    if (isGoogleOAuthFailure(missing)) assert.equal(missing.code, 'GOOGLE_OAUTH_MISSING_CODE');

    const implicit = parseOAuthCallbackParams('', '#access_token=eyJ.abc.def&token_type=bearer');
    assert.equal(isGoogleOAuthFailure(implicit), true);
    if (isGoogleOAuthFailure(implicit)) assert.equal(implicit.code, 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED');

    let exchangeCalled = 0;
    const { deps, historyUrls } = createBaseDeps({
      search: '',
      hash: '#access_token=should_never_be_accepted',
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => {
            exchangeCalled += 1;
            return { data: null, error: null };
          },
        },
      }),
    });

    const result = await completeGoogleOAuthCallback(deps);
    assert.equal(isGoogleOAuthFailure(result), true);
    if (isGoogleOAuthFailure(result)) assert.equal(result.code, 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED');
    assert.equal(exchangeCalled, 0);
    assert.deepEqual(historyUrls, ['/auth/callback']);
  });

  // 5. OAuth cancellation and provider errors + URL cleanup
  await test('5. Handles user cancellation (access_denied) and provider errors with URL scrubbing', async () => {
    const { deps: cancelDeps, historyUrls: cancelHistory } = createBaseDeps({
      search: '?error=access_denied&error_description=User+denied',
    });
    const cancelRes = await completeGoogleOAuthCallback(cancelDeps);
    assert.equal(isGoogleOAuthFailure(cancelRes), true);
    if (isGoogleOAuthFailure(cancelRes)) {
      assert.equal(cancelRes.code, 'GOOGLE_OAUTH_CANCELLED');
      assert.ok(getGoogleOAuthErrorMessage(cancelRes.code, true).includes('បោះបង់'));
    }
    assert.deepEqual(cancelHistory, ['/auth/callback']);

    resetGoogleOAuthRuntimeGuards();
    const { deps: errDeps } = createBaseDeps({
      search: '?error=server_error&error_description=Provider+failure',
    });
    const errRes = await completeGoogleOAuthCallback(errDeps);
    assert.equal(isGoogleOAuthFailure(errRes), true);
    if (isGoogleOAuthFailure(errRes)) assert.equal(errRes.code, 'GOOGLE_OAUTH_PROVIDER_ERROR');
  });

  // 6. Duplicate callback execution protection (StrictMode double mount + page reload)
  await test('6. Prevents duplicate code exchange under StrictMode concurrency and reload replay', async () => {
    let exchangeCalls = 0;
    let receivedFlowId: string | undefined;
    const { deps, sessionStore } = createBaseDeps({
      search: '?code=single_use_code_xyz&sb_flow_id=flow_987',
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async (code, opts) => {
            exchangeCalls += 1;
            assert.equal(code, 'single_use_code_xyz');
            receivedFlowId = opts?.flowId;
            await new Promise((r) => setTimeout(r, 15));
            return {
              data: {
                session: { access_token: DEV_USER_JWT, refresh_token: 'ref_single' },
                user: { id: 'user-oauth-1', email: 'devotee@example.com' },
              },
              error: null,
            };
          },
        },
      }),
    });

    // Simulate React StrictMode double invocation in the same tick
    const [r1, r2] = await Promise.all([
      completeGoogleOAuthCallback(deps),
      completeGoogleOAuthCallback(deps),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(exchangeCalls, 1);
    assert.equal(receivedFlowId, 'flow_987');

    // Simulate reload with in-memory map cleared while sessionStorage retains processed marker
    resetGoogleOAuthRuntimeGuards();
    sessionStore.setItem(`${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}marker_test`, '1');
    const replayDeps = createBaseDeps({
      search: '?code=single_use_code_replay',
      sessionStorage: sessionStore,
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => {
            exchangeCalls += 1;
            return { data: null, error: { message: 'already used' } };
          },
        },
      }),
    }).deps;
    // First exchange fails cleanly, second attempt with same code is blocked without re-invoking SDK
    const failFirst = await completeGoogleOAuthCallback(replayDeps);
    assert.equal(isGoogleOAuthFailure(failFirst), true);
    const countAfterFirst = exchangeCalls;
    const failSecond = await completeGoogleOAuthCallback(replayDeps);
    assert.equal(isGoogleOAuthFailure(failSecond), true);
    assert.equal(exchangeCalls, countAfterFirst);
  });

  // 7. Code exchange failure
  await test('7. Fails closed on code exchange failure and clears partial session + PKCE verifier', async () => {
    const { deps, localStore, sessionStore, clearCalls } = createBaseDeps({
      search: '?code=broken_code_123',
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => ({
            data: { session: null, user: null },
            error: { message: 'invalid_grant' },
          }),
        },
      }),
    });
    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'temp_verifier');

    const res = await completeGoogleOAuthCallback(deps);
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) assert.equal(res.code, 'GOOGLE_OAUTH_EXCHANGE_FAILED');
    assert.equal(clearCalls.count, 1);
    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), null);
  });

  // 8. Invalid or foreign-project session rejected before backend or storage
  await test('8. Rejects Production/foreign-project and expired tokens from code exchange', async () => {
    let backendVerifyCalled = 0;
    const { deps: foreignDeps, localStore: foreignStore } = createBaseDeps({
      search: '?code=foreign_proj_code',
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => ({
            data: { session: { access_token: PROD_FOREIGN_JWT, refresh_token: 'prod_ref' }, user: null },
            error: null,
          }),
        },
      }),
      verifyAccessTokenWithBackend: async () => {
        backendVerifyCalled += 1;
        return { ok: true, user: { id: 'user-prod-99', role: 'admin' } };
      },
    });

    const foreignRes = await completeGoogleOAuthCallback(foreignDeps);
    assert.equal(isGoogleOAuthFailure(foreignRes), true);
    if (isGoogleOAuthFailure(foreignRes)) assert.equal(foreignRes.code, 'GOOGLE_OAUTH_FOREIGN_PROJECT');
    assert.equal(backendVerifyCalled, 0);
    assert.equal(foreignStore.getItem('access_token'), null);

    resetGoogleOAuthRuntimeGuards();
    const { deps: expDeps } = createBaseDeps({
      search: '?code=expired_tok_code',
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => ({ data: null, error: null }),
          exchangeCodeForSession: async () => ({
            data: { session: { access_token: EXPIRED_DEV_JWT }, user: null },
            error: null,
          }),
        },
      }),
    });
    const expRes = await completeGoogleOAuthCallback(expDeps);
    assert.equal(isGoogleOAuthFailure(expRes), true);
    if (isGoogleOAuthFailure(expRes)) assert.equal(expRes.code, 'GOOGLE_OAUTH_INVALID_SESSION');
  });

  // 9. Missing profile fails closed
  await test('9. Fails closed when backend reports PROFILE_NOT_FOUND (403)', async () => {
    const { deps, localStore, clearCalls } = createBaseDeps({
      search: '?code=missing_profile_code',
      verifyAccessTokenWithBackend: async () => ({
        ok: false,
        status: 403,
        code: 'PROFILE_NOT_FOUND',
        detail: 'Verified user profile was not found',
      }),
    });

    const res = await completeGoogleOAuthCallback(deps);
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) assert.equal(res.code, 'GOOGLE_OAUTH_PROFILE_MISSING');
    assert.equal(clearCalls.count, 1);
    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(localStore.getItem('cached_user_profile'), null);
  });

  // 10. Untrusted metadata role is ignored; authoritative role comes strictly from public.profiles
  await test('10. Ignores user_metadata.role=admin and grants only verified public.profiles.role=user', async () => {
    const { deps, localStore } = createBaseDeps({
      search: '?code=untrusted_meta_code',
      verifyAccessTokenWithBackend: async () => ({
        ok: true,
        user: { id: 'user-oauth-1', email: 'devotee@example.com', full_name: 'សុខ ដារ៉ា', role: 'user' },
      }),
    });

    const res = await completeGoogleOAuthCallback(deps);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.role, 'user');
    }
    const cached = JSON.parse(localStore.getItem('cached_user_profile') || '{}');
    assert.equal(cached.role, 'user');
  });

  // 11. PKCE-only storage adapter guarantees zero duplicate persistent Supabase tokens
  await test('11. PKCE-only storage adapter stores ONLY verifier slots and drops Supabase session tokens', async () => {
    const sessionBacking = new MemoryStorage();
    const adapter = createPkceOnlyStorageAdapter(sessionBacking);

    adapter.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'verifier_abc');
    adapter.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-f1-code-verifier`, 'verifier_slot_1');
    // Session token writes MUST be dropped silently
    adapter.setItem(GOOGLE_OAUTH_PKCE_STORAGE_KEY, JSON.stringify({ access_token: 'dup_secret' }));
    adapter.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-user`, JSON.stringify({ id: 'u1' }));
    adapter.setItem('sb-nsneeisugsqdymbadkeh-auth-token', 'forbidden_duplicate');

    assert.equal(adapter.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), 'verifier_abc');
    assert.equal(adapter.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-f1-code-verifier`), 'verifier_slot_1');
    assert.equal(sessionBacking.getItem(GOOGLE_OAUTH_PKCE_STORAGE_KEY), null);
    assert.equal(sessionBacking.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-user`), null);
    assert.equal(sessionBacking.getItem('sb-nsneeisugsqdymbadkeh-auth-token'), null);

    // Complete callback and verify localStorage has ONLY WSD APP's single token keys
    const { deps, localStore, sessionStore } = createBaseDeps({
      search: '?code=clean_single_slot_code',
    });
    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'verifier_to_clear');
    const res = await completeGoogleOAuthCallback(deps);
    assert.equal(res.ok, true);
    assert.deepEqual(
      localStore.keys().sort(),
      ['access_token', 'cached_user_profile', 'refresh_token']
    );
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), null);
  });

  // 12. Existing profile preservation & non-destructive Google metadata backfill
  await test('12. Preserves existing user-edited fields and admin roles; backfills ONLY blank fields safely', () => {
    const existingAdmin = {
      id: 'admin-1',
      email: 'admin@watsnaydouch.site',
      role: 'admin',
      full_name: 'ព្រះភិក្ខុ សុវណ្ណសរោ',
      latin_name: 'Sovansaro',
      avatar_url: 'https://nsneeisugsqdymbadkeh.supabase.co/storage/v1/object/public/avatars/custom.webp',
    };
    const patchForExisting = buildNonDestructiveGoogleProfileBackfill(existingAdmin, {
      full_name: 'Google Overwrite Attempt',
      avatar_url: 'https://lh3.googleusercontent.com/new-photo',
      role: 'user',
    });
    assert.deepEqual(patchForExisting, {});

    const blankNewUser = {
      id: 'new-google-1',
      email: 'new@example.com',
      role: 'user',
      full_name: null,
      avatar_url: '',
    };
    const patchForBlank = buildNonDestructiveGoogleProfileBackfill(blankNewUser, {
      name: 'Sokha Chan',
      picture: 'https://lh3.googleusercontent.com/a/photo123',
      role: 'admin',
    });
    assert.deepEqual(patchForBlank, {
      full_name: 'Sokha Chan',
      avatar_url: 'https://lh3.googleusercontent.com/a/photo123',
    });
    assert.equal('role' in patchForBlank, false);

    // Unsafe non-https avatar URL is ignored
    const unsafeAvatarPatch = buildNonDestructiveGoogleProfileBackfill(blankNewUser, {
      full_name: 'Valid Name',
      avatar_url: 'javascript:alert(1)',
    });
    assert.deepEqual(unsafeAvatarPatch, { full_name: 'Valid Name' });
  });

  // 13. Logout and session cleanup preserves unrelated offline caches
  await test('13. Logout clears auth tokens and PKCE verifier storage while preserving unrelated offline data', () => {
    const localStore = new MemoryStorage();
    const sessionStore = new MemoryStorage();

    localStore.setItem('access_token', DEV_USER_JWT);
    localStore.setItem('refresh_token', 'ref_123');
    localStore.setItem('cached_user_profile', JSON.stringify({ id: 'u1', role: 'user' }));
    localStore.setItem('cached_monastery_events', '[{"id":"e1"}]');
    localStore.setItem('has_seen_welcome_v1', 'true');

    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'v1');
    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-abc-code-verifier`, 'v2');
    sessionStore.setItem(`${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}hash1`, '1');
    sessionStore.setItem('unrelated_ui_key', 'keep_me');

    clearAuthStorageKeys(localStore);
    clearPkceVerifierStorage(sessionStore);

    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(localStore.getItem('refresh_token'), null);
    assert.equal(localStore.getItem('cached_user_profile'), null);
    assert.equal(localStore.getItem('cached_monastery_events'), '[{"id":"e1"}]');
    assert.equal(localStore.getItem('has_seen_welcome_v1'), 'true');

    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), null);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-abc-code-verifier`), null);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}hash1`), null);
    assert.equal(sessionStore.getItem('unrelated_ui_key'), 'keep_me');
  });

  // 14. Disabled feature flag enforcement (default false)
  await test('14. Enforces GOOGLE_OAUTH_ENABLED=false fail-closed on both initiation and callback', async () => {
    assert.equal(isGoogleOAuthFeatureEnabled(undefined), false);
    assert.equal(isGoogleOAuthFeatureEnabled(''), false);
    assert.equal(isGoogleOAuthFeatureEnabled('false'), false);
    assert.equal(isGoogleOAuthFeatureEnabled('1'), false);
    assert.equal(isGoogleOAuthFeatureEnabled('true'), true);

    const serverDisabled = evaluateServerGoogleOAuthConfig(undefined, {
      isolationOk: true,
      environment: 'dev',
      supabaseProjectRef: DEV_SUPABASE_PROJECT_REF,
    });
    assert.equal(serverDisabled.google_oauth_enabled, false);
    assert.equal(serverDisabled.blocked_code, 'GOOGLE_OAUTH_DISABLED');

    let sdkCalled = 0;
    const { deps } = createBaseDeps({
      frontendEnabled: false,
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async () => {
            sdkCalled += 1;
            return { data: null, error: null };
          },
          exchangeCodeForSession: async () => {
            sdkCalled += 1;
            return { data: null, error: null };
          },
        },
      }),
    });

    const startRes = await initiateGoogleOAuth(deps);
    assert.equal(isGoogleOAuthFailure(startRes), true);
    if (isGoogleOAuthFailure(startRes)) assert.equal(startRes.code, 'GOOGLE_OAUTH_DISABLED');

    const cbRes = await completeGoogleOAuthCallback(deps);
    assert.equal(isGoogleOAuthFailure(cbRes), true);
    if (isGoogleOAuthFailure(cbRes)) assert.equal(cbRes.code, 'GOOGLE_OAUTH_DISABLED');
    assert.equal(sdkCalled, 0);

    // Also verify backend-disabled blocks even if frontendEnabled=true
    resetGoogleOAuthRuntimeGuards();
    const { deps: backendOffDeps } = createBaseDeps({
      frontendEnabled: true,
      fetchServerOAuthConfig: async () => ({
        google_oauth_enabled: false,
        environment: 'dev',
        callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
        native_supported: false,
        blocked_code: 'GOOGLE_OAUTH_DISABLED',
      }),
    });
    const startBackendOff = await initiateGoogleOAuth(backendOffDeps);
    assert.equal(isGoogleOAuthFailure(startBackendOff), true);
    if (isGoogleOAuthFailure(startBackendOff)) assert.equal(startBackendOff.code, 'GOOGLE_OAUTH_DISABLED');
  });

  // 15. Native Capacitor & embedded iframe restrictions
  await test('15. Blocks Capacitor native environment and embedded iframe contexts fail-closed', async () => {
    const { deps: nativeDeps } = createBaseDeps({ isNative: true });
    const nativeStart = await initiateGoogleOAuth(nativeDeps);
    assert.equal(isGoogleOAuthFailure(nativeStart), true);
    if (isGoogleOAuthFailure(nativeStart)) {
      assert.equal(nativeStart.code, 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED');
    }

    resetGoogleOAuthRuntimeGuards();
    const { deps: iframeDeps } = createBaseDeps({ isEmbeddedIframe: true });
    const iframeStart = await initiateGoogleOAuth(iframeDeps);
    assert.equal(isGoogleOAuthFailure(iframeStart), true);
    if (isGoogleOAuthFailure(iframeStart)) {
      assert.equal(iframeStart.code, 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED');
    }
    const iframeCb = await completeGoogleOAuthCallback(iframeDeps);
    assert.equal(isGoogleOAuthFailure(iframeCb), true);
    if (isGoogleOAuthFailure(iframeCb)) {
      assert.equal(iframeCb.code, 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED');
    }
  });

  // 16. Express & Cloudflare Worker backend parity for /api/auth/oauth-config & /api/auth/oauth/verify
  await test('16. Express and Cloudflare Worker enforce feature flag, role authority, missing profile 403, and non-destructive backfill identically', async () => {
    const updatedPatches: Array<{ userId: string; fields: any }> = [];
    let oauthEnabled = false;
    let mockProfile: any = {
      id: 'user-oauth-1',
      email: 'devotee@example.com',
      full_name: null,
      avatar_url: null,
      role: 'user',
    };

    const expressApp = express();
    expressApp.use(express.json());
    expressApp.use(
      '/api/auth',
      createAuthRouter({
        getExpectedProjectRef: () => DEV_SUPABASE_PROJECT_REF,
        getGoogleOAuthConfig: () =>
          evaluateServerGoogleOAuthConfig(oauthEnabled, {
            isolationOk: true,
            environment: 'dev',
            supabaseProjectRef: DEV_SUPABASE_PROJECT_REF,
          }),
        getUserByToken: async (token) => {
          if (token === DEV_USER_JWT) {
            return {
              user: {
                id: 'user-oauth-1',
                email: 'devotee@example.com',
                user_metadata: {
                  role: 'admin', // Untrusted metadata escalation attempt!
                  name: 'Sokha Devotee',
                  picture: 'https://lh3.googleusercontent.com/a/valid-avatar',
                },
              },
              error: null,
            };
          }
          return { user: null, error: { message: 'Invalid token' } };
        },
        getProfileById: async () => ({ profile: mockProfile, error: null }),
        checkSessionSecurity: async () => ({
          state: {
            has_pin: false,
            is_session_revoked: false,
            session_valid_after: null,
            admin_fresh_auth_after: null,
          },
          error: null,
        }),
        updateNonPrivilegedProfileFields: async (userId, fields) => {
          updatedPatches.push({ userId, fields });
        },
        nowSeconds: () => NOW_SEC,
      })
    );

    const workerRouter = createWorkerAuthRoutes({
      getExpectedProjectRef: () => DEV_SUPABASE_PROJECT_REF,
      getGoogleOAuthConfig: () =>
        evaluateServerGoogleOAuthConfig(oauthEnabled, {
          isolationOk: true,
          environment: 'dev',
          supabaseProjectRef: DEV_SUPABASE_PROJECT_REF,
        }),
      getUserByToken: async (_env, token) => {
        if (token === DEV_USER_JWT) {
          return {
            user: {
              id: 'user-oauth-1',
              email: 'devotee@example.com',
              user_metadata: {
                role: 'admin',
                name: 'Sokha Devotee',
                picture: 'https://lh3.googleusercontent.com/a/valid-avatar',
              },
            },
            error: null,
          };
        }
        return { user: null, error: { message: 'Invalid token' } };
      },
      getProfileById: async () => ({ profile: mockProfile, error: null }),
      checkSessionSecurity: async () => ({
        state: {
          has_pin: false,
          is_session_revoked: false,
          session_valid_after: null,
          admin_fresh_auth_after: null,
        },
        error: null,
      }),
      updateNonPrivilegedProfileFields: async (_env, userId, fields) => {
        updatedPatches.push({ userId, fields });
      },
      nowSeconds: () => NOW_SEC,
    });
    const fakeWorkerEnv = {} as WorkerEnv;

    await withExpressServer(expressApp, async (baseUrl) => {
      // (a) Disabled by default -> oauth-config=false, oauth/verify=403
      const expCfgOff = await (await fetch(`${baseUrl}/api/auth/oauth-config`)).json();
      const wrkCfgOff = await (await workerRouter.request('/oauth-config', {}, fakeWorkerEnv)).json();
      assert.equal(expCfgOff.google_oauth_enabled, false);
      assert.equal(wrkCfgOff.google_oauth_enabled, false);

      const expVerifyOff = await fetch(`${baseUrl}/api/auth/oauth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${DEV_USER_JWT}` },
      });
      const wrkVerifyOff = await workerRouter.request(
        '/oauth/verify',
        { method: 'POST', headers: { Authorization: `Bearer ${DEV_USER_JWT}` } },
        fakeWorkerEnv
      );
      assert.equal(expVerifyOff.status, 403);
      assert.equal(wrkVerifyOff.status, 403);

      // (b) Enable flag -> verifies DEV token, ignores user_metadata.role='admin', backfills empty fields only
      oauthEnabled = true;
      const expVerifyOn = await fetch(`${baseUrl}/api/auth/oauth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${DEV_USER_JWT}` },
      });
      const wrkVerifyOn = await workerRouter.request(
        '/oauth/verify',
        { method: 'POST', headers: { Authorization: `Bearer ${DEV_USER_JWT}` } },
        fakeWorkerEnv
      );
      assert.equal(expVerifyOn.status, 200);
      assert.equal(wrkVerifyOn.status, 200);
      const expBody = await expVerifyOn.json();
      const wrkBody = await wrkVerifyOn.json();
      assert.equal(expBody.user.role, 'user');
      assert.equal(wrkBody.user.role, 'user');
      assert.equal(expBody.user.full_name, 'Sokha Devotee');
      assert.equal(wrkBody.user.avatar_url, 'https://lh3.googleusercontent.com/a/valid-avatar');
      assert.equal(updatedPatches.length, 2);
      assert.equal('role' in updatedPatches[0].fields, false);

      // (c) Existing edited user profile is NEVER overwritten, while admin OAuth is rejected (403)
      updatedPatches.length = 0;
      mockProfile = {
        id: 'user-oauth-1',
        email: 'devotee@example.com',
        full_name: 'សុខ ដារ៉ា (បានកែប្រែ)',
        avatar_url: 'https://nsneeisugsqdymbadkeh.supabase.co/storage/v1/object/public/avatars/u.webp',
        role: 'user',
      };
      const expExistingUser = await (
        await fetch(`${baseUrl}/api/auth/oauth/verify`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${DEV_USER_JWT}` },
        })
      ).json();
      assert.equal(expExistingUser.user.role, 'user');
      assert.equal(expExistingUser.user.full_name, 'សុខ ដារ៉ា (បានកែប្រែ)');
      assert.equal(updatedPatches.length, 0);

      mockProfile = {
        id: 'user-oauth-1',
        email: 'admin@watsnaydouch.site',
        full_name: 'ព្រះគ្រូចៅអធិការ',
        avatar_url: 'https://nsneeisugsqdymbadkeh.supabase.co/storage/v1/object/public/avatars/a.webp',
        role: 'admin',
      };
      const expAdminRes = await fetch(`${baseUrl}/api/auth/oauth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${DEV_USER_JWT}` },
      });
      const wrkAdminRes = await workerRouter.request(
        '/oauth/verify',
        { method: 'POST', headers: { Authorization: `Bearer ${DEV_USER_JWT}` } },
        fakeWorkerEnv
      );
      assert.equal(expAdminRes.status, 403);
      assert.equal(wrkAdminRes.status, 403);
      assert.equal((await expAdminRes.json()).code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal((await wrkAdminRes.json()).code, 'ADMIN_OAUTH_FORBIDDEN');
      assert.equal(updatedPatches.length, 0);

      // (d) Foreign Production token -> 401 AUTH_FOREIGN_PROJECT_TOKEN
      const expForeign = await fetch(`${baseUrl}/api/auth/oauth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROD_FOREIGN_JWT}` },
      });
      const wrkForeign = await workerRouter.request(
        '/oauth/verify',
        { method: 'POST', headers: { Authorization: `Bearer ${PROD_FOREIGN_JWT}` } },
        fakeWorkerEnv
      );
      assert.equal(expForeign.status, 401);
      assert.equal(wrkForeign.status, 401);

      // (e) Missing profile -> 403 PROFILE_NOT_FOUND
      mockProfile = null;
      const expMissing = await fetch(`${baseUrl}/api/auth/oauth/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${DEV_USER_JWT}` },
      });
      const wrkMissing = await workerRouter.request(
        '/oauth/verify',
        { method: 'POST', headers: { Authorization: `Bearer ${DEV_USER_JWT}` } },
        fakeWorkerEnv
      );
      assert.equal(expMissing.status, 403);
      assert.equal(wrkMissing.status, 403);
    });
  });

  console.log(`\nALL ${passed} GOOGLE OAUTH SECURITY TESTS PASSED!`);
}

runAll().catch((err) => {
  console.error('\nTEST SUITE FAILED:', err);
  process.exit(1);
});
