import { Capacitor } from '@capacitor/core';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  FRONTEND_API_ISOLATION,
  getFrontendApiBaseUrl,
  getFrontendSupabasePublicConfig,
  type StorageLike,
} from './envIsolation';
import {
  isAuthFailure,
  isValidAppRole,
  preValidateSupabaseAccessToken,
  type AppRole,
  type ProfileRowLike,
} from '../../shared/authSecurity';
import {
  GOOGLE_OAUTH_CALLBACK_PATH,
  GOOGLE_OAUTH_PKCE_STORAGE_KEY,
  GOOGLE_OAUTH_PROCESSED_CODE_PREFIX,
  evaluateGoogleOAuthAvailability,
  isGoogleOAuthFailure,
  parseOAuthCallbackParams,
  parseRootOAuthFallbackError,
  type GoogleOAuthCallbackPhase,
  type GoogleOAuthErrorCode,
  type GoogleOAuthFailure,
  type ServerGoogleOAuthConfig,
} from '../../shared/googleOAuth';
import type { AppEnvironment } from '../../shared/supabaseIsolation';

export interface OAuthClientAdapter {
  auth: {
    signInWithOAuth: (params: {
      provider: 'google';
      options?: {
        redirectTo?: string;
        skipBrowserRedirect?: boolean;
      };
    }) => Promise<{ data?: { url?: string | null } | null; error?: any }>;
    exchangeCodeForSession: (
      authCode: string,
      options?: { flowId?: string }
    ) => Promise<{
      data?: {
        session?: {
          access_token?: string | null;
          refresh_token?: string | null;
        } | null;
        user?: Record<string, any> | null;
      } | null;
      error?: any;
    }>;
  };
}

export interface VerifiedOAuthBackendResponse {
  ok: true;
  user: ProfileRowLike & { id: string; email?: string; role: AppRole };
}

export interface VerifiedOAuthBackendFailure {
  ok: false;
  status: number;
  code?: string;
  detail?: string;
}

export type VerifyOAuthBackendResult = VerifiedOAuthBackendResponse | VerifiedOAuthBackendFailure;

function isVerifiedOAuthBackendFailure(
  result: VerifyOAuthBackendResult
): result is VerifiedOAuthBackendFailure {
  return result.ok === false;
}

export interface GoogleOAuthCompletionSuccess {
  ok: true;
  role: AppRole;
  user: ProfileRowLike & { id: string; email?: string; role: AppRole };
}

export type GoogleOAuthCompletionResult = GoogleOAuthCompletionSuccess | GoogleOAuthFailure;

export interface GoogleOAuthStartSuccess {
  ok: true;
  redirectTo: string;
  providerUrl?: string | null;
}

export type GoogleOAuthStartResult = GoogleOAuthStartSuccess | GoogleOAuthFailure;

export interface OAuthCallbackSnapshot {
  executionId: number;
  phase: GoogleOAuthCallbackPhase;
  result: GoogleOAuthCompletionResult | null;
}

export interface GoogleOAuthRuntimeDeps {
  frontendEnabled: boolean;
  isolationOk: boolean;
  environment: AppEnvironment;
  expectedProjectRef: string | null;
  supabaseUrl: string;
  publishableKey: string;
  isNative: boolean;
  isEmbeddedIframe: boolean;
  origin: string;
  extraAllowedDevOrigins?: readonly string[];
  search: string;
  hash: string;
  fetchServerOAuthConfig: () => Promise<ServerGoogleOAuthConfig | null>;
  getOAuthClient: (supabaseUrl: string, publishableKey: string) => OAuthClientAdapter;
  verifyAccessTokenWithBackend: (accessToken: string) => Promise<VerifyOAuthBackendResult>;
  localStorage: StorageLike | null;
  sessionStorage: (StorageLike & { length?: number; key?: (i: number) => string | null }) | null;
  clearSession: () => Promise<void>;
  replaceHistoryUrl: (url: string) => void;
  nowSeconds?: () => number;
  stepTimeoutMs?: number;
  overallTimeoutMs?: number;
  onPhaseChange?: (phase: GoogleOAuthCallbackPhase) => void;
}

const PKCE_VERIFIER_SUFFIX = '-code-verifier';

export function isPkceVerifierStorageKey(key: string): boolean {
  return (
    typeof key === 'string' &&
    key.startsWith(GOOGLE_OAUTH_PKCE_STORAGE_KEY) &&
    key.endsWith(PKCE_VERIFIER_SUFFIX)
  );
}

/**
 * Custom Supabase Auth storage adapter that persists ONLY temporary PKCE verifier slots
 * in `sessionStorage` and drops all session token writes so WSD APP never duplicates
 * persistent Supabase tokens alongside its single `access_token`/`refresh_token` store.
 */
export function createPkceOnlyStorageAdapter(
  backing: StorageLike | null
): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  return {
    getItem(key: string): string | null {
      if (!backing || !isPkceVerifierStorageKey(key)) return null;
      try {
        return backing.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      if (!backing || !isPkceVerifierStorageKey(key)) return;
      try {
        backing.setItem(key, value);
      } catch {
        // Ignore storage quota / privacy-mode errors
      }
    },
    removeItem(key: string): void {
      if (!backing || !isPkceVerifierStorageKey(key)) return;
      try {
        backing.removeItem(key);
      } catch {
        // Ignore storage errors
      }
    },
  };
}

export interface ClearPkceStorageOptions {
  preserveProcessedCodeMarkers?: boolean;
}

/**
 * Removes temporary PKCE verifier slots from storage.
 * By default (e.g. on logout) also clears processed-code markers; during callback
 * cleanup pass `{ preserveProcessedCodeMarkers: true }` so consumed or failed codes
 * cannot be replayed on page reload.
 */
export function clearPkceVerifierStorage(
  backing?: (StorageLike & { length?: number; key?: (i: number) => string | null }) | null,
  options: ClearPkceStorageOptions = {}
): string[] {
  const target =
    backing !== undefined
      ? backing
      : typeof window !== 'undefined' && window.sessionStorage
        ? window.sessionStorage
        : null;

  const removed: string[] = [];
  if (!target) return removed;

  const preserveMarkers = Boolean(options.preserveProcessedCodeMarkers);

  try {
    const keysToDelete = new Set<string>([
      `${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-code-verifier`,
      `${GOOGLE_OAUTH_PKCE_STORAGE_KEY}-flows-code-verifier`,
    ]);

    if (typeof target.length === 'number' && typeof target.key === 'function') {
      for (let i = 0; i < target.length; i += 1) {
        const k = target.key(i);
        if (!k) continue;
        if (isPkceVerifierStorageKey(k) || k.startsWith(GOOGLE_OAUTH_PKCE_STORAGE_KEY)) {
          keysToDelete.add(k);
        } else if (!preserveMarkers && k.startsWith(GOOGLE_OAUTH_PROCESSED_CODE_PREFIX)) {
          keysToDelete.add(k);
        }
      }
    }

    for (const key of keysToDelete) {
      if (target.getItem(key) !== null) {
        target.removeItem(key);
        removed.push(key);
      }
    }
  } catch {
    // Ignore storage access errors
  }

  return removed;
}

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin frame access throws SecurityError -> definitely inside an iframe
    return true;
  }
}

let cachedClientKey: string | null = null;
let cachedOAuthClient: SupabaseClient | null = null;

function getSingletonBrowserOAuthClient(
  supabaseUrl: string,
  publishableKey: string
): OAuthClientAdapter {
  const tupleKey = `${supabaseUrl}::${publishableKey}`;
  if (cachedOAuthClient && cachedClientKey === tupleKey) {
    return cachedOAuthClient as unknown as OAuthClientAdapter;
  }

  const sessionStore =
    typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;

  // `@supabase/auth-js` v2.112.3 requires `persistSession: true` to use our custom `storage`
  // adapter for PKCE code verifiers across redirects. Because `createPkceOnlyStorageAdapter`
  // drops all non-verifier writes, ZERO persistent Supabase session tokens are ever stored.
  cachedOAuthClient = createClient(supabaseUrl, publishableKey, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: false,
      autoRefreshToken: false,
      persistSession: true,
      storageKey: GOOGLE_OAUTH_PKCE_STORAGE_KEY,
      storage: createPkceOnlyStorageAdapter(sessionStore),
    },
  });
  cachedClientKey = tupleKey;
  return cachedOAuthClient as unknown as OAuthClientAdapter;
}

/**
 * Lightweight non-cryptographic fingerprint used strictly to prevent duplicate
 * in-tab code exchange without persisting raw authorization codes in sessionStorage.
 */
function fingerprintAuthCode(code: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

const DEFAULT_OAUTH_STEP_TIMEOUT_MS = 12000;
const DEFAULT_OAUTH_OVERALL_TIMEOUT_MS = 20000;

class OAuthStepTimeoutError extends Error {
  constructor(step: string) {
    super(`OAuth step timed out: ${step}`);
    this.name = 'OAuthStepTimeoutError';
  }
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs = DEFAULT_OAUTH_STEP_TIMEOUT_MS
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new OAuthStepTimeoutError('fetch');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDefaultServerOAuthConfig(): Promise<ServerGoogleOAuthConfig | null> {
  try {
    const baseUrl = getFrontendApiBaseUrl();
    const res = await fetchWithTimeout(
      `${baseUrl}/api/auth/oauth-config`,
      {
        method: 'GET',
        headers: { 'Cache-Control': 'no-cache' },
      },
      DEFAULT_OAUTH_STEP_TIMEOUT_MS
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || typeof data.google_oauth_enabled !== 'boolean') return null;
    return data as ServerGoogleOAuthConfig;
  } catch (err) {
    if (err instanceof OAuthStepTimeoutError) {
      throw err;
    }
    return null;
  }
}

async function verifyDefaultOAuthAccessTokenWithBackend(
  accessToken: string
): Promise<VerifyOAuthBackendResult> {
  try {
    const baseUrl = getFrontendApiBaseUrl();
    const res = await fetchWithTimeout(
      `${baseUrl}/api/auth/oauth/verify`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({}),
      },
      DEFAULT_OAUTH_STEP_TIMEOUT_MS
    );

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        code: typeof data?.code === 'string' ? data.code : undefined,
        detail: typeof data?.detail === 'string' ? data.detail : undefined,
      };
    }

    const user = data?.user;
    if (!user || typeof user.id !== 'string' || !isValidAppRole(user.role)) {
      return {
        ok: false,
        status: 403,
        code: 'INVALID_PROFILE_ROLE',
        detail: 'Backend returned an invalid verified profile.',
      };
    }

    return {
      ok: true,
      user,
    };
  } catch (err) {
    if (err instanceof OAuthStepTimeoutError) {
      throw err;
    }
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Authentication backend is temporarily unavailable.',
    };
  }
}

/** One explicitly configured HTTPS RFC1918 origin for physical DEV devices. */
export function devLanOAuthOrigins(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const parts = /^https:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::[1-9]\d{0,4})?$/.exec(value.trim());
  if (!parts) return [];
  const [a, b, c, d] = parts.slice(1, 5).map(Number);
  if ([a, b, c, d].some((octet) => octet > 255) ||
      !(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) return [];
  try {
    const url = new URL(value.trim());
    return url.hostname === [a, b, c, d].join('.') ? [url.origin] : [];
  } catch {
    return [];
  }
}

function createDefaultRuntimeDeps(): GoogleOAuthRuntimeDeps {
  const publicCfg = getFrontendSupabasePublicConfig();
  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  return {
    frontendEnabled: publicCfg.googleOAuthEnabled,
    isolationOk: FRONTEND_API_ISOLATION.ok,
    environment: FRONTEND_API_ISOLATION.environment,
    expectedProjectRef:
      FRONTEND_API_ISOLATION.supabaseProjectRef || FRONTEND_API_ISOLATION.expectedProjectRef,
    supabaseUrl: publicCfg.supabaseUrl,
    publishableKey: publicCfg.publishableKey,
    isNative,
    isEmbeddedIframe: isEmbeddedInIframe(),
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    extraAllowedDevOrigins: devLanOAuthOrigins(import.meta.env?.VITE_DEV_LAN_OAUTH_ORIGIN),
    search: typeof window !== 'undefined' ? window.location.search : '',
    hash: typeof window !== 'undefined' ? window.location.hash : '',
    fetchServerOAuthConfig: fetchDefaultServerOAuthConfig,
    getOAuthClient: getSingletonBrowserOAuthClient,
    verifyAccessTokenWithBackend: verifyDefaultOAuthAccessTokenWithBackend,
    localStorage: typeof window !== 'undefined' ? window.localStorage : null,
    sessionStorage: typeof window !== 'undefined' ? window.sessionStorage : null,
    clearSession: async () => {
      const { clearClientAuthSession } = await import('./apiClient');
      await clearClientAuthSession({ dispatchEvent: false });
    },
    replaceHistoryUrl: (url: string) => {
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        try {
          window.history.replaceState({}, document.title, url);
        } catch {
          // Ignore History API errors
        }
      }
    },
  };
}

interface ActiveCallbackExecution {
  executionId: number;
  fingerprint: string | null;
  phase: GoogleOAuthCallbackPhase;
  settled: boolean;
  timedOut: boolean;
  result: GoogleOAuthCompletionResult | null;
  promise: Promise<GoogleOAuthCompletionResult>;
}

let initiationInFlight = false;
let nextCallbackExecutionId = 1;
let activeCallbackExecution: ActiveCallbackExecution | null = null;
const callbackSubscribers = new Set<(snapshot: OAuthCallbackSnapshot) => void>();
const inFlightCallbacksByFingerprint = new Map<string, Promise<GoogleOAuthCompletionResult>>();
const completedCallbacksByFingerprint = new Map<string, GoogleOAuthCompletionResult>();

function createCurrentSnapshot(): OAuthCallbackSnapshot {
  if (!activeCallbackExecution) {
    return {
      executionId: 0,
      phase: 'initializing',
      result: null,
    };
  }
  return {
    executionId: activeCallbackExecution.executionId,
    phase: activeCallbackExecution.phase,
    result: activeCallbackExecution.result,
  };
}

function notifyCallbackSubscribers(): void {
  const snapshot = createCurrentSnapshot();
  for (const listener of callbackSubscribers) {
    try {
      listener(snapshot);
    } catch {
      // Never allow a UI subscriber error to break the callback coordinator
    }
  }
}

export function getGoogleOAuthCallbackSnapshot(): OAuthCallbackSnapshot {
  return createCurrentSnapshot();
}

export function subscribeToGoogleOAuthCallback(
  listener: (snapshot: OAuthCallbackSnapshot) => void
): () => void {
  callbackSubscribers.add(listener);
  return () => {
    callbackSubscribers.delete(listener);
  };
}

/**
 * Clears the current active callback execution handle before starting a fresh
 * Google OAuth initiation (e.g. clicking "សាកល្បងម្ដងទៀត" on the error screen).
 * Does NOT wipe processed-code replay markers for previously consumed/failed codes.
 */
export function resetGoogleOAuthCallbackForFreshRetry(): void {
  activeCallbackExecution = null;
}

/**
 * Test-only reset helper for in-memory single-use guards and callback coordinator.
 */
export function resetGoogleOAuthRuntimeGuards(): void {
  initiationInFlight = false;
  activeCallbackExecution = null;
  callbackSubscribers.clear();
  inFlightCallbacksByFingerprint.clear();
  completedCallbacksByFingerprint.clear();
}

function runStepWithTimeout<T>(
  work: () => Promise<T>,
  timeoutMs: number,
  stepName: string,
  registerCancel?: (cancel: () => void) => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new OAuthStepTimeoutError(stepName));
    }, timeoutMs);

    registerCancel?.(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new OAuthStepTimeoutError(stepName));
    });

    Promise.resolve()
      .then(work)
      .then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
  });
}

function mapExchangeErrorToOAuthCode(error: any): GoogleOAuthErrorCode {
  const name = typeof error?.name === 'string' ? error.name.toLowerCase() : '';
  const message = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  const code = typeof error?.code === 'string' ? error.code.toLowerCase() : '';

  if (
    name.includes('pkce') ||
    code.includes('pkce') ||
    message.includes('code verifier') ||
    message.includes('code_verifier') ||
    message.includes('pkce')
  ) {
    return 'GOOGLE_OAUTH_PKCE_VERIFIER_MISSING';
  }
  return 'GOOGLE_OAUTH_EXCHANGE_FAILED';
}

/**
 * Initiates Google Sign-In using Supabase Auth PKCE Authorization Code Flow.
 * Enforces feature flags (both frontend and backend), top-level browser context,
 * non-native web scope, DEV isolation, origin allowlist, and single-in-flight protection.
 */
export async function initiateGoogleOAuth(
  overrides: Partial<GoogleOAuthRuntimeDeps> = {}
): Promise<GoogleOAuthStartResult> {
  if (initiationInFlight) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_IN_PROGRESS',
      detail: 'Google sign-in is already in progress.',
    };
  }

  initiationInFlight = true;
  resetGoogleOAuthCallbackForFreshRetry();
  try {
    const deps: GoogleOAuthRuntimeDeps = {
      ...createDefaultRuntimeDeps(),
      ...overrides,
    };

    const stepTimeoutMs =
      typeof deps.stepTimeoutMs === 'number' && deps.stepTimeoutMs > 0
        ? deps.stepTimeoutMs
        : DEFAULT_OAUTH_STEP_TIMEOUT_MS;

    // Fast-fail before hitting the network if frontend feature flag is off, native, or iframe
    if (!deps.frontendEnabled) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_DISABLED',
        detail: 'Google OAuth is disabled by frontend feature flag.',
      };
    }

    if (deps.isNative) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED',
        detail: 'Native Capacitor Google OAuth is disabled in this phase.',
      };
    }

    if (deps.isEmbeddedIframe) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED',
        detail: 'Google Sign-In requires a top-level browser window.',
      };
    }

    const serverCfg = await runStepWithTimeout(
      () => deps.fetchServerOAuthConfig(),
      stepTimeoutMs,
      'oauth_config'
    );
    const backendEnabled = Boolean(serverCfg?.google_oauth_enabled === true);
    if (!serverCfg) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE',
        detail: 'Unable to confirm Google OAuth configuration from backend.',
      };
    }

    const availability = evaluateGoogleOAuthAvailability({
      frontendEnabled: deps.frontendEnabled,
      backendEnabled,
      isolationOk: deps.isolationOk,
      environment: deps.environment,
      expectedProjectRef: deps.expectedProjectRef,
      supabaseUrl: deps.supabaseUrl,
      publishableKey: deps.publishableKey,
      isNative: deps.isNative,
      isEmbeddedIframe: deps.isEmbeddedIframe,
      origin: deps.origin,
      extraAllowedDevOrigins: deps.extraAllowedDevOrigins,
    });

    if (isGoogleOAuthFailure(availability)) {
      return availability;
    }

    const client = deps.getOAuthClient(availability.supabaseUrl, availability.publishableKey);
    const { data, error } = await runStepWithTimeout(
      () =>
        client.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: availability.redirectTo,
            skipBrowserRedirect: false,
          },
        }),
      stepTimeoutMs,
      'sign_in_with_oauth'
    );

    if (error) {
      clearPkceVerifierStorage(deps.sessionStorage, { preserveProcessedCodeMarkers: true });
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_PROVIDER_ERROR',
        detail: 'Unable to start Google OAuth flow.',
      };
    }

    return {
      ok: true,
      redirectTo: availability.redirectTo,
      providerUrl: data?.url ?? null,
    };
  } catch (err) {
    if (err instanceof OAuthStepTimeoutError) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_TIMEOUT',
        detail: 'Google OAuth initiation timed out.',
      };
    }
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_PROVIDER_ERROR',
      detail: 'Unable to start Google OAuth flow.',
    };
  } finally {
    initiationInFlight = false;
  }
}

function mapBackendFailureToOAuthCode(failure: VerifiedOAuthBackendFailure): GoogleOAuthErrorCode {
  if (failure.code === 'ADMIN_OAUTH_FORBIDDEN' || failure.code === 'ADMIN_AUTH_METHOD_FORBIDDEN') {
    return 'GOOGLE_OAUTH_ADMIN_FORBIDDEN';
  }
  if (failure.code === 'GOOGLE_OAUTH_DISABLED') return 'GOOGLE_OAUTH_DISABLED';
  if (failure.code === 'GOOGLE_OAUTH_ENV_INVALID') return 'GOOGLE_OAUTH_ENV_INVALID';
  if (failure.code === 'PROFILE_NOT_FOUND' || failure.code === 'INVALID_PROFILE_ROLE') {
    return 'GOOGLE_OAUTH_PROFILE_MISSING';
  }
  if (failure.code === 'AUTH_FOREIGN_PROJECT_TOKEN') return 'GOOGLE_OAUTH_FOREIGN_PROJECT';
  if (
    failure.status === 503 ||
    failure.code === 'AUTH_SERVICE_UNAVAILABLE' ||
    failure.code === 'PROFILE_LOOKUP_FAILED'
  ) {
    return 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE';
  }
  return 'GOOGLE_OAUTH_INVALID_SESSION';
}

/**
 * Starts or joins the active `/auth/callback` PKCE exchange execution.
 *
 * Lifecycle guarantees:
 * - Captures callback params (`code`, `sb_flow_id`, `error`) BEFORE URL cleanup.
 * - Exchanges the authorization code strictly once.
 * - React StrictMode remounts, parent re-renders, and component unmount/remount join the
 *   exact same in-flight or settled execution even after the URL has been scrubbed.
 * - Preserves PKCE code verifiers until code exchange completes; never lets a secondary
 *   effect wipe verifiers while an exchange is in progress.
 * - Enforces explicit per-step and overall timeouts so infinite loading is impossible.
 * - Late responses resolving after a timeout cannot commit tokens or session state.
 */
export function startOrJoinGoogleOAuthCallback(
  overrides: Partial<GoogleOAuthRuntimeDeps> = {}
): Promise<GoogleOAuthCompletionResult> {
  const deps: GoogleOAuthRuntimeDeps = {
    ...createDefaultRuntimeDeps(),
    ...overrides,
  };

  const rawSearch = typeof deps.search === 'string' ? deps.search : '';
  const rawHash = typeof deps.hash === 'string' ? deps.hash : '';
  const hasUrlParams = Boolean(rawSearch.replace(/^\?/, '').trim() || rawHash.replace(/^#/, '').trim());

  // Join active or already-settled execution when URL was already scrubbed by the first mount
  // (e.g. React StrictMode double mount, parent re-render, or unmount+remount).
  if (!hasUrlParams && activeCallbackExecution) {
    return activeCallbackExecution.promise;
  }

  // Parse callback query & fragment BEFORE scrubbing URL from browser history
  const parsed = parseOAuthCallbackParams(rawSearch, rawHash);

  // If this is a concurrent/remounted call carrying the exact same authorization code,
  // join the existing execution WITHOUT re-scrubbing or wiping PKCE verifier storage.
  if (!isGoogleOAuthFailure(parsed)) {
    const incomingFingerprint = fingerprintAuthCode(parsed.code);

    if (
      activeCallbackExecution &&
      activeCallbackExecution.fingerprint === incomingFingerprint
    ) {
      return activeCallbackExecution.promise;
    }

    const existingInFlight = inFlightCallbacksByFingerprint.get(incomingFingerprint);
    if (existingInFlight) {
      return existingInFlight;
    }

    const existingCompleted = completedCallbacksByFingerprint.get(incomingFingerprint);
    if (existingCompleted) {
      return Promise.resolve(existingCompleted);
    }
  }

  // Always scrub sensitive OAuth parameters (`?code=`, `?sb_flow_id=`, `?error=`, `#...`)
  // AFTER capturing callback params so authorization codes never linger in browser history.
  deps.replaceHistoryUrl(GOOGLE_OAUTH_CALLBACK_PATH);

  const executionId = nextCallbackExecutionId++;
  const stepTimeoutMs =
    typeof deps.stepTimeoutMs === 'number' && deps.stepTimeoutMs > 0
      ? deps.stepTimeoutMs
      : DEFAULT_OAUTH_STEP_TIMEOUT_MS;
  const overallTimeoutMs =
    typeof deps.overallTimeoutMs === 'number' && deps.overallTimeoutMs > 0
      ? deps.overallTimeoutMs
      : DEFAULT_OAUTH_OVERALL_TIMEOUT_MS;

  if (isGoogleOAuthFailure(parsed)) {
    // Only clear PKCE verifiers when no other exchange is actively in-flight
    if (inFlightCallbacksByFingerprint.size === 0) {
      clearPkceVerifierStorage(deps.sessionStorage, { preserveProcessedCodeMarkers: true });
    }
    const settledFailure: ActiveCallbackExecution = {
      executionId,
      fingerprint: null,
      phase: 'error',
      settled: true,
      timedOut: false,
      result: parsed,
      promise: Promise.resolve(parsed),
    };
    activeCallbackExecution = settledFailure;
    deps.onPhaseChange?.('error');
    notifyCallbackSubscribers();
    return settledFailure.promise;
  }

  const fingerprint = fingerprintAuthCode(parsed.code);
  const sessionMarkerKey = `${GOOGLE_OAUTH_PROCESSED_CODE_PREFIX}${fingerprint}`;

  if (deps.sessionStorage) {
    try {
      if (deps.sessionStorage.getItem(sessionMarkerKey) === '1') {
        const replayFailure: GoogleOAuthFailure = {
          ok: false,
          code: 'GOOGLE_OAUTH_EXCHANGE_FAILED',
          detail: 'Authorization code was already processed.',
        };
        const settledReplay: ActiveCallbackExecution = {
          executionId,
          fingerprint,
          phase: 'error',
          settled: true,
          timedOut: false,
          result: replayFailure,
          promise: Promise.resolve(replayFailure),
        };
        activeCallbackExecution = settledReplay;
        completedCallbacksByFingerprint.set(fingerprint, replayFailure);
        deps.onPhaseChange?.('error');
        notifyCallbackSubscribers();
        return settledReplay.promise;
      }
    } catch {
      // Ignore storage read errors
    }
  }

  const execution: ActiveCallbackExecution = {
    executionId,
    fingerprint,
    phase: 'initializing',
    settled: false,
    timedOut: false,
    result: null,
    promise: Promise.resolve({
      ok: false,
      code: 'GOOGLE_OAUTH_EXCHANGE_FAILED',
      detail: 'Uninitialized execution',
    }),
  };

  const setPhase = (phase: GoogleOAuthCallbackPhase) => {
    if (execution.settled || execution.timedOut) return;
    execution.phase = phase;
    deps.onPhaseChange?.(phase);
    if (activeCallbackExecution?.executionId === execution.executionId) {
      notifyCallbackSubscribers();
    }
  };

  let resolveOuter!: (res: GoogleOAuthCompletionResult) => void;
  const outerPromise = new Promise<GoogleOAuthCompletionResult>((resolve) => {
    resolveOuter = resolve;
  });

  let overallTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelActiveStep: (() => void) | null = null;
  const registerStepCancel = (cancel: () => void) => {
    cancelActiveStep = cancel;
  };

  const finalizeExecution = (
    result: GoogleOAuthCompletionResult,
    isTimeoutTrigger = false
  ): GoogleOAuthCompletionResult => {
    if (execution.settled) {
      return execution.result || result;
    }
    if (overallTimer !== null) {
      clearTimeout(overallTimer);
      overallTimer = null;
    }
    if (isTimeoutTrigger) {
      execution.timedOut = true;
    }
    execution.settled = true;
    execution.result = result;
    execution.phase = result.ok ? 'success' : 'error';
    if (cancelActiveStep) {
      const cancel = cancelActiveStep;
      cancelActiveStep = null;
      cancel();
    }
    inFlightCallbacksByFingerprint.delete(fingerprint);
    completedCallbacksByFingerprint.set(fingerprint, result);
    deps.onPhaseChange?.(execution.phase);
    if (activeCallbackExecution?.executionId === execution.executionId) {
      notifyCallbackSubscribers();
    }
    resolveOuter(result);
    return result;
  };

  execution.promise = outerPromise;
  activeCallbackExecution = execution;
  inFlightCallbacksByFingerprint.set(fingerprint, outerPromise);
  deps.onPhaseChange?.('initializing');
  notifyCallbackSubscribers();

  const timeoutFailure: GoogleOAuthFailure = {
    ok: false,
    code: 'GOOGLE_OAUTH_TIMEOUT',
    detail: 'Google OAuth callback verification timed out.',
  };

  overallTimer = setTimeout(() => {
    if (execution.settled) return;
    execution.timedOut = true;
    clearPkceVerifierStorage(deps.sessionStorage, { preserveProcessedCodeMarkers: true });
    Promise.resolve(deps.clearSession()).catch(() => {});
    finalizeExecution(timeoutFailure, true);
  }, overallTimeoutMs);

  const runExchange = async (): Promise<void> => {
    const abortIfTimedOut = async (): Promise<boolean> => {
      if (!execution.timedOut && !execution.settled) return false;
      // Late response arrived after timeout: ensure no session tokens exist and never commit
      await Promise.resolve(deps.clearSession()).catch(() => {});
      return true;
    };

    try {
      if (!deps.frontendEnabled) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_DISABLED',
          detail: 'Google OAuth is disabled by frontend feature flag.',
        });
        return;
      }

      if (deps.isNative) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED',
          detail: 'Native Capacitor Google OAuth is disabled in this phase.',
        });
        return;
      }

      if (deps.isEmbeddedIframe) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED',
          detail: 'Google Sign-In requires a top-level browser window.',
        });
        return;
      }

      const serverCfg = await runStepWithTimeout(
        () => deps.fetchServerOAuthConfig(),
        stepTimeoutMs,
        'oauth_config',
        registerStepCancel
      );
      cancelActiveStep = null;
      if (await abortIfTimedOut()) return;

      if (!serverCfg) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE',
          detail: 'Unable to confirm Google OAuth configuration from backend.',
        });
        return;
      }

      const availability = evaluateGoogleOAuthAvailability({
        frontendEnabled: deps.frontendEnabled,
        backendEnabled: Boolean(serverCfg.google_oauth_enabled === true),
        isolationOk: deps.isolationOk,
        environment: deps.environment,
        expectedProjectRef: deps.expectedProjectRef,
        supabaseUrl: deps.supabaseUrl,
        publishableKey: deps.publishableKey,
        isNative: deps.isNative,
        isEmbeddedIframe: deps.isEmbeddedIframe,
        origin: deps.origin,
        extraAllowedDevOrigins: deps.extraAllowedDevOrigins,
      });

      if (isGoogleOAuthFailure(availability)) {
        await deps.clearSession();
        finalizeExecution(availability);
        return;
      }

      // Mark code as consumed before invoking network exchange so reloads cannot replay it
      if (deps.sessionStorage) {
        try {
          deps.sessionStorage.setItem(sessionMarkerKey, '1');
        } catch {
          // Ignore storage errors
        }
      }

      setPhase('exchanging_code');
      const client = deps.getOAuthClient(availability.supabaseUrl, availability.publishableKey);
      const exchangeResult = await runStepWithTimeout(
        () =>
          client.auth.exchangeCodeForSession(
            parsed.code,
            parsed.flowId ? { flowId: parsed.flowId } : undefined
          ),
        stepTimeoutMs,
        'exchange_code_for_session',
        registerStepCancel
      );
      cancelActiveStep = null;
      if (await abortIfTimedOut()) return;

      if (exchangeResult?.error) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: mapExchangeErrorToOAuthCode(exchangeResult.error),
          detail: 'PKCE authorization code exchange failed.',
        });
        return;
      }

      const accessToken = exchangeResult?.data?.session?.access_token?.trim() || '';
      const refreshToken = exchangeResult?.data?.session?.refresh_token?.trim() || '';

      if (!accessToken) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_INVALID_SESSION',
          detail: 'OAuth code exchange did not return a valid session token.',
        });
        return;
      }

      // Fail closed on malformed, expired, legacy bypass, or foreign-project JWTs
      const preCheck = preValidateSupabaseAccessToken(
        accessToken,
        availability.supabaseProjectRef,
        deps.nowSeconds ? deps.nowSeconds() : undefined
      );
      if (isAuthFailure(preCheck)) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code:
            preCheck.code === 'AUTH_FOREIGN_PROJECT_TOKEN'
              ? 'GOOGLE_OAUTH_FOREIGN_PROJECT'
              : 'GOOGLE_OAUTH_INVALID_SESSION',
          detail: preCheck.detail,
        });
        return;
      }

      // Mandatory server-side verification & authoritative `public.profiles.role` lookup
      setPhase('verifying_backend');
      const verified = await runStepWithTimeout(
        () => deps.verifyAccessTokenWithBackend(accessToken),
        stepTimeoutMs,
        'verify_backend',
        registerStepCancel
      );
      cancelActiveStep = null;
      if (await abortIfTimedOut()) return;

      if (isVerifiedOAuthBackendFailure(verified)) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: mapBackendFailureToOAuthCode(verified),
          detail: verified.detail || 'Backend verification failed.',
        });
        return;
      }

      setPhase('loading_profile');
      const verifiedUser = verified.user;
      if (!verifiedUser || !isValidAppRole(verifiedUser.role)) {
        await deps.clearSession();
        finalizeExecution({
          ok: false,
          code: 'GOOGLE_OAUTH_PROFILE_MISSING',
          detail: 'Verified profile role is missing or invalid.',
        });
        return;
      }

      // CRITICAL LATE-RESPONSE GUARD: never commit session tokens if timed out
      if (await abortIfTimedOut()) return;

      // Persist ONLY into WSD APP's single session storage slot (zero duplicate Supabase token copies)
      if (deps.localStorage) {
        try {
          deps.localStorage.setItem('access_token', accessToken);
          if (refreshToken) {
            deps.localStorage.setItem('refresh_token', refreshToken);
          } else {
            deps.localStorage.removeItem('refresh_token');
          }
          deps.localStorage.setItem(
            'cached_user_profile',
            JSON.stringify({
              ...verifiedUser,
              role: verifiedUser.role,
            })
          );
        } catch {
          // Ignore storage quota errors; runtime state still receives verified role
        }
      }

      finalizeExecution({
        ok: true,
        role: verifiedUser.role,
        user: verifiedUser,
      });
    } catch (err) {
      if (await abortIfTimedOut()) return;
      await Promise.resolve(deps.clearSession()).catch(() => {});
      if (err instanceof OAuthStepTimeoutError) {
        execution.timedOut = true;
        finalizeExecution(timeoutFailure, true);
        return;
      }
      finalizeExecution({
        ok: false,
        code: mapExchangeErrorToOAuthCode(err),
        detail: 'Unexpected failure while completing Google OAuth callback.',
      });
    } finally {
      // Clear PKCE verifier slots ONLY after exchange finishes (never mid-flight),
      // while preserving processed-code replay markers in sessionStorage.
      clearPkceVerifierStorage(deps.sessionStorage, { preserveProcessedCodeMarkers: true });
    }
  };

  void runExchange();
  return outerPromise;
}

/**
 * Backward-compatible entrypoint for completing the `/auth/callback` PKCE exchange.
 */
export async function completeGoogleOAuthCallback(
  overrides: Partial<GoogleOAuthRuntimeDeps> = {}
): Promise<GoogleOAuthCompletionResult> {
  return startOrJoinGoogleOAuthCallback(overrides);
}

export interface RootOAuthFallbackConsumeOptions {
  pathname?: string;
  search?: string;
  hash?: string;
  hasValidAuthenticatedSession?: boolean;
  sessionStorage?: (StorageLike & { length?: number; key?: (i: number) => string | null }) | null;
  replaceHistoryUrl?: (url: string) => void;
}

export type RootOAuthFallbackConsumeResult =
  | { detected: false }
  | {
      detected: true;
      code: GoogleOAuthErrorCode;
      cleanedUrl: string;
      ignoredForAuthenticatedSession: boolean;
    };

/**
 * Handles recognized Supabase OAuth fallback errors landing on the root route `/`
 * (such as `/?error=invalid_request&error_code=bad_oauth_state&error_description=...`).
 *
 * Security invariants:
 * - Always strips handled OAuth error params via `replaceHistoryUrl` while preserving
 *   unrelated query/hash params.
 * - NEVER destroys or alters an unrelated valid authenticated session (`localStorage` tokens
 *   and profile remain completely untouched).
 * - For unauthenticated users, clears only stale temporary PKCE verifier slots (preserving
 *   processed-code replay markers) and resets callback state so a fresh Google OAuth
 *   initiation can proceed cleanly without replaying expired state/codes.
 */
export function consumeRootOAuthFallbackError(
  options: RootOAuthFallbackConsumeOptions = {}
): RootOAuthFallbackConsumeResult {
  const pathname =
    options.pathname !== undefined
      ? options.pathname
      : typeof window !== 'undefined'
        ? window.location.pathname
        : '/';
  const search =
    options.search !== undefined
      ? options.search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  const hash =
    options.hash !== undefined
      ? options.hash
      : typeof window !== 'undefined'
        ? window.location.hash
        : '';

  const parsed = parseRootOAuthFallbackError(pathname, search, hash);
  if (!parsed.detected) {
    return { detected: false };
  }

  const replaceUrl =
    options.replaceHistoryUrl ??
    ((url: string) => {
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        try {
          window.history.replaceState({}, document.title, url);
        } catch {
          // Ignore History API errors
        }
      }
    });

  replaceUrl(parsed.cleanedUrl);

  const hasValidSession = Boolean(options.hasValidAuthenticatedSession);
  if (hasValidSession) {
    return {
      detected: true,
      code: parsed.code,
      cleanedUrl: parsed.cleanedUrl,
      ignoredForAuthenticatedSession: true,
    };
  }

  const sessionStore =
    options.sessionStorage !== undefined
      ? options.sessionStorage
      : typeof window !== 'undefined' && window.sessionStorage
        ? window.sessionStorage
        : null;

  clearPkceVerifierStorage(sessionStore, { preserveProcessedCodeMarkers: true });
  resetGoogleOAuthCallbackForFreshRetry();

  return {
    detected: true,
    code: parsed.code,
    cleanedUrl: parsed.cleanedUrl,
    ignoredForAuthenticatedSession: false,
  };
}
