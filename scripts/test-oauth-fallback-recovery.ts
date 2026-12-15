/**
 * WSD APP — Phase 03.2.4C.4A Automated OAuth Fallback Error Recovery Test Suite
 * -----------------------------------------------------------------------------
 * Covers root-route (`/`) OAuth fallback error handling (`bad_oauth_state` and
 * supported OAuth errors), URL parameter cleanup preserving unrelated params,
 * valid authenticated session protection, StrictMode safety, and fresh OAuth retry.
 *
 * Uses strictly mocked OAuth responses & synthetic fixtures.
 * Zero live Google logins, zero DEV database writes, zero Production access.
 *
 * Run with: npx tsx scripts/test-oauth-fallback-recovery.ts
 */

import assert from 'node:assert/strict';
import {
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
} from '../shared/supabaseIsolation';
import {
  GOOGLE_OAUTH_CALLBACK_PATH,
  GOOGLE_OAUTH_PKCE_STORAGE_KEY,
  GOOGLE_OAUTH_PROCESSED_CODE_PREFIX,
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
  parseOAuthCallbackParams,
  parseRootOAuthFallbackError,
} from '../shared/googleOAuth';
import {
  consumeRootOAuthFallbackError,
  initiateGoogleOAuth,
  resetGoogleOAuthRuntimeGuards,
} from '../src/lib/googleOAuth';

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

const VALID_DEV_ORIGIN =
  'https://ais-dev-4sfzvv7hyhpjkhw3pizckg-654766106751.asia-southeast1.run.app';
const VALID_PUBLISHABLE_KEY = 'sb_publishable_dev_synthetic_test_key_0123456789';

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
  console.log('=== WSD APP Phase 03.2.4C.4A — OAuth Fallback Error Recovery Test Suite ===');

  // 1. Exact reported URL: /?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired
  await test('1. Recognizes bad_oauth_state at root /, returns exact Khmer expiration message, and cleans URL to /', () => {
    const historyUrls: string[] = [];
    const sessionStore = new MemoryStorage();
    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'stale_verifier');

    const result = consumeRootOAuthFallbackError({
      pathname: '/',
      search: '?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired',
      hash: '',
      hasValidAuthenticatedSession: false,
      sessionStorage: sessionStore,
      replaceHistoryUrl: (url) => historyUrls.push(url),
    });

    assert.equal(result.detected, true);
    if (result.detected) {
      assert.equal(result.code, 'GOOGLE_OAUTH_STATE_EXPIRED');
      assert.equal(result.cleanedUrl, '/');
      assert.equal(result.ignoredForAuthenticatedSession, false);
      assert.equal(
        getGoogleOAuthErrorMessage(result.code, true),
        'ការចូលគណនីបានផុតកំណត់។ សូមសាកល្បងម្ដងទៀត។'
      );
    }
    assert.deepEqual(historyUrls, ['/']);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), null);
  });

  // 2. Preserves unrelated query params and hash fragments while removing handled OAuth params
  await test('2. Removes handled OAuth error params while preserving unrelated query parameters and hash fragments', () => {
    const historyUrls: string[] = [];
    const result = consumeRootOAuthFallbackError({
      pathname: '/',
      search:
        '?tab=calendar&ref=share_1&error=invalid_request&error_code=bad_oauth_state&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E&state=expired_state&code=expired_code',
      hash: '#upcoming-seil',
      hasValidAuthenticatedSession: false,
      sessionStorage: new MemoryStorage(),
      replaceHistoryUrl: (url) => historyUrls.push(url),
    });

    assert.equal(result.detected, true);
    if (result.detected) {
      assert.equal(result.code, 'GOOGLE_OAUTH_STATE_EXPIRED');
      assert.equal(result.cleanedUrl, '/?tab=calendar&ref=share_1#upcoming-seil');
      const msgKm = getGoogleOAuthErrorMessage(result.code, true);
      assert.equal(msgKm.includes('<script>'), false);
      assert.equal(msgKm.includes('expired_code'), false);
    }
    assert.deepEqual(historyUrls, ['/?tab=calendar&ref=share_1#upcoming-seil']);
  });

  // 3. Supports additional recognized OAuth fallback errors in query or hash
  await test('3. Recognizes access_denied, flow_state_expired, server_error, and hash-encoded bad_oauth_state at /', () => {
    const cancelled = parseRootOAuthFallbackError('/', '?error=access_denied&error_description=User+cancelled');
    assert.equal(cancelled.detected, true);
    if (cancelled.detected) {
      assert.equal(cancelled.code, 'GOOGLE_OAUTH_CANCELLED');
      assert.equal(cancelled.cleanedUrl, '/');
    }

    const flowExpired = parseRootOAuthFallbackError('/', '?error=invalid_request&error_code=flow_state_expired');
    assert.equal(flowExpired.detected, true);
    if (flowExpired.detected) {
      assert.equal(flowExpired.code, 'GOOGLE_OAUTH_STATE_EXPIRED');
    }

    const providerErr = parseRootOAuthFallbackError('/', '?error=server_error&error_code=unexpected_failure');
    assert.equal(providerErr.detected, true);
    if (providerErr.detected) {
      assert.equal(providerErr.code, 'GOOGLE_OAUTH_PROVIDER_ERROR');
    }

    const hashErr = parseRootOAuthFallbackError(
      '/',
      '',
      '#foo=bar&error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired'
    );
    assert.equal(hashErr.detected, true);
    if (hashErr.detected) {
      assert.equal(hashErr.code, 'GOOGLE_OAUTH_STATE_EXPIRED');
      assert.equal(hashErr.cleanedUrl, '/#foo=bar');
    }
  });

  // 4. Ignores unrecognized error query parameters and non-root paths
  await test('4. Does not misclassify unrelated ?error= params and does not hijack /auth/callback', () => {
    const historyUrls: string[] = [];
    const unrelated = consumeRootOAuthFallbackError({
      pathname: '/',
      search: '?error=some_unrelated_widget_flag&page=2',
      hash: '',
      hasValidAuthenticatedSession: false,
      replaceHistoryUrl: (url) => historyUrls.push(url),
    });
    assert.equal(unrelated.detected, false);
    assert.deepEqual(historyUrls, []);

    const onCallbackRoute = parseRootOAuthFallbackError(
      '/auth/callback',
      '?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired'
    );
    assert.equal(onCallbackRoute.detected, false);

    // /auth/callback parser itself ALSO maps bad_oauth_state cleanly to GOOGLE_OAUTH_STATE_EXPIRED
    const cbParsed = parseOAuthCallbackParams(
      '?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired',
      ''
    );
    assert.equal(isGoogleOAuthFailure(cbParsed), true);
    if (isGoogleOAuthFailure(cbParsed)) {
      assert.equal(cbParsed.code, 'GOOGLE_OAUTH_STATE_EXPIRED');
    }
  });

  // 5. Never destroys an unrelated valid authenticated session on untrusted error query params
  await test('5. Preserves valid authenticated session untouched when untrusted OAuth error params hit /', () => {
    const localStore = new MemoryStorage();
    const sessionStore = new MemoryStorage();
    localStore.setItem('access_token', 'valid_authenticated_session_token');
    localStore.setItem('refresh_token', 'valid_refresh_token');
    localStore.setItem('cached_user_profile', JSON.stringify({ id: 'u1', role: 'admin' }));
    sessionStore.setItem('unrelated_session_key', 'keep_me');

    const historyUrls: string[] = [];
    const result = consumeRootOAuthFallbackError({
      pathname: '/',
      search: '?tab=records&error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired',
      hash: '',
      hasValidAuthenticatedSession: true,
      sessionStorage: sessionStore,
      replaceHistoryUrl: (url) => historyUrls.push(url),
    });

    assert.equal(result.detected, true);
    if (result.detected) {
      assert.equal(result.ignoredForAuthenticatedSession, true);
      assert.equal(result.cleanedUrl, '/?tab=records');
    }
    assert.deepEqual(historyUrls, ['/?tab=records']);
    // Valid authenticated session MUST remain completely intact!
    assert.equal(localStore.getItem('access_token'), 'valid_authenticated_session_token');
    assert.equal(localStore.getItem('refresh_token'), 'valid_refresh_token');
    assert.equal(
      localStore.getItem('cached_user_profile'),
      JSON.stringify({ id: 'u1', role: 'admin' })
    );
    assert.equal(sessionStore.getItem('unrelated_session_key'), 'keep_me');
  });

  // 6. Allows a fresh Google OAuth initiation after fallback error without replaying expired state/code
  await test('6. Clears stale PKCE verifier, preserves replay markers, and allows fresh Google OAuth attempt', async () => {
    const sessionStore = new MemoryStorage();
    sessionStore.setItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`, 'expired_pkce_verifier');
    sessionStore.setItem(`${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}old_used_fp`, '1');

    const consumed = consumeRootOAuthFallbackError({
      pathname: '/',
      search: '?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired',
      hash: '',
      hasValidAuthenticatedSession: false,
      sessionStorage: sessionStore,
      replaceHistoryUrl: () => {},
    });
    assert.equal(consumed.detected, true);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`), null);
    assert.equal(sessionStore.getItem(`${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}old_used_fp`), '1');

    let signInCalls = 0;
    const freshStart = await initiateGoogleOAuth({
      frontendEnabled: true,
      isolationOk: true,
      environment: 'dev',
      expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
      supabaseUrl: DEV_SUPABASE_URL,
      publishableKey: VALID_PUBLISHABLE_KEY,
      isNative: false,
      isEmbeddedIframe: false,
      origin: VALID_DEV_ORIGIN,
      fetchServerOAuthConfig: async () => ({
        google_oauth_enabled: true,
        environment: 'dev',
        callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
        native_supported: false,
        blocked_code: null,
      }),
      getOAuthClient: () => ({
        auth: {
          signInWithOAuth: async ({ options }) => {
            signInCalls += 1;
            return {
              data: {
                url: `${DEV_SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(options?.redirectTo || '')}`,
              },
              error: null,
            };
          },
          exchangeCodeForSession: async () => {
            throw new Error('Must not replay expired code during fresh initiation');
          },
        },
      }),
      sessionStorage: sessionStore,
    });

    assert.equal(freshStart.ok, true);
    assert.equal(signInCalls, 1);
  });

  // 7. React StrictMode double-initializer + double-effect compatibility
  await test('7. React StrictMode double initializer and double mount effect preserve Login Page error message while scrubbing URL once', () => {
    let currentUrl = new URL(
      '/?error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired',
      VALID_DEV_ORIGIN
    );
    const historyWrites: string[] = [];

    // Pure useState initializer invoked twice by React StrictMode
    const init1 = parseRootOAuthFallbackError(currentUrl.pathname, currentUrl.search, currentUrl.hash);
    const init2 = parseRootOAuthFallbackError(currentUrl.pathname, currentUrl.search, currentUrl.hash);
    assert.equal(init1.detected, true);
    assert.equal(init2.detected, true);
    let stateCode = init2.detected ? init2.code : null;
    assert.equal(stateCode, 'GOOGLE_OAUTH_STATE_EXPIRED');

    // Effect #1 consumes and cleans URL
    const eff1 = consumeRootOAuthFallbackError({
      pathname: currentUrl.pathname,
      search: currentUrl.search,
      hash: currentUrl.hash,
      hasValidAuthenticatedSession: false,
      sessionStorage: new MemoryStorage(),
      replaceHistoryUrl: (next) => {
        historyWrites.push(next);
        currentUrl = new URL(next, VALID_DEV_ORIGIN);
      },
    });
    if (eff1.detected) {
      stateCode = eff1.ignoredForAuthenticatedSession ? null : eff1.code;
    }

    // Effect #2 (StrictMode re-run) runs on already-clean URL -> no-op, preserves stateCode!
    const eff2 = consumeRootOAuthFallbackError({
      pathname: currentUrl.pathname,
      search: currentUrl.search,
      hash: currentUrl.hash,
      hasValidAuthenticatedSession: false,
      sessionStorage: new MemoryStorage(),
      replaceHistoryUrl: (next) => {
        historyWrites.push(next);
        currentUrl = new URL(next, VALID_DEV_ORIGIN);
      },
    });
    if (eff2.detected) {
      stateCode = eff2.ignoredForAuthenticatedSession ? null : eff2.code;
    }

    assert.equal(eff1.detected, true);
    assert.equal(eff2.detected, false);
    assert.deepEqual(historyWrites, ['/']);
    assert.equal(currentUrl.search, '');
    assert.equal(stateCode, 'GOOGLE_OAUTH_STATE_EXPIRED');
  });

  console.log(`\nALL ${passed} OAUTH FALLBACK RECOVERY TESTS PASSED!`);
}

runAll().catch((err) => {
  console.error('\nTEST SUITE FAILED:', err);
  process.exit(1);
});
