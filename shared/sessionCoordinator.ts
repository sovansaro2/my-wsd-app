import {
  clearAuthStorageKeys,
  decodeJwtPayloadUnverified,
  isLegacyBypassToken,
  isValidAppRole,
  type AppRole,
} from './authSecurity';

export const AUTH_LOGOUT_SIGNAL_KEY = 'wsd_auth_logout_signal';

/**
 * 401 error codes that MUST NOT trigger a token refresh retry because the session
 * is permanently revoked, predates a security cutoff, or is structurally invalid.
 */
export const NON_REFRESHABLE_AUTH_ERROR_CODES = new Set<string>([
  'AUTH_SESSION_REVOKED',
  'SESSION_CUTOFF_EXCEEDED',
  'ADMIN_FRESH_AUTH_REQUIRED',
  'ACCOUNT_SUBSTITUTION_FORBIDDEN',
  'AUTH_SESSION_INVALID',
  'AUTH_BYPASS_TOKEN_REJECTED',
  'AUTH_FOREIGN_PROJECT_TOKEN',
]);

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ClientRefreshResult {
  ok: boolean;
  accessToken?: string;
  reusedFromOtherTab?: boolean;
  staleEpoch?: boolean;
  code?: string;
  status?: number;
}

export interface ClientLogoutResult {
  localCleared: true;
  serverRevoked: boolean;
  supabaseSignOutConfirmed: boolean;
  status?: number;
  code?: string;
}

export interface SessionCoordinatorDeps {
  getStorage: () => StorageLike | null;
  fetchFn: (input: string, init?: RequestInit) => Promise<Response>;
  getApiBaseUrl: () => string;
  isOnline: () => boolean;
  onClearLocalSensitiveState: (options: { dispatchEvent: boolean }) => Promise<void>;
  refreshTimeoutMs?: number;
  logoutTimeoutMs?: number;
}

const DEFAULT_REFRESH_TIMEOUT_MS = 8000;
const DEFAULT_LOGOUT_TIMEOUT_MS = 6000;

function racePromiseWithTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort errors in non-standard runtimes
      }
      resolve({ timedOut: true });
    }, Math.max(100, timeoutMs));

    Promise.resolve()
      .then(() => work(controller.signal))
      .then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({ timedOut: false, value });
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (controller.signal.aborted) {
            resolve({ timedOut: true });
            return;
          }
          reject(err);
        }
      );
  });
}

function awaitWithOptionalSignal(
  promise: Promise<ClientRefreshResult>,
  signal?: AbortSignal
): Promise<ClientRefreshResult> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.resolve({ ok: false, code: 'REQUEST_CANCELLED' });
  }
  return new Promise<ClientRefreshResult>((resolve) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, code: 'REQUEST_CANCELLED' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve({ ok: false, code: 'AUTH_SERVICE_UNAVAILABLE' });
      }
    );
  });
}

function extractSubjectFromToken(token: string | null | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const claims = decodeJwtPayloadUnverified(token);
  if (typeof claims?.sub === 'string' && claims.sub.trim()) {
    return claims.sub.trim();
  }
  return null;
}

function extractCachedProfileUserId(storage: StorageLike | null): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem('cached_user_profile');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.id === 'string' && parsed.id.trim()) {
      return parsed.id.trim();
    }
  } catch {
    // Ignore malformed cached JSON
  }
  return null;
}

export function shouldAttemptTokenRefresh(errorCode: string | null | undefined): boolean {
  if (!errorCode) return true;
  return !NON_REFRESHABLE_AUTH_ERROR_CODES.has(errorCode);
}

/**
 * Pure, deterministic client session coordinator:
 * - Single-flight refresh deduplication (prevents parallel refresh-token rotation collisions)
 * - Bounded refresh & logout timeouts (prevents hanging refresh/logout promises from deadlocking callers)
 * - Epoch-based logout/switch cancellation (prevents stale refresh responses from resurrecting logged-out sessions)
 * - Cross-account substitution validation on refresh responses
 * - Authenticated server-side logout with honest `serverRevoked` reporting and guaranteed local cleanup
 * - Cross-tab logout & account-change detection
 */
export function createSessionCoordinator(deps: SessionCoordinatorDeps) {
  let sessionEpoch = 0;
  let inFlightRefresh: {
    epoch: number;
    promise: Promise<ClientRefreshResult>;
  } | null = null;

  const bumpEpoch = (): number => {
    sessionEpoch += 1;
    inFlightRefresh = null;
    return sessionEpoch;
  };

  const getEpoch = (): number => sessionEpoch;

  const notifySessionEstablished = (): number => bumpEpoch();

  const notifySessionCleared = (): number => bumpEpoch();

  const refreshSessionSingleFlight = async (options?: {
    failedAccessToken?: string | null;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<ClientRefreshResult> => {
    if (options?.signal?.aborted) {
      return { ok: false, code: 'REQUEST_CANCELLED' };
    }

    const storage = deps.getStorage();
    if (!storage || !deps.isOnline()) {
      return { ok: false, code: 'AUTH_OFFLINE_OR_NO_STORAGE' };
    }

    // Cross-tab rotation check: if another tab already refreshed access_token since this request failed,
    // reuse that rotated access token without re-sending an already-rotated refresh token.
    const currentAccessToken = storage.getItem('access_token');
    if (
      options?.failedAccessToken &&
      currentAccessToken &&
      currentAccessToken !== options.failedAccessToken &&
      !isLegacyBypassToken(currentAccessToken)
    ) {
      const failedSub = extractSubjectFromToken(options.failedAccessToken);
      const currentSub = extractSubjectFromToken(currentAccessToken);
      if (currentSub && (!failedSub || failedSub === currentSub)) {
        return {
          ok: true,
          accessToken: currentAccessToken,
          reusedFromOtherTab: true,
        };
      }
    }

    // Single-flight deduplication: coalesce concurrent refresh requests within the same session epoch.
    if (inFlightRefresh && inFlightRefresh.epoch === sessionEpoch) {
      return awaitWithOptionalSignal(inFlightRefresh.promise, options?.signal);
    }

    const startEpoch = sessionEpoch;
    const refreshToken = storage.getItem('refresh_token');
    if (!refreshToken || isLegacyBypassToken(refreshToken)) {
      return { ok: false, code: 'AUTH_TOKEN_MISSING' };
    }

    const expectedUserId =
      extractSubjectFromToken(options?.failedAccessToken || currentAccessToken) ||
      extractCachedProfileUserId(storage);

    const effectiveTimeoutMs =
      typeof options?.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : typeof deps.refreshTimeoutMs === 'number' && deps.refreshTimeoutMs > 0
          ? deps.refreshTimeoutMs
          : DEFAULT_REFRESH_TIMEOUT_MS;

    const refreshPromise = (async (): Promise<ClientRefreshResult> => {
      try {
        const timed = await racePromiseWithTimeout(async (signal) => {
          const res = await deps.fetchFn(`${deps.getApiBaseUrl()}/api/auth/refresh`, {
            method: 'POST',
            cache: 'no-store',
            signal,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            },
            body: JSON.stringify({
              refresh_token: refreshToken,
              ...(expectedUserId ? { expected_user_id: expectedUserId } : {}),
            }),
          });
          const data = await res.json().catch(() => ({}));
          return { res, data };
        }, effectiveTimeoutMs);

        if (timed.timedOut || !('value' in timed)) {
          return { ok: false, code: 'AUTH_REFRESH_TIMEOUT' };
        }

        const { res, data } = timed.value;

        // If logout or account switch occurred while refresh was in-flight, NEVER restore session state.
        if (sessionEpoch !== startEpoch) {
          return { ok: false, staleEpoch: true, code: 'SESSION_EPOCH_CHANGED' };
        }

        // Cross-tab logout guard: if another tab cleared refresh_token while request was in-flight, abort.
        const latestStorage = deps.getStorage();
        if (!latestStorage || !latestStorage.getItem('refresh_token')) {
          return { ok: false, staleEpoch: true, code: 'SESSION_CLEARED_IN_FLIGHT' };
        }

        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            code: typeof data?.code === 'string' ? data.code : 'AUTH_TOKEN_INVALID',
          };
        }

        const newAccessToken =
          typeof data?.access_token === 'string' ? data.access_token.trim() : '';
        const newRefreshToken =
          typeof data?.refresh_token === 'string' ? data.refresh_token.trim() : '';

        if (!newAccessToken || isLegacyBypassToken(newAccessToken)) {
          return { ok: false, code: 'AUTH_TOKEN_INVALID' };
        }

        const refreshedSub = extractSubjectFromToken(newAccessToken);
        if (!refreshedSub) {
          return { ok: false, code: 'AUTH_TOKEN_INVALID' };
        }

        // Prevent cross-account session substitution on client side as well.
        if (
          (expectedUserId && refreshedSub !== expectedUserId) ||
          (data?.user?.id && String(data.user.id) !== refreshedSub)
        ) {
          bumpEpoch();
          await deps.onClearLocalSensitiveState({ dispatchEvent: true });
          return { ok: false, status: 403, code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN' };
        }

        // Re-check epoch immediately before persisting tokens.
        if (sessionEpoch !== startEpoch) {
          return { ok: false, staleEpoch: true, code: 'SESSION_EPOCH_CHANGED' };
        }

        latestStorage.setItem('access_token', newAccessToken);
        if (newRefreshToken && !isLegacyBypassToken(newRefreshToken)) {
          latestStorage.setItem('refresh_token', newRefreshToken);
        }
        if (data?.user && isValidAppRole(data.user.role as AppRole)) {
          try {
            latestStorage.setItem('cached_user_profile', JSON.stringify(data.user));
          } catch {
            // Non-fatal storage quota error
          }
        }

        return { ok: true, accessToken: newAccessToken };
      } catch {
        return { ok: false, code: 'AUTH_SERVICE_UNAVAILABLE' };
      } finally {
        if (inFlightRefresh && inFlightRefresh.epoch === startEpoch) {
          inFlightRefresh = null;
        }
      }
    })();

    inFlightRefresh = { epoch: startEpoch, promise: refreshPromise };
    return awaitWithOptionalSignal(refreshPromise, options?.signal);
  };

  const performLogout = async (): Promise<ClientLogoutResult> => {
    const storage = deps.getStorage();
    const token = storage ? storage.getItem('access_token') : null;

    // Immediately invalidate any in-flight refresh BEFORE awaiting the network call,
    // so a slow refresh response completing during logout can NEVER restore tokens.
    bumpEpoch();

    let serverRevoked = false;
    let supabaseSignOutConfirmed = false;
    let status: number | undefined;
    let code: string | undefined;

    const effectiveLogoutTimeoutMs =
      typeof deps.logoutTimeoutMs === 'number' && deps.logoutTimeoutMs > 0
        ? deps.logoutTimeoutMs
        : DEFAULT_LOGOUT_TIMEOUT_MS;

    try {
      if (deps.isOnline() && token && !isLegacyBypassToken(token)) {
        const timed = await racePromiseWithTimeout(async (signal) => {
          const res = await deps.fetchFn(`${deps.getApiBaseUrl()}/api/auth/logout`, {
            method: 'POST',
            cache: 'no-store',
            signal,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
              Authorization: `Bearer ${token}`,
            },
          });
          const data = await res.json().catch(() => ({}));
          return { res, data };
        }, effectiveLogoutTimeoutMs);

        if (timed.timedOut || !('value' in timed)) {
          serverRevoked = false;
          code = 'AUTH_LOGOUT_TIMEOUT';
        } else {
          const { res, data } = timed.value;
          status = res.status;
          if (typeof data?.code === 'string') {
            code = data.code;
          }
          // Honest reporting: only report `serverRevoked: true` when server explicitly confirms DB revocation.
          if (res.ok && data?.success === true && data?.server_revoked === true) {
            serverRevoked = true;
            supabaseSignOutConfirmed = data?.supabase_signout_confirmed === true;
          }
        }
      } else if (!deps.isOnline()) {
        code = 'OFFLINE_LOCAL_LOGOUT_ONLY';
      } else {
        code = 'AUTH_TOKEN_MISSING';
      }
    } catch {
      serverRevoked = false;
      code = 'AUTH_LOGOUT_NETWORK_ERROR';
    } finally {
      // Bump epoch again & unconditionally clear all local sensitive session state.
      bumpEpoch();
      const currentStorage = deps.getStorage();
      if (currentStorage) {
        clearAuthStorageKeys(currentStorage);
        try {
          // Broadcast non-secret logout signal to sibling tabs
          currentStorage.setItem(AUTH_LOGOUT_SIGNAL_KEY, String(Date.now()));
        } catch {
          // Ignore storage write failures
        }
      }
      await deps.onClearLocalSensitiveState({ dispatchEvent: false });
    }

    return {
      localCleared: true,
      serverRevoked,
      supabaseSignOutConfirmed,
      status,
      code,
    };
  };

  const handleCrossTabStorageEvent = (event: {
    key: string | null;
    oldValue: string | null;
    newValue: string | null;
  }): 'logout' | 'account_changed' | 'token_refreshed' | 'none' => {
    if (event.key === null || event.key === AUTH_LOGOUT_SIGNAL_KEY) {
      bumpEpoch();
      return 'logout';
    }
    if (event.key === 'access_token') {
      if (!event.newValue) {
        bumpEpoch();
        return 'logout';
      }
      const oldSub = extractSubjectFromToken(event.oldValue);
      const newSub = extractSubjectFromToken(event.newValue);
      const oldSession = event.oldValue && decodeJwtPayloadUnverified(event.oldValue)?.session_id;
      const newSession = decodeJwtPayloadUnverified(event.newValue)?.session_id;
      if (!oldSub || !newSub || oldSub !== newSub || !newSession || oldSession !== newSession) {
        bumpEpoch();
        return 'account_changed';
      }
      return 'token_refreshed';
    }
    if (event.key === 'refresh_token' && !event.newValue) {
      bumpEpoch();
      return 'logout';
    }
    return 'none';
  };

  return {
    getEpoch,
    notifySessionEstablished,
    notifySessionCleared,
    refreshSessionSingleFlight,
    performLogout,
    handleCrossTabStorageEvent,
  };
}
