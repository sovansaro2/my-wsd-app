import { accountId, offlineScope } from './offlineScope';
import { exclusive, submitMutation } from './mutationQueue';
import { 
  getCache, 
  setCache, 
  removeCache,
  isBrowserOnline, 
  getOutboxItems,
  getPendingOutboxCount,
  prewarmOfflineDatabase,
  purgeStalePaymentCaches,
  purgeAuthCaches,
  type OutboxMethod
} from './offlineStore';
import {
  FRONTEND_API_ISOLATION,
  FRONTEND_PAYMENT_SAFETY,
  assertFrontendApiAllowed,
  getFrontendApiBaseUrl,
} from './envIsolation';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  DEV_PAYMENTS_DISABLED_MESSAGE_KM,
  getSanitizedInactivePaymentConfig,
  isPaymentApiPath,
  sanitizeDonationConfigForSafety,
} from '../../shared/paymentSafety';
import {
  clearAuthStorageKeys,
  decodeJwtPayloadUnverified,
  isAuthApiPath,
  isAuthFailure,
  isLegacyBypassToken,
  isValidAppRole,
  preValidateSupabaseAccessToken,
} from '../../shared/authSecurity';
import {
  ACCESS_SCOPE_HEADER,
  clearPrivilegedFinancialStorageKeys,
  isPrivateSeilPeriodsPath,
  shouldAllowOfflineCaching,
} from '../../shared/dataPrivacy';
import { clearPkceVerifierStorage } from './googleOAuth';
import {
  createSessionCoordinator,
  shouldAttemptTokenRefresh,
  type ClientLogoutResult,
} from '../../shared/sessionCoordinator';
import { PIN_AUTH_HEADER } from '../../shared/balancePinSecurity';

let sessionCoordinatorRef: ReturnType<typeof createSessionCoordinator> | null = null;

// Short-lived Balance PIN authorization token held STRICTLY in JS memory.
// Never persisted to localStorage, sessionStorage, cookies, or IndexedDB.
let inMemoryPinAuthToken: string | null = null;
let inMemoryPinAuthExpiresAtMs = 0;

let pinTimer: ReturnType<typeof setTimeout> | undefined;
let pinScope = new AbortController();
export const pinSignal = () => pinScope.signal;

export function invalidateFinancialAccess(): void {
  const previous = pinScope;
  pinScope = new AbortController();
  previous.abort();
  clearInMemoryPinAuthToken();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('financial-access-ended'));
}

if (typeof window !== 'undefined') {
  window.addEventListener('auth-token-expired', invalidateFinancialAccess);
  window.addEventListener('pagehide', invalidateFinancialAccess);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) invalidateFinancialAccess();
  });
  window.addEventListener('storage', e => {
    if (e.key === 'wsd-pin-changed') invalidateFinancialAccess();
  });
}

export function clearInMemoryPinAuthToken(): void {
  clearTimeout(pinTimer);
  inMemoryPinAuthToken = null;
  inMemoryPinAuthExpiresAtMs = 0;
}

export function setInMemoryPinAuthToken(
  token: string | null | undefined,
  expiresAtIso?: string | null,
  expiresInSec?: number | null
): void {
  if (!token || typeof token !== 'string' || !token.trim()) {
    clearInMemoryPinAuthToken();
    return;
  }
  inMemoryPinAuthToken = token.trim();
  const parsedMs = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  if (expiresAtIso && (!Number.isFinite(parsedMs) || parsedMs <= Date.now())) return clearInMemoryPinAuthToken();
  if (Number.isFinite(parsedMs)) {
    inMemoryPinAuthExpiresAtMs = parsedMs;
  } else if (typeof expiresInSec === 'number' && Number.isFinite(expiresInSec) && expiresInSec > 0) {
    inMemoryPinAuthExpiresAtMs = Date.now() + expiresInSec * 1000;
  } else {
    return clearInMemoryPinAuthToken();
  }
  const tokenExpiry = decodeJwtPayloadUnverified(localStorage.getItem('access_token') || '')?.exp;
  if (typeof tokenExpiry !== 'number' || tokenExpiry * 1000 <= Date.now()) return clearInMemoryPinAuthToken();
  inMemoryPinAuthExpiresAtMs = Math.min(inMemoryPinAuthExpiresAtMs, tokenExpiry * 1000, Date.now() + 120000);
  clearTimeout(pinTimer);
  pinTimer = setTimeout(invalidateFinancialAccess, inMemoryPinAuthExpiresAtMs - Date.now());
}

export function getInMemoryPinAuthToken(): string | null {
  if (!inMemoryPinAuthToken) return null;
  if (Date.now() >= inMemoryPinAuthExpiresAtMs) {
    clearInMemoryPinAuthToken();
    return null;
  }
  return inMemoryPinAuthToken;
}

const AUTH_CACHE_PURGE_TIMEOUT_MS = 1500;

async function purgeAuthCachesBounded(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      purgeAuthCaches().catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, AUTH_CACHE_PURGE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Clears ONLY authentication tokens, in-memory PIN authorization, and cached authorization state
 * (`access_token`, `refresh_token`, `cached_user_profile`, and auth IndexedDB entries),
 * preserving unrelated offline caches and pending non-payment sync outbox items.
 */
export async function clearClientAuthSession(
  options: { dispatchEvent?: boolean } = {}
): Promise<void> {
  invalidateFinancialAccess();
  sessionCoordinatorRef?.notifySessionCleared();
  if (typeof localStorage !== 'undefined') {
    clearAuthStorageKeys(localStorage);
    clearPrivilegedFinancialStorageKeys(localStorage);
  }
  clearPkceVerifierStorage();
  await purgeAuthCachesBounded();
  if (options.dispatchEvent && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('auth-token-expired'));
  }
}

export function notifyClientSessionEstablished(): void {
  invalidateFinancialAccess();
  sessionCoordinatorRef?.notifySessionEstablished();
}

export function handleCrossTabAuthStorageEvent(event: {
  key: string | null;
  oldValue: string | null;
  newValue: string | null;
}): 'logout' | 'account_changed' | 'token_refreshed' | 'none' {
  if (!sessionCoordinatorRef) return 'none';
  const result = sessionCoordinatorRef.handleCrossTabStorageEvent(event);
  if (result === 'logout' || result === 'account_changed') {
    invalidateFinancialAccess();
  }
  return result;
}

export function isStoredAccessTokenLocallyUsable(token: string | null | undefined): boolean {
  if (!token) return false;
  const expectedRef =
    FRONTEND_API_ISOLATION.supabaseProjectRef || FRONTEND_API_ISOLATION.expectedProjectRef;
  return preValidateSupabaseAccessToken(token, expectedRef).ok;
}

export const API_BASE_URL = getFrontendApiBaseUrl();

const sessionCoordinator = createSessionCoordinator({
  getStorage: () => (typeof localStorage !== 'undefined' ? localStorage : null),
  fetchFn: (input, init) => fetch(input, init),
  getApiBaseUrl: () => API_BASE_URL,
  isOnline: () => isBrowserOnline(),
  onClearLocalSensitiveState: (opts) => clearClientAuthSession(opts),
});
sessionCoordinatorRef = sessionCoordinator;

export interface ApiFetchOptions extends RequestInit {
  skipOfflineQueue?: boolean;
  timeoutMs?: number;
  retries?: number;
}

export interface GetMeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  retries?: number;
  throwOnError?: boolean;
}

function createTypedError(
  message: string,
  extra: Record<string, unknown>
): Error & Record<string, any> {
  const err = new Error(message) as Error & Record<string, any>;
  Object.assign(err, extra);
  return err;
}

function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(createTypedError('Request aborted', { name: 'AbortError' }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createTypedError('Request aborted', { name: 'AbortError' }));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function apiFetch(path: string, options: ApiFetchOptions = {}, retries = 1): Promise<any> {
  assertFrontendApiAllowed();
  const scope = offlineScope();
  const requestEpoch = sessionCoordinator.getEpoch();
  const effectiveRetries = options.retries ?? retries;
  const externalSignal = options.signal ?? null;
  if (externalSignal?.aborted) {
    throw createTypedError('Request cancelled', {
      name: 'AbortError',
      code: 'REQUEST_CANCELLED',
      isAborted: true,
    });
  }

  let token = localStorage.getItem('access_token');
  if (token && isLegacyBypassToken(token)) {
    await clearClientAuthSession({ dispatchEvent: true });
    token = null;
  }
  const rawMethod = (options.method || 'GET').toUpperCase();
  const isGetOrHead = rawMethod === 'GET' || rawMethod === 'HEAD';
  const method = rawMethod as OutboxMethod;
  const isPaymentPath = isPaymentApiPath(path);
  const isAuthPath = isAuthApiPath(path);
  const normalizedPathLower = path.trim().toLowerCase().split('?')[0];
  const isSensitiveBalancePath =
    normalizedPathLower === '/api/financial-balance' ||
    normalizedPathLower.startsWith('/api/financial-balance/');
  const isPinProtectedFinancialPath =
    isSensitiveBalancePath ||
    normalizedPathLower === '/api/financial-summary' ||
    isPrivateSeilPeriodsPath(path);
  const gallery = normalizedPathLower.startsWith('/api/gallery/');
  const isNoStorePath = gallery || normalizedPathLower.startsWith('/api/backup/') || isAuthPath || isPinProtectedFinancialPath;
  const isDonationConfigGet = isGetOrHead && (path === '/api/donations/config' || path.startsWith('/api/donations/config?'));

  // 0. Fail-closed frontend DEV Payment Kill Switch:
  //    Never allow real payment requests, config mutations, or cached payment configs in DEV.
  if (isPaymentPath && !FRONTEND_PAYMENT_SAFETY.paymentsEnabled) {
    purgeStalePaymentCaches().catch(() => {});
    if (isDonationConfigGet) {
      return getSanitizedInactivePaymentConfig(DEV_PAYMENTS_DISABLED_CODE);
    }
    const disabledErr = new Error(DEV_PAYMENTS_DISABLED_MESSAGE_KM) as Error & { code?: string };
    disabledErr.code = DEV_PAYMENTS_DISABLED_CODE;
    throw disabledErr;
  }

  const isMutationQueueable = 
    path.startsWith('/api/financial-records') ||
    path.startsWith('/api/seil-periods') ||
    path.startsWith('/api/name-lists') ||
    path.startsWith('/api/events');

  // 1. If browser is offline and this is a read request, serve from local IndexedDB cache immediately
  //    (NEVER serve payment/donation, auth/authorization, or PIN-protected balance endpoints from stale cache)
  if (isGetOrHead && !isPaymentPath && !isNoStorePath && !isBrowserOnline()) {
    const cached = await getCache(path);
    if (cached !== null && cached !== undefined) {
      console.info(`[apiClient Offline] Serving "${path}" from IndexedDB cache.`);
      return cached;
    }
  }

  if (!isGetOrHead && isMutationQueueable && !options.skipOfflineQueue) {
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
    return submitMutation(path, method, body, (url,init) => apiFetch(url,{...init,skipOfflineQueue:true}));
  }

  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;
  const onExternalAbort = () => {
    callerAborted = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      callerAborted = true;
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const isSecurityOrPinPath =
    isAuthPath ||
    isPinProtectedFinancialPath ||
    normalizedPathLower.startsWith('/api/profiles/me/');
  // Fast timeout for public cacheable reads; extended timeout for multi-step auth/PIN/RPC operations
  const defaultOnlineTimeoutMs = isSecurityOrPinPath ? 15000 : 3500;
  const timeoutMs = options.timeoutMs ?? (isBrowserOnline() ? defaultOnlineTimeoutMs : 1000);
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const pinAuthToken = isPinProtectedFinancialPath ? getInMemoryPinAuthToken() : null;

  try {
    const { skipOfflineQueue: _skip, timeoutMs: _t, retries: _r, signal: _s, ...fetchInit } = options;
    const res = await raceWithSignal(
      fetch(`${API_BASE_URL}${path}`, {
        ...fetchInit,
        cache: isNoStorePath ? 'no-store' : options.cache,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': isNoStorePath ? 'no-store' : 'no-cache',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(pinAuthToken ? { [PIN_AUTH_HEADER]: pinAuthToken } : {}),
          ...options.headers,
        },
      }),
      controller.signal
    );
    
    if (!res.ok) {
      const errorData = await raceWithSignal(
        res.json().catch(() => ({})),
        controller.signal
      );
      const errorMsg = errorData.detail || `Request failed with status ${res.status}`;

      if (requestEpoch !== sessionCoordinator.getEpoch() || (!isAuthPath && scope !== offlineScope())) {
        throw createTypedError('Session changed', {code:'SESSION_CHANGED', isHttpResponseError:true});
      }
      if (res.status === 401) {
        const isAuthEndpoint =
          path.startsWith('/api/auth/login') ||
          path.startsWith('/api/auth/refresh') ||
          path.startsWith('/api/auth/signup') ||
          path.startsWith('/api/auth/logout') ||
          path.startsWith('/api/auth/verify-password') ||
          path.startsWith('/api/profiles/me/verify-pin') ||
          path.startsWith('/api/profiles/me/balance-pin') ||
          path.startsWith('/api/profiles/me/reset-balance-pin');

        const allowRefreshRetry =
          !isAuthEndpoint &&
          retries > 0 &&
          isBrowserOnline() &&
          shouldAttemptTokenRefresh(errorData.code);

        if (allowRefreshRetry) {
          clearTimeout(timeoutId);
          const refreshResult = await sessionCoordinator.refreshSessionSingleFlight({
            failedAccessToken: token,
            timeoutMs: Math.min(8000, timeoutMs),
            signal: externalSignal ?? undefined,
          });
          if (refreshResult.code === 'REQUEST_CANCELLED' || externalSignal?.aborted) {
            throw createTypedError('Request cancelled', {
              name: 'AbortError',
              code: 'REQUEST_CANCELLED',
              isAborted: true,
            });
          }
          if (refreshResult.ok) {
            if ((gallery || isMutationQueueable || path.startsWith('/api/backup/')) && scope !== offlineScope()) throw new Error("Session changed");
            return apiFetch(path, { ...options, retries: 0 }, 0);
          }
          if (refreshResult.staleEpoch) {
            // Session was logged out or switched in-flight; never restore or clobber new session.
            const staleErr = new Error(errorMsg) as Error & {
              isHttpResponseError?: boolean;
              status?: number;
              code?: string;
            };
            staleErr.isHttpResponseError = true;
            staleErr.status = 401;
            staleErr.code = refreshResult.code || errorData.code;
            throw staleErr;
          }
          if (
            refreshResult.code === 'AUTH_REFRESH_TIMEOUT' ||
            refreshResult.code === 'AUTH_SERVICE_UNAVAILABLE'
          ) {
            throw createTypedError(
              refreshResult.code === 'AUTH_REFRESH_TIMEOUT'
                ? 'សំណើមានរយៈពេលយូរពេក (Request timed out)'
                : 'សេវាផ្ទៀងផ្ទាត់មិនអាចប្រើប្រាស់បានជាបណ្ដោះអាសន្ន។',
              {
                isHttpResponseError: true,
                status: 503,
                code: refreshResult.code,
                isTimeout: refreshResult.code === 'AUTH_REFRESH_TIMEOUT',
              }
            );
          }
        }

        // Clear expired/revoked/invalid credentials and cached authorization state on 401
        if (!isAuthEndpoint && isBrowserOnline()) {
          await clearClientAuthSession({ dispatchEvent: true });
        }

        console.warn(`[API 401] ${method} ${normalizedPathLower}`);
        const authErr = new Error(errorMsg) as Error & {
          isHttpResponseError?: boolean;
          status?: number;
          code?: string;
          remainingAttempts?: number;
          retryAfterSeconds?: number;
          lockedUntil?: string | null;
          legacyPinReplacementRequired?: boolean;
        };
        authErr.isHttpResponseError = true;
        authErr.status = 401;
        authErr.code = errorData.code;
        if (typeof errorData.remaining_attempts === 'number') {
          authErr.remainingAttempts = errorData.remaining_attempts;
        }
        if (typeof errorData.retry_after_seconds === 'number') {
          authErr.retryAfterSeconds = errorData.retry_after_seconds;
        }
        if (errorData.locked_until !== undefined) {
          authErr.lockedUntil = errorData.locked_until;
        }
        if (errorData.legacy_pin_replacement_required !== undefined) {
          authErr.legacyPinReplacementRequired = Boolean(errorData.legacy_pin_replacement_required);
        }
        throw authErr;
      }

      if (
        res.status === 403 &&
        (errorData.code === 'PROFILE_NOT_FOUND' ||
          errorData.code === 'INVALID_PROFILE_ROLE' ||
          errorData.code === 'ADMIN_OAUTH_FORBIDDEN' ||
          errorData.code === 'ADMIN_AUTH_METHOD_FORBIDDEN' ||
          errorData.code === 'ACCOUNT_SUBSTITUTION_FORBIDDEN')
      ) {
        await clearClientAuthSession({ dispatchEvent: true });
      }

      if (
        (res.status === 403 || res.status === 429) &&
        (errorData.code === 'PIN_AUTH_EXPIRED' ||
          errorData.code === 'PIN_AUTH_REVOKED' ||
          errorData.code === 'PIN_AUTH_INVALID' ||
          errorData.code === 'PIN_AUTH_SESSION_MISMATCH' ||
          errorData.code === 'PIN_AUTH_USER_MISMATCH' ||
          errorData.code === 'PIN_NOT_CONFIGURED' ||
          errorData.code === 'PIN_LOCKED_OUT')
      ) {
        clearInMemoryPinAuthToken();
      }

      console.error(`[API ${res.status}] ${method} ${normalizedPathLower}`);
      const httpErr = new Error(errorMsg) as Error & {
        isHttpResponseError?: boolean;
        status?: number;
        code?: string;
        remainingAttempts?: number;
        retryAfterSeconds?: number;
        lockedUntil?: string | null;
        legacyPinReplacementRequired?: boolean;
      };
      httpErr.isHttpResponseError = true;
      httpErr.status = res.status;
      httpErr.code = errorData.code;
      if (typeof errorData.remaining_attempts === 'number') {
        httpErr.remainingAttempts = errorData.remaining_attempts;
      }
      if (typeof errorData.retry_after_seconds === 'number') {
        httpErr.retryAfterSeconds = errorData.retry_after_seconds;
      }
      if (errorData.locked_until !== undefined) {
        httpErr.lockedUntil = errorData.locked_until;
      }
      if (errorData.legacy_pin_replacement_required !== undefined) {
        httpErr.legacyPinReplacementRequired = Boolean(errorData.legacy_pin_replacement_required);
      }
      throw httpErr;
    }

    if (isMutationQueueable && !isGetOrHead && (res.status === 202 || res.redirected)) {
      throw createTypedError('Unconfirmed mutation', {status:409, isHttpResponseError:true});
    }
    if (gallery && normalizedPathLower.startsWith('/api/gallery/media/')) {
      const image = await raceWithSignal(res.blob(),controller.signal);
      if (image.type !== 'image/webp' || scope !== offlineScope() || requestEpoch !== sessionCoordinator.getEpoch()) {
        throw new Error('Gallery response unavailable');
      }
      return image;
    }
    const text = await raceWithSignal(res.text(), controller.signal);
    if (!isAuthPath && (scope !== offlineScope() || requestEpoch !== sessionCoordinator.getEpoch())) {
      throw createTypedError('Session changed', {code:'SESSION_CHANGED', isHttpResponseError:true});
    }
    let result = text ? JSON.parse(text) : null;

    if (isDonationConfigGet) {
      result = sanitizeDonationConfigForSafety(result, FRONTEND_PAYMENT_SAFETY);
    }

    // Cache ONLY non-sensitive public GET responses (NEVER cache payment, auth, or privileged financial responses)
    if (isGetOrHead && !isPaymentPath && !isNoStorePath && result !== null && result !== undefined) {
      const canCache = shouldAllowOfflineCaching({
        path,
        data: result,
        accessScopeHeader: res.headers.get(ACCESS_SCOPE_HEADER),
        cacheControlHeader: res.headers.get('Cache-Control'),
      });
      if (canCache) {
        setCache(path, result).catch(() => {});
      } else {
        removeCache(path).catch(() => {});
      }
    }

    return result;
  } catch (err: any) {
    if (callerAborted || externalSignal?.aborted || err?.code === 'REQUEST_CANCELLED') {
      throw createTypedError('Request cancelled', {
        name: 'AbortError',
        code: 'REQUEST_CANCELLED',
        isAborted: true,
      });
    }

    // If donation config fetch fails, ALWAYS fail closed to sanitized inactive config (never stale cache)
    if (isDonationConfigGet) {
      return getSanitizedInactivePaymentConfig(
        FRONTEND_PAYMENT_SAFETY.paymentsEnabled ? null : DEV_PAYMENTS_DISABLED_CODE
      );
    }

    if (!isAuthPath && (scope !== offlineScope() || requestEpoch !== sessionCoordinator.getEpoch())) {
      throw createTypedError('Session changed', {code:'SESSION_CHANGED', isHttpResponseError:true});
    }
    // Never mask explicit server HTTP responses (e.g., 401/403/503 DB outage) as live data from stale cache.
    // Only fall back to non-sensitive offline cache on actual browser offline / transport network failures.
    if (isGetOrHead && !isPaymentPath && !isNoStorePath && !err?.isHttpResponseError) {
      const cached = await getCache(path);
      if (cached !== null && cached !== undefined) {
        console.warn(`[apiClient] Network error for "${path}". Instant fallback to cached data.`);
        return cached;
      }
    }

    const isRetryableTransientError =
      (!isSecurityOrPinPath && err.name === 'AbortError') ||
      (!timedOut && (err.message?.includes('fetch') || err.message?.includes('network')));

    if (effectiveRetries > 0 && isGetOrHead && isBrowserOnline() && isRetryableTransientError) {
      clearTimeout(timeoutId);
      await new Promise((r) => setTimeout(r, 400));
      if (externalSignal?.aborted) {
        throw createTypedError('Request cancelled', {
          name: 'AbortError',
          code: 'REQUEST_CANCELLED',
          isAborted: true,
        });
      }
      return apiFetch(path, { ...options, retries: effectiveRetries - 1 }, effectiveRetries - 1);
    }
    if (timedOut || err.name === 'AbortError') {
      console.warn(`[API Timeout] ${options.method || 'GET'} ${path}`);
      throw createTypedError('សំណើមានរយៈពេលយូរពេក (Request timed out)', {
        name: 'AbortError',
        code: 'REQUEST_TIMEOUT',
        isTimeout: true,
      });
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const api = {
  gallery: (path:string, options:RequestInit={}) => {
    if (!/^\/api\/gallery\/[a-zA-Z0-9_/?=-]+$/.test(path)) throw new Error('Invalid gallery path');
    return apiFetch(path, { ...options, timeoutMs:30000, retries:0, skipOfflineQueue:true });
  },
  get: <T = any>(path: string, signal?: AbortSignal): Promise<T> => apiFetch(path, { method: 'GET', signal }),
  post: <T = any>(path: string, body?: any): Promise<T> => apiFetch(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  draftInvitationLetter: (payload: Record<string, any>) =>
    apiFetch('/api/ai/draft-invitation', {
      method: 'POST',
      body: JSON.stringify(payload),
      timeoutMs: 30000,
      retries: 0,
      skipOfflineQueue: true,
    }),

  login: async (email: string, password: string) => {
    const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    notifyClientSessionEstablished();
    if (res?.user && isValidAppRole(res.user.role)) {
      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(res.user));
      } catch {}
    }
    return res;
  },
  logout: async (): Promise<ClientLogoutResult> => {
    invalidateFinancialAccess();
    return await sessionCoordinator.performLogout();
  },
  signup: (email: string, password: string, full_name: string, latin_name?: string) => apiFetch('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password, full_name, latin_name }) }),
  verifyOtp: async (email: string, otp: string) => {
    const res = await apiFetch('/api/auth/verify-otp', { method: 'POST', body: JSON.stringify({ email, otp }) });
    notifyClientSessionEstablished();
    return res;
  },
  verifyPassword: (password: string) => apiFetch('/api/auth/verify-password', { method: 'POST', body: JSON.stringify({ password }) }),
  refresh: (refresh_token: string) => apiFetch('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refresh_token }) }),
  getOAuthConfig: () => apiFetch('/api/auth/oauth-config', { skipOfflineQueue: true }),
  getMe: async (options?: GetMeOptions) => {
    const throwOnError = Boolean(options?.throwOnError);
    const token = localStorage.getItem('access_token');
    if (!token) {
      await clearClientAuthSession({ dispatchEvent: false });
      if (throwOnError) {
        throw createTypedError('Missing authorization token', {
          status: 401,
          code: 'AUTH_TOKEN_MISSING',
        });
      }
      return null;
    }

    // Immediately reject legacy bypass, malformed, or foreign-project tokens
    const expectedRef =
      FRONTEND_API_ISOLATION.supabaseProjectRef || FRONTEND_API_ISOLATION.expectedProjectRef;
    const preCheck = preValidateSupabaseAccessToken(token, expectedRef);
    if (isAuthFailure(preCheck)) {
      const refreshToken = localStorage.getItem('refresh_token');
      // Only allow refresh if the token merely expired and a non-legacy refresh token exists online
      if (
        preCheck.code !== 'AUTH_TOKEN_EXPIRED' ||
        !refreshToken ||
        isLegacyBypassToken(refreshToken) ||
        !isBrowserOnline()
      ) {
        await clearClientAuthSession({ dispatchEvent: true });
        if (throwOnError) {
          throw createTypedError(preCheck.detail, {
            status: preCheck.status,
            code: preCheck.code,
          });
        }
        return null;
      }
    }

    // Never grant cached admin/user profile while offline if the access token is not valid & unexpired
    if (!isBrowserOnline()) {
      if (!preCheck.ok) {
        await clearClientAuthSession({ dispatchEvent: true });
      }
      if (throwOnError) {
        throw createTypedError('Browser is offline', { code: 'OFFLINE' });
      }
      return null;
    }

    const startEpoch = sessionCoordinator.getEpoch();
    try {
      const profile = await apiFetch(
        '/api/auth/me',
        {
          skipOfflineQueue: true,
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
          retries: options?.retries ?? 0,
        },
        1
      );
      // Do not resurrect cached profile if user logged out or switched accounts while /me was in-flight
      if (sessionCoordinator.getEpoch() !== startEpoch || !localStorage.getItem('access_token') || (profile?.id && profile.id !== accountId())) {
        if (throwOnError) {
          throw createTypedError('Session changed in flight', {
            status: 401,
            code: 'SESSION_CHANGED',
          });
        }
        return null;
      }
      if (!profile || !isValidAppRole(profile.role)) {
        await clearClientAuthSession({ dispatchEvent: true });
        if (throwOnError) {
          throw createTypedError('Invalid user profile response', {
            status: 403,
            code: 'INVALID_PROFILE_ROLE',
          });
        }
        return null;
      }
      try {
        localStorage.setItem('cached_user_profile', JSON.stringify(profile));
      } catch {}
      return profile;
    } catch (err) {
      if (throwOnError) {
        throw err;
      }
      // Fail closed: never resurrect stale/expired cached admin privileges on /api/auth/me failure
      return null;
    }
  },

  getNotifications: () => apiFetch('/api/notifications'),
  clearNotifications: () => apiFetch('/api/notifications', { method: 'DELETE' }),

  getSeilPeriods: () => apiFetch('/api/seil-periods'),
  getSeilPeriodsWithBalances: () =>
    apiFetch('/api/seil-periods?scope=private', {
      signal: pinSignal(),
      method: 'GET',
      skipOfflineQueue: true,
      cache: 'no-store',
    }),
  createSeilPeriod: (data: any) => apiFetch('/api/seil-periods', { method: 'POST', body: JSON.stringify(data) }),
  getFinancialRecords: (seil_id: string) => apiFetch(`/api/financial-records?seil_id=${seil_id}`),
  createFinancialRecord: (data: any) => apiFetch('/api/financial-records', { method: 'POST', body: JSON.stringify(data) }),
  deleteFinancialRecord: (id: string) => apiFetch(`/api/financial-records/${id}`, { method: 'DELETE' }),
  updateFinancialRecord: (id: string, data: any) => apiFetch(`/api/financial-records/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateSeilPeriod: (id: string, data: any) => apiFetch(`/api/seil-periods/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSeilPeriod: (id: string) => apiFetch(`/api/seil-periods/${id}`, { method: 'DELETE' }),

  get100kDonors: () => apiFetch('/api/name-lists/donors-100k'),
  getTopBenefactors: () => apiFetch('/api/name-lists/top-benefactors'),
  getNameListCategories: () => apiFetch('/api/name-lists/categories'),
  createNameListCategory: (data: any) => apiFetch('/api/name-lists/categories', { method: 'POST', body: JSON.stringify(data) }),
  deleteNameListCategory: (id: string) => apiFetch(`/api/name-lists/categories/${id}`, { method: 'DELETE' }),
  updateNameListCategory: (id: string, data: any) => apiFetch(`/api/name-lists/categories/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  getNameListRecords: (category_id: string) => apiFetch(`/api/name-lists/records?category_id=${category_id}`),
  createNameListRecord: (data: any) => apiFetch('/api/name-lists/records', { method: 'POST', body: JSON.stringify(data) }),
  deleteNameListRecord: (id: string) => apiFetch(`/api/name-lists/records/${id}`, { method: 'DELETE' }),
  updateNameListRecord: (id: string, data: any) => apiFetch(`/api/name-lists/records/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  getUsers: () => apiFetch('/api/profiles'),
  updateUserRole: (id: string, role: string) =>
    apiFetch(`/api/profiles/${id}/role`, {
      method: 'PUT',
      body: JSON.stringify({ role }),
      skipOfflineQueue: true,
    }),
  resetUserPassword: (
    id: string,
    payload: {
      admin_current_password: string;
      new_password: string;
      confirm_password: string;
      ownership_verification_token?: string;
      ownership_verification_method?: string;
    }
  ) =>
    apiFetch(`/api/profiles/${id}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      skipOfflineQueue: true,
    }),
  updateProfile: (data: any) => apiFetch('/api/profiles/me', { method: 'PUT', body: JSON.stringify(data), skipOfflineQueue: true }),
  changePassword: (payload: {
    current_password: string;
    new_password: string;
    confirm_password: string;
    nonce?: string;
  }) =>
    apiFetch('/api/profiles/me/password', {
      method: 'PUT',
      body: JSON.stringify(payload),
      skipOfflineQueue: true,
    }),
  requestPasswordReauthentication: () =>
    apiFetch('/api/profiles/me/password/reauthenticate', {
      method: 'POST',
      body: JSON.stringify({}),
      skipOfflineQueue: true,
    }),

  getFinancialBalance: () =>
    apiFetch('/api/financial-balance', {
      signal: pinSignal(),
      method: 'GET',
      skipOfflineQueue: true,
      cache: 'no-store',
    }),

  verifyBalancePin: async (pin: string, authorize = true) => {
    const signal = pinSignal();
    const res = await apiFetch('/api/profiles/me/verify-pin', {
      signal,
      method: 'POST',
      body: JSON.stringify({ pin }),
      skipOfflineQueue: true,
      cache: 'no-store',
    });
    signal.throwIfAborted();
    if (res?.valid !== true || !res.pin_auth_token) throw new Error('Invalid PIN verification');
    if (authorize) {
      setInMemoryPinAuthToken(res.pin_auth_token, res.expires_at, res.expires_in);
      if (!getInMemoryPinAuthToken()) throw new Error('Invalid authorization expiry');
    }
    return res;
  },
  updateBalancePin: async (
    new_pin: string,
    auth?: string | { current_pin?: string; current_password?: string }
  ) => {
    const payload =
      typeof auth === 'string'
        ? { new_pin, current_pin: auth }
        : { new_pin, ...(auth || {}) };
    const res = await apiFetch('/api/profiles/me/balance-pin', {
      method: 'PUT',
      signal: pinSignal(),
      body: JSON.stringify(payload),
      skipOfflineQueue: true,
      cache: 'no-store',
    });
    clearInMemoryPinAuthToken();
    try { localStorage.setItem('wsd-pin-changed', crypto.randomUUID()); } catch {}
    return res;
  },
  resetBalancePin: async (new_pin: string, password: string) => {
    const res = await apiFetch('/api/profiles/me/reset-balance-pin', {
      method: 'PUT',
      signal: pinSignal(),
      body: JSON.stringify({ new_pin, password }),
      skipOfflineQueue: true,
      cache: 'no-store',
    });
    clearInMemoryPinAuthToken();
    try { localStorage.setItem('wsd-pin-changed', crypto.randomUUID()); } catch {}
    return res;
  },

  uploadAvatar: async (file: File) => {
    assertFrontendApiAllowed();
    const formData = new FormData();
    formData.append('file', file);
    const token = localStorage.getItem('access_token');
    const res = await fetch(`${API_BASE_URL}/api/upload/avatar`, {
      method: 'POST',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: formData
    });
    if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || 'Upload failed');
    }
    return res.json();
  },

  getEvents: () => apiFetch('/api/events'),
  createEvent: (data: any) => apiFetch('/api/events', { method: 'POST', body: JSON.stringify(data) }),
  updateEvent: (id: string, data: any) => apiFetch(`/api/events/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteEvent: (id: string) => apiFetch(`/api/events/${id}`, { method: 'DELETE' }),

  getDonationConfig: () => apiFetch('/api/donations/config', { skipOfflineQueue: true }),
  updateDonationConfig: (data: any) =>
    apiFetch('/api/donations/config', { method: 'PUT', body: JSON.stringify(data), skipOfflineQueue: true }),
  getDonations: (scope?: 'mine' | 'all') =>
    apiFetch(scope ? `/api/donations?scope=${scope}` : '/api/donations', { skipOfflineQueue: true }),
  createDonation: (data: any) =>
    apiFetch('/api/donations', { method: 'POST', body: JSON.stringify(data), skipOfflineQueue: true, timeoutMs: 12000 }),
  updateDonationStatus: (id: string, data: { status: 'approved' | 'rejected'; admin_note?: string }) =>
    apiFetch(`/api/donations/${id}/status`, { method: 'PUT', body: JSON.stringify(data), skipOfflineQueue: true }),
  deleteDonation: (id: string) =>
    apiFetch(`/api/donations/${id}`, { method: 'DELETE', skipOfflineQueue: true }),

  getStructurePortraits: () =>
    apiFetch('/api/structure/portraits', { skipOfflineQueue: true }),
  uploadStructurePortrait: (
    memberKey: string,
    data: { member_name?: string; role_title?: string; image_data: string }
  ) =>
    apiFetch(`/api/structure/portraits/${encodeURIComponent(memberKey)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
      skipOfflineQueue: true,
      timeoutMs: 15000,
    }),
  deleteStructurePortrait: (memberKey: string) =>
    apiFetch(`/api/structure/portraits/${encodeURIComponent(memberKey)}`, {
      method: 'DELETE',
      skipOfflineQueue: true,
    }),

  getPushConfig: () => apiFetch('/api/push/config', { skipOfflineQueue: true }),
  subscribePush: (payload: any) =>
    apiFetch('/api/push/subscribe', { method: 'POST', body: JSON.stringify(payload), skipOfflineQueue: true }),
  unsubscribePush: (endpoint: string) =>
    apiFetch('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }), skipOfflineQueue: true }),
  sendTestPush: (payload: any) =>
    apiFetch('/api/push/test', { method: 'POST', body: JSON.stringify(payload), skipOfflineQueue: true }),
  triggerPushReminders: () =>
    apiFetch('/api/push/send-reminders', { method: 'POST', skipOfflineQueue: true }),

  atomic: (payload: unknown, owner:string) => {

    return exclusive(owner,async()=>{
      if(!isBrowserOnline() || await getPendingOutboxCount() || owner!==offlineScope())
        throw new Error('សូមភ្ជាប់អ៊ីនធឺណិត និងផ្ទៀងផ្ទាត់ជួររង់ចាំមុននាំចូល');
      return apiFetch('/api/backup/atomic', {
        method:'POST',body:JSON.stringify(payload),skipOfflineQueue:true,timeoutMs:45000
      });
    });
  },

  importExcelBatch: (payload: any) => {
    const owner=offlineScope();
    return exclusive(owner,async()=>{
      if(!isBrowserOnline() || await getPendingOutboxCount() || owner!==offlineScope())
        throw new Error('សូមភ្ជាប់អ៊ីនធឺណិត និងផ្ទៀងផ្ទាត់ជួររង់ចាំមុននាំចូល');
      return apiFetch('/api/backup/import-excel', {
        method:'POST',body:JSON.stringify(payload),skipOfflineQueue:true,timeoutMs:45000
      });
    });
  },

  resetFinancialData: (payload: {
    scope: 'all' | 'name_lists' | 'financial_records';
    confirmText: string;
    confirmUnderstood: true;
  }) =>
    apiFetch('/api/backup/reset-all', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipOfflineQueue: true,
      timeoutMs: 45000,
    }),

  // Outbox & Offline Sync Helpers
  getOutboxItems,
  getPendingOutboxCount,
  prewarmOfflineDatabase,
  rawFetch: (path: string, options: RequestInit = {}) => apiFetch(path, { ...options, skipOfflineQueue: true })
};

