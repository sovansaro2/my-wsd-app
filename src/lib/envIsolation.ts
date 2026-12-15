import { Capacitor } from '@capacitor/core';
import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  DEV_SUPABASE_PROJECT_REF,
  cleanEnvValue,
  decodeJwtClaims,
  extractSupabaseProjectRef,
  isModernSecretKey,
  isPlaceholderValue,
  isProductionApiHost,
  type AppEnvironment,
} from '../../shared/supabaseIsolation';
import {
  evaluateFrontendPaymentSafety,
  isPaymentStorageKey,
  type PaymentSafetyDecision,
} from '../../shared/paymentSafety';
import { isGoogleOAuthFeatureEnabled } from '../../shared/googleOAuth';

export const ACTIVE_PROJECT_SCOPE_STORAGE_KEY = 'wsd_active_project_scope';

export const SESSION_AND_READ_CACHE_STORAGE_KEYS = [
  'access_token',
  'refresh_token',
  'cached_user_profile',
  'cached_seil_periods',
  'cached_financial_records',
  'cached_seils',
  'cached_financials',
  'cached_name_list_categories',
  'cached_monastery_events',
  'cached_benefactors_flat_v1',
  'wsd_last_prewarm_at',
  'active_tab',
  'account_subview',
] as const;

export interface FrontendEnvSource {
  DEV?: boolean;
  MODE?: string;
  VITE_APP_ENV?: string;
  VITE_API_BASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_EXPECTED_SUPABASE_REF?: string;
  VITE_GOOGLE_OAUTH_ENABLED?: string;
  // Checked strictly to fail closed if privileged keys are accidentally exposed to Vite client
  VITE_SUPABASE_SERVICE_ROLE_KEY?: string;
  VITE_SUPABASE_SECRET_KEY?: string;
}

export interface FrontendRuntimeContext {
  isNative: boolean;
  hostname?: string;
}

export interface FrontendApiIsolationResult {
  ok: boolean;
  environment: AppEnvironment;
  apiBaseUrl: string;
  supabaseProjectRef: string | null;
  expectedProjectRef: string | null;
  projectScope: string;
  blockedCode: string | null;
  blockedReason: string | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CrossProjectReconcileResult {
  cleared: boolean;
  reason: 'none' | 'scope_changed' | 'jwt_project_mismatch';
  previousScope: string | null;
  activeScope: string;
  removedKeys: string[];
}

function isLocalOrAiStudioDevHost(hostname?: string): boolean {
  if (!hostname) return false;
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-')
  );
}

/**
 * Pure, testable frontend API & DEV isolation resolver.
 * - Zero automatic Production fallbacks on native or web.
 * - Blocks Production API hosts & Production Supabase refs when running in DEV.
 * - Fails closed if a privileged key is exposed in any VITE_* variable.
 */
export function resolveFrontendApiConfig(
  env: FrontendEnvSource,
  runtime: FrontendRuntimeContext
): FrontendApiIsolationResult {
  const explicitEnv = cleanEnvValue(env.VITE_APP_ENV).toLowerCase();
  const rawSupabaseUrl = cleanEnvValue(env.VITE_SUPABASE_URL);
  const supabaseProjectRef =
    rawSupabaseUrl && !isPlaceholderValue(rawSupabaseUrl)
      ? extractSupabaseProjectRef(rawSupabaseUrl)
      : null;

  const explicitExpectedRef = cleanEnvValue(env.VITE_EXPECTED_SUPABASE_REF).toLowerCase();

  const environment: AppEnvironment = /^(prod|production)$/.test(explicitEnv) ? 'production' : 'dev';

  const expectedProjectRef =
    explicitExpectedRef || (environment === 'dev' ? DEV_SUPABASE_PROJECT_REF : null);

  let blockedCode: string | null = null;
  let blockedReason: string | null = null;
  const block = (code: string, reason: string) => {
    if (!blockedCode) {
      blockedCode = code;
      blockedReason = reason;
    }
  };

  if (explicitEnv && !/^(prod|production|dev|development|staging)$/.test(explicitEnv)) {
    block('INVALID_ENV', 'Unknown application environment');
  }
  if (environment === 'dev' && expectedProjectRef !== DEV_SUPABASE_PROJECT_REF) {
    block('UNEXPECTED_DEV_REF', 'Invalid DEV project');
  }
  if (environment === 'production' && (env.DEV || (!runtime.isNative && isLocalOrAiStudioDevHost(runtime.hostname)))) {
    block('INVALID_LOCAL_ENV', 'Local production access disabled');
  }
  // 1. Fail closed if privileged keys are accidentally placed in any client-exposed VITE_* variable
  const viteServiceRole = cleanEnvValue(env.VITE_SUPABASE_SERVICE_ROLE_KEY);
  const viteSecret = cleanEnvValue(env.VITE_SUPABASE_SECRET_KEY);
  const vitePub = cleanEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY);
  const viteAnon = cleanEnvValue(env.VITE_SUPABASE_ANON_KEY);

  if (
    (viteServiceRole && !isPlaceholderValue(viteServiceRole)) ||
    (viteSecret && !isPlaceholderValue(viteSecret)) ||
    isModernSecretKey(vitePub) ||
    isModernSecretKey(viteAnon) ||
    decodeJwtClaims(vitePub)?.role === 'service_role' ||
    decodeJwtClaims(viteAnon)?.role === 'service_role'
  ) {
    block(
      'PRIVILEGED_KEY_EXPOSED_IN_CLIENT_ENV',
      'Blocked: privileged Supabase keys must remain strictly server-side and never in VITE_* variables.'
    );
  }

  // 1b. Reject conflicting / cross-project legacy JWTs in client key variables
  const targetRef = supabaseProjectRef || expectedProjectRef;
  for (const [varName, rawKey] of [
    ['VITE_SUPABASE_PUBLISHABLE_KEY', vitePub],
    ['VITE_SUPABASE_ANON_KEY', viteAnon],
  ] as const) {
    if (!rawKey || isPlaceholderValue(rawKey)) continue;
    const claims = decodeJwtClaims(rawKey);
    if (!claims?.ref) continue;
    if (environment === 'dev' && claims.ref === BLOCKED_PRODUCTION_PROJECT_REF) {
      block(
        'KEY_PROJECT_REF_MISMATCH',
        `Blocked: ${varName} contains a Production JWT (ref "${claims.ref}") which is forbidden in DEV.`
      );
    } else if (targetRef && claims.ref !== targetRef) {
      block(
        'KEY_PROJECT_REF_MISMATCH',
        `Blocked: ${varName} JWT ref "${claims.ref}" does not match expected project "${targetRef}".`
      );
    }
  }

  // 2. Validate optional client VITE_SUPABASE_URL against DEV isolation
  if (rawSupabaseUrl && !isPlaceholderValue(rawSupabaseUrl)) {
    if (!supabaseProjectRef) {
      block(
        'INVALID_VITE_SUPABASE_URL',
        'Invalid VITE_SUPABASE_URL format. Expected https://<project-ref>.supabase.co.'
      );
    } else if (environment === 'dev' && supabaseProjectRef === BLOCKED_PRODUCTION_PROJECT_REF) {
      block(
        'PRODUCTION_TARGET_BLOCKED_IN_DEV',
        'Blocked: DEV frontend cannot target the Production Supabase project.'
      );
    } else if (expectedProjectRef && supabaseProjectRef !== expectedProjectRef) {
      block(
        'UNEXPECTED_SUPABASE_PROJECT_REF',
        `VITE_SUPABASE_URL ref "${supabaseProjectRef}" does not match expected ref "${expectedProjectRef}".`
      );
    }
  }

  // 3. Validate API base URL (NO automatic Production fallback on native!)
  const apiBaseUrl = cleanEnvValue(env.VITE_API_BASE_URL).replace(/\/+$/, '');
  if (runtime.isNative && !apiBaseUrl) {
    block(
      'MISSING_NATIVE_API_BASE_URL',
      'Explicit VITE_API_BASE_URL is required for native builds (automatic Production fallback is disabled).'
    );
  } else if (apiBaseUrl) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(apiBaseUrl);
    } catch {
      parsed = null;
    }

    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      block('INVALID_API_BASE_URL', 'VITE_API_BASE_URL must be a valid http(s) URL.');
    } else if (environment === 'dev' && isProductionApiHost(apiBaseUrl)) {
      block(
        'PRODUCTION_API_HOST_BLOCKED_IN_DEV',
        'Blocked: DEV frontend cannot send API requests to Production hosts.'
      );
    }
  }

  let projectScope: string;
  if (supabaseProjectRef) {
    projectScope = `${environment}:${supabaseProjectRef}`;
  } else if (apiBaseUrl) {
    try {
      projectScope = `${environment}:api:${new URL(apiBaseUrl).host.toLowerCase()}`;
    } catch {
      projectScope = `${environment}:api:invalid`;
    }
  } else if (runtime.hostname) {
    projectScope = `${environment}:origin:${runtime.hostname.toLowerCase()}`;
  } else {
    projectScope = `${environment}:same-origin`;
  }

  return {
    ok: blockedCode === null,
    environment,
    apiBaseUrl,
    supabaseProjectRef,
    expectedProjectRef,
    projectScope,
    blockedCode,
    blockedReason,
  };
}

function getCurrentImportMetaEnv(): FrontendEnvSource {
  // Read ONLY explicit static properties (never the whole `import.meta.env` object)
  // so Vite never serializes unreferenced/stale legacy VITE_* env vars into client bundles.
  try {
    return {
      DEV: import.meta.env.DEV,
      MODE: import.meta.env.MODE,
      VITE_APP_ENV: import.meta.env.VITE_APP_ENV,
      VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
      VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
      VITE_EXPECTED_SUPABASE_REF: import.meta.env.VITE_EXPECTED_SUPABASE_REF,
      VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      VITE_GOOGLE_OAUTH_ENABLED: import.meta.env.VITE_GOOGLE_OAUTH_ENABLED,
    };
  } catch {
    return {};
  }
}

export function getFrontendSupabasePublicConfig(): {
  supabaseUrl: string;
  publishableKey: string;
  googleOAuthEnabled: boolean;
} {
  const env = getCurrentImportMetaEnv();
  return {
    supabaseUrl: cleanEnvValue(env.VITE_SUPABASE_URL),
    publishableKey: cleanEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY),
    googleOAuthEnabled: isGoogleOAuthFeatureEnabled(env.VITE_GOOGLE_OAUTH_ENABLED),
  };
}

export const FRONTEND_GOOGLE_OAUTH_ENABLED = isGoogleOAuthFeatureEnabled(
  getCurrentImportMetaEnv().VITE_GOOGLE_OAUTH_ENABLED
);

function getCurrentRuntimeContext(): FrontendRuntimeContext {
  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }
  const hostname = typeof window !== 'undefined' ? window.location?.hostname : undefined;
  return { isNative, hostname };
}

export const FRONTEND_API_ISOLATION = resolveFrontendApiConfig(
  getCurrentImportMetaEnv(),
  getCurrentRuntimeContext()
);

export function resolveFrontendPaymentSafety(
  env: FrontendEnvSource,
  runtime: FrontendRuntimeContext,
  isolationOk?: boolean
): PaymentSafetyDecision {
  const effectiveIsolationOk =
    typeof isolationOk === 'boolean'
      ? isolationOk
      : resolveFrontendApiConfig(env, runtime).ok;
  return evaluateFrontendPaymentSafety(env, runtime, effectiveIsolationOk);
}

export const FRONTEND_PAYMENT_SAFETY: PaymentSafetyDecision = evaluateFrontendPaymentSafety(
  getCurrentImportMetaEnv(),
  getCurrentRuntimeContext(),
  FRONTEND_API_ISOLATION.ok
);

export function purgeStalePaymentStorageKeys(storage: StorageLike & { length?: number; key?: (i: number) => string | null }): string[] {
  const removed: string[] = [];
  try {
    const candidateKeys = new Set<string>([
      'cached_donation_config',
      'cached_khqr_config',
      'donation_khqr_config',
      'wsd_khqr_config',
      'wsd_donation_config',
    ]);
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (k && isPaymentStorageKey(k)) {
          candidateKeys.add(k);
        }
      }
    }
    for (const key of candidateKeys) {
      if (storage.getItem(key) !== null) {
        storage.removeItem(key);
        removed.push(key);
      }
    }
  } catch {}
  return removed;
}

let activeProjectScopeOverride: string | null = null;

export function getActiveProjectScope(): string {
  return activeProjectScopeOverride || FRONTEND_API_ISOLATION.projectScope;
}

export function setActiveProjectScope(scope: string): void {
  if (scope && scope.trim()) {
    activeProjectScopeOverride = scope.trim();
  }
}

export function getFrontendApiBaseUrl(): string {
  return FRONTEND_API_ISOLATION.apiBaseUrl;
}

export function assertFrontendApiAllowed(): void {
  if (!FRONTEND_API_ISOLATION.ok) {
    throw new Error(
      FRONTEND_API_ISOLATION.blockedReason ||
        `API request blocked by environment isolation (${FRONTEND_API_ISOLATION.blockedCode}).`
    );
  }
}

function isPlaceholderOriginScope(scope: string | null): boolean {
  if (!scope) return false;
  return scope.includes(':origin:') || scope.endsWith(':same-origin');
}

function getScopeEnvironmentPrefix(scope: string | null): string | null {
  if (!scope) return null;
  const idx = scope.indexOf(':');
  return idx > 0 ? scope.slice(0, idx) : null;
}

/**
 * Prevents cross-project session & read-cache contamination when switching Supabase projects
 * or environments WITHOUT deleting pending offline mutations in IndexedDB sync_outbox.
 */
export async function reconcileProjectSessionAndCache(params: {
  storage: StorageLike;
  activeScope: string;
  expectedProjectRef?: string | null;
  clearReadCache?: () => Promise<void>;
}): Promise<CrossProjectReconcileResult> {
  const { storage, activeScope, expectedProjectRef, clearReadCache } = params;
  const previousScope = storage.getItem(ACTIVE_PROJECT_SCOPE_STORAGE_KEY);
  const accessToken = storage.getItem('access_token');

  let reason: CrossProjectReconcileResult['reason'] = 'none';

  // Case 1: Stored scope belongs to a different environment/project
  if (previousScope && previousScope !== activeScope) {
    const sameEnvOriginUpgrade =
      isPlaceholderOriginScope(previousScope) &&
      !isPlaceholderOriginScope(activeScope) &&
      getScopeEnvironmentPrefix(previousScope) === getScopeEnvironmentPrefix(activeScope);

    if (!sameEnvOriginUpgrade) {
      reason = 'scope_changed';
    }
  }

  // Case 2: Existing Supabase JWT access token belongs to a different Supabase project ref
  if (reason === 'none' && accessToken && expectedProjectRef) {
    const tokenRef = decodeJwtClaims(accessToken)?.ref;
    if (tokenRef && tokenRef.toLowerCase() !== expectedProjectRef.toLowerCase()) {
      reason = 'jwt_project_mismatch';
    }
  }

  const removedKeys: string[] = [];

  if (reason !== 'none') {
    for (const key of SESSION_AND_READ_CACHE_STORAGE_KEYS) {
      try {
        if (storage.getItem(key) !== null) {
          storage.removeItem(key);
          removedKeys.push(key);
        }
      } catch {}
    }

    // Always purge any stale cached payment config keys during cross-project reconciliation
    for (const key of purgeStalePaymentStorageKeys(storage)) {
      if (!removedKeys.includes(key)) {
        removedKeys.push(key);
      }
    }

    // Clear read-only IndexedDB api_cache ONLY; NEVER touch sync_outbox pending mutations
    if (clearReadCache) {
      try {
        await clearReadCache();
      } catch {}
    }
  }

  try {
    storage.setItem(ACTIVE_PROJECT_SCOPE_STORAGE_KEY, activeScope);
  } catch {}

  return {
    cleared: reason !== 'none',
    reason,
    previousScope,
    activeScope,
    removedKeys,
  };
}

/**
 * Synchronous boot-time guard before React state hydrates from localStorage.
 * Clears cross-project session tokens & read caches while preserving pending offline outbox mutations.
 */
function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage || null;
  } catch {
    return null;
  }
}

export function reconcileFrontendStorageOnBoot(
  clearReadCache?: () => Promise<void>
): CrossProjectReconcileResult | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;

  const expectedRef =
    FRONTEND_API_ISOLATION.supabaseProjectRef || FRONTEND_API_ISOLATION.expectedProjectRef;
  let previousScope: string | null = null;
  try {
    previousScope = storage.getItem(ACTIVE_PROJECT_SCOPE_STORAGE_KEY);
  } catch {
    return null;
  }

  // If client env has only a placeholder origin scope and storage already holds a concrete ref scope
  // for the same environment (from /api/health), retain that concrete scope until /api/health refreshes it.
  let activeScope = getActiveProjectScope();
  if (
    isPlaceholderOriginScope(activeScope) &&
    previousScope &&
    !isPlaceholderOriginScope(previousScope) &&
    getScopeEnvironmentPrefix(previousScope) === FRONTEND_API_ISOLATION.environment
  ) {
    activeScope = previousScope;
    setActiveProjectScope(previousScope);
  }

  let accessToken: string | null = null;
  try {
    accessToken = storage.getItem('access_token');
  } catch {}

  let reason: CrossProjectReconcileResult['reason'] = 'none';
  if (previousScope && previousScope !== activeScope) {
    const sameEnvOriginUpgrade =
      isPlaceholderOriginScope(previousScope) &&
      !isPlaceholderOriginScope(activeScope) &&
      getScopeEnvironmentPrefix(previousScope) === getScopeEnvironmentPrefix(activeScope);
    if (!sameEnvOriginUpgrade) {
      reason = 'scope_changed';
    }
  }

  if (reason === 'none' && accessToken && expectedRef) {
    const tokenRef = decodeJwtClaims(accessToken)?.ref;
    if (tokenRef && tokenRef.toLowerCase() !== expectedRef.toLowerCase()) {
      reason = 'jwt_project_mismatch';
    }
  }

  const removedKeys: string[] = [];
  if (reason !== 'none') {
    for (const key of SESSION_AND_READ_CACHE_STORAGE_KEYS) {
      try {
        if (storage.getItem(key) !== null) {
          storage.removeItem(key);
          removedKeys.push(key);
        }
      } catch {}
    }
    if (clearReadCache) {
      clearReadCache().catch(() => {});
    }
  }

  // Always purge stale payment/KHQR keys on DEV/disabled boot
  if (!FRONTEND_PAYMENT_SAFETY.paymentsEnabled) {
    for (const key of purgeStalePaymentStorageKeys(storage)) {
      if (!removedKeys.includes(key)) {
        removedKeys.push(key);
      }
    }
  }

  try {
    storage.setItem(ACTIVE_PROJECT_SCOPE_STORAGE_KEY, activeScope);
  } catch {}

  return {
    cleared: reason !== 'none',
    reason,
    previousScope,
    activeScope,
    removedKeys,
  };
}

/**
 * Fetches non-secret isolation metadata from /api/health to reconcile active project scope
 * even when Supabase URL is configured strictly server-side.
 */
export async function syncProjectScopeWithBackend(
  clearReadCache?: () => Promise<void>
): Promise<CrossProjectReconcileResult | null> {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  if (!FRONTEND_API_ISOLATION.ok) return null;

  try {
    const res = await fetch(`${FRONTEND_API_ISOLATION.apiBaseUrl}/api/health`, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;

    const data = await res.json().catch(() => null);
    if (!data || !data.supabaseConfigured || !data.supabaseProjectRef) {
      return null;
    }

    const envName: AppEnvironment = data.environment === 'production' ? 'production' : 'dev';
    const projectRef = String(data.supabaseProjectRef).trim().toLowerCase();
    const backendScope = `${envName}:${projectRef}`;
    setActiveProjectScope(backendScope);

    const result = await reconcileProjectSessionAndCache({
      storage,
      activeScope: backendScope,
      expectedProjectRef: projectRef,
      clearReadCache,
    });

    if (result.cleared && result.removedKeys.includes('access_token')) {
      window.dispatchEvent(new CustomEvent('auth-token-expired'));
    }

    return result;
  } catch {
    return null;
  }
}

export function isOutboxItemCompatibleWithScope(
  itemScope: string | undefined,
  activeScope: string
): boolean {
  if (!itemScope) return false;
  return itemScope === activeScope;
}
