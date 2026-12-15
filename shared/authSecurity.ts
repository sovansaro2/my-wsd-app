import { decodeBase64UrlToUtf8 } from './supabaseIsolation';

/**
 * Shared Fail-Closed Authentication & Authorization Security Module
 * -----------------------------------------------------------------
 * Used identically by Express (server/*), Cloudflare Worker (worker/*),
 * and Frontend session-hygiene guards (src/*).
 *
 * Security invariants:
 * - Zero authentication bypass tokens, passwordless admin fallbacks, or email-based role shortcuts.
 * - JWT structural/project/expiry pre-checks NEVER grant access on their own; server-side
 *   Supabase Auth verification (`getUser(token)`) is always mandatory.
 * - `public.profiles.role` validated against `ALLOWED_APP_ROLES` is the sole authoritative
 *   application role. `user_metadata.role`, email addresses, and client payloads are NEVER trusted.
 * - Infrastructure/network/database failures fail closed with HTTP 503.
 * - Missing/invalid/foreign/expired/revoked credentials fail closed with HTTP 401.
 * - Insufficient privileges, missing profile, invalid role, or forbidden role mutation fail closed with HTTP 403.
 */

export const ALLOWED_APP_ROLES = ['user', 'admin'] as const;
export type AppRole = (typeof ALLOWED_APP_ROLES)[number];

export type AuthErrorCode =
  | 'AUTH_TOKEN_MISSING'
  | 'AUTH_TOKEN_MALFORMED'
  | 'AUTH_BYPASS_TOKEN_REJECTED'
  | 'AUTH_FOREIGN_PROJECT_TOKEN'
  | 'AUTH_TOKEN_EXPIRED'
  | 'AUTH_TOKEN_INVALID'
  | 'AUTH_SESSION_MISMATCH'
  | 'AUTH_SERVICE_UNAVAILABLE'
  | 'PROFILE_LOOKUP_FAILED'
  | 'PROFILE_NOT_FOUND'
  | 'INVALID_PROFILE_ROLE'
  | 'FORBIDDEN_ADMIN_REQUIRED'
  | 'ADMIN_OAUTH_FORBIDDEN'
  | 'ADMIN_AUTH_METHOD_FORBIDDEN'
  | 'ROLE_MODIFICATION_FORBIDDEN'
  | 'EMAIL_MODIFICATION_FORBIDDEN'
  | 'PASSWORD_MODIFICATION_FORBIDDEN'
  | 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY'
  | 'PASSWORD_IDENTITY_REQUIRED'
  | 'CURRENT_PASSWORD_REQUIRED'
  | 'CURRENT_PASSWORD_INVALID'
  | 'PASSWORD_TOO_SHORT'
  | 'PASSWORD_CONFIRMATION_MISMATCH'
  | 'PASSWORD_SAME_AS_CURRENT'
  | 'PASSWORD_REAUTHENTICATION_REQUIRED'
  | 'PASSWORD_REAUTHENTICATION_INVALID'
  | 'PASSWORD_CHANGE_FAILED'
  | 'ACCOUNT_SUBSTITUTION_FORBIDDEN'
  | 'ADMIN_PROMOTION_OAUTH_ONLY_FORBIDDEN'
  | 'ADMIN_PROMOTION_PASSWORD_REQUIRED'
  | 'ADMIN_PROMOTION_EMAIL_UNVERIFIED'
  | 'ADMIN_PROMOTION_INELIGIBLE'
  | 'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED'
  | 'TARGET_USER_NOT_FOUND'
  | 'ADMIN_REAUTH_REQUIRED'
  | 'ADMIN_REAUTH_INVALID'
  | 'ADMIN_SELF_RESET_FORBIDDEN'
  | 'ADMIN_TO_ADMIN_RESET_FORBIDDEN'
  | 'ADMIN_RESET_OAUTH_ONLY_FORBIDDEN'
  | 'ADMIN_RESET_PASSWORD_IDENTITY_REQUIRED'
  | 'ADMIN_RESET_EMAIL_UNVERIFIED'
  | 'ADMIN_RESET_TARGET_INELIGIBLE'
  | 'RECOVERY_OWNERSHIP_UNVERIFIED'
  | 'ADMIN_RESET_RATE_LIMITED'
  | 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED'
  | 'SESSION_REAUTH_REQUIRED'
  | 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN'
  | 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE'
  | 'AUTH_SESSION_REVOKED'
  | 'AUTH_SESSION_INVALID'
  | 'AUTH_SECURITY_STATE_UNAVAILABLE'
  | 'AUTH_LOGOUT_REVOCATION_FAILED'
  | 'SESSION_CUTOFF_EXCEEDED'
  | 'ADMIN_FRESH_AUTH_REQUIRED';

export interface VerifiedAuthUser {
  id: string;
  email: string;
  role: AppRole;
  session_id: string;
  auth_methods: string[];
  admin_session_verified: boolean;
  auth_providers: string[];
  has_password_identity: boolean;
  is_google_only: boolean;
  is_legacy_synthetic_email: boolean;
  has_balance_pin: boolean;
  pin_version: number;
  pin_auth_generation: number;
  pin_locked_until: string | null;
  legacy_pin_replacement_required: boolean;
  full_name?: string | null;
  latin_name?: string | null;
  avatar_url?: string | null;
  user_metadata?: Record<string, any>;
}

export interface ProfileRowLike {
  id?: string | null;
  email?: string | null;
  role?: unknown;
  full_name?: string | null;
  family_name?: string | null;
  given_name?: string | null;
  latin_name?: string | null;
  gender?: string | null;
  date_of_birth?: string | null;
  address?: string | null;
  phone_number?: string | null;
  avatar_url?: string | null;
  user_code?: string | null;
  created_at?: string | null;
  [key: string]: any;
}

export interface SupabaseUserIdentityLike {
  provider?: string | null;
  identity_id?: string | null;
  id?: string | null;
  user_id?: string | null;
}

export interface SupabaseAuthUserLike {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  is_anonymous?: boolean | null;
  app_metadata?: {
    provider?: string | null;
    providers?: unknown;
    [key: string]: unknown;
  } | null;
  identities?: SupabaseUserIdentityLike[] | null;
  user_metadata?: Record<string, any> | null;
}

export interface AuthVerificationFailure {
  ok: false;
  status: 401 | 403 | 503;
  code: AuthErrorCode;
  detail: string;
}

export interface AuthVerificationSuccess {
  ok: true;
  user: VerifiedAuthUser;
  profile: ProfileRowLike;
}

export type AuthVerificationResult = AuthVerificationSuccess | AuthVerificationFailure;

export function isAuthFailure(result: { ok: boolean }): result is AuthVerificationFailure {
  return result.ok === false;
}

export interface SupabaseAmrEntry {
  method: string;
  timestamp: number;
}

export interface DecodedJwtClaims {
  sub?: string;
  iss?: string;
  ref?: string;
  aud?: string | string[];
  role?: string;
  exp?: number;
  iat?: number;
  aal?: string;
  session_id?: string;
  amr?: unknown;
  is_anonymous?: unknown;
  app_metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

const LEGACY_BYPASS_PREFIXES = ['fallback_admin_', 'emergency_admin_', 'offline_admin_'];

/**
 * Approved primary authentication method for administrator sessions.
 * Supabase Auth emits `{ method: 'password', timestamp: <unix seconds> }` in JWT `amr`.
 */
export const APPROVED_ADMIN_PRIMARY_AMR = 'password' as const;

/**
 * Approved secondary MFA methods that MAY accompany `'password'` in an administrator JWT `amr`
 * (e.g. if TOTP/WebAuthn AAL2 MFA is enrolled in the future). NEVER sufficient without `'password'`.
 */
export const APPROVED_ADMIN_SECONDARY_MFA_AMRS = new Set<string>([
  'totp',
  'mfa/totp',
  'mfa/webauthn',
]);

const KNOWN_OAUTH_IDENTITY_PROVIDERS = new Set<string>([
  'google',
  'github',
  'apple',
  'facebook',
  'azure',
  'bitbucket',
  'discord',
  'figma',
  'gitlab',
  'kakao',
  'keycloak',
  'linkedin',
  'linkedin_oidc',
  'notion',
  'slack',
  'slack_oidc',
  'spotify',
  'twitch',
  'twitter',
  'workos',
  'zoom',
  'oauth',
]);

/**
 * Storage keys tied strictly to authentication & authorization state.
 * Clearing these on logout / session invalidation never touches offline caches
 * of public monastery records or pending non-payment sync outbox items.
 */
export const AUTH_SESSION_STORAGE_KEYS = [
  'access_token',
  'refresh_token',
  'cached_user_profile',
] as const;

export const SELF_PROFILE_EDITABLE_FIELDS = [
  'full_name',
  'family_name',
  'given_name',
  'latin_name',
  'gender',
  'date_of_birth',
  'address',
  'phone_number',
  'avatar_url',
  'user_code',
] as const;

export const MIN_SELF_PASSWORD_LENGTH = 8;

const FORBIDDEN_SELF_PROFILE_FIELDS = new Set([
  'role',
  'id',
  'is_admin',
  'isAdmin',
  'permissions',
  'app_metadata',
  'user_metadata',
  'email_confirm',
  'email_confirmed_at',
  'created_at',
]);

const FORBIDDEN_EMAIL_SELF_PROFILE_FIELDS = new Set(['email', 'new_email']);
const FORBIDDEN_PASSWORD_SELF_PROFILE_FIELDS = new Set([
  'password',
  'new_password',
  'current_password',
  'confirm_password',
]);
const FORBIDDEN_PASSWORD_CHANGE_SUBSTITUTION_FIELDS = new Set([
  'email',
  'new_email',
  'id',
  'user_id',
  'target_user_id',
  'access_token',
  'refresh_token',
  'role',
  'is_admin',
]);

export const LEGACY_SYNTHETIC_EMAIL_DOMAIN = 'wsd.local' as const;

const NON_ROUTABLE_SYNTHETIC_TLDS = new Set([
  'local',
  'localhost',
  'localdomain',
  'invalid',
  'internal',
  'arpa',
]);

/**
 * Detects WSD legacy username-derived synthetic emails (`<hex>@wsd.local`) and
 * non-routable local/reserved domains (`*.local`, `*.localhost`, `*.localdomain`,
 * `*.invalid`, `*.internal`, `*.arpa`) that can NEVER receive real email verification.
 *
 * Existing legacy accounts remain login-compatible (preserving immutable user IDs,
 * profiles, roles, and records), while new registrations, admin promotions, and
 * recovery workflows reject synthetic emails as unverified non-routable identities.
 */
export function isSyntheticLegacyEmail(email: string | null | undefined): boolean {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.lastIndexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return false;
  const domain = trimmed.slice(atIndex + 1).replace(/\.+$/, '');
  if (!domain) return false;
  if (domain === LEGACY_SYNTHETIC_EMAIL_DOMAIN || domain.endsWith(`.${LEGACY_SYNTHETIC_EMAIL_DOMAIN}`)) {
    return true;
  }
  if (NON_ROUTABLE_SYNTHETIC_TLDS.has(domain)) {
    return true;
  }
  const lastDot = domain.lastIndexOf('.');
  if (lastDot > 0) {
    const tld = domain.slice(lastDot + 1);
    if (NON_ROUTABLE_SYNTHETIC_TLDS.has(tld)) {
      return true;
    }
  }
  return false;
}

export interface SignupEmailValidationFailure {
  ok: false;
  status: 400;
  code: 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN';
  detail: string;
}

export function isSignupEmailFailure(
  result: { ok: true; normalizedEmail: string } | SignupEmailValidationFailure
): result is SignupEmailValidationFailure {
  return result.ok === false;
}

/**
 * Validates that a signup email is a real, potentially deliverable address and NOT a
 * legacy synthetic `@wsd.local` or non-routable local/reserved domain.
 */
export function validateSignupEmailForRealVerification(
  email: string | null | undefined
): { ok: true; normalizedEmail: string } | SignupEmailValidationFailure {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedEmail || isSyntheticLegacyEmail(normalizedEmail)) {
    return {
      ok: false,
      status: 400,
      code: 'SYNTHETIC_EMAIL_SIGNUP_FORBIDDEN',
      detail: 'សូមប្រើអ៊ីមែលពិតដែលអាចផ្ទៀងផ្ទាត់បាន។',
    };
  }
  return { ok: true, normalizedEmail };
}

/**
 * Returns true if a Supabase Auth signup error indicates an existing account so callers
 * can return a uniform non-enumerating response instead of leaking email registration status.
 */
export function isLikelyDuplicateSignupError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as Record<string, unknown>;
  const code = String(obj.code || '').toLowerCase();
  const message = String(obj.message || '').toLowerCase();
  return (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    message.includes('already registered') ||
    message.includes('already exists') ||
    message.includes('already been registered')
  );
}

/**
 * Uniform, non-enumerating signup response used identically for both newly registered
 * emails requiring confirmation and already-registered obfuscated responses (`identities: []`),
 * intentionally omitting `user.id` so callers cannot distinguish existing accounts.
 */
export function buildNonEnumeratingSignupResponse(params: {
  email: string;
  fullName: string;
  latinName?: string | null;
}): {
  success: true;
  requires_email_verification: true;
  message: string;
  user: {
    email: string;
    full_name: string;
    latin_name: string | null;
    role: 'user';
  };
} {
  return {
    success: true,
    requires_email_verification: true,
    message:
      'ប្រសិនបើអ៊ីមែលនេះអាចចុះឈ្មោះបាន សូមពិនិត្យប្រអប់សំបុត្ររបស់អ្នកដើម្បីផ្ទៀងផ្ទាត់អ៊ីមែលមុនពេលចូលគណនី។',
    user: {
      email: params.email,
      full_name: params.fullName,
      latin_name: params.latinName || null,
      role: 'user',
    },
  };
}

export function isValidAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (ALLOWED_APP_ROLES as readonly string[]).includes(value);
}

export function isLegacyBypassToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const trimmed = token.trim().toLowerCase();
  return LEGACY_BYPASS_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function isAuthApiPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const normalized = path.trim().toLowerCase().split('?')[0];
  return (
    normalized.startsWith('/api/auth/') ||
    normalized === '/api/auth' ||
    normalized === '/api/profiles/me' ||
    normalized.startsWith('/api/profiles/me/') ||
    /^\/api\/profiles\/[^/]+\/(reset-password|role)$/.test(normalized)
  );
}

/**
 * Extracts a Bearer token from an Authorization header.
 * Rejects missing, empty, non-Bearer, placeholder ("null"/"undefined"), and legacy bypass tokens.
 */
export function extractBearerToken(
  authHeader: string | null | undefined
): { ok: true; token: string } | AuthVerificationFailure {
  if (!authHeader || typeof authHeader !== 'string') {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_MISSING',
      detail: 'Missing or invalid authorization token',
    };
  }

  const trimmed = authHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_MISSING',
      detail: 'Missing or invalid authorization token',
    };
  }

  const token = trimmed.slice(7).trim();
  if (!token || token === 'null' || token === 'undefined') {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_MISSING',
      detail: 'Missing or invalid authorization token',
    };
  }

  if (isLegacyBypassToken(token)) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_BYPASS_TOKEN_REJECTED',
      detail: 'Legacy or forged authentication tokens are not accepted',
    };
  }

  return { ok: true, token };
}

/**
 * Decodes JWT payload claims strictly for pre-validation (format, project ref, expiry).
 * NEVER use this alone to authenticate a request — server-side verification is always required.
 */
export function decodeJwtPayloadUnverified(token: string): DecodedJwtClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      return null;
    }
    const headerJson = decodeBase64UrlToUtf8(parts[0]);
    const payloadJson = decodeBase64UrlToUtf8(parts[1]);
    const header = JSON.parse(headerJson);
    const payload = JSON.parse(payloadJson);
    if (!header || typeof header !== 'object' || typeof header.alg !== 'string') {
      return null;
    }
    // Reject unsigned ("none") JWT headers immediately
    if (header.alg.toLowerCase() === 'none') {
      return null;
    }
    if (!payload || typeof payload !== 'object') {
      return null;
    }
    return payload as DecodedJwtClaims;
  } catch {
    return null;
  }
}

export function extractProjectRefFromJwtClaims(claims: DecodedJwtClaims): string | null {
  if (typeof claims.ref === 'string' && claims.ref.trim()) {
    return claims.ref.trim().toLowerCase();
  }
  if (typeof claims.iss === 'string' && claims.iss.trim()) {
    try {
      const parsed = new URL(claims.iss.trim());
      const match = parsed.hostname.toLowerCase().match(/^([a-z0-9-]+)\.supabase\.co$/);
      if (match) return match[1];
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Pre-validates a Supabase access token before server-side verification:
 * - Rejects legacy bypass tokens
 * - Rejects malformed or unsigned JWTs
 * - Rejects tokens issued for a different Supabase project (cross-project / PROD->DEV isolation)
 * - Rejects expired tokens
 *
 * IMPORTANT: Passing pre-validation NEVER grants authentication. Callers MUST still verify
 * the token with Supabase Auth (`supabaseAdmin.auth.getUser(token)`).
 */
export function preValidateSupabaseAccessToken(
  token: string,
  expectedProjectRef: string | null | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): { ok: true; claims: DecodedJwtClaims } | AuthVerificationFailure {
  if (!token || typeof token !== 'string') {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_MISSING',
      detail: 'Missing or invalid authorization token',
    };
  }

  if (isLegacyBypassToken(token)) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_BYPASS_TOKEN_REJECTED',
      detail: 'Legacy or forged authentication tokens are not accepted',
    };
  }

  const claims = decodeJwtPayloadUnverified(token);
  if (!claims) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_MALFORMED',
      detail: 'Malformed authentication token',
    };
  }

  // Reject tokens without a subject (e.g., anon/service_role API keys passed as user tokens)
  if (typeof claims.sub !== 'string' || !claims.sub.trim()) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Invalid user authentication token',
    };
  }

  if (expectedProjectRef && expectedProjectRef.trim()) {
    const expected = expectedProjectRef.trim().toLowerCase();
    const tokenProjectRef = extractProjectRefFromJwtClaims(claims);
    if (!tokenProjectRef || tokenProjectRef !== expected) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_FOREIGN_PROJECT_TOKEN',
        detail: 'Authentication token does not belong to the active Supabase project',
      };
    }
  }

  if (typeof claims.exp === 'number' && claims.exp <= nowSeconds) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_EXPIRED',
      detail: 'Authentication token has expired',
    };
  }

  return { ok: true, claims };
}

/**
 * Classifies whether an error from Supabase Auth or PostgREST indicates
 * an infrastructure/availability outage (HTTP 503) rather than invalid credentials (HTTP 401).
 */
export function isAuthInfrastructureError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as Record<string, any>;
  const name = String(obj.name || '').toLowerCase();
  const message = String(obj.message || obj.detail || err || '').toLowerCase();
  const code = String(obj.code || '').toUpperCase();
  const status = typeof obj.status === 'number' ? obj.status : Number(obj.statusCode || 0);

  if (status >= 500 && status < 600) return true;
  if (name === 'authretryablefetcherror' || name === 'fetcherror' || name === 'aborterror') {
    return true;
  }
  if (
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'ETIMEDOUT' ||
    code === 'EAI_AGAIN' ||
    code === '57P01' ||
    code === '08006' ||
    code === '08001' ||
    code === '42501' ||
    code === 'PGRST301' ||
    code === 'SUPABASE_CONFIG_INVALID' ||
    code === 'PRODUCTION_TARGET_BLOCKED_IN_DEV'
  ) {
    return true;
  }

  const infraPatterns = [
    'fetch failed',
    'network error',
    'failed to fetch',
    'econnrefused',
    'enotfound',
    'etimedout',
    'socket hang up',
    'service unavailable',
    'bad gateway',
    'gateway timeout',
    'database timeout',
    'connection refused',
    'connect timeout',
    'project is paused',
    'temporarily unavailable',
    'dns',
  ];

  return infraPatterns.some((pattern) => message.includes(pattern));
}

/**
 * Resolves the authoritative application role strictly from `public.profiles.role`.
 * Never inspects `user_metadata`, email addresses, or client payloads.
 */
export function resolveVerifiedProfileRole(
  profile: ProfileRowLike | null | undefined,
  profileError?: unknown
): { ok: true; role: AppRole; profile: ProfileRowLike } | AuthVerificationFailure {
  if (profileError) {
    const errObj = profileError as Record<string, any>;
    const errCode = String(errObj?.code || '');
    // PGRST116 = PostgREST `.single()` found 0 rows -> missing profile (fail closed 403)
    if (errCode === 'PGRST116') {
      return {
        ok: false,
        status: 403,
        code: 'PROFILE_NOT_FOUND',
        detail: 'Verified user profile was not found',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'PROFILE_LOOKUP_FAILED',
      detail: 'Unable to verify user authorization profile right now',
    };
  }

  if (!profile || typeof profile !== 'object') {
    return {
      ok: false,
      status: 403,
      code: 'PROFILE_NOT_FOUND',
      detail: 'Verified user profile was not found',
    };
  }

  if (!isValidAppRole(profile.role)) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_PROFILE_ROLE',
      detail: 'User profile contains an unsupported authorization role',
    };
  }

  return {
    ok: true,
    role: profile.role,
    profile,
  };
}

export function isOAuthAmrMethod(method: string): boolean {
  const normalized = method.trim().toLowerCase();
  return (
    normalized === 'oauth' ||
    normalized.startsWith('oauth/') ||
    normalized.startsWith('oauth_') ||
    normalized.startsWith('sso/')
  );
}

/**
 * Strictly parses Supabase Auth JWT `amr` claims (`Array<{ method: string; timestamp: number }>`).
 * Rejects missing, empty, non-array, bare-string, or malformed entries fail-closed.
 */
export function parseVerifiedSupabaseAmr(
  rawAmr: unknown
): { ok: true; entries: SupabaseAmrEntry[]; methods: string[] } | { ok: false; reason: string } {
  if (!Array.isArray(rawAmr) || rawAmr.length === 0) {
    return { ok: false, reason: 'Missing or empty JWT amr claim' };
  }

  const entries: SupabaseAmrEntry[] = [];
  const methods: string[] = [];

  for (const item of rawAmr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, reason: 'Malformed or ambiguous JWT amr entry' };
    }
    const rawMethod = (item as Record<string, unknown>).method;
    const rawTimestamp = (item as Record<string, unknown>).timestamp;

    if (typeof rawMethod !== 'string' || !rawMethod.trim()) {
      return { ok: false, reason: 'Missing or invalid JWT amr method' };
    }
    if (typeof rawTimestamp !== 'number' || !Number.isFinite(rawTimestamp) || rawTimestamp <= 0) {
      return { ok: false, reason: 'Missing or invalid JWT amr timestamp' };
    }

    const normalizedMethod = rawMethod.trim().toLowerCase();
    entries.push({ method: normalizedMethod, timestamp: rawTimestamp });
    methods.push(normalizedMethod);
  }

  return { ok: true, entries, methods };
}

export interface AdminSessionPolicyParams {
  role: AppRole;
  claims: DecodedJwtClaims;
  authUser?: SupabaseAuthUserLike | null;
}

export type AdminSessionPolicyResult =
  | { ok: true; authMethods: string[]; adminSessionVerified: boolean }
  | AuthVerificationFailure;

/**
 * Shared Fail-Closed Administrator Session Policy (Phase 03.2.4D.2.2)
 * --------------------------------------------------------------------
 * MUST ONLY be called with JWT `claims` that have ALREADY been cryptographically verified
 * by Supabase Auth (`supabaseAdmin.auth.getUser(token)` or direct TLS-verified session issuance).
 *
 * Security boundary:
 * - Blocks privileged WSD APP access and session refresh for administrators authenticated via
 *   OAuth, OTP-only, anonymous, missing, ambiguous, mixed, or unsupported authentication methods.
 * - Note: Backend enforcement protects WSD APP access, but CANNOT prevent Supabase platform-level
 *   automatic identity linking in `auth.identities` when emails collide.
 */
export function evaluateAdminSessionPolicy(
  params: AdminSessionPolicyParams
): AdminSessionPolicyResult {
  const parsedAmr = parseVerifiedSupabaseAmr(params.claims?.amr);
  const parsedMethods = parsedAmr.ok ? parsedAmr.methods : [];

  // Standard users (`role === 'user'`) retain Google OAuth, password login, and verified OTP flows.
  if (params.role !== 'admin') {
    return {
      ok: true,
      authMethods: parsedMethods,
      adminSessionVerified: false,
    };
  }

  // Administrator accounts must never authenticate via anonymous sessions.
  if (params.claims?.is_anonymous === true || params.authUser?.is_anonymous === true) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
      detail: 'Anonymous authentication is forbidden for administrator accounts',
    };
  }

  // Administrator sessions must present a valid, non-empty, unambiguous Supabase `amr` array.
  if (!parsedAmr.ok) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
      detail: 'Administrator access requires a verified password-authenticated session',
    };
  }

  // Reject any OAuth / federated SSO authentication method — including mixed `oauth` + `password`.
  if (parsedAmr.methods.some((method) => isOAuthAmrMethod(method))) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_OAUTH_FORBIDDEN',
      detail: 'Administrator accounts cannot access WSD APP using OAuth authentication',
    };
  }

  // Require `'password'` AND reject any unapproved or mixed authentication method
  // (e.g. `otp`, `magiclink`, `recovery`, `invite`, `anonymous`, `web3`, or unknown methods).
  const hasPassword = parsedAmr.methods.includes(APPROVED_ADMIN_PRIMARY_AMR);
  const hasUnapprovedMethod = parsedAmr.methods.some(
    (method) =>
      method !== APPROVED_ADMIN_PRIMARY_AMR && !APPROVED_ADMIN_SECONDARY_MFA_AMRS.has(method)
  );

  if (!hasPassword || hasUnapprovedMethod) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
      detail: 'Administrator access requires an approved password-authenticated session',
    };
  }

  // Corroborate against trusted server-side Supabase identity records (NEVER `user_metadata`).
  const checkProvidersList = (providers: unknown): AuthVerificationFailure | null => {
    if (!Array.isArray(providers)) return null;
    const normalized = providers
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().toLowerCase());
    if (normalized.length === 0) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
        detail: 'Administrator account lacks a verified password identity',
      };
    }
    if (!normalized.includes('email')) {
      const isOAuthOnly = normalized.some(
        (p) => KNOWN_OAUTH_IDENTITY_PROVIDERS.has(p) || isOAuthAmrMethod(p)
      );
      return {
        ok: false,
        status: 403,
        code: isOAuthOnly ? 'ADMIN_OAUTH_FORBIDDEN' : 'ADMIN_AUTH_METHOD_FORBIDDEN',
        detail: isOAuthOnly
          ? 'Administrator accounts cannot authenticate with OAuth-only identities'
          : 'Administrator account lacks a verified password identity',
      };
    }
    return null;
  };

  if (params.authUser && Array.isArray(params.authUser.identities)) {
    const identityProviders = params.authUser.identities
      .map((identity) =>
        typeof identity?.provider === 'string' ? identity.provider.trim().toLowerCase() : ''
      )
      .filter(Boolean);
    const identityFailure = checkProvidersList(identityProviders);
    if (identityFailure) {
      return identityFailure;
    }
  }

  const serverAppMeta = params.authUser?.app_metadata;
  if (serverAppMeta && typeof serverAppMeta === 'object') {
    if (Array.isArray(serverAppMeta.providers)) {
      const providersFailure = checkProvidersList(serverAppMeta.providers);
      if (providersFailure) {
        return providersFailure;
      }
    } else if (typeof serverAppMeta.provider === 'string' && serverAppMeta.provider.trim()) {
      const primaryProvider = serverAppMeta.provider.trim().toLowerCase();
      if (primaryProvider !== 'email') {
        const isOAuthOnly =
          KNOWN_OAUTH_IDENTITY_PROVIDERS.has(primaryProvider) || isOAuthAmrMethod(primaryProvider);
        return {
          ok: false,
          status: 403,
          code: isOAuthOnly ? 'ADMIN_OAUTH_FORBIDDEN' : 'ADMIN_AUTH_METHOD_FORBIDDEN',
          detail: isOAuthOnly
            ? 'Administrator accounts cannot authenticate with OAuth-only identities'
            : 'Administrator account lacks a verified password identity',
        };
      }
    }
  }

  const jwtAppMeta = params.claims?.app_metadata;
  if (
    jwtAppMeta &&
    typeof jwtAppMeta === 'object' &&
    Array.isArray((jwtAppMeta as Record<string, unknown>).providers)
  ) {
    const jwtProvidersFailure = checkProvidersList((jwtAppMeta as Record<string, unknown>).providers);
    if (jwtProvidersFailure) {
      return jwtProvidersFailure;
    }
  }

  return {
    ok: true,
    authMethods: parsedAmr.methods,
    adminSessionVerified: true,
  };
}

export interface VerifyIssuedSessionPolicyParams {
  accessToken: string;
  expectedProjectRef: string | null | undefined;
  authUser: SupabaseAuthUserLike;
  role: AppRole;
  nowSeconds?: number;
}

/**
 * Validates a freshly issued or refreshed Supabase session token (from `signInWithPassword`,
 * `verifyOtp`, or `refreshSession`) against project isolation, subject binding, and the
 * fail-closed administrator session policy BEFORE returning tokens to the client.
 */
export function verifyIssuedSessionPolicy(
  params: VerifyIssuedSessionPolicyParams
): AdminSessionPolicyResult {
  const preCheck = preValidateSupabaseAccessToken(
    params.accessToken,
    params.expectedProjectRef,
    params.nowSeconds
  );
  if (isAuthFailure(preCheck)) {
    return preCheck;
  }

  if (preCheck.claims.sub && preCheck.claims.sub !== params.authUser.id) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication token subject mismatch',
    };
  }

  return evaluateAdminSessionPolicy({
    role: params.role,
    claims: preCheck.claims,
    authUser: params.authUser,
  });
}

export function isVerifiedAdminSession(
  user: Pick<VerifiedAuthUser, 'role' | 'admin_session_verified'> | null | undefined
): boolean {
  return Boolean(user && user.role === 'admin' && user.admin_session_verified === true);
}

export const SESSION_ID_MIN_LENGTH = 8;
export const SESSION_ID_MAX_LENGTH = 128;

export interface SessionSecurityState {
  is_session_revoked: boolean;
  session_valid_after: string | null;
  admin_fresh_auth_after: string | null;
  has_pin?: boolean;
  pin_version?: number;
  pin_auth_generation?: number;
  pin_locked_until?: string | null;
  email_ownership_verified_at?: string | null;
}

export type SessionSecurityCheckFn = (params: {
  userId: string;
  sessionId: string;
}) => Promise<{ state: SessionSecurityState | null; error: unknown | null }>;

export type SessionRevocationReason =
  | 'logout'
  | 'admin_revoke'
  | 'security_event'
  | 'password_change'
  | 'signout_fallback';

export type SessionInvalidationSource =
  | 'supabase_signout_verified'
  | 'user_global_cutoff'
  | 'manual_dba_verified';

export interface RevokeUserSessionParams {
  userId: string;
  sessionId: string;
  reason?: SessionRevocationReason;
  permanentInvalidationConfirmed?: boolean;
  invalidationSource?: SessionInvalidationSource | null;
}

export interface RevokeUserSessionResultRow {
  session_id: string;
  revoked_at: string;
  permanent_invalidation_confirmed: boolean;
  permanent_invalidation_confirmed_at: string | null;
}

export type RevokeUserSessionFn = (
  params: RevokeUserSessionParams
) => Promise<{ row: RevokeUserSessionResultRow | null; error: unknown | null }>;

export type SignOutLocalSessionFn = (token: string) => Promise<{ error: unknown | null }>;

export type SecurityAuditOutcome = 'success' | 'failure' | 'blocked' | 'revoked';
export type SecurityAuditRuntime = 'express' | 'worker' | 'db_rpc' | 'unknown';

export const SECURITY_AUDIT_ALLOWED_METADATA_KEYS = new Set<string>([
  'scope',
  'attempts',
  'remaining_attempts',
  'retry_after_seconds',
  'pin_version',
  'pin_auth_generation',
  'pin_iterations',
  'pin_hash_algorithm',
  'revocation_reason',
  'cutoff_type',
  'http_status',
  'env',
  'method',
  'endpoint',
]);

export interface SecurityAuditEvent {
  eventType: string;
  outcome: SecurityAuditOutcome;
  actorUserId?: string | null;
  targetUserId?: string | null;
  sessionId?: string | null;
  runtime?: SecurityAuditRuntime;
  reasonCode?: string | null;
  metadata?: Record<string, unknown>;
}

export type SecurityAuditLogWriter = (event: SecurityAuditEvent) => Promise<void>;

export interface SecurityAuditContext {
  runtime?: SecurityAuditRuntime;
  endpoint?: string;
  method?: string;
}

/**
 * Strictly sanitizes audit metadata to the exact 14 allowlisted non-sensitive scalar keys
 * accepted by `public.wsd_write_security_audit_log`.
 * Tokens, passwords, PINs, OTPs, emails, and secrets are stripped unconditionally.
 */
export function sanitizeSecurityAuditMetadata(
  raw: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean | null> {
  const safe: Record<string, string | number | boolean | null> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return safe;
  }

  for (const [key, value] of Object.entries(raw)) {
    if (!SECURITY_AUDIT_ALLOWED_METADATA_KEYS.has(key)) continue;
    if (value === undefined) continue;
    if (value === null) {
      safe[key] = null;
    } else if (typeof value === 'boolean') {
      safe[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      safe[key] = value;
    } else if (typeof value === 'string') {
      const trimmed = value.trim();
      safe[key] = trimmed.length > 128 ? trimmed.slice(0, 128) : trimmed;
    }
  }

  return safe;
}

async function emitSecurityAuditSafe(
  writer: SecurityAuditLogWriter | undefined,
  event: SecurityAuditEvent
): Promise<void> {
  if (typeof writer !== 'function') return;
  try {
    await writer({
      ...event,
      metadata: sanitizeSecurityAuditMetadata(event.metadata),
    });
  } catch {
    // Audit write failures must never crash an auth denial or leak secrets
  }
}

/**
 * Extracts and strictly validates the trusted `session_id` claim from a server-verified
 * Supabase JWT payload. Fails closed on missing, empty, non-string, whitespace-containing,
 * or out-of-range values.
 */
export function extractTrustedSessionId(
  claims: DecodedJwtClaims | null | undefined
): { ok: true; sessionId: string } | AuthVerificationFailure {
  const raw = claims?.session_id;
  if (typeof raw !== 'string') {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_SESSION_INVALID',
      detail: 'Authentication token is missing a valid session identifier',
    };
  }

  const trimmed = raw.trim();
  if (
    trimmed.length < SESSION_ID_MIN_LENGTH ||
    trimmed.length > SESSION_ID_MAX_LENGTH ||
    /\s/.test(trimmed) ||
    /[\x00-\x1f\x7f]/.test(trimmed)
  ) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_SESSION_INVALID',
      detail: 'Authentication token contains an invalid session identifier',
    };
  }

  return { ok: true, sessionId: trimmed };
}

function parseOptionalIsoTimestamp(value: unknown): { ok: true; iso: string | null; ms: number | null } | { ok: false } {
  if (value === null || value === undefined) {
    return { ok: true, iso: null, ms: null };
  }
  if (typeof value !== 'string' || !value.trim()) {
    return { ok: false };
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    return { ok: false };
  }
  return { ok: true, iso: value, ms };
}

/**
 * Normalizes a PostgREST RPC result from `public.wsd_check_session_security`
 * (single row or 1-element array, supporting both `out_*` and normalized column names).
 * Returns `null` on missing or malformed payloads so callers fail closed (503).
 */
export function normalizeSessionSecurityRow(raw: unknown): SessionSecurityState | null {
  let row: Record<string, unknown> | null = null;
  if (Array.isArray(raw)) {
    if (raw.length !== 1 || !raw[0] || typeof raw[0] !== 'object' || Array.isArray(raw[0])) {
      return null;
    }
    row = raw[0] as Record<string, unknown>;
  } else if (raw && typeof raw === 'object') {
    row = raw as Record<string, unknown>;
  } else {
    return null;
  }

  const rawRevoked =
    'out_is_session_revoked' in row ? row.out_is_session_revoked : row.is_session_revoked;
  if (typeof rawRevoked !== 'boolean') {
    return null;
  }

  const rawValidAfter =
    'out_session_valid_after' in row ? row.out_session_valid_after : row.session_valid_after;
  const parsedValidAfter = parseOptionalIsoTimestamp(rawValidAfter);
  if (!parsedValidAfter.ok) {
    return null;
  }

  const rawAdminAfter =
    'out_admin_fresh_auth_after' in row
      ? row.out_admin_fresh_auth_after
      : row.admin_fresh_auth_after;
  const parsedAdminAfter = parseOptionalIsoTimestamp(rawAdminAfter);
  if (!parsedAdminAfter.ok) {
    return null;
  }

  const rawHasPin = 'out_has_pin' in row ? row.out_has_pin : row.has_pin;
  const rawPinVersion = 'out_pin_version' in row ? row.out_pin_version : row.pin_version;
  const rawPinGen =
    'out_pin_auth_generation' in row ? row.out_pin_auth_generation : row.pin_auth_generation;
  const rawPinLocked = 'out_pin_locked_until' in row ? row.out_pin_locked_until : row.pin_locked_until;
  const rawEmailVerified =
    'out_email_ownership_verified_at' in row
      ? row.out_email_ownership_verified_at
      : row.email_ownership_verified_at;

  return {
    is_session_revoked: rawRevoked,
    session_valid_after: parsedValidAfter.iso,
    admin_fresh_auth_after: parsedAdminAfter.iso,
    has_pin: typeof rawHasPin === 'boolean' ? rawHasPin : undefined,
    pin_version: typeof rawPinVersion === 'number' ? rawPinVersion : undefined,
    pin_auth_generation: typeof rawPinGen === 'number' ? rawPinGen : undefined,
    pin_locked_until: typeof rawPinLocked === 'string' ? rawPinLocked : null,
    email_ownership_verified_at: typeof rawEmailVerified === 'string' ? rawEmailVerified : null,
  };
}

/**
 * Normalizes a PostgREST RPC result from `public.wsd_revoke_user_session`.
 */
export function normalizeRevokeSessionRow(raw: unknown): RevokeUserSessionResultRow | null {
  let row: Record<string, unknown> | null = null;
  if (Array.isArray(raw)) {
    if (raw.length !== 1 || !raw[0] || typeof raw[0] !== 'object' || Array.isArray(raw[0])) {
      return null;
    }
    row = raw[0] as Record<string, unknown>;
  } else if (raw && typeof raw === 'object') {
    row = raw as Record<string, unknown>;
  } else {
    return null;
  }

  const sessionId = 'out_session_id' in row ? row.out_session_id : row.session_id;
  const revokedAt = 'out_revoked_at' in row ? row.out_revoked_at : row.revoked_at;
  const confirmed =
    'out_permanent_invalidation_confirmed' in row
      ? row.out_permanent_invalidation_confirmed
      : row.permanent_invalidation_confirmed;
  const confirmedAt =
    'out_permanent_invalidation_confirmed_at' in row
      ? row.out_permanent_invalidation_confirmed_at
      : row.permanent_invalidation_confirmed_at;

  if (typeof sessionId !== 'string' || !sessionId.trim()) return null;
  if (typeof revokedAt !== 'string' || !Number.isFinite(Date.parse(revokedAt))) return null;
  if (typeof confirmed !== 'boolean') return null;

  return {
    session_id: sessionId.trim(),
    revoked_at: revokedAt,
    permanent_invalidation_confirmed: confirmed,
    permanent_invalidation_confirmed_at: typeof confirmedAt === 'string' ? confirmedAt : null,
  };
}

/**
 * Resolves the trusted original authentication timestamp (Unix seconds) from verified
 * Supabase JWT `amr` entries.
 *
 * Security invariant:
 * - NEVER relies solely on JWT `iat`, because Supabase GoTrue updates `iat` on every token
 *   refresh while preserving the original `amr[].timestamp` of the login event.
 * - Fails closed when `amr` is missing, empty, or malformed.
 */
export function resolveTrustedOriginalAuthTimestampSeconds(
  claims: DecodedJwtClaims | null | undefined,
  options?: { requirePasswordAmr?: boolean }
): { ok: true; timestampSeconds: number } | AuthVerificationFailure {
  const parsedAmr = parseVerifiedSupabaseAmr(claims?.amr);
  if (!parsedAmr.ok) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_SESSION_INVALID',
      detail: 'Authentication token is missing trusted authentication timestamp claims',
    };
  }

  if (options?.requirePasswordAmr) {
    const passwordEntries = parsedAmr.entries.filter(
      (entry) => entry.method === APPROVED_ADMIN_PRIMARY_AMR
    );
    if (passwordEntries.length === 0) {
      return {
        ok: false,
        status: 401,
        code: 'ADMIN_FRESH_AUTH_REQUIRED',
        detail: 'Administrator account requires fresh password authentication',
      };
    }
    const earliestPasswordTs = Math.min(...passwordEntries.map((entry) => entry.timestamp));
    return { ok: true, timestampSeconds: earliestPasswordTs };
  }

  const earliestAuthTs = Math.min(...parsedAmr.entries.map((entry) => entry.timestamp));
  return { ok: true, timestampSeconds: earliestAuthTs };
}

/**
 * Evaluates persistent session revocation and timestamp cutoffs (`session_valid_after`
 * and `admin_fresh_auth_after`) against cryptographically verified JWT claims.
 *
 * Always fails closed on revoked sessions, missing/corrupt cutoffs, missing `amr` claims
 * when a cutoff is active, or sessions authenticated before the required cutoff (even when
 * a refreshed JWT carries a newer `iat`).
 */
export function evaluateSessionSecurityState(params: {
  role: AppRole;
  claims: DecodedJwtClaims;
  sessionId: string;
  securityState: SessionSecurityState | null | undefined;
}): { ok: true } | AuthVerificationFailure {
  const normalized = normalizeSessionSecurityRow(params.securityState);
  if (!normalized) {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  if (normalized.is_session_revoked) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_SESSION_REVOKED',
      detail: 'This session has been revoked. Please sign in again.',
    };
  }

  if (normalized.session_valid_after) {
    const cutoffMs = Date.parse(normalized.session_valid_after);
    if (!Number.isFinite(cutoffMs)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
        detail: 'Unable to verify session cutoff state right now',
      };
    }

    const originalAuth = resolveTrustedOriginalAuthTimestampSeconds(params.claims, {
      requirePasswordAmr: false,
    });
    if (isAuthFailure(originalAuth)) {
      return originalAuth;
    }

    // Strict fail-closed comparison: original auth timestamp (seconds -> ms) must be >= cutoffMs.
    // Even if `claims.iat` was refreshed to a later time, an older original `amr` timestamp is rejected.
    if (originalAuth.timestampSeconds * 1000 < cutoffMs) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_CUTOFF_EXCEEDED',
        detail: 'Session predates a required security cutoff. Please sign in again.',
      };
    }

    if (
      typeof params.claims.iat === 'number' &&
      Number.isFinite(params.claims.iat) &&
      params.claims.iat * 1000 < cutoffMs
    ) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_CUTOFF_EXCEEDED',
        detail: 'Session predates a required security cutoff. Please sign in again.',
      };
    }
  }

  if (params.role === 'admin' && normalized.admin_fresh_auth_after) {
    const adminCutoffMs = Date.parse(normalized.admin_fresh_auth_after);
    if (!Number.isFinite(adminCutoffMs)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
        detail: 'Unable to verify administrator fresh authentication state right now',
      };
    }

    const passwordAuth = resolveTrustedOriginalAuthTimestampSeconds(params.claims, {
      requirePasswordAmr: true,
    });
    if (isAuthFailure(passwordAuth)) {
      return passwordAuth;
    }

    if (passwordAuth.timestampSeconds * 1000 < adminCutoffMs) {
      return {
        ok: false,
        status: 401,
        code: 'ADMIN_FRESH_AUTH_REQUIRED',
        detail: 'Administrator access requires a fresh password sign-in.',
      };
    }
  }

  return { ok: true };
}

export interface VerifyAuthenticatedRequestParams {
  authHeader: string | null | undefined;
  expectedProjectRef: string | null | undefined;
  getUserByToken: (
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getProfileById: (
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  checkSessionSecurity: SessionSecurityCheckFn;
  auditLog?: SecurityAuditLogWriter;
  auditContext?: SecurityAuditContext;
  nowSeconds?: number;
}

/**
 * Unified Fail-Closed Authentication, Session Security, Profile-Role & Administrator Policy Engine.
 * Shared identically by Express and Cloudflare Worker auth middleware, optional-auth guards,
 * `/api/auth/me`, `/api/auth/oauth/verify`, and `/api/auth/verify-password`.
 */
export async function verifyAuthenticatedRequest(
  params: VerifyAuthenticatedRequestParams
): Promise<AuthVerificationResult> {
  const extracted = extractBearerToken(params.authHeader);
  if (isAuthFailure(extracted)) {
    return extracted;
  }

  const preCheck = preValidateSupabaseAccessToken(
    extracted.token,
    params.expectedProjectRef,
    params.nowSeconds
  );
  if (isAuthFailure(preCheck)) {
    return preCheck;
  }

  // Mandatory server-side verification with Supabase Auth
  let authUser: SupabaseAuthUserLike | null = null;
  let authError: unknown = null;
  try {
    const res = await params.getUserByToken(extracted.token);
    authUser = res?.user ?? null;
    authError = res?.error ?? null;
  } catch (thrown) {
    if (isAuthInfrastructureError(thrown)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service is temporarily unavailable',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Authentication verification failed due to a service error',
    };
  }

  if (authError) {
    if (isAuthInfrastructureError(authError)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service is temporarily unavailable',
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Invalid, expired, or revoked authentication token',
    };
  }

  if (!authUser || typeof authUser.id !== 'string' || !authUser.id.trim()) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Invalid, expired, or revoked authentication token',
    };
  }

  // Ensure verified user ID matches the JWT subject claim
  if (preCheck.claims.sub && preCheck.claims.sub !== authUser.id) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication token subject mismatch',
    };
  }

  // Mandatory trusted session_id extraction (fail closed on missing/invalid/ambiguous claims)
  const sessionIdCheck = extractTrustedSessionId(preCheck.claims);
  if (isAuthFailure(sessionIdCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_invalid_claim',
      outcome: 'blocked',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      runtime: params.auditContext?.runtime,
      reasonCode: sessionIdCheck.code,
      metadata: {
        http_status: sessionIdCheck.status,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return sessionIdCheck;
  }
  const sessionId = sessionIdCheck.sessionId;

  // Mandatory persistent session security-state check (`wsd_check_session_security`), fail-closed 503
  if (typeof params.checkSessionSecurity !== 'function') {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_security_check',
      outcome: 'failure',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      metadata: {
        http_status: 503,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  let rawSecurityState: SessionSecurityState | null = null;
  let securityStateError: unknown = null;
  try {
    const secRes = await params.checkSessionSecurity({
      userId: authUser.id,
      sessionId,
    });
    rawSecurityState = secRes?.state ?? null;
    securityStateError = secRes?.error ?? null;
  } catch {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_security_check',
      outcome: 'failure',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      metadata: {
        http_status: 503,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  const normalizedSecurityState = securityStateError
    ? null
    : normalizeSessionSecurityRow(rawSecurityState);

  if (!normalizedSecurityState) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_security_check',
      outcome: 'failure',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      metadata: {
        http_status: 503,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  // Immediately reject permanently revoked sessions before any profile/route access
  if (normalizedSecurityState.is_session_revoked) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_revoked_replay',
      outcome: 'blocked',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_SESSION_REVOKED',
      metadata: {
        http_status: 401,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 401,
      code: 'AUTH_SESSION_REVOKED',
      detail: 'This session has been revoked. Please sign in again.',
    };
  }

  // Mandatory authoritative role lookup from public.profiles
  let profile: ProfileRowLike | null = null;
  let profileError: unknown = null;
  try {
    const res = await params.getProfileById(authUser.id);
    profile = res?.profile ?? null;
    profileError = res?.error ?? null;
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'PROFILE_LOOKUP_FAILED',
      detail: 'Unable to verify user authorization profile right now',
    };
  }

  const roleCheck = resolveVerifiedProfileRole(profile, profileError);
  if (isAuthFailure(roleCheck)) {
    return roleCheck;
  }

  // Mandatory fail-closed administrator session method check using cryptographically verified
  // JWT claims (now verified by Supabase Auth `getUser(token)`) and trusted server-side identities.
  const policyCheck = evaluateAdminSessionPolicy({
    role: roleCheck.role,
    claims: preCheck.claims,
    authUser,
  });
  if (isAuthFailure(policyCheck)) {
    return policyCheck;
  }

  // Mandatory session cutoff enforcement (`session_valid_after` + `admin_fresh_auth_after`)
  // using trusted original authentication timestamps (`amr`), NEVER relying solely on `iat`.
  const sessionSecurityCheck = evaluateSessionSecurityState({
    role: roleCheck.role,
    claims: preCheck.claims,
    sessionId,
    securityState: normalizedSecurityState,
  });
  if (isAuthFailure(sessionSecurityCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_cutoff_rejected',
      outcome: 'blocked',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: sessionSecurityCheck.code,
      metadata: {
        http_status: sessionSecurityCheck.status,
        cutoff_type:
          sessionSecurityCheck.code === 'ADMIN_FRESH_AUTH_REQUIRED'
            ? 'admin_fresh_auth_after'
            : sessionSecurityCheck.code === 'SESSION_CUTOFF_EXCEEDED'
              ? 'session_valid_after'
              : 'amr_claim',
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return sessionSecurityCheck;
  }

  const identityEligibility = evaluateAccountPasswordEligibility(authUser, preCheck.claims);
  const resolvedEmail = authUser.email || roleCheck.profile.email || '';

  return {
    ok: true,
    profile: roleCheck.profile,
    user: {
      id: authUser.id,
      email: resolvedEmail,
      role: roleCheck.role,
      session_id: sessionId,
      auth_methods: policyCheck.authMethods,
      admin_session_verified: policyCheck.adminSessionVerified,
      auth_providers: identityEligibility.providers,
      has_password_identity: identityEligibility.hasPasswordIdentity,
      is_google_only: identityEligibility.isGoogleOnly,
      is_legacy_synthetic_email: isSyntheticLegacyEmail(resolvedEmail),
      has_balance_pin: Boolean(normalizedSecurityState.has_pin),
      pin_version: normalizedSecurityState.pin_version,
      pin_auth_generation: normalizedSecurityState.pin_auth_generation,
      pin_locked_until: normalizedSecurityState.pin_locked_until,
      legacy_pin_replacement_required:
        !normalizedSecurityState.has_pin &&
        Boolean(authUser.user_metadata && typeof authUser.user_metadata.balance_pin_hash === 'string' && authUser.user_metadata.balance_pin_hash.trim()),
      full_name: roleCheck.profile.full_name ?? null,
      latin_name: roleCheck.profile.latin_name ?? null,
      avatar_url: roleCheck.profile.avatar_url ?? null,
      user_metadata: authUser.user_metadata ?? undefined,
    },
  };
}

export interface VerifyRefreshedSessionSecurityParams {
  accessToken: string;
  expectedProjectRef: string | null | undefined;
  authUser: SupabaseAuthUserLike;
  role: AppRole;
  expectedUserId?: string | null;
  checkSessionSecurity: SessionSecurityCheckFn;
  auditLog?: SecurityAuditLogWriter;
  auditContext?: SecurityAuditContext;
  nowSeconds?: number;
}

/**
 * Verifies a freshly refreshed session token BEFORE returning it to the client:
 * - Blocks cross-account session substitution when `expectedUserId` is supplied
 * - Enforces project isolation, subject binding, and administrator session method policy
 * - Extracts and validates trusted `session_id`
 * - Enforces `wsd_check_session_security` (revoked session_id + `session_valid_after` +
 *   `admin_fresh_auth_after` using original `amr` timestamps, NOT refreshed `iat`)
 * - Fails closed with HTTP 503 if security-state verification is unavailable
 */
export async function verifyRefreshedSessionSecurity(
  params: VerifyRefreshedSessionSecurityParams
): Promise<{ ok: true; sessionId: string; authMethods: string[]; adminSessionVerified: boolean } | AuthVerificationFailure> {
  if (
    typeof params.expectedUserId === 'string' &&
    params.expectedUserId.trim() &&
    params.expectedUserId.trim() !== params.authUser.id
  ) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_refresh_blocked',
      outcome: 'blocked',
      actorUserId: params.expectedUserId.trim(),
      targetUserId: params.authUser.id,
      runtime: params.auditContext?.runtime,
      reasonCode: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
      metadata: {
        http_status: 403,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 403,
      code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
      detail: 'Refreshed session does not match the active user account',
    };
  }

  const preCheck = preValidateSupabaseAccessToken(
    params.accessToken,
    params.expectedProjectRef,
    params.nowSeconds
  );
  if (isAuthFailure(preCheck)) {
    return preCheck;
  }

  if (preCheck.claims.sub && preCheck.claims.sub !== params.authUser.id) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication token subject mismatch',
    };
  }

  const sessionIdCheck = extractTrustedSessionId(preCheck.claims);
  if (isAuthFailure(sessionIdCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_refresh_blocked',
      outcome: 'blocked',
      actorUserId: params.authUser.id,
      targetUserId: params.authUser.id,
      runtime: params.auditContext?.runtime,
      reasonCode: sessionIdCheck.code,
      metadata: {
        http_status: sessionIdCheck.status,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return sessionIdCheck;
  }
  const sessionId = sessionIdCheck.sessionId;

  const policyCheck = evaluateAdminSessionPolicy({
    role: params.role,
    claims: preCheck.claims,
    authUser: params.authUser,
  });
  if (isAuthFailure(policyCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_refresh_blocked',
      outcome: 'blocked',
      actorUserId: params.authUser.id,
      targetUserId: params.authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: policyCheck.code,
      metadata: {
        http_status: policyCheck.status,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return policyCheck;
  }

  if (typeof params.checkSessionSecurity !== 'function') {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  let rawState: SessionSecurityState | null = null;
  let stateError: unknown = null;
  try {
    const res = await params.checkSessionSecurity({
      userId: params.authUser.id,
      sessionId,
    });
    rawState = res?.state ?? null;
    stateError = res?.error ?? null;
  } catch {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_refresh_blocked',
      outcome: 'failure',
      actorUserId: params.authUser.id,
      targetUserId: params.authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      metadata: {
        http_status: 503,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SECURITY_STATE_UNAVAILABLE',
      detail: 'Unable to verify session security state right now',
    };
  }

  const secCheck = evaluateSessionSecurityState({
    role: params.role,
    claims: preCheck.claims,
    sessionId,
    securityState: stateError ? null : rawState,
  });
  if (isAuthFailure(secCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_refresh_blocked',
      outcome: secCheck.status === 503 ? 'failure' : 'blocked',
      actorUserId: params.authUser.id,
      targetUserId: params.authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: secCheck.code,
      metadata: {
        http_status: secCheck.status,
        cutoff_type:
          secCheck.code === 'ADMIN_FRESH_AUTH_REQUIRED'
            ? 'admin_fresh_auth_after'
            : secCheck.code === 'SESSION_CUTOFF_EXCEEDED'
              ? 'session_valid_after'
              : secCheck.code === 'AUTH_SESSION_REVOKED'
                ? 'session_revoked'
                : 'security_state',
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return secCheck;
  }

  return {
    ok: true,
    sessionId,
    authMethods: policyCheck.authMethods,
    adminSessionVerified: policyCheck.adminSessionVerified,
  };
}

export interface ExecuteSecureLogoutParams {
  authHeader: string | null | undefined;
  expectedProjectRef: string | null | undefined;
  getUserByToken: (
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  revokeUserSession: RevokeUserSessionFn;
  signOutLocalSession: SignOutLocalSessionFn;
  auditLog?: SecurityAuditLogWriter;
  auditContext?: SecurityAuditContext;
  nowSeconds?: number;
}

export type ExecuteSecureLogoutResult =
  | {
      ok: true;
      status: 200;
      userId: string;
      sessionId: string;
      serverRevoked: true;
      supabaseSignOutConfirmed: boolean;
    }
  | (AuthVerificationFailure & { serverRevoked: false });

/**
 * Shared Fail-Closed Server-Side Logout & Permanent Session Revocation Orchestrator.
 *
 * Security invariants:
 * 1. Validates authenticated Bearer token and trusted `session_id` via Supabase Auth.
 * 2. Persists permanent revocation in `revoked_user_sessions` via `wsd_revoke_user_session` FIRST.
 * 3. NEVER falsely reports successful server-side logout if revocation persistence fails (returns 503).
 * 4. Calls Supabase local-session signOut (`scope: 'local'`) so unrelated devices remain signed in.
 * 5. Preserves database revocation even when Supabase signOut fails; only marks
 *    `permanent_invalidation_confirmed = true` when Supabase local signOut succeeds.
 */
export async function executeSecureLogout(
  params: ExecuteSecureLogoutParams
): Promise<ExecuteSecureLogoutResult> {
  const extracted = extractBearerToken(params.authHeader);
  if (isAuthFailure(extracted)) {
    return { ...extracted, serverRevoked: false };
  }

  const preCheck = preValidateSupabaseAccessToken(
    extracted.token,
    params.expectedProjectRef,
    params.nowSeconds
  );
  if (isAuthFailure(preCheck)) {
    return { ...preCheck, serverRevoked: false };
  }

  let authUser: SupabaseAuthUserLike | null = null;
  let authError: unknown = null;
  try {
    const res = await params.getUserByToken(extracted.token);
    authUser = res?.user ?? null;
    authError = res?.error ?? null;
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Authentication service is temporarily unavailable',
      serverRevoked: false,
    };
  }

  if (authError) {
    if (isAuthInfrastructureError(authError)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service is temporarily unavailable',
        serverRevoked: false,
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Invalid, expired, or revoked authentication token',
      serverRevoked: false,
    };
  }

  if (!authUser || typeof authUser.id !== 'string' || !authUser.id.trim()) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Invalid, expired, or revoked authentication token',
      serverRevoked: false,
    };
  }

  if (preCheck.claims.sub && preCheck.claims.sub !== authUser.id) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication token subject mismatch',
      serverRevoked: false,
    };
  }

  const sessionIdCheck = extractTrustedSessionId(preCheck.claims);
  if (isAuthFailure(sessionIdCheck)) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_logout',
      outcome: 'blocked',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      runtime: params.auditContext?.runtime,
      reasonCode: sessionIdCheck.code,
      metadata: {
        http_status: sessionIdCheck.status,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return { ...sessionIdCheck, serverRevoked: false };
  }
  const sessionId = sessionIdCheck.sessionId;

  // Step 1: Persist permanent DB session revocation FIRST (never rely solely on Supabase signOut).
  if (typeof params.revokeUserSession !== 'function') {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_LOGOUT_REVOCATION_FAILED',
      detail: 'Unable to persist server-side session revocation',
      serverRevoked: false,
    };
  }

  let initialRevocationRow: RevokeUserSessionResultRow | null = null;
  try {
    const revRes = await params.revokeUserSession({
      userId: authUser.id,
      sessionId,
      reason: 'logout',
      permanentInvalidationConfirmed: false,
      invalidationSource: null,
    });
    if (!revRes?.error) {
      initialRevocationRow = normalizeRevokeSessionRow(revRes?.row);
    }
  } catch {
    initialRevocationRow = null;
  }

  if (!initialRevocationRow) {
    await emitSecurityAuditSafe(params.auditLog, {
      eventType: 'session_logout',
      outcome: 'failure',
      actorUserId: authUser.id,
      targetUserId: authUser.id,
      sessionId,
      runtime: params.auditContext?.runtime,
      reasonCode: 'AUTH_LOGOUT_REVOCATION_FAILED',
      metadata: {
        revocation_reason: 'logout',
        scope: 'local',
        http_status: 503,
        endpoint: params.auditContext?.endpoint,
        method: params.auditContext?.method,
      },
    });
    return {
      ok: false,
      status: 503,
      code: 'AUTH_LOGOUT_REVOCATION_FAILED',
      detail: 'Unable to persist server-side session revocation',
      serverRevoked: false,
    };
  }

  // Step 2: Call Supabase Auth local-session signOut (`scope: 'local'`) to preserve other devices.
  let signOutSucceeded = false;
  try {
    if (typeof params.signOutLocalSession === 'function') {
      const signOutRes = await params.signOutLocalSession(extracted.token);
      signOutSucceeded = !signOutRes?.error;
    }
  } catch {
    signOutSucceeded = false;
  }

  // Step 3: If Supabase local signOut succeeded, upgrade confirmation monotonically in DB.
  // If Supabase signOut fails (or the confirmation upgrade transiently fails), the permanent
  // DB revocation from Step 1 remains intact and unweakened.
  let supabaseSignOutConfirmed = initialRevocationRow.permanent_invalidation_confirmed;
  if (signOutSucceeded) {
    try {
      const confirmRes = await params.revokeUserSession({
        userId: authUser.id,
        sessionId,
        reason: 'logout',
        permanentInvalidationConfirmed: true,
        invalidationSource: 'supabase_signout_verified',
      });
      const confirmedRow = confirmRes?.error ? null : normalizeRevokeSessionRow(confirmRes?.row);
      if (confirmedRow?.permanent_invalidation_confirmed === true) {
        supabaseSignOutConfirmed = true;
      }
    } catch {
      // Initial permanent DB revocation remains active even if confirmation upgrade fails
    }
  }

  await emitSecurityAuditSafe(params.auditLog, {
    eventType: 'session_logout',
    outcome: 'revoked',
    actorUserId: authUser.id,
    targetUserId: authUser.id,
    sessionId,
    runtime: params.auditContext?.runtime,
    reasonCode: signOutSucceeded
      ? supabaseSignOutConfirmed
        ? 'LOGOUT_CONFIRMED'
        : 'LOGOUT_SIGNOUT_OK_CONFIRM_PENDING'
      : 'SUPABASE_SIGNOUT_FAILED_DB_REVOKED',
    metadata: {
      revocation_reason: 'logout',
      scope: 'local',
      http_status: 200,
      endpoint: params.auditContext?.endpoint,
      method: params.auditContext?.method,
    },
  });

  return {
    ok: true,
    status: 200,
    userId: authUser.id,
    sessionId,
    serverRevoked: true,
    supabaseSignOutConfirmed,
  };
}

export interface AccountPasswordEligibility {
  explicitProvidersKnown: boolean;
  providers: string[];
  hasPasswordIdentity: boolean;
  isGoogleOnly: boolean;
  isOAuthOnly: boolean;
}

/**
 * Resolves trusted authentication providers strictly from server-verified Supabase Auth
 * `identities` and `app_metadata` (and verified JWT `app_metadata` as a secondary check).
 * NEVER trusts `user_metadata`, email domains (e.g. @gmail.com), or client payloads.
 */
export function evaluateAccountPasswordEligibility(
  authUser: SupabaseAuthUserLike | null | undefined,
  claims?: DecodedJwtClaims | null
): AccountPasswordEligibility {
  const providerSet = new Set<string>();
  let explicitProvidersKnown = false;

  if (authUser && Array.isArray(authUser.identities)) {
    explicitProvidersKnown = true;
    for (const identity of authUser.identities) {
      if (typeof identity?.provider === 'string' && identity.provider.trim()) {
        providerSet.add(identity.provider.trim().toLowerCase());
      }
    }
  } else {
    const serverAppMeta = authUser?.app_metadata;
    if (serverAppMeta && typeof serverAppMeta === 'object') {
      if (Array.isArray(serverAppMeta.providers)) {
        explicitProvidersKnown = true;
        for (const p of serverAppMeta.providers) {
          if (typeof p === 'string' && p.trim()) {
            providerSet.add(p.trim().toLowerCase());
          }
        }
      } else if (typeof serverAppMeta.provider === 'string' && serverAppMeta.provider.trim()) {
        explicitProvidersKnown = true;
        providerSet.add(serverAppMeta.provider.trim().toLowerCase());
      }
    }

    if (!explicitProvidersKnown && claims?.app_metadata && typeof claims.app_metadata === 'object') {
      const jwtMeta = claims.app_metadata as Record<string, unknown>;
      if (Array.isArray(jwtMeta.providers)) {
        explicitProvidersKnown = true;
        for (const p of jwtMeta.providers) {
          if (typeof p === 'string' && p.trim()) {
            providerSet.add(p.trim().toLowerCase());
          }
        }
      } else if (typeof jwtMeta.provider === 'string' && jwtMeta.provider.trim()) {
        explicitProvidersKnown = true;
        providerSet.add(jwtMeta.provider.trim().toLowerCase());
      }
    }
  }

  const providers = Array.from(providerSet);
  const hasPasswordIdentity = providers.includes('email');
  const hasOAuthProvider = providers.some(
    (p) => KNOWN_OAUTH_IDENTITY_PROVIDERS.has(p) || isOAuthAmrMethod(p)
  );
  const isGoogleOnly = !hasPasswordIdentity && providers.includes('google');
  const isOAuthOnly = !hasPasswordIdentity && hasOAuthProvider;

  return {
    explicitProvidersKnown,
    providers,
    hasPasswordIdentity,
    isGoogleOnly,
    isOAuthOnly,
  };
}

/**
 * Fail-closed check ensuring an authenticated user is eligible to change a password
 * through the self-service WSD APP password-change endpoint (blocks Google-only / OAuth-only
 * accounts and accounts lacking a verified `'email'` password identity).
 */
export function assertSelfPasswordChangeEligible(
  user:
    | Pick<VerifiedAuthUser, 'has_password_identity' | 'is_google_only' | 'auth_providers'>
    | null
    | undefined
): { ok: true } | AuthVerificationFailure {
  if (!user) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication required',
    };
  }

  if (user.is_google_only === true) {
    return {
      ok: false,
      status: 403,
      code: 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY',
      detail: 'គណនីដែលចូលតាម Google មិនអាចបង្កើត ឬប្ដូរពាក្យសម្ងាត់នៅទីនេះបានទេ។',
    };
  }

  if (user.has_password_identity !== true) {
    const providers = Array.isArray(user.auth_providers) ? user.auth_providers : [];
    const hasOAuth = providers.some(
      (p) => KNOWN_OAUTH_IDENTITY_PROVIDERS.has(p) || isOAuthAmrMethod(p)
    );
    return {
      ok: false,
      status: 403,
      code: hasOAuth ? 'PASSWORD_CHANGE_NOT_ALLOWED_OAUTH_ONLY' : 'PASSWORD_IDENTITY_REQUIRED',
      detail: hasOAuth
        ? 'គណនីដែលចូលតាម Google មិនអាចបង្កើត ឬប្ដូរពាក្យសម្ងាត់នៅទីនេះបានទេ។'
        : 'គណនីនេះមិនមានអត្តសញ្ញាណពាក្យសម្ងាត់ដែលបានផ្ទៀងផ្ទាត់ទេ។',
    };
  }

  return { ok: true };
}

export interface ValidatedPasswordChangeInput {
  ok: true;
  currentPassword: string;
  newPassword: string;
  nonce?: string;
}

export interface PasswordValidationFailure {
  ok: false;
  status: 400 | 401 | 403 | 503;
  code: AuthErrorCode;
  detail: string;
}

export function isPasswordFailure(result: { ok: boolean }): result is PasswordValidationFailure {
  return result.ok === false;
}

/**
 * Validates self-service password change payloads fail-closed:
 * - Rejects cross-account substitution fields (`email`, `user_id`, `id`, `access_token`, `refresh_token`, `role`)
 * - Requires `current_password`, `new_password`, and matching `confirm_password`
 * - Enforces minimum password length of 8 characters
 * - Accepts optional `nonce` for Supabase Secure Password Change reauthentication
 */
export function validateSelfPasswordChangePayload(
  rawBody: unknown
): ValidatedPasswordChangeInput | PasswordValidationFailure {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      ok: false,
      status: 400,
      code: 'CURRENT_PASSWORD_REQUIRED',
      detail: 'សូមបញ្ចូលពាក្យសម្ងាត់បច្ចុប្បន្ន។',
    };
  }

  const body = rawBody as Record<string, unknown>;

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_PASSWORD_CHANGE_SUBSTITUTION_FIELDS.has(key) && body[key] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
        detail: `Supplying "${key}" during password change is forbidden`,
      };
    }
  }

  const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
  const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';
  const rawNonce = typeof body.nonce === 'string' ? body.nonce.trim() : '';

  if (!currentPassword) {
    return {
      ok: false,
      status: 400,
      code: 'CURRENT_PASSWORD_REQUIRED',
      detail: 'សូមបញ្ចូលពាក្យសម្ងាត់បច្ចុប្បន្ន។',
    };
  }

  if (newPassword.length < MIN_SELF_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_TOO_SHORT',
      detail: 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។',
    };
  }

  if (!confirmPassword || newPassword !== confirmPassword) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_CONFIRMATION_MISMATCH',
      detail: 'ពាក្យសម្ងាត់ទាំងពីរមិនដូចគ្នាទេ',
    };
  }

  if (newPassword === currentPassword) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_SAME_AS_CURRENT',
      detail: 'ពាក្យសម្ងាត់ថ្មីត្រូវខុសពីពាក្យសម្ងាត់បច្ចុប្បន្ន។',
    };
  }

  return {
    ok: true,
    currentPassword,
    newPassword,
    ...(rawNonce ? { nonce: rawNonce } : {}),
  };
}

/**
 * Maps Supabase Auth errors returned by user-scoped `updateUser({ password, current_password, nonce })`
 * or `reauthenticate()` into deterministic, safe HTTP statuses and Khmer user messages.
 */
export function classifySupabasePasswordChangeError(err: unknown): PasswordValidationFailure {
  if (isAuthInfrastructureError(err)) {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Authentication service is temporarily unavailable',
    };
  }

  const obj = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;
  const code = String(obj.code || '').toLowerCase();
  const message = String(obj.message || err || '').toLowerCase();
  const status = typeof obj.status === 'number' ? obj.status : Number(obj.statusCode || 0);

  if (
    code === 'reauthentication_needed' ||
    message.includes('reauthentication_needed') ||
    message.includes('requires reauthentication') ||
    message.includes('reauthentication required')
  ) {
    return {
      ok: false,
      status: 403,
      code: 'PASSWORD_REAUTHENTICATION_REQUIRED',
      detail: 'ត្រូវការការផ្ទៀងផ្ទាត់ឡើងវិញតាមអ៊ីមែលមុននឹងប្ដូរពាក្យសម្ងាត់។',
    };
  }

  if (
    code === 'reauthentication_not_valid' ||
    code === 'otp_expired' ||
    message.includes('reauthentication_not_valid') ||
    message.includes('invalid nonce') ||
    message.includes('nonce')
  ) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_REAUTHENTICATION_INVALID',
      detail: 'លេខកូដផ្ទៀងផ្ទាត់ឡើងវិញមិនត្រឹមត្រូវ ឬបានផុតកំណត់។',
    };
  }

  if (
    code === 'invalid_credentials' ||
    code === 'invalid_grant' ||
    message.includes('current password') ||
    message.includes('current_password') ||
    message.includes('invalid login credentials') ||
    message.includes('invalid credentials')
  ) {
    return {
      ok: false,
      status: 400,
      code: 'CURRENT_PASSWORD_INVALID',
      detail: 'ពាក្យសម្ងាត់បច្ចុប្បន្នមិនត្រឹមត្រូវ។',
    };
  }

  if (
    code === 'same_password' ||
    message.includes('same_password') ||
    message.includes('different from the old password')
  ) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_SAME_AS_CURRENT',
      detail: 'ពាក្យសម្ងាត់ថ្មីត្រូវខុសពីពាក្យសម្ងាត់បច្ចុប្បន្ន។',
    };
  }

  if (
    code === 'weak_password' ||
    message.includes('at least 8') ||
    message.includes('password should be at least') ||
    message.includes('weak_password')
  ) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_TOO_SHORT',
      detail: 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។',
    };
  }

  if (
    status === 401 ||
    code === 'session_not_found' ||
    code === 'session_expired' ||
    code === 'bad_jwt' ||
    message.includes('session_not_found') ||
    message.includes('jwt expired') ||
    message.includes('invalid jwt') ||
    message.includes('auth session missing')
  ) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'សម័យចូលគណនីបានផុតកំណត់។ សូមចូលគណនីម្ដងទៀត។',
    };
  }

  return {
    ok: false,
    status: 400,
    code: 'PASSWORD_CHANGE_FAILED',
    detail: 'មានបញ្ហាក្នុងការផ្លាស់ប្ដូរពាក្យសម្ងាត់',
  };
}

/**
 * Validates trusted server-side Supabase Auth identity data for a target user
 * BEFORE allowing promotion to `role = 'admin'`.
 * Rejects anonymous users, Google-only / OAuth-only users, accounts lacking an explicit
 * `'email'` password identity, and accounts with unverified emails.
 * NEVER trusts email domain or client-writable `user_metadata`.
 */
export function evaluateAdminPromotionEligibility(
  targetAuthUser: SupabaseAuthUserLike | null | undefined
): { ok: true; providers: string[] } | PasswordValidationFailure {
  if (!targetAuthUser || typeof targetAuthUser.id !== 'string' || !targetAuthUser.id.trim()) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_PROMOTION_INELIGIBLE',
      detail: 'មិនអាចផ្ទៀងផ្ទាត់អត្តសញ្ញាណគណនីគោលដៅសម្រាប់តួនាទីអ្នកគ្រប់គ្រងបានទេ។',
    };
  }

  if (targetAuthUser.is_anonymous === true) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_PROMOTION_INELIGIBLE',
      detail: 'មិនអាចដំឡើងគណនីអនាមិកទៅជាអ្នកគ្រប់គ្រងបានទេ។',
    };
  }

  const eligibility = evaluateAccountPasswordEligibility(targetAuthUser);
  if (!eligibility.explicitProvidersKnown || !eligibility.hasPasswordIdentity) {
    if (eligibility.isGoogleOnly || eligibility.isOAuthOnly) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_PROMOTION_OAUTH_ONLY_FORBIDDEN',
        detail: 'មិនអាចដំឡើងគណនី Google-only ទៅជាអ្នកគ្រប់គ្រងបានទេ។',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_PROMOTION_PASSWORD_REQUIRED',
      detail: 'គណនីត្រូវតែមានអត្តសញ្ញាណអ៊ីមែល និងពាក្យសម្ងាត់មុននឹងដំឡើងជាអ្នកគ្រប់គ្រង។',
    };
  }

  // Corroborate app_metadata if also present alongside identities (fail closed on contradictions)
  if (
    targetAuthUser.app_metadata &&
    typeof targetAuthUser.app_metadata === 'object' &&
    Array.isArray(targetAuthUser.app_metadata.providers)
  ) {
    const metaProviders = targetAuthUser.app_metadata.providers
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().toLowerCase());
    if (!metaProviders.includes('email')) {
      const isOAuthMeta = metaProviders.some(
        (p) => KNOWN_OAUTH_IDENTITY_PROVIDERS.has(p) || isOAuthAmrMethod(p)
      );
      return {
        ok: false,
        status: 403,
        code: isOAuthMeta ? 'ADMIN_PROMOTION_OAUTH_ONLY_FORBIDDEN' : 'ADMIN_PROMOTION_PASSWORD_REQUIRED',
        detail: isOAuthMeta
          ? 'មិនអាចដំឡើងគណនី Google-only ទៅជាអ្នកគ្រប់គ្រងបានទេ។'
          : 'គណនីត្រូវតែមានអត្តសញ្ញាណអ៊ីមែល និងពាក្យសម្ងាត់មុននឹងដំឡើងជាអ្នកគ្រប់គ្រង។',
      };
    }
  }

  if (isSyntheticLegacyEmail(targetAuthUser.email)) {
    return {
      ok: false,
      status: 403,
      code: 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE',
      detail: 'គណនីចាស់ដែលប្រើអ៊ីមែលសិប្បនិម្មិតមិនទាន់មានអ៊ីមែលពិតដែលបានផ្ទៀងផ្ទាត់ទេ មិនអាចដំឡើងជាអ្នកគ្រប់គ្រងបានឡើយ។',
    };
  }

  const hasVerifiedEmail = Boolean(
    (typeof targetAuthUser.email_confirmed_at === 'string' &&
      targetAuthUser.email_confirmed_at.trim().length > 0) ||
      (typeof targetAuthUser.confirmed_at === 'string' &&
        targetAuthUser.confirmed_at.trim().length > 0)
  );
  if (!hasVerifiedEmail) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_PROMOTION_EMAIL_UNVERIFIED',
      detail: 'គណនីត្រូវតែមានអ៊ីមែលដែលបានផ្ទៀងផ្ទាត់មុននឹងដំឡើងជាអ្នកគ្រប់គ្រង។',
    };
  }

  return { ok: true, providers: eligibility.providers };
}

/**
 * Authorizes an already-verified request user for admin-only operations.
 * Trusts ONLY the verified `user.role === 'admin'` resolved from `public.profiles.role`
 * AND requires `user.admin_session_verified === true` (password-authenticated session).
 */
export function authorizeAdminUser(
  user:
    | (Pick<VerifiedAuthUser, 'role'> &
        Partial<Pick<VerifiedAuthUser, 'auth_methods' | 'admin_session_verified'>>)
    | null
    | undefined
): { ok: true } | AuthVerificationFailure {
  if (!user || !isValidAppRole(user.role)) {
    return {
      ok: false,
      status: 401,
      code: 'AUTH_TOKEN_INVALID',
      detail: 'Authentication required',
    };
  }

  if (user.role !== 'admin') {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_ADMIN_REQUIRED',
      detail: 'Admin access required',
    };
  }

  if (user.admin_session_verified !== true) {
    const hasOAuth =
      Array.isArray(user.auth_methods) && user.auth_methods.some((m) => isOAuthAmrMethod(m));
    return {
      ok: false,
      status: 403,
      code: hasOAuth ? 'ADMIN_OAUTH_FORBIDDEN' : 'ADMIN_AUTH_METHOD_FORBIDDEN',
      detail: hasOAuth
        ? 'Administrator accounts cannot access WSD APP using OAuth authentication'
        : 'Administrator access requires a verified password-authenticated session',
    };
  }

  return { ok: true };
}

export interface SanitizedSelfProfileResult {
  ok: true;
  updates: Record<string, any>;
}

/**
 * Strictly allowlists ordinary editable fields for `PUT /api/profiles/me` and
 * explicitly rejects unauthorized privilege/role, email, or password modification attempts with HTTP 403.
 */
export function sanitizeSelfProfileUpdatePayload(
  rawBody: unknown
): SanitizedSelfProfileResult | AuthVerificationFailure {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: true, updates: {} };
  }

  const body = rawBody as Record<string, any>;

  // Explicitly fail closed if a client attempts to escalate or modify role/privilege fields
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_SELF_PROFILE_FIELDS.has(key) && body[key] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'ROLE_MODIFICATION_FORBIDDEN',
        detail: `Modifying protected field "${key}" is forbidden`,
      };
    }
    if (FORBIDDEN_EMAIL_SELF_PROFILE_FIELDS.has(key) && body[key] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'EMAIL_MODIFICATION_FORBIDDEN',
        detail: 'Account email cannot be modified through profile updates',
      };
    }
    if (FORBIDDEN_PASSWORD_SELF_PROFILE_FIELDS.has(key) && body[key] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'PASSWORD_MODIFICATION_FORBIDDEN',
        detail: 'Password changes must use the secure password-change endpoint',
      };
    }
  }

  const updates: Record<string, any> = {};
  for (const field of SELF_PROFILE_EDITABLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field) && body[field] !== undefined) {
      updates[field] = body[field];
    }
  }

  return {
    ok: true,
    updates,
  };
}

export const NON_REFRESHABLE_SESSION_SENTINEL = '__wsd_no_refresh_token__';

export interface UserScopedAuthClientLike {
  auth: {
    setSession: (session: { access_token: string; refresh_token: string }) => Promise<{
      data: {
        user?: { id?: string | null } | null;
        session?: { access_token?: string | null } | null;
      } | null;
      error: unknown | null;
    }>;
    updateUser: (attributes: {
      password: string;
      current_password?: string;
      nonce?: string;
    }) => Promise<{
      data: { user?: { id?: string | null } | null } | null;
      error: unknown | null;
    }>;
    reauthenticate: () => Promise<{
      data?: unknown;
      error: unknown | null;
    }>;
    signInWithPassword?: (credentials: { email: string; password: string }) => Promise<{
      data: {
        user?: { id?: string | null; email?: string | null } | null;
        session?: { access_token?: string | null } | null;
      } | null;
      error: unknown | null;
    }>;
    signOut?: (options?: { scope?: 'global' | 'local' | 'others' }) => Promise<{
      error: unknown | null;
    }>;
  };
}

export async function executeUserScopedPasswordChange(params: {
  verifiedUser: Pick<
    VerifiedAuthUser,
    'id' | 'has_password_identity' | 'is_google_only' | 'auth_providers'
  >;
  authHeader: string | null | undefined;
  rawBody: unknown;
  createUserScopedClient: () => UserScopedAuthClientLike;
}): Promise<{ ok: true } | PasswordValidationFailure> {
  const eligibility = assertSelfPasswordChangeEligible(params.verifiedUser);
  if (isAuthFailure(eligibility)) {
    return eligibility;
  }

  const validated = validateSelfPasswordChangePayload(params.rawBody);
  if (!validated.ok) {
    return validated;
  }

  const extracted = extractBearerToken(params.authHeader);
  if (isAuthFailure(extracted)) {
    return extracted;
  }

  try {
    const userAuthClient = params.createUserScopedClient();
    const { data: sessionData, error: sessionError } = await userAuthClient.auth.setSession({
      access_token: extracted.token,
      refresh_token: NON_REFRESHABLE_SESSION_SENTINEL,
    });

    if (sessionError) {
      return classifySupabasePasswordChangeError(sessionError);
    }

    if (
      !sessionData?.user?.id ||
      sessionData.user.id !== params.verifiedUser.id ||
      !sessionData.session?.access_token ||
      sessionData.session.access_token !== extracted.token
    ) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_SESSION_MISMATCH',
        detail: 'Session identity mismatch detected during password change',
      };
    }

    const updateAttributes: { password: string; current_password: string; nonce?: string } = {
      password: validated.newPassword,
      current_password: validated.currentPassword,
      ...(validated.nonce ? { nonce: validated.nonce } : {}),
    };

    const { data: updatedData, error: updateError } =
      await userAuthClient.auth.updateUser(updateAttributes);

    if (updateError) {
      return classifySupabasePasswordChangeError(updateError);
    }

    if (updatedData?.user?.id && updatedData.user.id !== params.verifiedUser.id) {
      return {
        ok: false,
        status: 403,
        code: 'AUTH_SESSION_MISMATCH',
        detail: 'Account identity mismatch detected during password update',
      };
    }

    return { ok: true };
  } catch (err) {
    return classifySupabasePasswordChangeError(err);
  }
}

export async function executeUserScopedPasswordReauthentication(params: {
  verifiedUser: Pick<
    VerifiedAuthUser,
    'id' | 'has_password_identity' | 'is_google_only' | 'auth_providers'
  >;
  authHeader: string | null | undefined;
  rawBody?: unknown;
  createUserScopedClient: () => UserScopedAuthClientLike;
}): Promise<{ ok: true } | PasswordValidationFailure> {
  const eligibility = assertSelfPasswordChangeEligible(params.verifiedUser);
  if (isAuthFailure(eligibility)) {
    return eligibility;
  }

  if (params.rawBody && typeof params.rawBody === 'object' && !Array.isArray(params.rawBody)) {
    const body = params.rawBody as Record<string, unknown>;
    for (const key of Object.keys(body)) {
      if (FORBIDDEN_PASSWORD_CHANGE_SUBSTITUTION_FIELDS.has(key) && body[key] !== undefined) {
        return {
          ok: false,
          status: 403,
          code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
          detail: `Supplying "${key}" during reauthentication is forbidden`,
        };
      }
    }
  }

  const extracted = extractBearerToken(params.authHeader);
  if (isAuthFailure(extracted)) {
    return extracted;
  }

  try {
    const userAuthClient = params.createUserScopedClient();
    const { data: sessionData, error: sessionError } = await userAuthClient.auth.setSession({
      access_token: extracted.token,
      refresh_token: NON_REFRESHABLE_SESSION_SENTINEL,
    });

    if (sessionError) {
      return classifySupabasePasswordChangeError(sessionError);
    }

    if (
      !sessionData?.user?.id ||
      sessionData.user.id !== params.verifiedUser.id ||
      !sessionData.session?.access_token ||
      sessionData.session.access_token !== extracted.token
    ) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_SESSION_MISMATCH',
        detail: 'Session identity mismatch detected during reauthentication',
      };
    }

    const { error: reauthError } = await userAuthClient.auth.reauthenticate();
    if (reauthError) {
      return classifySupabasePasswordChangeError(reauthError);
    }

    return { ok: true };
  } catch (err) {
    return classifySupabasePasswordChangeError(err);
  }
}

export interface TrustedSessionIdentity {
  sessionId: string | null;
  primaryPasswordAuthAt: number | null;
  jwtIssuedAt: number | null;
}

/**
 * Extracts trusted session metadata from a JWT that has ALREADY been cryptographically verified
 * by Supabase Auth (`getUser(token)`).
 *
 * Security rationale (Phase 03.2.4D.2.4):
 * - JWT `iat` MUST NOT be relied upon alone for fresh-session enforcement because refreshing
 *   an old session via `refresh_token` mints a new access token with a fresh `iat`.
 * - Supabase preserves the original `amr[method='password'].timestamp` and `session_id`
 *   across refreshes, making them the authoritative signals for post-promotion / post-reset
 *   fresh-session enforcement once a persistent timestamp column is migrated.
 */
export function extractTrustedSessionIdentity(
  claims: DecodedJwtClaims | null | undefined
): TrustedSessionIdentity {
  const sessionId =
    typeof claims?.session_id === 'string' && claims.session_id.trim().length > 0
      ? claims.session_id.trim()
      : null;
  const jwtIssuedAt =
    typeof claims?.iat === 'number' && Number.isFinite(claims.iat) && claims.iat > 0
      ? claims.iat
      : null;

  let primaryPasswordAuthAt: number | null = null;
  const parsedAmr = parseVerifiedSupabaseAmr(claims?.amr);
  if (parsedAmr.ok) {
    for (const entry of parsedAmr.entries) {
      if (entry.method === APPROVED_ADMIN_PRIMARY_AMR) {
        if (primaryPasswordAuthAt === null || entry.timestamp > primaryPasswordAuthAt) {
          primaryPasswordAuthAt = entry.timestamp;
        }
      }
    }
  }

  return {
    sessionId,
    primaryPasswordAuthAt,
    jwtIssuedAt,
  };
}

/**
 * Evaluates whether a verified session satisfies a required fresh-authentication cutoff
 * (e.g. after administrator promotion or password recovery).
 * Intentionally ignores JWT `iat` so refreshed pre-cutoff sessions cannot bypass enforcement.
 */
export function evaluateFreshSessionRequirement(params: {
  claims: DecodedJwtClaims | null | undefined;
  minPasswordAuthAtSeconds: number;
  revokedSessionIds?: ReadonlySet<string> | readonly string[] | null;
  requireSessionId?: boolean;
}): { ok: true; identity: TrustedSessionIdentity } | AuthVerificationFailure {
  const identity = extractTrustedSessionIdentity(params.claims);

  if (params.requireSessionId !== false && !identity.sessionId) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_REAUTH_REQUIRED',
      detail: 'Session identity is missing; please sign in again',
    };
  }

  if (identity.sessionId && params.revokedSessionIds) {
    const isRevoked =
      params.revokedSessionIds instanceof Set
        ? params.revokedSessionIds.has(identity.sessionId)
        : Array.isArray(params.revokedSessionIds) &&
          params.revokedSessionIds.includes(identity.sessionId);
    if (isRevoked) {
      return {
        ok: false,
        status: 401,
        code: 'SESSION_REAUTH_REQUIRED',
        detail: 'Session has been revoked; please sign in again',
      };
    }
  }

  if (
    identity.primaryPasswordAuthAt === null ||
    identity.primaryPasswordAuthAt < params.minPasswordAuthAtSeconds
  ) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_REAUTH_REQUIRED',
      detail: 'Fresh password authentication is required for this session',
    };
  }

  return { ok: true, identity };
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds?: number;
}

export interface RateLimiterLike {
  check: (key: string) => RateLimitCheckResult;
}

/**
 * Best-effort in-memory sliding-window rate limiter.
 * Protects single-process bursts immediately, but is NOT durable or shared across
 * Cloudflare Worker isolates or Node restarts (callers must NOT claim distributed enforcement
 * from this alone).
 */
export function createInMemorySlidingWindowRateLimiter(options: {
  maxRequests: number;
  windowMs: number;
  maxTrackedKeys?: number;
  nowMs?: () => number;
}): RateLimiterLike {
  const buckets = new Map<string, number[]>();
  const maxTrackedKeys = options.maxTrackedKeys ?? 500;
  const nowFn = options.nowMs ?? (() => Date.now());

  return {
    check(key: string): RateLimitCheckResult {
      const now = nowFn();
      const cutoff = now - options.windowMs;
      const existing = buckets.get(key) || [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length >= options.maxRequests) {
        buckets.set(key, active);
        const oldestActive = active[0];
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldestActive + options.windowMs - now) / 1000)
        );
        return { allowed: false, retryAfterSeconds };
      }

      active.push(now);
      if (!buckets.has(key) && buckets.size >= maxTrackedKeys) {
        const firstKey = buckets.keys().next().value;
        if (firstKey !== undefined) {
          buckets.delete(firstKey);
        }
      }
      buckets.set(key, active);
      return { allowed: true };
    },
  };
}

export interface AdminResetFailure {
  ok: false;
  status: 400 | 401 | 403 | 404 | 429 | 503;
  code: AuthErrorCode;
  detail: string;
  retryAfterSeconds?: number;
}

export function isAdminResetFailure(result: { ok: boolean }): result is AdminResetFailure {
  return result.ok === false;
}

const FORBIDDEN_ADMIN_RESET_SUBSTITUTION_FIELDS = new Set([
  'email',
  'new_email',
  'id',
  'user_id',
  'target_user_id',
  'admin_email',
  'admin_id',
  'access_token',
  'refresh_token',
  'role',
  'is_admin',
]);

const WEAK_OWNERSHIP_VERIFICATION_METHODS = new Set([
  'telegram',
  'telegram_message',
  'email',
  'email_only',
  'username',
  'username_only',
  'chat',
  'phone',
  'manual',
  'admin_confirmed',
  'self_declared',
]);

export interface ValidatedAdminPasswordResetInput {
  ok: true;
  adminCurrentPassword: string;
  newPassword: string;
  ownershipVerificationToken: string | null;
  ownershipVerificationMethod: string | null;
}

/**
 * Strictly validates `PUT /api/profiles/:id/reset-password` payloads fail-closed:
 * - Rejects cross-account / admin substitution fields
 * - Requires fresh administrator password (`admin_current_password`)
 * - Enforces minimum 8-character `new_password` and exact `confirm_password` match
 * - Rejects legacy single-field `{ password }` payloads
 */
export function validateAdminPasswordResetPayload(
  rawBody: unknown
): ValidatedAdminPasswordResetInput | AdminResetFailure {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return {
      ok: false,
      status: 400,
      code: 'ADMIN_REAUTH_REQUIRED',
      detail: 'ត្រូវការពាក្យសម្ងាត់បច្ចុប្បន្នរបស់អ្នកគ្រប់គ្រងដើម្បីផ្ទៀងផ្ទាត់ឡើងវិញ។',
    };
  }

  const body = rawBody as Record<string, unknown>;

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_ADMIN_RESET_SUBSTITUTION_FIELDS.has(key) && body[key] !== undefined) {
      return {
        ok: false,
        status: 403,
        code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
        detail: `Supplying "${key}" during administrator password recovery is forbidden`,
      };
    }
  }

  const adminCurrentPassword =
    typeof body.admin_current_password === 'string' ? body.admin_current_password : '';
  const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
  const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';
  const ownershipVerificationToken =
    typeof body.ownership_verification_token === 'string' &&
    body.ownership_verification_token.trim().length > 0
      ? body.ownership_verification_token.trim()
      : null;
  const ownershipVerificationMethod =
    typeof body.ownership_verification_method === 'string' &&
    body.ownership_verification_method.trim().length > 0
      ? body.ownership_verification_method.trim().toLowerCase()
      : null;

  if (!adminCurrentPassword) {
    return {
      ok: false,
      status: 400,
      code: 'ADMIN_REAUTH_REQUIRED',
      detail: 'ត្រូវការពាក្យសម្ងាត់បច្ចុប្បន្នរបស់អ្នកគ្រប់គ្រងដើម្បីផ្ទៀងផ្ទាត់ឡើងវិញ។',
    };
  }

  if (newPassword.length < MIN_SELF_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_TOO_SHORT',
      detail: 'សូមប្រើពាក្យសម្ងាត់យ៉ាងតិច ៨ តួអក្សរ។',
    };
  }

  if (!confirmPassword || newPassword !== confirmPassword) {
    return {
      ok: false,
      status: 400,
      code: 'PASSWORD_CONFIRMATION_MISMATCH',
      detail: 'ពាក្យសម្ងាត់ទាំងពីរមិនដូចគ្នាទេ',
    };
  }

  return {
    ok: true,
    adminCurrentPassword,
    newPassword,
    ownershipVerificationToken,
    ownershipVerificationMethod,
  };
}

/**
 * Evaluates trusted server-side target profile and Supabase Auth identities before
 * administrator-assisted password recovery:
 * - Rejects self-resets and administrator-to-administrator resets
 * - Rejects unknown, anonymous, Google-only / OAuth-only, passwordless, or unverified targets
 */
export function evaluateAdminPasswordResetTargetEligibility(params: {
  adminUserId: string;
  targetUserId: string;
  targetProfile: ProfileRowLike | null | undefined;
  targetAuthUser: SupabaseAuthUserLike | null | undefined;
}): { ok: true; targetRole: 'user'; providers: string[] } | AdminResetFailure {
  const cleanAdminId = String(params.adminUserId || '').trim();
  const cleanTargetId = String(params.targetUserId || '').trim();

  if (!cleanTargetId) {
    return {
      ok: false,
      status: 404,
      code: 'TARGET_USER_NOT_FOUND',
      detail: 'Target account not found',
    };
  }

  if (cleanAdminId && cleanTargetId === cleanAdminId) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_SELF_RESET_FORBIDDEN',
      detail: 'អ្នកគ្រប់គ្រងមិនអាចប្ដូរពាក្យសម្ងាត់ខ្លួនឯងតាមមុខងារសង្គ្រោះគណនីនេះបានទេ។',
    };
  }

  if (!params.targetProfile || typeof params.targetProfile !== 'object') {
    return {
      ok: false,
      status: 404,
      code: 'TARGET_USER_NOT_FOUND',
      detail: 'Target account profile not found',
    };
  }

  if (!isValidAppRole(params.targetProfile.role)) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_PROFILE_ROLE',
      detail: 'Target account contains an unsupported authorization role',
    };
  }

  if (params.targetProfile.role === 'admin') {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_TO_ADMIN_RESET_FORBIDDEN',
      detail: 'មិនអនុញ្ញាតឱ្យអ្នកគ្រប់គ្រងកំណត់ពាក្យសម្ងាត់អ្នកគ្រប់គ្រងផ្សេងទៀតឡើងវិញទេ។',
    };
  }

  const targetAuthUser = params.targetAuthUser;
  if (!targetAuthUser || typeof targetAuthUser.id !== 'string' || !targetAuthUser.id.trim()) {
    return {
      ok: false,
      status: 404,
      code: 'TARGET_USER_NOT_FOUND',
      detail: 'Target authentication account not found',
    };
  }

  if (targetAuthUser.id !== cleanTargetId) {
    return {
      ok: false,
      status: 403,
      code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
      detail: 'Target account identity mismatch detected',
    };
  }

  if (targetAuthUser.is_anonymous === true) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_RESET_TARGET_INELIGIBLE',
      detail: 'មិនអាចកំណត់ពាក្យសម្ងាត់ឡើងវិញសម្រាប់គណនីអនាមិកបានទេ។',
    };
  }

  const eligibility = evaluateAccountPasswordEligibility(targetAuthUser);
  if (!eligibility.explicitProvidersKnown || !eligibility.hasPasswordIdentity) {
    if (eligibility.isGoogleOnly || eligibility.isOAuthOnly) {
      return {
        ok: false,
        status: 403,
        code: 'ADMIN_RESET_OAUTH_ONLY_FORBIDDEN',
        detail: 'មិនអាចបង្កើត ឬកំណត់ពាក្យសម្ងាត់សម្រាប់គណនី Google-only បានទេ។',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_RESET_PASSWORD_IDENTITY_REQUIRED',
      detail: 'គណនីគោលដៅមិនមានអត្តសញ្ញាណពាក្យសម្ងាត់ដែលអាចសង្គ្រោះបានទេ។',
    };
  }

  // Corroborate server app_metadata.providers if present (fail closed on contradictions)
  if (
    targetAuthUser.app_metadata &&
    typeof targetAuthUser.app_metadata === 'object' &&
    Array.isArray(targetAuthUser.app_metadata.providers)
  ) {
    const metaProviders = targetAuthUser.app_metadata.providers
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim().toLowerCase());
    if (!metaProviders.includes('email')) {
      const isOAuthMeta = metaProviders.some(
        (p) => KNOWN_OAUTH_IDENTITY_PROVIDERS.has(p) || isOAuthAmrMethod(p)
      );
      return {
        ok: false,
        status: 403,
        code: isOAuthMeta
          ? 'ADMIN_RESET_OAUTH_ONLY_FORBIDDEN'
          : 'ADMIN_RESET_PASSWORD_IDENTITY_REQUIRED',
        detail: isOAuthMeta
          ? 'មិនអាចបង្កើត ឬកំណត់ពាក្យសម្ងាត់សម្រាប់គណនី Google-only បានទេ។'
          : 'គណនីគោលដៅមិនមានអត្តសញ្ញាណពាក្យសម្ងាត់ដែលអាចសង្គ្រោះបានទេ។',
      };
    }
  }

  if (isSyntheticLegacyEmail(targetAuthUser.email)) {
    return {
      ok: false,
      status: 403,
      code: 'LEGACY_SYNTHETIC_EMAIL_NOT_ELIGIBLE',
      detail: 'គណនីចាស់ដែលប្រើអ៊ីមែលសិប្បនិម្មិតមិនទាន់មានអ៊ីមែលពិតដែលបានផ្ទៀងផ្ទាត់ទេ មិនអាចកំណត់ពាក្យសម្ងាត់ឡើងវិញតាមមុខងារនេះបានឡើយ។',
    };
  }

  const hasVerifiedEmail = Boolean(
    (typeof targetAuthUser.email_confirmed_at === 'string' &&
      targetAuthUser.email_confirmed_at.trim().length > 0) ||
      (typeof targetAuthUser.confirmed_at === 'string' &&
        targetAuthUser.confirmed_at.trim().length > 0)
  );
  if (!hasVerifiedEmail) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_RESET_EMAIL_UNVERIFIED',
      detail: 'គណនីគោលដៅមិនទាន់បានផ្ទៀងផ្ទាត់អ៊ីមែលទេ មិនអាចកំណត់ពាក្យសម្ងាត់ឡើងវិញបានឡើយ។',
    };
  }

  return {
    ok: true,
    targetRole: 'user',
    providers: eligibility.providers,
  };
}

/**
 * Verifies fresh administrator password credentials using an isolated public-key Supabase Auth
 * client bound strictly to the authenticated administrator's server-verified email and user ID.
 * Never logs or returns passwords or session tokens.
 */
export async function verifyFreshAdminReauthentication(params: {
  verifiedAdmin: Pick<
    VerifiedAuthUser,
    'id' | 'email' | 'role' | 'admin_session_verified' | 'auth_methods'
  >;
  adminCurrentPassword: string;
  createUserScopedClient: () => UserScopedAuthClientLike;
}): Promise<{ ok: true } | AdminResetFailure> {
  const adminCheck = authorizeAdminUser(params.verifiedAdmin);
  if (isAuthFailure(adminCheck)) {
    return adminCheck;
  }

  const trustedAdminEmail =
    typeof params.verifiedAdmin.email === 'string' ? params.verifiedAdmin.email.trim().toLowerCase() : '';
  if (!trustedAdminEmail) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
      detail: 'Verified administrator email is required for reauthentication',
    };
  }

  if (!params.adminCurrentPassword) {
    return {
      ok: false,
      status: 400,
      code: 'ADMIN_REAUTH_REQUIRED',
      detail: 'ត្រូវការពាក្យសម្ងាត់បច្ចុប្បន្នរបស់អ្នកគ្រប់គ្រងដើម្បីផ្ទៀងផ្ទាត់ឡើងវិញ។',
    };
  }

  try {
    const authClient = params.createUserScopedClient();
    if (typeof authClient?.auth?.signInWithPassword !== 'function') {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Administrator reauthentication service is unavailable',
      };
    }

    const { data, error } = await authClient.auth.signInWithPassword({
      email: trustedAdminEmail,
      password: params.adminCurrentPassword,
    });

    if (error) {
      if (isAuthInfrastructureError(error)) {
        return {
          ok: false,
          status: 503,
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service is temporarily unavailable',
        };
      }
      return {
        ok: false,
        status: 401,
        code: 'ADMIN_REAUTH_INVALID',
        detail: 'ពាក្យសម្ងាត់បច្ចុប្បន្នរបស់អ្នកគ្រប់គ្រងមិនត្រឹមត្រូវ។',
      };
    }

    const signedInUserId = data?.user?.id;
    if (!signedInUserId || signedInUserId !== params.verifiedAdmin.id) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_SESSION_MISMATCH',
        detail: 'Administrator identity mismatch detected during reauthentication',
      };
    }

    // Best-effort cleanup of the throwaway verification session in memory
    if (typeof authClient.auth.signOut === 'function') {
      try {
        await authClient.auth.signOut({ scope: 'local' });
      } catch {
        // Ignore cleanup failure on ephemeral in-memory client
      }
    }

    return { ok: true };
  } catch (err) {
    if (isAuthInfrastructureError(err)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service is temporarily unavailable',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Unable to verify administrator credentials right now',
    };
  }
}

export interface AdminResetSecurityControlsState {
  persistentOwnershipVerifierAvailable: boolean;
  distributedRateLimitAvailable: boolean;
  targetSessionRevocationAvailable: boolean;
}

export const DEFAULT_DISABLED_ADMIN_RESET_CONTROLS: Readonly<AdminResetSecurityControlsState> = {
  persistentOwnershipVerifierAvailable: false,
  distributedRateLimitAvailable: false,
  targetSessionRevocationAvailable: false,
};

export interface ExecuteAdminPasswordResetPolicyParams {
  verifiedAdmin: Pick<
    VerifiedAuthUser,
    'id' | 'email' | 'role' | 'admin_session_verified' | 'auth_methods'
  >;
  targetUserId: string;
  rawBody: unknown;
  checkRateLimit: (adminId: string, targetUserId: string) => RateLimitCheckResult;
  getTargetProfileById: (
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  getTargetAuthUserById: (
    userId: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  createUserScopedClient: () => UserScopedAuthClientLike;
  verifyIndependentOwnership: (params: {
    targetUserId: string;
    token: string;
    method: string | null;
  }) => Promise<{ verified: boolean; reason?: string }>;
  getSecurityControlsState: () => AdminResetSecurityControlsState;
  updateTargetPassword: (
    targetUserId: string,
    newPassword: string
  ) => Promise<{ error: unknown | null }>;
  revokeTargetUserSessions: (targetUserId: string) => Promise<{ revoked: boolean; error?: unknown }>;
}

/**
 * Shared Fail-Closed Administrator Password Recovery Policy Engine (Phase 03.2.4D.2.4)
 * ------------------------------------------------------------------------------------
 * Shared identically by Express (`server/routers/profiles.ts`) and Cloudflare Worker
 * (`worker/routes/profiles.ts`).
 *
 * Enforces in strict order:
 *  1. Verified password-authenticated administrator session
 *  2. Self-reset rejection
 *  3. Payload & cross-account substitution validation (admin_current_password, min 8 chars, confirmation)
 *  4. Rate limiting (429 when burst limit exceeded)
 *  5. Trusted server-side target lookup (profiles + auth.users) & eligibility checks
 *     (rejects unknown, admin-to-admin, Google-only/OAuth-only, anonymous, passwordless, unverified)
 *  6. Fresh administrator password reauthentication via isolated user-scoped client
 *  7. Independent verified account ownership check (explicitly rejects Telegram/email/username alone)
 *  8. Fail-closed runtime controls gate (disables destructive reset when persistent ownership
 *     verification, reliable distributed rate limiting, or target session revocation is unavailable)
 */
export async function executeAdminPasswordResetPolicy(
  params: ExecuteAdminPasswordResetPolicyParams
): Promise<{ ok: true } | AdminResetFailure> {
  // 1. Verified password-authenticated admin session
  const adminCheck = authorizeAdminUser(params.verifiedAdmin);
  if (isAuthFailure(adminCheck)) {
    return adminCheck;
  }

  const targetUserId = String(params.targetUserId || '').trim();
  if (!targetUserId) {
    return {
      ok: false,
      status: 404,
      code: 'TARGET_USER_NOT_FOUND',
      detail: 'Target account not found',
    };
  }

  // 2. Reject self-resets immediately before any credential handling
  if (targetUserId === params.verifiedAdmin.id) {
    return {
      ok: false,
      status: 403,
      code: 'ADMIN_SELF_RESET_FORBIDDEN',
      detail: 'អ្នកគ្រប់គ្រងមិនអាចប្ដូរពាក្យសម្ងាត់ខ្លួនឯងតាមមុខងារសង្គ្រោះគណនីនេះបានទេ។',
    };
  }

  // 3. Validate payload, substitution guards, min length 8, and confirmation
  const validated = validateAdminPasswordResetPayload(params.rawBody);
  if (isAdminResetFailure(validated)) {
    return validated;
  }

  // 4. Rate limiting check
  const rateLimitResult = params.checkRateLimit(params.verifiedAdmin.id, targetUserId);
  if (!rateLimitResult.allowed) {
    return {
      ok: false,
      status: 429,
      code: 'ADMIN_RESET_RATE_LIMITED',
      detail: 'មានការស្នើសុំកំណត់ពាក្យសម្ងាត់ច្រើនពេក។ សូមរង់ចាំមួយភ្លែតមុនសាកល្បងម្ដងទៀត។',
      retryAfterSeconds: rateLimitResult.retryAfterSeconds ?? 60,
    };
  }

  // 5. Resolve target profile & Supabase Auth identities from trusted server-side sources
  let targetProfile: ProfileRowLike | null = null;
  let profileError: unknown = null;
  try {
    const resProfile = await params.getTargetProfileById(targetUserId);
    targetProfile = resProfile?.profile ?? null;
    profileError = resProfile?.error ?? null;
  } catch (err) {
    profileError = err;
  }

  if (profileError) {
    const errCode = String((profileError as Record<string, unknown>)?.code || '');
    if (errCode === 'PGRST116') {
      return {
        ok: false,
        status: 404,
        code: 'TARGET_USER_NOT_FOUND',
        detail: 'Target account profile not found',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'PROFILE_LOOKUP_FAILED',
      detail: 'Unable to verify target account profile right now',
    };
  }

  let targetAuthUser: SupabaseAuthUserLike | null = null;
  let authLookupError: unknown = null;
  try {
    const resAuth = await params.getTargetAuthUserById(targetUserId);
    targetAuthUser = resAuth?.user ?? null;
    authLookupError = resAuth?.error ?? null;
  } catch (err) {
    authLookupError = err;
  }

  if (authLookupError) {
    if (isAuthInfrastructureError(authLookupError)) {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service is temporarily unavailable',
      };
    }
    const errStatus = Number((authLookupError as Record<string, unknown>)?.status || 0);
    const errMsg = String((authLookupError as Record<string, unknown>)?.message || '').toLowerCase();
    if (errStatus === 404 || errMsg.includes('not found')) {
      return {
        ok: false,
        status: 404,
        code: 'TARGET_USER_NOT_FOUND',
        detail: 'Target account not found',
      };
    }
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Unable to verify target account identity right now',
    };
  }

  const targetEligibility = evaluateAdminPasswordResetTargetEligibility({
    adminUserId: params.verifiedAdmin.id,
    targetUserId,
    targetProfile,
    targetAuthUser,
  });
  if (isAdminResetFailure(targetEligibility)) {
    return targetEligibility;
  }

  // 6. Fresh administrator reauthentication
  const reauthCheck = await verifyFreshAdminReauthentication({
    verifiedAdmin: params.verifiedAdmin,
    adminCurrentPassword: validated.adminCurrentPassword,
    createUserScopedClient: params.createUserScopedClient,
  });
  if (isAdminResetFailure(reauthCheck)) {
    return reauthCheck;
  }

  // 7. Independently verified account ownership check
  // Telegram messages, email addresses, or usernames alone are NEVER sufficient.
  if (
    validated.ownershipVerificationMethod &&
    WEAK_OWNERSHIP_VERIFICATION_METHODS.has(validated.ownershipVerificationMethod)
  ) {
    return {
      ok: false,
      status: 403,
      code: 'RECOVERY_OWNERSHIP_UNVERIFIED',
      detail: 'សារ Telegram អ៊ីមែល ឬឈ្មោះគណនីតែឯងមិនគ្រប់គ្រាន់សម្រាប់ផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីទេ។',
    };
  }

  if (!validated.ownershipVerificationToken) {
    return {
      ok: false,
      status: 403,
      code: 'RECOVERY_OWNERSHIP_UNVERIFIED',
      detail: 'ត្រូវការភស្តុតាងផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីដោយឯករាជ្យមុននឹងកំណត់ពាក្យសម្ងាត់ឡើងវិញ។',
    };
  }

  let ownershipResult: { verified: boolean; reason?: string } = { verified: false };
  try {
    ownershipResult = await params.verifyIndependentOwnership({
      targetUserId,
      token: validated.ownershipVerificationToken,
      method: validated.ownershipVerificationMethod,
    });
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED',
      detail: 'ប្រព័ន្ធផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីមិនអាចប្រើប្រាស់បានទេ។ ការកំណត់ពាក្យសម្ងាត់ដោយអ្នកគ្រប់គ្រងត្រូវបានផ្អាក។',
    };
  }

  if (!ownershipResult?.verified) {
    return {
      ok: false,
      status: 403,
      code: 'RECOVERY_OWNERSHIP_UNVERIFIED',
      detail: 'មិនអាចផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីដោយឯករាជ្យបានទេ។',
    };
  }

  // 8. Fail-closed runtime controls gate: do NOT mutate target credentials unless
  // persistent ownership verification, reliable distributed rate limiting, AND
  // verified target-user session revocation are all operational.
  const controls = params.getSecurityControlsState();
  if (
    !controls ||
    controls.persistentOwnershipVerifierAvailable !== true ||
    controls.distributedRateLimitAvailable !== true ||
    controls.targetSessionRevocationAvailable !== true
  ) {
    return {
      ok: false,
      status: 503,
      code: 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED',
      detail:
        'មុខងារកំណត់ពាក្យសម្ងាត់ដោយអ្នកគ្រប់គ្រងត្រូវបានផ្អាកបណ្តោះអាសន្ន ដោយសារមិនទាន់មានប្រព័ន្ធផ្ទៀងផ្ទាត់កម្មសិទ្ធិអចិន្ត្រៃយ៍ កម្រិតកំណត់សំណើរួម និងការដកហូតសម័យគណនីគោលដៅ។',
    };
  }

  // 9. Execute password update and mandatory target session revocation
  try {
    const { error: updateError } = await params.updateTargetPassword(
      targetUserId,
      validated.newPassword
    );
    if (updateError) {
      if (isAuthInfrastructureError(updateError)) {
        return {
          ok: false,
          status: 503,
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service is temporarily unavailable',
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'PASSWORD_CHANGE_FAILED',
        detail: 'Unable to update target account password',
      };
    }
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'AUTH_SERVICE_UNAVAILABLE',
      detail: 'Authentication service is temporarily unavailable',
    };
  }

  try {
    const revocation = await params.revokeTargetUserSessions(targetUserId);
    if (!revocation?.revoked) {
      return {
        ok: false,
        status: 503,
        code: 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED',
        detail: 'Unable to revoke existing target account sessions after recovery',
      };
    }
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'ADMIN_RESET_DISABLED_SECURITY_CONTROLS_REQUIRED',
      detail: 'Unable to revoke existing target account sessions after recovery',
    };
  }

  return { ok: true };
}

/**
 * Evaluates administrator role promotion safety (Phase 03.2.4D.2.4):
 * 1. Validates trusted target account identity eligibility (rejects Google-only, passwordless,
 *    unverified email, and anonymous accounts with specific 403 codes).
 * 2. Fails closed with 503 (`ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED`) unless reliable
 *    fresh-session enforcement (blocking pre-promotion password sessions even after token refresh)
 *    is available.
 */
export function evaluateAdminRolePromotionSafety(params: {
  targetAuthUser: SupabaseAuthUserLike | null | undefined;
  freshAdminSessionEnforcementAvailable: boolean;
}): { ok: true; providers: string[] } | PasswordValidationFailure {
  const eligibility = evaluateAdminPromotionEligibility(params.targetAuthUser);
  if (isPasswordFailure(eligibility)) {
    return eligibility;
  }

  if (params.freshAdminSessionEnforcementAvailable !== true) {
    return {
      ok: false,
      status: 503,
      code: 'ADMIN_PROMOTION_DISABLED_FRESH_SESSION_REQUIRED',
      detail:
        'ការដំឡើងសិទ្ធិជាអ្នកគ្រប់គ្រងត្រូវបានផ្អាកបណ្តោះអាសន្ន រហូតដល់មានប្រព័ន្ធដកហូតសម័យចាស់ និងបង្ខំឱ្យចូលគណនីឡើងវិញ។',
    };
  }

  return eligibility;
}

/**
 * Clears ONLY authentication and authorization session keys from a Storage-like object
 * (such as browser `localStorage`), preserving unrelated offline caches and settings.
 */
export function clearAuthStorageKeys(
  storage: Pick<Storage, 'removeItem'> | null | undefined
): string[] {
  const removed: string[] = [];
  if (!storage) return removed;
  for (const key of AUTH_SESSION_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
      removed.push(key);
    } catch {
      // Ignore storage access failures
    }
  }
  return removed;
}
