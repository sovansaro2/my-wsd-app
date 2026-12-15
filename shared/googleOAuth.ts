/**
 * Shared Isomorphic Google OAuth (Supabase PKCE) Safety & Validation Module
 * -------------------------------------------------------------------------
 * Used identically by Express (server/*), Cloudflare Worker (worker/*),
 * and Frontend Web/PWA OAuth flows (src/*).
 *
 * Security invariants:
 * - Feature flag `GOOGLE_OAUTH_ENABLED` / `VITE_GOOGLE_OAUTH_ENABLED` defaults to FALSE (fail-closed).
 * - Authorization Code Flow with PKCE only; implicit `#access_token=` fragments are rejected.
 * - Strict callback path `/auth/callback` only; untrusted `next`/`redirect` query params are ignored.
 * - Strict origin allowlist per environment; Production domains are blocked in DEV and unknown origins rejected.
 * - Top-level browser context required (embedded iframes & Capacitor native platforms blocked for Web OAuth).
 * - Never logs authorization codes, tokens, or sensitive Google profile fields.
 * - Never overwrites existing user-edited profile fields or `public.profiles.role`.
 */

import {
  BLOCKED_PRODUCTION_PROJECT_REF,
  DEV_SUPABASE_PROJECT_REF,
  cleanEnvValue,
  decodeJwtClaims,
  extractSupabaseProjectRef,
  isModernPublishableKey,
  isModernSecretKey,
  isPlaceholderValue,
  normalizeSupabaseUrl,
  type AppEnvironment,
} from './supabaseIsolation';
import type { ProfileRowLike } from './authSecurity';

export const GOOGLE_OAUTH_CALLBACK_PATH = '/auth/callback' as const;
export const GOOGLE_OAUTH_PKCE_STORAGE_KEY = 'wsd_oauth_pkce_v1' as const;
export const GOOGLE_OAUTH_PROCESSED_CODE_PREFIX = 'wsd_oauth_code_used_v1:' as const;

export type GoogleOAuthCallbackPhase =
  | 'initializing'
  | 'exchanging_code'
  | 'verifying_backend'
  | 'loading_profile'
  | 'success'
  | 'error';

export type GoogleOAuthErrorCode =
  | 'GOOGLE_OAUTH_DISABLED'
  | 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED'
  | 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED'
  | 'GOOGLE_OAUTH_ENV_INVALID'
  | 'GOOGLE_OAUTH_ORIGIN_BLOCKED'
  | 'GOOGLE_OAUTH_MISSING_CODE'
  | 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED'
  | 'GOOGLE_OAUTH_CANCELLED'
  | 'GOOGLE_OAUTH_STATE_EXPIRED'
  | 'GOOGLE_OAUTH_PROVIDER_ERROR'
  | 'GOOGLE_OAUTH_PKCE_VERIFIER_MISSING'
  | 'GOOGLE_OAUTH_EXCHANGE_FAILED'
  | 'GOOGLE_OAUTH_TIMEOUT'
  | 'GOOGLE_OAUTH_INVALID_SESSION'
  | 'GOOGLE_OAUTH_FOREIGN_PROJECT'
  | 'GOOGLE_OAUTH_PROFILE_MISSING'
  | 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE'
  | 'GOOGLE_OAUTH_ADMIN_FORBIDDEN'
  | 'GOOGLE_OAUTH_IN_PROGRESS';

export interface GoogleOAuthFailure {
  ok: false;
  code: GoogleOAuthErrorCode;
  detail: string;
}

export function isGoogleOAuthFailure(result: { ok: boolean }): result is GoogleOAuthFailure {
  return result.ok === false;
}

/**
 * Explicit Production web hosts that MUST NEVER be used as OAuth callback origins in DEV.
 */
export const PRODUCTION_OAUTH_HOSTS = [
  'watsnaydouch.site',
  'www.watsnaydouch.site',
  'api.watsnaydouch.site',
  'wsd-app.anajak.cloud',
  'sg1.anajak.cloud',
  `${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
] as const;

/**
 * Explicit Production web origins allowed ONLY when running in production mode.
 */
export const ALLOWED_PRODUCTION_OAUTH_ORIGINS = [
  'https://watsnaydouch.site',
  'https://www.watsnaydouch.site',
  'https://wsd-app.anajak.cloud',
  'https://sg1.anajak.cloud',
] as const;

/**
 * Explicit localhost DEV origins allowed for local development.
 */
export const ALLOWED_DEV_LOCAL_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

const AI_STUDIO_DEV_HOST_REGEX = /^ais-(dev|pre)-[a-z0-9-]+(?:\.[a-z0-9-]+)?\.run\.app$/;

/**
 * Fail-closed boolean feature flag parser.
 * Returns `true` ONLY for explicit boolean `true` or exact string `"true"` (case-insensitive).
 * Any missing, empty, `"false"`, `"1"`, or unknown value returns `false`.
 */
export function isGoogleOAuthFeatureEnabled(rawValue?: string | boolean | null): boolean {
  if (rawValue === true) return true;
  if (typeof rawValue !== 'string') return false;
  return cleanEnvValue(rawValue).toLowerCase() === 'true';
}

export interface ServerGoogleOAuthConfig {
  google_oauth_enabled: boolean;
  environment: AppEnvironment;
  callback_path: typeof GOOGLE_OAUTH_CALLBACK_PATH;
  native_supported: false;
  blocked_code: GoogleOAuthErrorCode | null;
}

/**
 * Evaluates server-side Google OAuth feature flag + DEV isolation safety.
 * Used identically by Express (`GET /api/auth/oauth-config`, `POST /api/auth/oauth/verify`)
 * and Cloudflare Worker (`worker/routes/auth.ts`).
 */
export function evaluateServerGoogleOAuthConfig(
  rawFlag: string | boolean | undefined,
  context: {
    isolationOk: boolean;
    environment: AppEnvironment;
    supabaseProjectRef: string | null;
  }
): ServerGoogleOAuthConfig {
  const flagEnabled = isGoogleOAuthFeatureEnabled(rawFlag);

  if (!flagEnabled) {
    return {
      google_oauth_enabled: false,
      environment: context.environment,
      callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
      native_supported: false,
      blocked_code: 'GOOGLE_OAUTH_DISABLED',
    };
  }

  if (
    !context.isolationOk ||
    !context.supabaseProjectRef ||
    (context.environment === 'dev' &&
      (context.supabaseProjectRef === BLOCKED_PRODUCTION_PROJECT_REF ||
        context.supabaseProjectRef !== DEV_SUPABASE_PROJECT_REF))
  ) {
    return {
      google_oauth_enabled: false,
      environment: context.environment,
      callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
      native_supported: false,
      blocked_code: 'GOOGLE_OAUTH_ENV_INVALID',
    };
  }

  return {
    google_oauth_enabled: true,
    environment: context.environment,
    callback_path: GOOGLE_OAUTH_CALLBACK_PATH,
    native_supported: false,
    blocked_code: null,
  };
}

export function isProductionOAuthHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return PRODUCTION_OAUTH_HOSTS.some(
    (blocked) => lower === blocked || lower.endsWith(`.${blocked}`)
  );
}

export function isAllowedDevPreviewOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return false;
    const host = parsed.hostname.toLowerCase();
    if (isProductionOAuthHost(host)) return false;
    return AI_STUDIO_DEV_HOST_REGEX.test(host);
  } catch {
    return false;
  }
}

export interface ValidateOAuthOriginParams {
  origin: string | null | undefined;
  environment: AppEnvironment;
  extraAllowedDevOrigins?: readonly string[];
}

export interface ValidateOAuthOriginSuccess {
  ok: true;
  origin: string;
  redirectTo: string;
}

/**
 * Validates the current browser origin against an explicit per-environment allowlist
 * and returns the fixed `/auth/callback` redirect URI (zero open redirect parameters).
 */
export function validateOAuthCallbackOrigin(
  params: ValidateOAuthOriginParams
): ValidateOAuthOriginSuccess | GoogleOAuthFailure {
  const rawOrigin = cleanEnvValue(params.origin);
  if (!rawOrigin) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
      detail: 'Missing browser origin for OAuth callback.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
      detail: 'Malformed browser origin for OAuth callback.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
      detail: 'Unsupported OAuth callback scheme.',
    };
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
      detail: 'OAuth callback origin must not contain credentials, paths, or query parameters.',
    };
  }

  const normalizedOrigin = parsed.origin.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  if (params.environment === 'dev') {
    if (isProductionOAuthHost(hostname)) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
        detail: 'Production callback origins are strictly blocked in DEV.',
      };
    }

    const isAllowedLocal = (ALLOWED_DEV_LOCAL_ORIGINS as readonly string[]).includes(normalizedOrigin);
    const isAllowedPreview = isAllowedDevPreviewOrigin(normalizedOrigin);
    const isAllowedExtra = Array.isArray(params.extraAllowedDevOrigins)
      ? params.extraAllowedDevOrigins.some((candidate) => {
          try {
            const c = new URL(candidate);
            return (
              c.protocol === 'https:' &&
              !isProductionOAuthHost(c.hostname.toLowerCase()) &&
              c.origin.toLowerCase() === normalizedOrigin
            );
          } catch {
            return false;
          }
        })
      : false;

    if (!isAllowedLocal && !isAllowedPreview && !isAllowedExtra) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
        detail: 'Current origin is not in the allowed DEV OAuth redirect allowlist.',
      };
    }

    return {
      ok: true,
      origin: parsed.origin,
      redirectTo: `${parsed.origin}${GOOGLE_OAUTH_CALLBACK_PATH}`,
    };
  }

  // Production environment: allow ONLY explicit HTTPS Production origins
  if (
    parsed.protocol !== 'https:' ||
    !(ALLOWED_PRODUCTION_OAUTH_ORIGINS as readonly string[]).includes(normalizedOrigin)
  ) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ORIGIN_BLOCKED',
      detail: 'Current origin is not in the allowed Production OAuth redirect allowlist.',
    };
  }

  return {
    ok: true,
    origin: parsed.origin,
    redirectTo: `${parsed.origin}${GOOGLE_OAUTH_CALLBACK_PATH}`,
  };
}

export interface EvaluateGoogleOAuthAvailabilityParams {
  frontendEnabled: boolean;
  backendEnabled: boolean;
  isolationOk: boolean;
  environment: AppEnvironment;
  expectedProjectRef: string | null;
  supabaseUrl: string | null | undefined;
  publishableKey: string | null | undefined;
  isNative: boolean;
  isEmbeddedIframe: boolean;
  origin: string | null | undefined;
  extraAllowedDevOrigins?: readonly string[];
}

export interface GoogleOAuthAvailabilitySuccess {
  ok: true;
  environment: AppEnvironment;
  supabaseUrl: string;
  supabaseProjectRef: string;
  publishableKey: string;
  origin: string;
  redirectTo: string;
}

/**
 * Fail-closed gate checked BEFORE creating an OAuth client, initiating sign-in,
 * or exchanging a PKCE authorization code on `/auth/callback`.
 */
export function evaluateGoogleOAuthAvailability(
  params: EvaluateGoogleOAuthAvailabilityParams
): GoogleOAuthAvailabilitySuccess | GoogleOAuthFailure {
  if (!params.frontendEnabled || !params.backendEnabled) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_DISABLED',
      detail: 'Google OAuth is disabled by feature flag.',
    };
  }

  if (params.isNative) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED',
      detail: 'Native Capacitor Google OAuth is disabled in this web/PWA phase.',
    };
  }

  if (params.isEmbeddedIframe) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED',
      detail: 'Google Sign-In requires a top-level browser window and cannot run inside an iframe.',
    };
  }

  if (!params.isolationOk) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ENV_INVALID',
      detail: 'Environment isolation guard blocked Google OAuth.',
    };
  }

  const normalizedUrl = normalizeSupabaseUrl(params.supabaseUrl);
  const projectRef =
    normalizedUrl && !isPlaceholderValue(normalizedUrl)
      ? extractSupabaseProjectRef(normalizedUrl)
      : null;

  if (!normalizedUrl || !projectRef) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ENV_INVALID',
      detail: 'Valid Supabase project URL is required for Google OAuth.',
    };
  }

  if (params.environment === 'dev') {
    if (projectRef === BLOCKED_PRODUCTION_PROJECT_REF || projectRef !== DEV_SUPABASE_PROJECT_REF) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_ENV_INVALID',
        detail: 'DEV Google OAuth may only target the isolated DEV Supabase project.',
      };
    }
  }

  if (params.expectedProjectRef && projectRef !== params.expectedProjectRef.trim().toLowerCase()) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ENV_INVALID',
      detail: 'Supabase URL does not match expected project ref.',
    };
  }

  const cleanKey = cleanEnvValue(params.publishableKey);
  if (!cleanKey || isPlaceholderValue(cleanKey) || isModernSecretKey(cleanKey)) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_ENV_INVALID',
      detail: 'Valid non-secret Supabase publishable key is required for Google OAuth.',
    };
  }

  const isValidModernKey = isModernPublishableKey(cleanKey);
  if (!isValidModernKey) {
    const claims = decodeJwtClaims(cleanKey);
    if (!claims || claims.role !== 'anon') {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_ENV_INVALID',
        detail: 'Invalid client Supabase key for Google OAuth.',
      };
    }
    if (
      (params.environment === 'dev' && claims.ref === BLOCKED_PRODUCTION_PROJECT_REF) ||
      (claims.ref && claims.ref.toLowerCase() !== projectRef)
    ) {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_ENV_INVALID',
        detail: 'Client Supabase key belongs to a different project.',
      };
    }
  }

  const originCheck = validateOAuthCallbackOrigin({
    origin: params.origin,
    environment: params.environment,
    extraAllowedDevOrigins: params.extraAllowedDevOrigins,
  });

  if (isGoogleOAuthFailure(originCheck)) {
    return originCheck;
  }

  return {
    ok: true,
    environment: params.environment,
    supabaseUrl: normalizedUrl,
    supabaseProjectRef: projectRef,
    publishableKey: cleanKey,
    origin: originCheck.origin,
    redirectTo: originCheck.redirectTo,
  };
}

export interface ParsedOAuthCallbackSuccess {
  ok: true;
  code: string;
  flowId?: string;
}

export function isOAuthCallbackPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === GOOGLE_OAUTH_CALLBACK_PATH;
}

const implicitFields = ['access_token', 'refresh_token', 'token_hash', 'provider_token', 'provider_refresh_token'];
function hasImplicitCredentials(...parts: URLSearchParams[]) {
  return parts.some(part => implicitFields.some(key => part.has(key)) || part.get('type') === 'magiclink');
}

export const OAUTH_FALLBACK_ERROR_URL_PARAMS = [
  ...implicitFields,
  'error',
  'error_code',
  'error_description',
  'error_uri',
  'state',
  'sb_flow_id',
  'code',
] as const;

const STATE_EXPIRED_ERROR_CODES = new Set([
  'bad_oauth_state',
  'flow_state_expired',
  'flow_state_not_found',
  'oauth_state_expired',
  'invalid_state',
]);

const RECOGNIZED_OAUTH_ERROR_CODES = new Set([
  'access_denied',
  'bad_oauth_state',
  'flow_state_expired',
  'flow_state_not_found',
  'oauth_state_expired',
  'invalid_state',
  'bad_oauth_callback',
  'unexpected_failure',
  'oauth_provider_not_supported',
  'provider_disabled',
  'identity_already_exists',
  'signup_disabled',
  'validation_failed',
]);

const RECOGNIZED_OAUTH_ERRORS = new Set([
  'access_denied',
  'server_error',
  'temporarily_unavailable',
  'unauthorized_client',
  'unsupported_response_type',
  'invalid_scope',
]);

export function isRootOAuthFallbackPathname(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const trimmed = pathname.trim();
  return trimmed === '' || trimmed === '/';
}

/**
 * Safely classifies recognized Supabase / OAuth 2.0 error parameters into a typed
 * `GoogleOAuthErrorCode`. Returns `null` for unrecognized or unrelated query values
 * and never reflects untrusted `error_description` strings to the UI.
 */
export function classifyOAuthErrorParams(
  rawError: string | null | undefined,
  rawErrorCode: string | null | undefined,
  rawErrorDescription?: string | null | undefined
): GoogleOAuthErrorCode | null {
  const error = (rawError || '').trim().toLowerCase();
  const errorCode = (rawErrorCode || '').trim().toLowerCase();
  const desc = (rawErrorDescription || '').trim().toLowerCase();

  if (!error && !errorCode) {
    return null;
  }

  if (error === 'access_denied' || errorCode === 'access_denied') {
    return 'GOOGLE_OAUTH_CANCELLED';
  }

  if (
    STATE_EXPIRED_ERROR_CODES.has(errorCode) ||
    STATE_EXPIRED_ERROR_CODES.has(error) ||
    (error === 'invalid_request' &&
      (desc.includes('oauth state') ||
        desc.includes('flow state') ||
        desc.includes('state has expired') ||
        desc.includes('invalid state')))
  ) {
    return 'GOOGLE_OAUTH_STATE_EXPIRED';
  }

  if (RECOGNIZED_OAUTH_ERROR_CODES.has(errorCode) || RECOGNIZED_OAUTH_ERRORS.has(error)) {
    return 'GOOGLE_OAUTH_PROVIDER_ERROR';
  }

  if (
    error === 'invalid_request' &&
    (desc.includes('oauth') || desc.includes('pkce') || desc.includes('code verifier') || desc.includes('callback'))
  ) {
    return 'GOOGLE_OAUTH_PROVIDER_ERROR';
  }

  return null;
}

export type RootOAuthFallbackParseResult =
  | { detected: false }
  | {
      detected: true;
      code: GoogleOAuthErrorCode;
      cleanedUrl: string;
    };

function stripOAuthFallbackParamsFromQuery(rawParams: string): string {
  const params = new URLSearchParams(rawParams);
  if (hasImplicitCredentials(params)) for (const key of ['type','expires_in','expires_at','token_type']) params.delete(key);
  for (const key of OAUTH_FALLBACK_ERROR_URL_PARAMS) {
    params.delete(key);
  }
  return params.toString();
}

/**
 * Pure parser for recognized Supabase OAuth fallback errors arriving at the root route `/`
 * (for example `/?error=invalid_request&error_code=bad_oauth_state&error_description=...`).
 *
 * - Activates ONLY on the root pathname `/`.
 * - Recognizes only allowlisted OAuth errors (`bad_oauth_state`, `access_denied`, etc.).
 * - Computes `cleanedUrl` with handled OAuth error params removed while preserving
 *   all unrelated query parameters and unrelated hash fragments.
 */
export function parseRootOAuthFallbackError(
  pathname: string | null | undefined,
  search: string | null | undefined,
  hash: string | null | undefined = ''
): RootOAuthFallbackParseResult {
  if (!isRootOAuthFallbackPathname(pathname)) {
    return { detected: false };
  }

  const cleanSearch = (search || '').replace(/^\?/, '');
  const cleanHash = (hash || '').replace(/^#/, '');
  if (!cleanSearch && !cleanHash) {
    return { detected: false };
  }

  const searchParams = new URLSearchParams(cleanSearch);
  const hashLooksLikeQuery = cleanHash.includes('=');
  const hashParams = hashLooksLikeQuery ? new URLSearchParams(cleanHash) : new URLSearchParams();

  const error = searchParams.get('error') || hashParams.get('error') || '';
  const errorCode = searchParams.get('error_code') || hashParams.get('error_code') || '';
  const errorDescription =
    searchParams.get('error_description') || hashParams.get('error_description') || '';

  const classified = hasImplicitCredentials(searchParams, hashParams)
    ? 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED'
    : classifyOAuthErrorParams(error, errorCode, errorDescription);
  if (!classified) {
    return { detected: false };
  }

  const remainingSearch = cleanSearch ? stripOAuthFallbackParamsFromQuery(cleanSearch) : '';
  const remainingHash = hashLooksLikeQuery
    ? stripOAuthFallbackParamsFromQuery(cleanHash)
    : cleanHash;

  const basePath = '/';
  const searchPart = remainingSearch ? `?${remainingSearch}` : '';
  const hashPart = remainingHash ? `#${remainingHash}` : '';

  return {
    detected: true,
    code: classified,
    cleanedUrl: `${basePath}${searchPart}${hashPart}`,
  };
}

/**
 * Parses `/auth/callback` search & hash parameters for PKCE Authorization Code Flow.
 * - Rejects provider errors, expired OAuth state (`bad_oauth_state`), and user cancellation (`access_denied`).
 * - Rejects implicit-flow `#access_token=` fragments.
 * - Rejects missing or empty `code` parameters.
 * - Captures optional `@supabase/auth-js` v2.112+ `sb_flow_id` so the URL can be safely scrubbed.
 * - Ignores any untrusted redirect/next parameters to prevent open redirects.
 */
export function parseOAuthCallbackParams(
  search: string | null | undefined,
  hash: string | null | undefined = ''
): ParsedOAuthCallbackSuccess | GoogleOAuthFailure {
  const searchParams = new URLSearchParams(search || '');
  const hashClean = (hash || '').replace(/^#/, '');
  const hashParams = new URLSearchParams(hashClean);

  const error = (searchParams.get('error') || hashParams.get('error') || '').trim().toLowerCase();
  const errorCode = (
    searchParams.get('error_code') ||
    hashParams.get('error_code') ||
    ''
  )
    .trim()
    .toLowerCase();
  const errorDescription =
    searchParams.get('error_description') || hashParams.get('error_description') || '';

  if (error || errorCode) {
    const classified = classifyOAuthErrorParams(error, errorCode, errorDescription);
    if (classified === 'GOOGLE_OAUTH_CANCELLED') {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_CANCELLED',
        detail: 'Google sign-in was cancelled by the user.',
      };
    }
    if (classified === 'GOOGLE_OAUTH_STATE_EXPIRED') {
      return {
        ok: false,
        code: 'GOOGLE_OAUTH_STATE_EXPIRED',
        detail: 'OAuth sign-in state has expired.',
      };
    }
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_PROVIDER_ERROR',
      detail: 'Google OAuth provider returned an authentication error.',
    };
  }

  if (hasImplicitCredentials(searchParams, hashParams)) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED',
      detail: 'Implicit OAuth token fragments are not accepted; PKCE authorization code is required.',
    };
  }
  const code = (searchParams.get('code') || '').trim();
  if (!code) {
    return {
      ok: false,
      code: 'GOOGLE_OAUTH_MISSING_CODE',
      detail: 'Missing OAuth authorization code.',
    };
  }

  const rawFlowId = (searchParams.get('sb_flow_id') || '').trim();

  return {
    ok: true,
    code,
    ...(rawFlowId ? { flowId: rawFlowId } : {}),
  };
}

export interface SafeGoogleProfileBackfill {
  full_name?: string;
  avatar_url?: string;
}

function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1024) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Computes an optional, strictly non-destructive profile backfill from Google OIDC metadata.
 * - ONLY fills `full_name` if `existingProfile.full_name` is currently empty/null.
 * - ONLY fills `avatar_url` if `existingProfile.avatar_url` is currently empty/null AND the URL is valid `https://`.
 * - NEVER overwrites any existing user-edited profile field.
 * - NEVER touches `role`, `id`, `email`, or any privileged column.
 */
export function buildNonDestructiveGoogleProfileBackfill(
  existingProfile: ProfileRowLike | null | undefined,
  userMetadata: Record<string, any> | null | undefined
): SafeGoogleProfileBackfill {
  const patch: SafeGoogleProfileBackfill = {};
  if (!existingProfile || !userMetadata || typeof userMetadata !== 'object') {
    return patch;
  }

  const existingFullName =
    typeof existingProfile.full_name === 'string' ? existingProfile.full_name.trim() : '';
  if (!existingFullName) {
    const rawName =
      (typeof userMetadata.full_name === 'string' && userMetadata.full_name.trim()) ||
      (typeof userMetadata.name === 'string' && userMetadata.name.trim()) ||
      '';
    if (rawName) {
      patch.full_name = rawName.slice(0, 120);
    }
  }

  const existingAvatarUrl =
    typeof existingProfile.avatar_url === 'string' ? existingProfile.avatar_url.trim() : '';
  if (!existingAvatarUrl) {
    const candidateAvatar = userMetadata.avatar_url ?? userMetadata.picture;
    if (isSafeHttpsUrl(candidateAvatar)) {
      patch.avatar_url = candidateAvatar.trim();
    }
  }

  return patch;
}

/**
 * Concise, safe Khmer / English user-facing messages for OAuth states and errors.
 * Never embeds raw OAuth codes, tokens, or internal technical details.
 */
export function getGoogleOAuthErrorMessage(code: GoogleOAuthErrorCode, isKm: boolean): string {
  switch (code) {
    case 'GOOGLE_OAUTH_DISABLED':
      return isKm
        ? 'ការចូលដោយ Google មិនទាន់បើកដំណើរការនៅឡើយទេ។'
        : 'Google sign-in is not enabled yet.';
    case 'GOOGLE_OAUTH_NATIVE_UNSUPPORTED':
      return isKm
        ? 'ការចូលដោយ Google មិនទាន់គាំទ្រលើកម្មវិធីទូរស័ព្ទនៅឡើយទេ។'
        : 'Google sign-in is not available on native apps yet.';
    case 'GOOGLE_OAUTH_IFRAME_UNSUPPORTED':
      return isKm
        ? 'សូមបើកកម្មវិធីក្នុងផ្ទាំងកម្មវិធីរុករកពេញលេញ ដើម្បីចូលដោយ Google។'
        : 'Open the app in a full browser tab to sign in with Google.';
    case 'GOOGLE_OAUTH_ENV_INVALID':
    case 'GOOGLE_OAUTH_ORIGIN_BLOCKED':
      return isKm
        ? 'បរិស្ថាននេះមិនត្រូវបានអនុញ្ញាតឱ្យចូលដោយ Google ទេ។'
        : 'Google sign-in is blocked for this environment or origin.';
    case 'GOOGLE_OAUTH_CANCELLED':
      return isKm ? 'អ្នកបានបោះបង់ការចូលដោយ Google។' : 'Google sign-in was cancelled.';
    case 'GOOGLE_OAUTH_STATE_EXPIRED':
      return isKm
        ? 'ការចូលគណនីបានផុតកំណត់។ សូមសាកល្បងម្ដងទៀត។'
        : 'Your sign-in session has expired. Please try again.';
    case 'GOOGLE_OAUTH_PKCE_VERIFIER_MISSING':
      return isKm
        ? 'ការចូលគណនីមិនបានជោគជ័យ។ សូមសាកល្បងម្ដងទៀត។'
        : 'Sign-in verification expired. Please try again.';
    case 'GOOGLE_OAUTH_TIMEOUT':
      return isKm
        ? 'ការផ្ទៀងផ្ទាត់អស់ពេលកំណត់។ សូមសាកល្បងម្ដងទៀត។'
        : 'Sign-in timed out. Please try again.';
    case 'GOOGLE_OAUTH_IMPLICIT_FLOW_BLOCKED':
      return isKm ? 'តំណនេះមិនអាចប្រើដើម្បីចូលគណនីបានទេ។ សូមចូលដោយប្រើពាក្យសម្ងាត់។'
        : 'This link cannot sign you in. Please use your password.';
    case 'GOOGLE_OAUTH_MISSING_CODE':
    case 'GOOGLE_OAUTH_PROVIDER_ERROR':
    case 'GOOGLE_OAUTH_EXCHANGE_FAILED':
      return isKm
        ? 'ការចូលគណនីមិនបានជោគជ័យ។ សូមសាកល្បងម្ដងទៀត។'
        : 'Could not complete Google sign-in. Please try again.';
    case 'GOOGLE_OAUTH_INVALID_SESSION':
    case 'GOOGLE_OAUTH_FOREIGN_PROJECT':
      return isKm
        ? 'សម័យចូលប្រើប្រាស់មិនត្រឹមត្រូវ។ សូមសាកល្បងម្ដងទៀត។'
        : 'Invalid sign-in session. Please try again.';
    case 'GOOGLE_OAUTH_PROFILE_MISSING':
      return isKm
        ? 'រកមិនឃើញព័ត៌មានគណនីរបស់អ្នកទេ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។'
        : 'Your account profile was not found. Please contact the admin.';
    case 'GOOGLE_OAUTH_BACKEND_UNAVAILABLE':
      return isKm
        ? 'សេវាផ្ទៀងផ្ទាត់កំពុងរអាក់រអួល។ សូមសាកល្បងម្ដងទៀត។'
        : 'Authentication service is temporarily unavailable. Please try again.';
    case 'GOOGLE_OAUTH_ADMIN_FORBIDDEN':
      return isKm
        ? 'គណនីអ្នកគ្រប់គ្រងមិនត្រូវបានអនុញ្ញាតឱ្យចូលដោយ Google ទេ។ សូមចូលដោយអ៊ីមែល និងពាក្យសម្ងាត់។'
        : 'Administrator accounts cannot sign in with Google. Please use email and password.';
    case 'GOOGLE_OAUTH_IN_PROGRESS':
      return isKm ? 'កំពុងផ្ទៀងផ្ទាត់គណនី...' : 'Verifying account...';
  }
}
