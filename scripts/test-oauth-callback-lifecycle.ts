/**
 * WSD APP — Phase 03.2.4C.3A Google OAuth Callback Lifecycle Regression Test Suite
 * --------------------------------------------------------------------------------
 * Covers all 14 callback lifecycle, StrictMode, timeout, late-response, PKCE,
 * session initialization, Home navigation, and error recovery scenarios.
 *
 * Uses strictly mocked OAuth responses & synthetic JWT/profile fixtures.
 * Zero live Google logins, zero DEV database writes, zero Production access.
 *
 * Run with: npx tsx scripts/test-oauth-callback-lifecycle.ts
 */

import assert from 'node:assert/strict';
import {
  DEV_SUPABASE_PROJECT_REF,
  DEV_SUPABASE_URL,
  encodeUtf8ToBase64,
} from '../shared/supabaseIsolation';
import { clearAuthStorageKeys } from '../shared/authSecurity';
import {
  GOOGLE_OAUTH_CALLBACK_PATH,
  GOOGLE_OAUTH_PKCE_STORAGE_KEY,
  GOOGLE_OAUTH_PROCESSED_CODE_PREFIX,
  getGoogleOAuthErrorMessage,
  isGoogleOAuthFailure,
  type GoogleOAuthCallbackPhase,
} from '../shared/googleOAuth';
import {
  clearPkceVerifierStorage,
  getGoogleOAuthCallbackSnapshot,
  initiateGoogleOAuth,
  resetGoogleOAuthRuntimeGuards,
  startOrJoinGoogleOAuthCallback,
  subscribeToGoogleOAuthCallback,
  type GoogleOAuthRuntimeDeps,
  type OAuthCallbackSnapshot,
  type OAuthClientAdapter,
} from '../src/lib/googleOAuth';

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
const VALID_DEV_ORIGIN =
  'https://ais-dev-4sfzvv7hyhpjkhw3pizckg-654766106751.asia-southeast1.run.app';
const VALID_PUBLISHABLE_KEY = 'sb_publishable_dev_synthetic_test_key_0123456789';

const DEV_USER_JWT = makeSyntheticJwt({
  sub: 'user-oauth-lifecycle-1',
  iss: `${DEV_SUPABASE_URL}/auth/v1`,
  ref: DEV_SUPABASE_PROJECT_REF,
  role: 'authenticated',
  exp: NOW_SEC + 3600,
});

function createMutableLocation(initialUrl: string) {
  let current = new URL(initialUrl, VALID_DEV_ORIGIN);
  const historyUrls: string[] = [];
  return {
    get search() {
      return current.search;
    },
    get hash() {
      return current.hash;
    },
    get pathname() {
      return current.pathname;
    },
    replaceHistoryUrl(nextUrl: string) {
      historyUrls.push(nextUrl);
      current = new URL(nextUrl, VALID_DEV_ORIGIN);
    },
    historyUrls,
  };
}

function createHarness(
  initialCallbackUrl = '/auth/callback?code=pkce_code_life_001&sb_flow_id=flow_life_001',
  overrides: Partial<GoogleOAuthRuntimeDeps> = {}
) {
  const loc = createMutableLocation(initialCallbackUrl);
  const localStore = new MemoryStorage();
  const sessionStore = new MemoryStorage();
  const clearCalls = { count: 0 };
  const phases: GoogleOAuthCallbackPhase[] = [];

  // Seed a realistic PKCE verifier written during signInWithOAuth
  sessionStore.setItem(
    `${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`,
    'synthetic_pkce_verifier_secret'
  );

  const defaultClient: OAuthClientAdapter = {
    auth: {
      signInWithOAuth: async ({ options }) => ({
        data: {
          url: `${DEV_SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(options?.redirectTo || '')}`,
        },
        error: null,
      }),
      exchangeCodeForSession: async () => {
        // Real SDK reads verifier during exchange — ensure it was NOT prematurely wiped!
        const verifier = sessionStore.getItem(
          `${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`
        );
        if (!verifier) {
          return {
            data: { session: null, user: null },
            error: {
              name: 'AuthPKCECodeVerifierMissingError',
              message: 'PKCE code verifier not found in storage.',
            },
          };
        }
        return {
          data: {
            session: {
              access_token: DEV_USER_JWT,
              refresh_token: 'synthetic_refresh_lifecycle',
            },
            user: {
              id: 'user-oauth-lifecycle-1',
              email: 'devotee@example.com',
            },
          },
          error: null,
        };
      },
    },
  };

  const makeDeps = (extra: Partial<GoogleOAuthRuntimeDeps> = {}): GoogleOAuthRuntimeDeps => ({
    frontendEnabled: true,
    isolationOk: true,
    environment: 'dev',
    expectedProjectRef: DEV_SUPABASE_PROJECT_REF,
    supabaseUrl: DEV_SUPABASE_URL,
    publishableKey: VALID_PUBLISHABLE_KEY,
    isNative: false,
    isEmbeddedIframe: false,
    origin: VALID_DEV_ORIGIN,
    search: loc.search,
    hash: loc.hash,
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
        id: 'user-oauth-lifecycle-1',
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
    },
    replaceHistoryUrl: (url: string) => loc.replaceHistoryUrl(url),
    nowSeconds: () => NOW_SEC,
    onPhaseChange: (phase) => phases.push(phase),
    ...overrides,
    ...extra,
  });

  return { loc, localStore, sessionStore, clearCalls, phases, makeDeps };
}

/**
 * Mirrors OAuthCallbackScreen's mount/subscribe/cleanup lifecycle without DOM dependencies
 * so StrictMode double-effect, unmount+remount, and parent re-renders are tested accurately.
 */
function mountCallbackScreenController(
  makeDeps: () => GoogleOAuthRuntimeDeps,
  callbacks: {
    onSuccess: (role: 'admin' | 'user') => void;
    onError: (code: string) => void;
  }
) {
  let mounted = true;
  let deliveredExecutionId: number | null = null;
  let latestOnSuccess = callbacks.onSuccess;
  let latestOnError = callbacks.onError;

  const applySnapshot = (snapshot: OAuthCallbackSnapshot) => {
    if (!mounted || !snapshot.result) return;
    if (deliveredExecutionId === snapshot.executionId) return;
    deliveredExecutionId = snapshot.executionId;
    if (isGoogleOAuthFailure(snapshot.result)) {
      latestOnError(snapshot.result.code);
      return;
    }
    latestOnSuccess(snapshot.result.role);
  };

  const unsubscribe = subscribeToGoogleOAuthCallback(applySnapshot);
  const promise = startOrJoinGoogleOAuthCallback(makeDeps());
  applySnapshot(getGoogleOAuthCallbackSnapshot());

  promise.then((result) => {
    if (!mounted) return;
    const latest = getGoogleOAuthCallbackSnapshot();
    if (latest.result) {
      applySnapshot(latest);
      return;
    }
    if (deliveredExecutionId === latest.executionId) return;
    deliveredExecutionId = latest.executionId;
    if (isGoogleOAuthFailure(result)) {
      latestOnError(result.code);
      return;
    }
    latestOnSuccess(result.role);
  });

  return {
    updateProps(next: { onSuccess?: (role: 'admin' | 'user') => void; onError?: (code: string) => void }) {
      if (next.onSuccess) latestOnSuccess = next.onSuccess;
      if (next.onError) latestOnError = next.onError;
    },
    unmount() {
      mounted = false;
      unsubscribe();
    },
    promise,
  };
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
  console.log('=== WSD APP Phase 03.2.4C.3A — OAuth Callback Lifecycle Regression Suite ===');

  // 1. Successful callback completion + ordered state machine transitions
  await test('1. Successful callback transitions through all state machine phases and persists single session slot', async () => {
    const { localStore, sessionStore, phases, makeDeps } = createHarness();
    const res = await startOrJoinGoogleOAuthCallback(makeDeps());

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.role, 'user');
      assert.equal(res.user.id, 'user-oauth-lifecycle-1');
    }
    assert.deepEqual(phases, [
      'initializing',
      'exchanging_code',
      'verifying_backend',
      'loading_profile',
      'success',
    ]);
    assert.equal(localStore.getItem('access_token'), DEV_USER_JWT);
    assert.equal(localStore.getItem('refresh_token'), 'synthetic_refresh_lifecycle');
    assert.ok(localStore.getItem('cached_user_profile'));
    assert.equal(
      sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`),
      null
    );
  });

  // 2. React StrictMode double effect execution (mount -> cleanup -> remount with already-scrubbed URL)
  await test('2. React StrictMode double mount+cleanup+remount never hangs, exchanges code once, preserves PKCE verifier, and invokes onSuccess once', async () => {
    let exchangeCalls = 0;
    let releaseConfig!: () => void;
    const configGate = new Promise<void>((resolve) => {
      releaseConfig = resolve;
    });

    const { loc, sessionStore, makeDeps } = createHarness(
      '/auth/callback?code=strictmode_code_001&sb_flow_id=flow_life_001',
      {
        fetchServerOAuthConfig: async () => {
          await configGate;
          return {
            google_oauth_enabled: true,
            environment: 'dev',
            callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
            native_supported: false,
            blocked_code: null,
          };
        },
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async () => {
              exchangeCalls += 1;
              // Verify PKCE verifier was NOT destroyed by StrictMode's 2nd mount!
              assert.equal(
                sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`),
                'synthetic_pkce_verifier_secret'
              );
              return {
                data: {
                  session: { access_token: DEV_USER_JWT, refresh_token: 'ref_strict' },
                  user: { id: 'user-oauth-lifecycle-1' },
                },
                error: null,
              };
            },
          },
        }),
      }
    );

    const deliveredRoles: string[] = [];
    const deliveredErrors: string[] = [];

    // StrictMode Effect #1 mounts -> starts callback & scrubs URL immediately
    const mount1 = mountCallbackScreenController(makeDeps, {
      onSuccess: (r) => deliveredRoles.push(`m1:${r}`),
      onError: (e) => deliveredErrors.push(`m1:${e}`),
    });
    assert.equal(loc.search, '');

    // StrictMode immediately runs Effect #1 cleanup
    mount1.unmount();

    // StrictMode immediately runs Effect #2 on the scrubbed URL (search === '')
    const mount2 = mountCallbackScreenController(makeDeps, {
      onSuccess: (r) => deliveredRoles.push(`m2:${r}`),
      onError: (e) => deliveredErrors.push(`m2:${e}`),
    });

    // Release in-flight config fetch -> exchange -> backend verify
    releaseConfig();
    await mount2.promise;
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(exchangeCalls, 1);
    assert.deepEqual(deliveredErrors, []);
    assert.deepEqual(deliveredRoles, ['m2:user']);
    mount2.unmount();
  });

  // 3. Component unmount and remount (both mid-flight and after completion)
  await test('3. Component unmount before completion + remount AFTER settlement immediately delivers settled result without deadlock or replay', async () => {
    let exchangeCalls = 0;
    let releaseExchange!: () => void;
    const exchangeGate = new Promise<void>((resolve) => {
      releaseExchange = resolve;
    });

    const { makeDeps } = createHarness(
      '/auth/callback?code=unmount_remount_code&sb_flow_id=flow_life_001',
      {
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async () => {
              exchangeCalls += 1;
              await exchangeGate;
              return {
                data: {
                  session: { access_token: DEV_USER_JWT, refresh_token: 'ref_remount' },
                  user: { id: 'user-oauth-lifecycle-1' },
                },
                error: null,
              };
            },
          },
        }),
      }
    );

    const mount1Roles: string[] = [];
    const mount1 = mountCallbackScreenController(makeDeps, {
      onSuccess: (r) => mount1Roles.push(r),
      onError: () => {},
    });

    // Component unmounts while exchange is still in flight
    mount1.unmount();

    // Exchange completes while NO screen is mounted
    releaseExchange();
    const settled = await mount1.promise;
    assert.equal(settled.ok, true);
    assert.deepEqual(mount1Roles, []);

    // Component remounts AFTER settlement with scrubbed URL -> receives settled success immediately!
    const mount2Roles: string[] = [];
    const mount2 = mountCallbackScreenController(makeDeps, {
      onSuccess: (r) => mount2Roles.push(r),
      onError: () => {},
    });
    await mount2.promise;

    assert.equal(exchangeCalls, 1);
    assert.deepEqual(mount2Roles, ['user']);
    mount2.unmount();
  });

  // 4. Parent re-render with fresh onSuccess reference never cancels or drops callback
  await test('4. Parent re-render recreating onSuccess callback mid-flight does not cancel exchange and invokes latest handler', async () => {
    let releaseVerify!: () => void;
    const verifyGate = new Promise<void>((resolve) => {
      releaseVerify = resolve;
    });

    const { makeDeps } = createHarness('/auth/callback?code=rerender_code&sb_flow_id=flow_life_001', {
      verifyAccessTokenWithBackend: async () => {
        await verifyGate;
        return {
          ok: true,
          user: { id: 'user-oauth-lifecycle-1', role: 'admin' },
        };
      },
    });

    const calls: string[] = [];
    const ctrl = mountCallbackScreenController(makeDeps, {
      onSuccess: (r) => calls.push(`old:${r}`),
      onError: (e) => calls.push(`err:${e}`),
    });

    // Simulate App re-render (e.g. setIsInitializing(false)) passing a brand-new onSuccess function
    ctrl.updateProps({
      onSuccess: (r) => calls.push(`latest:${r}`),
    });

    releaseVerify();
    await ctrl.promise;
    await new Promise((r) => setTimeout(r, 10));

    assert.deepEqual(calls, ['latest:admin']);
    ctrl.unmount();
  });

  // 5. Duplicate callback execution protection (concurrent + reload replay)
  await test('5. Duplicate concurrent calls and post-reload replay with consumed code never call exchangeCodeForSession twice', async () => {
    let exchangeCalls = 0;
    const { sessionStore, makeDeps } = createHarness(
      '/auth/callback?code=dup_guard_code_1&sb_flow_id=flow_life_001',
      {
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async () => {
              exchangeCalls += 1;
              await new Promise((r) => setTimeout(r, 10));
              return {
                data: {
                  session: { access_token: DEV_USER_JWT, refresh_token: 'ref_dup' },
                  user: { id: 'user-oauth-lifecycle-1' },
                },
                error: null,
              };
            },
          },
        }),
      }
    );

    const [a, b] = await Promise.all([
      startOrJoinGoogleOAuthCallback(makeDeps()),
      startOrJoinGoogleOAuthCallback(makeDeps()),
    ]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(exchangeCalls, 1);

    // Simulate full browser page reload (in-memory guards cleared, sessionStorage marker preserved!)
    resetGoogleOAuthRuntimeGuards();
    const reloadResult = await startOrJoinGoogleOAuthCallback(
      makeDeps({
        search: '?code=dup_guard_code_1&sb_flow_id=flow_life_001',
        sessionStorage: sessionStore,
      })
    );
    assert.equal(isGoogleOAuthFailure(reloadResult), true);
    if (isGoogleOAuthFailure(reloadResult)) {
      assert.equal(reloadResult.code, 'GOOGLE_OAUTH_EXCHANGE_FAILED');
    }
    assert.equal(exchangeCalls, 1);
  });

  // 6. URL cleanup occurs AFTER capturing callback parameters
  await test('6. Captures code and sb_flow_id before scrubbing URL to clean /auth/callback', async () => {
    let capturedCode = '';
    let capturedFlowId: string | undefined;
    const { loc, makeDeps } = createHarness(
      '/auth/callback?code=capture_first_code&sb_flow_id=flow_life_001&next=https://evil.example',
      {
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async (code, opts) => {
              // At exchange time, browser URL must ALREADY be scrubbed!
              assert.equal(loc.search, '');
              assert.equal(loc.pathname, '/auth/callback');
              capturedCode = code;
              capturedFlowId = opts?.flowId;
              return {
                data: {
                  session: { access_token: DEV_USER_JWT, refresh_token: 'ref_cap' },
                  user: { id: 'user-oauth-lifecycle-1' },
                },
                error: null,
              };
            },
          },
        }),
      }
    );

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(res.ok, true);
    assert.equal(capturedCode, 'capture_first_code');
    assert.equal(capturedFlowId, 'flow_life_001');
    assert.deepEqual(loc.historyUrls, ['/auth/callback']);
  });

  // 7. Missing PKCE code verifier fails cleanly without hanging
  await test('7. Missing PKCE code verifier maps cleanly to GOOGLE_OAUTH_PKCE_VERIFIER_MISSING with safe Khmer message', async () => {
    const { localStore, sessionStore, makeDeps } = createHarness(
      '/auth/callback?code=no_verifier_code&sb_flow_id=flow_life_001'
    );
    // Remove verifier to simulate missing sessionStorage verifier (e.g. opened in another tab)
    sessionStore.removeItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`);

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_PKCE_VERIFIER_MISSING');
      const msgKm = getGoogleOAuthErrorMessage(res.code, true);
      assert.ok(msgKm.includes('ការចូលគណនីមិនបានជោគជ័យ'));
      assert.equal(msgKm.includes('no_verifier_code'), false);
    }
    assert.equal(localStore.getItem('access_token'), null);
  });

  // 8. Provider error callback never exposes sensitive provider details or raw codes
  await test('8. Provider error callback scrubs URL, stops loading, and hides raw error descriptions', async () => {
    const { loc, localStore, makeDeps } = createHarness(
      '/auth/callback?error=server_error&error_description=invalid_client_secret_xyz123'
    );

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_PROVIDER_ERROR');
      const msgKm = getGoogleOAuthErrorMessage(res.code, true);
      assert.equal(msgKm.includes('invalid_client_secret_xyz123'), false);
      assert.ok(msgKm.includes('ការចូលគណនីមិនបានជោគជ័យ'));
    }
    assert.equal(loc.search, '');
    assert.equal(localStore.getItem('access_token'), null);
  });

  // 9. Exchange failure clears session & PKCE verifier while preventing replay
  await test('9. Code exchange failure transitions cleanly to error, clears session + verifier, and blocks replay', async () => {
    let exchangeCalls = 0;
    const { localStore, sessionStore, clearCalls, makeDeps } = createHarness(
      '/auth/callback?code=invalid_grant_code&sb_flow_id=flow_life_001',
      {
        getOAuthClient: () => ({
          auth: {
            signInWithOAuth: async () => ({ data: null, error: null }),
            exchangeCodeForSession: async () => {
              exchangeCalls += 1;
              return {
                data: { session: null, user: null },
                error: { message: 'invalid_grant' },
              };
            },
          },
        }),
      }
    );

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_EXCHANGE_FAILED');
    }
    assert.equal(clearCalls.count, 1);
    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(
      sessionStore.getItem(`${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flow-flow_life_001-code-verifier`),
      null
    );
    assert.equal(getGoogleOAuthCallbackSnapshot().phase, 'error');
    assert.equal(exchangeCalls, 1);
  });

  // 10. Backend verification failure fails closed with zero persisted tokens
  await test('10. Backend verification failure (503 / 401) transitions to error without persisting tokens', async () => {
    const { localStore, clearCalls, makeDeps } = createHarness(
      '/auth/callback?code=backend_down_code&sb_flow_id=flow_life_001',
      {
        verifyAccessTokenWithBackend: async () => ({
          ok: false,
          status: 503,
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Service unavailable',
        }),
      }
    );

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE');
    }
    assert.equal(clearCalls.count, 1);
    assert.equal(localStore.getItem('access_token'), null);
  });

  // 11. Missing profile fails closed cleanly
  await test('11. Missing profile (403 PROFILE_NOT_FOUND) transitions to error and never creates partial session', async () => {
    const { localStore, makeDeps } = createHarness(
      '/auth/callback?code=missing_prof_code&sb_flow_id=flow_life_001',
      {
        verifyAccessTokenWithBackend: async () => ({
          ok: false,
          status: 403,
          code: 'PROFILE_NOT_FOUND',
          detail: 'Profile missing',
        }),
      }
    );

    const res = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_PROFILE_MISSING');
    }
    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(localStore.getItem('cached_user_profile'), null);
  });

  // 12. Network/exchange timeout + late-response MUST NOT commit session
  await test('12. Hanging exchange/backend times out promptly and late response NEVER commits tokens or calls onSuccess', async () => {
    let resolveLateVerify!: (val: any) => void;
    const lateVerifyPromise = new Promise<any>((resolve) => {
      resolveLateVerify = resolve;
    });

    const { localStore, makeDeps } = createHarness(
      '/auth/callback?code=slow_timeout_code&sb_flow_id=flow_life_001',
      {
        stepTimeoutMs: 45,
        overallTimeoutMs: 80,
        verifyAccessTokenWithBackend: () => lateVerifyPromise,
      }
    );

    const successCalls: string[] = [];
    const errorCalls: string[] = [];
    const ctrl = mountCallbackScreenController(makeDeps, {
      onSuccess: (role) => successCalls.push(role),
      onError: (code) => errorCalls.push(code),
    });

    const res = await ctrl.promise;
    assert.equal(isGoogleOAuthFailure(res), true);
    if (isGoogleOAuthFailure(res)) {
      assert.equal(res.code, 'GOOGLE_OAUTH_TIMEOUT');
    }
    assert.deepEqual(errorCalls, ['GOOGLE_OAUTH_TIMEOUT']);
    assert.deepEqual(successCalls, []);
    assert.equal(localStore.getItem('access_token'), null);

    // Now resolve the hanging backend response AFTER timeout!
    resolveLateVerify({
      ok: true,
      user: { id: 'user-oauth-lifecycle-1', role: 'admin' },
    });
    await new Promise((r) => setTimeout(r, 30));

    // Late response MUST NOT commit session tokens, change phase, or invoke onSuccess!
    assert.equal(localStore.getItem('access_token'), null);
    assert.equal(localStore.getItem('refresh_token'), null);
    assert.equal(localStore.getItem('cached_user_profile'), null);
    assert.deepEqual(successCalls, []);
    assert.equal(getGoogleOAuthCallbackSnapshot().phase, 'error');
    ctrl.unmount();
  });

  // 13. Successful session initialization & explicit Home Page navigation state
  await test('13. Successful callback hydrates WSD APP session and navigates explicitly to Home Page', async () => {
    const { loc, localStore, makeDeps } = createHarness(
      '/auth/callback?code=home_nav_code&sb_flow_id=flow_life_001'
    );

    // Simulate user previously being on another tab before login
    localStore.setItem('active_tab', 'account');

    const appState = {
      isOAuthCallbackRoute: true,
      isInitializing: true,
      activeTab: 'account',
      navStack: ['account'] as string[],
      userRole: null as string | null,
      currentUser: null as any,
    };

    const ctrl = mountCallbackScreenController(makeDeps, {
      onSuccess: (role) => {
        // Mirrors App.tsx handleOAuthCallbackSuccess
        loc.replaceHistoryUrl('/');
        const cachedRaw = localStore.getItem('cached_user_profile');
        if (cachedRaw) appState.currentUser = JSON.parse(cachedRaw);
        localStore.setItem('active_tab', 'home');
        appState.activeTab = 'home';
        appState.navStack = ['home'];
        appState.isOAuthCallbackRoute = false;
        appState.isInitializing = false;
        appState.userRole = role;
      },
      onError: (code) => {
        throw new Error(`Unexpected error: ${code}`);
      },
    });

    await ctrl.promise;
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(appState.isOAuthCallbackRoute, false);
    assert.equal(appState.isInitializing, false);
    assert.equal(appState.userRole, 'user');
    assert.equal(appState.activeTab, 'home');
    assert.deepEqual(appState.navStack, ['home']);
    assert.equal(appState.currentUser?.id, 'user-oauth-lifecycle-1');
    assert.equal(loc.pathname, '/');
    assert.equal(localStore.getItem('active_tab'), 'home');
    ctrl.unmount();
  });

  // 14. Error recovery & fresh OAuth retry (never replays consumed/failed code)
  await test('14. Retry action starts a fresh OAuth flow via signInWithOAuth and never replays failed code', async () => {
    let exchangeCalls = 0;
    let signInCalls = 0;

    const { sessionStore, makeDeps } = createHarness(
      '/auth/callback?code=failed_once_code&sb_flow_id=flow_life_001',
      {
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
              exchangeCalls += 1;
              return {
                data: { session: null, user: null },
                error: { message: 'invalid_grant' },
              };
            },
          },
        }),
      }
    );

    // Step 1: Initial callback fails cleanly
    const failed = await startOrJoinGoogleOAuthCallback(makeDeps());
    assert.equal(isGoogleOAuthFailure(failed), true);
    assert.equal(exchangeCalls, 1);

    // Step 2: User clicks "សាកល្បងម្ដងទៀត" -> initiates a brand-new OAuth round-trip
    const retryStart = await initiateGoogleOAuth(makeDeps());
    assert.equal(retryStart.ok, true);
    assert.equal(signInCalls, 1);
    assert.equal(exchangeCalls, 1); // Old code was NOT replayed!

    // Step 3: Even if old failed code were somehow re-submitted, replay marker still blocks it!
    const replayAttempt = await startOrJoinGoogleOAuthCallback(
      makeDeps({
        search: '?code=failed_once_code&sb_flow_id=flow_life_001',
        sessionStorage: sessionStore,
      })
    );
    assert.equal(isGoogleOAuthFailure(replayAttempt), true);
    assert.equal(exchangeCalls, 1);

    // Step 4: Logout clears everything cleanly including processed markers
    clearPkceVerifierStorage(sessionStore);
    assert.equal(
      sessionStore.keys().filter((k) => k.startsWith(GOOGLE_OAUTH_PROCESSED_CODE_PREFIX)).length,
      0
    );
  });

  console.log(`\nALL ${passed} OAUTH CALLBACK LIFECYCLE REGRESSION TESTS PASSED!`);
}

runAll().catch((err) => {
  console.error('\nTEST SUITE FAILED:', err);
  process.exit(1);
});
