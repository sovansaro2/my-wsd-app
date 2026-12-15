import {
  isAuthInfrastructureError,
  sanitizeSecurityAuditMetadata,
  type SecurityAuditContext,
  type SecurityAuditLogWriter,
  type VerifiedAuthUser,
} from './authSecurity';

/**
 * Shared Balance PIN Cryptography, Authorization Token & Policy Engine (Phase 03.2.4E.2C)
 * ---------------------------------------------------------------------------------------
 * Uses ONLY standard Web Crypto APIs (`globalThis.crypto.subtle` + `getRandomValues`) so
 * Express (Node 20+) and Cloudflare Workers (`workerd`) produce byte-for-byte identical hashes
 * and tokens without Node-specific dependencies.
 *
 * Hashing parameters:
 * - Algorithm: `pbkdf2_hmac_sha256_v1`
 * - Iterations: `100_000` (exact compatibility intersection of Cloudflare Workers Web Crypto
 *   100,000-iteration cap and `public.user_security_state` CHECK constraint >= 100,000)
 * - Salt: 16 cryptographically random bytes (32 lowercase hex chars) per PIN
 * - Pepper: server-only 256-bit+ `BALANCE_PIN_PEPPER` applied via HMAC-SHA256 before PBKDF2
 * - Comparison: constant-time XOR over full 32-byte digest
 */

export const PIN_HASH_ALGORITHM = 'pbkdf2_hmac_sha256_v1' as const;
export const PIN_PBKDF2_ITERATIONS = 100_000 as const;
export const PIN_MIN_ITERATIONS = 100_000 as const;
export const PIN_MAX_SUPPORTED_ITERATIONS = 100_000 as const;
export const PIN_SALT_BYTES = 16 as const;
export const PIN_HASH_BYTES = 32 as const;
export const PIN_MIN_PEPPER_BYTES = 32 as const;

export const PIN_AUTH_HEADER = 'X-WSD-Pin-Auth' as const;
export const PIN_AUTH_TTL_SECONDS = 120 as const;
export const PIN_MAX_ATTEMPTS = 5 as const;
export const PIN_LOCKOUT_SECONDS = 300 as const;
export const PIN_ATTEMPT_TTL_SECONDS = 30 as const;

export const PIN_VERIFY_RATE_LIMIT = {
  scope: 'pin_verify' as const,
  maxAttempts: 10,
  windowSeconds: 300,
  lockoutSeconds: 300,
};

export const PIN_UPDATE_RATE_LIMIT = {
  scope: 'pin_update' as const,
  maxAttempts: 5,
  windowSeconds: 900,
  lockoutSeconds: 900,
};

export const PIN_RESET_RATE_LIMIT = {
  scope: 'pin_reset' as const,
  maxAttempts: 5,
  windowSeconds: 900,
  lockoutSeconds: 900,
};

export type PinRateLimitScope = 'pin_verify' | 'pin_update' | 'pin_reset';

export type BalancePinErrorCode =
  | 'PIN_PEPPER_UNAVAILABLE'
  | 'PIN_SECURITY_UNAVAILABLE'
  | 'PIN_FORMAT_INVALID'
  | 'CURRENT_PIN_REQUIRED'
  | 'CURRENT_PASSWORD_REQUIRED'
  | 'CURRENT_PASSWORD_INVALID'
  | 'PIN_UNCHANGED'
  | 'PIN_NOT_CONFIGURED'
  | 'PIN_INCORRECT'
  | 'PIN_LOCKED_OUT'
  | 'PIN_RATE_LIMITED'
  | 'PIN_HASH_UNSUPPORTED'
  | 'PIN_ATTEMPT_STALE_OR_SUPERSEDED'
  | 'PIN_ATTEMPT_ALREADY_CONSUMED'
  | 'PIN_ATTEMPT_EXPIRED'
  | 'PIN_VERSION_MISMATCH'
  | 'PIN_AUTH_REQUIRED'
  | 'PIN_AUTH_INVALID'
  | 'PIN_AUTH_EXPIRED'
  | 'PIN_AUTH_USER_MISMATCH'
  | 'PIN_AUTH_SESSION_MISMATCH'
  | 'PIN_AUTH_REVOKED'
  | 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY'
  | 'ACCOUNT_SUBSTITUTION_FORBIDDEN'
  | 'AUTH_SERVICE_UNAVAILABLE';

export interface PinRateLimitResult {
  allowed: boolean;
  attempt_count: number;
  remaining_attempts: number;
  retry_after_seconds: number;
  locked_until: string | null;
}

export interface BeginPinAttemptResult {
  allowed: boolean;
  has_pin: boolean;
  attempt_id: string | null;
  pin_version: number | null;
  pin_hash: string | null;
  pin_salt: string | null;
  pin_hash_algorithm: string | null;
  pin_iterations: number | null;
  failed_attempts: number;
  locked_until: string | null;
  retry_after_seconds: number;
}

export interface CompletePinSuccessResult {
  completed: boolean;
  reason_code: string;
  pin_version: number | null;
  pin_auth_generation: number | null;
}

export interface SetUserPinResult {
  pin_version: number;
  pin_auth_generation: number;
}

export interface PinSecurityRpcDeps {
  consumeRateLimit: (params: {
    bucketKey: string;
    scope: PinRateLimitScope;
    maxAttempts: number;
    windowSeconds: number;
    lockoutSeconds: number;
  }) => Promise<{ row: PinRateLimitResult | null; error: unknown | null }>;
  beginPinAttempt: (params: {
    userId: string;
    maxAttempts?: number;
    lockoutSeconds?: number;
    attemptTtlSeconds?: number;
  }) => Promise<{ row: BeginPinAttemptResult | null; error: unknown | null }>;
  completePinSuccess: (params: {
    userId: string;
    attemptId: string;
    pinVersion: number;
  }) => Promise<{ row: CompletePinSuccessResult | null; error: unknown | null }>;
  setUserPin: (params: {
    userId: string;
    pinHash: string;
    pinSalt: string;
    pinIterations: number;
    pinHashAlgorithm?: string;
  }) => Promise<{ row: SetUserPinResult | null; error: unknown | null }>;
  writeSecurityAuditLog?: SecurityAuditLogWriter;
}

export type VerifyPasswordForUserFn = (params: {
  email: string;
  password: string;
}) => Promise<{
  verifiedUserId: string | null;
  error: unknown | null;
}>;

export interface BalancePinOperationResponse {
  status: number;
  headers?: Record<string, string>;
  body: Record<string, unknown>;
}

export interface PinAuthTokenPayload {
  v: 1;
  uid: string;
  sid: string;
  gen: number;
  ver: number;
  iat: number;
  exp: number;
}

export interface PinAuthorizationFailure {
  ok: false;
  status: number;
  code: BalancePinErrorCode;
  detail: string;
  retryAfterSeconds?: number;
  lockedUntil?: string | null;
  legacyPinReplacementRequired?: boolean;
}

export type PinAuthorizationCheckResult =
  | {
      ok: true;
      payload: PinAuthTokenPayload;
    }
  | PinAuthorizationFailure;

const PLACEHOLDER_PEPPER_PATTERNS = [
  'replace_with',
  'change_me',
  'changeme',
  'placeholder',
  'example',
  'dummy',
  'your_pepper',
  'your-pepper',
  '<secret>',
];

const HEX_PATTERN = /^[0-9a-fA-F]+$/;
const LOWER_HEX_64_PATTERN = /^[0-9a-f]{64}$/;
const LOWER_HEX_SALT_PATTERN = /^[0-9a-f]{32,128}$/;
const FOUR_DIGIT_PIN_PATTERN = /^[0-9]{4}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getSubtleCrypto(): SubtleCrypto {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API is unavailable in this runtime');
  }
  return globalThis.crypto.subtle;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !HEX_PATTERN.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array | null {
  if (typeof input !== 'string' || !input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function tryDecodeBase64Strict(input: string): Uint8Array | null {
  if (typeof input !== 'string' || input.length < 43) return null;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(input)) return null;
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

export function isValidFourDigitPin(pin: unknown): pin is string {
  return typeof pin === 'string' && FOUR_DIGIT_PIN_PATTERN.test(pin);
}

/**
 * Validates and decodes the server-only 256-bit+ `BALANCE_PIN_PEPPER`.
 * Fails closed when unset, malformed, placeholder-like, or shorter than 32 bytes.
 */
export function resolveBalancePinPepper(
  rawPepper: string | null | undefined
):
  | { ok: true; pepperBytes: Uint8Array }
  | { ok: false; status: 503; code: 'PIN_PEPPER_UNAVAILABLE'; detail: string } {
  const fail = () => ({
    ok: false as const,
    status: 503 as const,
    code: 'PIN_PEPPER_UNAVAILABLE' as const,
    detail: 'Balance PIN security configuration is temporarily unavailable',
  });

  if (typeof rawPepper !== 'string') return fail();
  const trimmed = rawPepper.trim();
  if (!trimmed) return fail();

  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_PEPPER_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return fail();
  }

  let pepperBytes: Uint8Array | null = null;
  if (trimmed.length >= 64 && trimmed.length % 2 === 0 && HEX_PATTERN.test(trimmed)) {
    pepperBytes = hexToBytes(trimmed);
  } else {
    const decodedBase64 = tryDecodeBase64Strict(trimmed);
    if (decodedBase64 && decodedBase64.length >= PIN_MIN_PEPPER_BYTES) {
      pepperBytes = decodedBase64;
    } else {
      pepperBytes = textEncoder.encode(trimmed);
    }
  }

  if (!pepperBytes || pepperBytes.length < PIN_MIN_PEPPER_BYTES) {
    return fail();
  }

  // Reject trivial single-byte / ultra-low-entropy strings
  const distinctBytes = new Set<number>();
  for (let i = 0; i < pepperBytes.length; i += 1) {
    distinctBytes.add(pepperBytes[i]);
  }
  if (distinctBytes.size < 8) {
    return fail();
  }

  return { ok: true, pepperBytes };
}

export function generateRandomPinSaltHex(): string {
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('Cryptographic random generator is unavailable');
  }
  const salt = new Uint8Array(PIN_SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  return bytesToHex(salt);
}

async function hmacSha256(keyBytes: Uint8Array, messageBytes: Uint8Array): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  const key = await subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength) as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign(
    'HMAC',
    key,
    messageBytes.buffer.slice(messageBytes.byteOffset, messageBytes.byteOffset + messageBytes.byteLength) as ArrayBuffer
  );
  return new Uint8Array(sig);
}

/**
 * Derives a 256-bit (64 lowercase hex char) PBKDF2-HMAC-SHA256 PIN hash bound to
 * `userId`, `pin`, random `saltHex`, and server-only `pepperBytes`.
 */
export async function deriveBalancePinHashHex(params: {
  userId: string;
  pin: string;
  saltHex: string;
  iterations?: number;
  pepperBytes: Uint8Array;
}): Promise<string> {
  if (!isValidFourDigitPin(params.pin)) {
    throw new Error('PIN must be exactly 4 numeric digits');
  }
  if (typeof params.userId !== 'string' || !params.userId.trim()) {
    throw new Error('Valid userId is required for PIN derivation');
  }
  const saltBytes = hexToBytes(params.saltHex);
  if (!saltBytes || saltBytes.length < PIN_SALT_BYTES || saltBytes.length > 64) {
    throw new Error('Invalid PIN salt encoding');
  }
  const iterations = params.iterations ?? PIN_PBKDF2_ITERATIONS;
  if (
    !Number.isInteger(iterations) ||
    iterations < PIN_MIN_ITERATIONS ||
    iterations > PIN_MAX_SUPPORTED_ITERATIONS
  ) {
    throw new Error('Unsupported PBKDF2 iteration count');
  }

  const pepperedInput = await hmacSha256(
    params.pepperBytes,
    textEncoder.encode(`wsd:balance-pin:v1:${params.userId.trim()}:${params.pin}`)
  );

  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    'raw',
    pepperedInput.buffer.slice(
      pepperedInput.byteOffset,
      pepperedInput.byteOffset + pepperedInput.byteLength
    ) as ArrayBuffer,
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes.buffer.slice(
        saltBytes.byteOffset,
        saltBytes.byteOffset + saltBytes.byteLength
      ) as ArrayBuffer,
      iterations,
    },
    baseKey,
    PIN_HASH_BYTES * 8
  );

  return bytesToHex(new Uint8Array(derivedBits));
}

export async function verifyBalancePinHash(params: {
  userId: string;
  pin: string;
  storedHashHex: string | null | undefined;
  storedSaltHex: string | null | undefined;
  algorithm: string | null | undefined;
  iterations: number | null | undefined;
  pepperBytes: Uint8Array;
}): Promise<{ ok: true; matched: boolean } | { ok: false; code: 'PIN_HASH_UNSUPPORTED' }> {
  if (
    params.algorithm !== PIN_HASH_ALGORITHM ||
    typeof params.storedHashHex !== 'string' ||
    !LOWER_HEX_64_PATTERN.test(params.storedHashHex) ||
    typeof params.storedSaltHex !== 'string' ||
    !LOWER_HEX_SALT_PATTERN.test(params.storedSaltHex) ||
    typeof params.iterations !== 'number' ||
    !Number.isInteger(params.iterations) ||
    params.iterations < PIN_MIN_ITERATIONS ||
    params.iterations > PIN_MAX_SUPPORTED_ITERATIONS
  ) {
    return { ok: false, code: 'PIN_HASH_UNSUPPORTED' };
  }

  const storedBytes = hexToBytes(params.storedHashHex);
  if (!storedBytes || storedBytes.length !== PIN_HASH_BYTES) {
    return { ok: false, code: 'PIN_HASH_UNSUPPORTED' };
  }

  const derivedHex = await deriveBalancePinHashHex({
    userId: params.userId,
    pin: params.pin,
    saltHex: params.storedSaltHex,
    iterations: params.iterations,
    pepperBytes: params.pepperBytes,
  });
  const derivedBytes = hexToBytes(derivedHex);
  if (!derivedBytes || derivedBytes.length !== PIN_HASH_BYTES) {
    return { ok: false, code: 'PIN_HASH_UNSUPPORTED' };
  }

  return {
    ok: true,
    matched: constantTimeEqualBytes(derivedBytes, storedBytes),
  };
}

async function derivePinAuthTokenSigningKey(pepperBytes: Uint8Array): Promise<Uint8Array> {
  return hmacSha256(pepperBytes, textEncoder.encode('wsd:pin-auth-token:v1'));
}

export async function issuePinAuthorizationToken(params: {
  userId: string;
  sessionId: string;
  pinAuthGeneration: number;
  pinVersion: number;
  pepperBytes: Uint8Array;
  nowSeconds?: number;
  ttlSeconds?: number;
}): Promise<{ token: string; expiresAt: string; expiresIn: number; payload: PinAuthTokenPayload }> {
  const nowSec = Math.floor(params.nowSeconds ?? Date.now() / 1000);
  const ttlSec = Math.max(15, Math.min(PIN_AUTH_TTL_SECONDS, Math.floor(params.ttlSeconds ?? PIN_AUTH_TTL_SECONDS)));
  const payload: PinAuthTokenPayload = {
    v: 1,
    uid: params.userId,
    sid: params.sessionId,
    gen: params.pinAuthGeneration,
    ver: params.pinVersion,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };

  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const signingKey = await derivePinAuthTokenSigningKey(params.pepperBytes);
  const signature = await hmacSha256(signingKey, textEncoder.encode(payloadB64));
  const signatureB64 = bytesToBase64Url(signature);

  return {
    token: `${payloadB64}.${signatureB64}`,
    expiresAt: new Date(payload.exp * 1000).toISOString(),
    expiresIn: ttlSec,
    payload,
  };
}

export async function verifyPinAuthorizationToken(params: {
  token: string | null | undefined;
  user: VerifiedAuthUser;
  pepperBytes: Uint8Array;
  nowSeconds?: number;
}): Promise<PinAuthorizationCheckResult> {
  const nowSec = Math.floor(params.nowSeconds ?? Date.now() / 1000);

  if (!params.user.has_balance_pin) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_NOT_CONFIGURED',
      detail: 'Balance PIN must be configured before accessing protected balance data',
      legacyPinReplacementRequired: Boolean(params.user.legacy_pin_replacement_required),
    };
  }

  if (params.user.pin_locked_until) {
    const lockedMs = Date.parse(params.user.pin_locked_until);
    if (Number.isFinite(lockedMs) && lockedMs > nowSec * 1000) {
      return {
        ok: false,
        status: 429,
        code: 'PIN_LOCKED_OUT',
        detail: 'Balance PIN verification is temporarily locked due to too many failed attempts',
        retryAfterSeconds: Math.max(1, Math.ceil((lockedMs - nowSec * 1000) / 1000)),
        lockedUntil: params.user.pin_locked_until,
      };
    }
  }

  if (typeof params.token !== 'string' || !params.token.trim()) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_REQUIRED',
      detail: 'Balance PIN verification is required to view protected financial data',
    };
  }

  const trimmed = params.token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Invalid balance PIN authorization token',
    };
  }

  const [payloadB64, sigB64] = parts;
  const sigBytes = base64UrlToBytes(sigB64);
  if (!sigBytes || sigBytes.length !== 32) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Invalid balance PIN authorization signature',
    };
  }

  const signingKey = await derivePinAuthTokenSigningKey(params.pepperBytes);
  const expectedSig = await hmacSha256(signingKey, textEncoder.encode(payloadB64));
  if (!constantTimeEqualBytes(sigBytes, expectedSig)) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Invalid balance PIN authorization signature',
    };
  }

  const payloadBytes = base64UrlToBytes(payloadB64);
  if (!payloadBytes) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Malformed balance PIN authorization token',
    };
  }

  let parsed: Partial<PinAuthTokenPayload> | null = null;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes)) as Partial<PinAuthTokenPayload>;
  } catch {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Malformed balance PIN authorization token',
    };
  }

  if (
    !parsed ||
    parsed.v !== 1 ||
    typeof parsed.uid !== 'string' ||
    typeof parsed.sid !== 'string' ||
    typeof parsed.gen !== 'number' ||
    typeof parsed.ver !== 'number' ||
    typeof parsed.iat !== 'number' ||
    typeof parsed.exp !== 'number'
  ) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Malformed balance PIN authorization claims',
    };
  }

  if (parsed.uid !== params.user.id) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_USER_MISMATCH',
      detail: 'Balance PIN authorization does not match the authenticated user',
    };
  }

  if (parsed.sid !== params.user.session_id) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_SESSION_MISMATCH',
      detail: 'Balance PIN authorization is not valid for this session',
    };
  }

  if (parsed.gen !== params.user.pin_auth_generation || parsed.ver !== params.user.pin_version) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_REVOKED',
      detail: 'Balance PIN authorization was invalidated after PIN replacement. Please verify again.',
    };
  }

  if (parsed.exp <= nowSec) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_EXPIRED',
      detail: 'Balance PIN authorization has expired. Please enter your PIN again.',
    };
  }

  if (parsed.iat > nowSec + 30 || parsed.exp - parsed.iat > PIN_AUTH_TTL_SECONDS + 5) {
    return {
      ok: false,
      status: 403,
      code: 'PIN_AUTH_INVALID',
      detail: 'Invalid balance PIN authorization lifetime',
    };
  }

  return {
    ok: true,
    payload: parsed as PinAuthTokenPayload,
  };
}

/**
 * Normalizers for E.2A database RPC return rows (handles both single object and 1-element array).
 */
function unwrapRpcRow(data: unknown): Record<string, unknown> | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  return row as Record<string, unknown>;
}

export function normalizePinRateLimitRow(data: unknown): PinRateLimitResult | null {
  const row = unwrapRpcRow(data);
  if (!row) return null;
  const allowed = row.out_allowed ?? row.allowed;
  if (typeof allowed !== 'boolean') return null;
  const attemptCount = Number(row.out_attempt_count ?? row.attempt_count ?? 0);
  const remainingAttempts = Number(row.out_remaining_attempts ?? row.remaining_attempts ?? 0);
  const retryAfterSeconds = Number(row.out_retry_after_seconds ?? row.retry_after_seconds ?? 0);
  const lockedUntil = row.out_locked_until ?? row.locked_until ?? null;
  return {
    allowed,
    attempt_count: Number.isFinite(attemptCount) ? attemptCount : 0,
    remaining_attempts: Number.isFinite(remainingAttempts) ? Math.max(0, remainingAttempts) : 0,
    retry_after_seconds: Number.isFinite(retryAfterSeconds) ? Math.max(0, retryAfterSeconds) : 0,
    locked_until: typeof lockedUntil === 'string' && lockedUntil.trim() ? lockedUntil : null,
  };
}

export function normalizeBeginPinAttemptRow(data: unknown): BeginPinAttemptResult | null {
  const row = unwrapRpcRow(data);
  if (!row) return null;
  const allowed = row.out_allowed ?? row.allowed;
  const hasPin = row.out_has_pin ?? row.has_pin;
  if (typeof allowed !== 'boolean' || typeof hasPin !== 'boolean') return null;

  const attemptIdRaw = row.out_attempt_id ?? row.attempt_id ?? null;
  const pinVersionRaw = row.out_pin_version ?? row.pin_version ?? null;
  const pinHashRaw = row.out_pin_hash ?? row.pin_hash ?? null;
  const pinSaltRaw = row.out_pin_salt ?? row.pin_salt ?? null;
  const pinAlgoRaw = row.out_pin_hash_algorithm ?? row.pin_hash_algorithm ?? null;
  const pinIterRaw = row.out_pin_iterations ?? row.pin_iterations ?? null;
  const failedAttemptsRaw = Number(row.out_failed_attempts ?? row.failed_attempts ?? 0);
  const lockedUntilRaw = row.out_locked_until ?? row.locked_until ?? null;
  const retryAfterRaw = Number(row.out_retry_after_seconds ?? row.retry_after_seconds ?? 0);

  return {
    allowed,
    has_pin: hasPin,
    attempt_id: typeof attemptIdRaw === 'string' && attemptIdRaw.trim() ? attemptIdRaw : null,
    pin_version: typeof pinVersionRaw === 'number' && Number.isInteger(pinVersionRaw) ? pinVersionRaw : null,
    pin_hash: typeof pinHashRaw === 'string' && pinHashRaw.trim() ? pinHashRaw : null,
    pin_salt: typeof pinSaltRaw === 'string' && pinSaltRaw.trim() ? pinSaltRaw : null,
    pin_hash_algorithm: typeof pinAlgoRaw === 'string' && pinAlgoRaw.trim() ? pinAlgoRaw : null,
    pin_iterations: typeof pinIterRaw === 'number' && Number.isInteger(pinIterRaw) ? pinIterRaw : null,
    failed_attempts: Number.isFinite(failedAttemptsRaw) ? Math.max(0, failedAttemptsRaw) : 0,
    locked_until: typeof lockedUntilRaw === 'string' && lockedUntilRaw.trim() ? lockedUntilRaw : null,
    retry_after_seconds: Number.isFinite(retryAfterRaw) ? Math.max(0, retryAfterRaw) : 0,
  };
}

export function normalizeCompletePinSuccessRow(data: unknown): CompletePinSuccessResult | null {
  const row = unwrapRpcRow(data);
  if (!row) return null;
  const completed = row.out_completed ?? row.completed;
  const reasonCode = row.out_reason_code ?? row.reason_code;
  if (typeof completed !== 'boolean' || typeof reasonCode !== 'string' || !reasonCode.trim()) {
    return null;
  }
  const pinVersionRaw = row.out_pin_version ?? row.pin_version ?? null;
  const pinAuthGenRaw = row.out_pin_auth_generation ?? row.pin_auth_generation ?? null;
  return {
    completed,
    reason_code: reasonCode.trim(),
    pin_version: typeof pinVersionRaw === 'number' && Number.isInteger(pinVersionRaw) ? pinVersionRaw : null,
    pin_auth_generation:
      typeof pinAuthGenRaw === 'number' && Number.isInteger(pinAuthGenRaw) ? pinAuthGenRaw : null,
  };
}

export function normalizeSetUserPinRow(data: unknown): SetUserPinResult | null {
  const row = unwrapRpcRow(data);
  if (!row) return null;
  const pinVersionRaw = row.out_pin_version ?? row.pin_version;
  const pinAuthGenRaw = row.out_pin_auth_generation ?? row.pin_auth_generation;
  if (
    typeof pinVersionRaw !== 'number' ||
    !Number.isInteger(pinVersionRaw) ||
    pinVersionRaw < 1 ||
    typeof pinAuthGenRaw !== 'number' ||
    !Number.isInteger(pinAuthGenRaw) ||
    pinAuthGenRaw < 1
  ) {
    return null;
  }
  return {
    pin_version: pinVersionRaw,
    pin_auth_generation: pinAuthGenRaw,
  };
}

async function emitPinAudit(
  writer: SecurityAuditLogWriter | undefined,
  event: {
    eventType: string;
    outcome: 'success' | 'failure' | 'blocked' | 'revoked';
    user: VerifiedAuthUser;
    reasonCode?: string | null;
    auditContext?: SecurityAuditContext;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  if (!writer) return;
  try {
    await writer({
      eventType: event.eventType,
      outcome: event.outcome,
      actorUserId: event.user.id,
      targetUserId: event.user.id,
      sessionId: event.user.session_id,
      runtime: event.auditContext?.runtime,
      reasonCode: event.reasonCode ?? null,
      metadata: sanitizeSecurityAuditMetadata({
        endpoint: event.auditContext?.endpoint,
        method: event.auditContext?.method,
        ...(event.metadata || {}),
      }),
    });
  } catch {
    // Best-effort audit logging: never disrupt fail-closed security responses
  }
}

const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store, max-age=0',
  Pragma: 'no-cache',
};

function mapCompletionFailureToResponse(
  completion: CompletePinSuccessResult
): { status: number; code: BalancePinErrorCode; detail: string } {
  switch (completion.reason_code) {
    case 'PIN_NOT_CONFIGURED':
      return {
        status: 403,
        code: 'PIN_NOT_CONFIGURED',
        detail: 'Balance PIN is not configured for this account',
      };
    case 'PIN_VERSION_MISMATCH':
      return {
        status: 409,
        code: 'PIN_VERSION_MISMATCH',
        detail: 'Balance PIN was replaced during verification. Please enter the new PIN.',
      };
    case 'PIN_ATTEMPT_ALREADY_CONSUMED':
      return {
        status: 409,
        code: 'PIN_ATTEMPT_ALREADY_CONSUMED',
        detail: 'This PIN verification attempt has already been completed',
      };
    case 'PIN_ATTEMPT_EXPIRED':
      return {
        status: 409,
        code: 'PIN_ATTEMPT_EXPIRED',
        detail: 'PIN verification attempt expired. Please try again.',
      };
    case 'PIN_ATTEMPT_STALE_OR_SUPERSEDED':
    default:
      return {
        status: 409,
        code: 'PIN_ATTEMPT_STALE_OR_SUPERSEDED',
        detail: 'A newer PIN verification attempt superseded this request. Please try again.',
      };
  }
}

async function verifyExistingPinAtomically(params: {
  user: VerifiedAuthUser;
  pin: string;
  pepperBytes: Uint8Array;
  rpc: PinSecurityRpcDeps;
  auditEventType: string;
  auditContext?: SecurityAuditContext;
}): Promise<
  | { ok: true; pinVersion: number; pinAuthGeneration: number }
  | { ok: false; response: BalancePinOperationResponse }
> {
  const beginRes = await params.rpc.beginPinAttempt({
    userId: params.user.id,
    maxAttempts: PIN_MAX_ATTEMPTS,
    lockoutSeconds: PIN_LOCKOUT_SECONDS,
    attemptTtlSeconds: PIN_ATTEMPT_TTL_SECONDS,
  });

  if (beginRes.error || !beginRes.row) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_SECURITY_UNAVAILABLE',
          detail: 'Balance PIN verification service is temporarily unavailable',
        },
      },
    };
  }

  const attempt = beginRes.row;

  if (!attempt.has_pin) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: 'PIN_NOT_CONFIGURED',
      auditContext: params.auditContext,
      metadata: { http_status: 403 },
    });
    return {
      ok: false,
      response: {
        status: 403,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_NOT_CONFIGURED',
          detail: 'Balance PIN must be set up before verification',
          legacy_pin_replacement_required: Boolean(params.user.legacy_pin_replacement_required),
        },
      },
    };
  }

  if (!attempt.allowed) {
    const retryAfter = Math.max(1, attempt.retry_after_seconds || PIN_LOCKOUT_SECONDS);
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: 'PIN_LOCKED_OUT',
      auditContext: params.auditContext,
      metadata: {
        http_status: 429,
        attempts: attempt.failed_attempts,
        remaining_attempts: 0,
        retry_after_seconds: retryAfter,
      },
    });
    return {
      ok: false,
      response: {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          'Retry-After': String(retryAfter),
        },
        body: {
          valid: false,
          code: 'PIN_LOCKED_OUT',
          detail: 'Too many incorrect PIN attempts. Please try again later.',
          retry_after_seconds: retryAfter,
          locked_until: attempt.locked_until,
          remaining_attempts: 0,
        },
      },
    };
  }

  if (!attempt.attempt_id || attempt.pin_version === null) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_SECURITY_UNAVAILABLE',
          detail: 'Unable to initialize PIN verification attempt',
        },
      },
    };
  }

  const hashCheck = await verifyBalancePinHash({
    userId: params.user.id,
    pin: params.pin,
    storedHashHex: attempt.pin_hash,
    storedSaltHex: attempt.pin_salt,
    algorithm: attempt.pin_hash_algorithm,
    iterations: attempt.pin_iterations,
    pepperBytes: params.pepperBytes,
  });

  if (!hashCheck.ok) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_HASH_UNSUPPORTED',
      auditContext: params.auditContext,
      metadata: {
        http_status: 503,
        pin_version: attempt.pin_version,
        pin_iterations: attempt.pin_iterations,
        pin_hash_algorithm: attempt.pin_hash_algorithm,
      },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_HASH_UNSUPPORTED',
          detail: 'Stored PIN parameters are incompatible with this runtime',
        },
      },
    };
  }

  if (!hashCheck.matched) {
    const remaining = Math.max(0, PIN_MAX_ATTEMPTS - attempt.failed_attempts);
    const isNowLocked = Boolean(attempt.locked_until) || remaining === 0;
    const retryAfter = isNowLocked ? Math.max(1, attempt.retry_after_seconds || PIN_LOCKOUT_SECONDS) : 0;

    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: isNowLocked ? 'blocked' : 'failure',
      user: params.user,
      reasonCode: isNowLocked ? 'PIN_LOCKED_OUT' : 'PIN_INCORRECT',
      auditContext: params.auditContext,
      metadata: {
        http_status: isNowLocked ? 429 : 401,
        attempts: attempt.failed_attempts,
        remaining_attempts: remaining,
        retry_after_seconds: isNowLocked ? retryAfter : undefined,
        pin_version: attempt.pin_version,
      },
    });

    if (isNowLocked) {
      return {
        ok: false,
        response: {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            'Retry-After': String(retryAfter),
          },
          body: {
            valid: false,
            code: 'PIN_LOCKED_OUT',
            detail: 'Too many incorrect PIN attempts. PIN verification is temporarily locked.',
            retry_after_seconds: retryAfter,
            locked_until: attempt.locked_until,
            remaining_attempts: 0,
          },
        },
      };
    }

    return {
      ok: false,
      response: {
        status: 401,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_INCORRECT',
          detail: 'Incorrect balance PIN',
          remaining_attempts: remaining,
        },
      },
    };
  }

  // Hash matched: finalize atomically via wsd_complete_pin_success (guards replay, expiry, supersession, version)
  const completeRes = await params.rpc.completePinSuccess({
    userId: params.user.id,
    attemptId: attempt.attempt_id,
    pinVersion: attempt.pin_version,
  });

  if (completeRes.error || !completeRes.row) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503, pin_version: attempt.pin_version },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_SECURITY_UNAVAILABLE',
          detail: 'Unable to complete PIN verification right now',
        },
      },
    };
  }

  if (
    !completeRes.row.completed ||
    completeRes.row.pin_version === null ||
    completeRes.row.pin_auth_generation === null
  ) {
    const mapped = mapCompletionFailureToResponse(completeRes.row);
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: mapped.code,
      auditContext: params.auditContext,
      metadata: {
        http_status: mapped.status,
        pin_version: attempt.pin_version,
      },
    });
    return {
      ok: false,
      response: {
        status: mapped.status,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: mapped.code,
          detail: mapped.detail,
        },
      },
    };
  }

  return {
    ok: true,
    pinVersion: completeRes.row.pin_version,
    pinAuthGeneration: completeRes.row.pin_auth_generation,
  };
}

async function consumePinRateLimitGuard(params: {
  user: VerifiedAuthUser;
  policy: { scope: PinRateLimitScope; maxAttempts: number; windowSeconds: number; lockoutSeconds: number };
  rpc: PinSecurityRpcDeps;
  auditEventType: string;
  auditContext?: SecurityAuditContext;
}): Promise<{ ok: true } | { ok: false; response: BalancePinOperationResponse }> {
  const rl = await params.rpc.consumeRateLimit({
    bucketKey: `${params.policy.scope}:${params.user.id}`,
    scope: params.policy.scope,
    maxAttempts: params.policy.maxAttempts,
    windowSeconds: params.policy.windowSeconds,
    lockoutSeconds: params.policy.lockoutSeconds,
  });

  if (rl.error || !rl.row) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503, scope: params.policy.scope },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          valid: false,
          code: 'PIN_SECURITY_UNAVAILABLE',
          detail: 'Security rate limiter is temporarily unavailable',
        },
      },
    };
  }

  if (!rl.row.allowed) {
    const retryAfter = Math.max(1, rl.row.retry_after_seconds || params.policy.lockoutSeconds);
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: 'PIN_RATE_LIMITED',
      auditContext: params.auditContext,
      metadata: {
        http_status: 429,
        scope: params.policy.scope,
        attempts: rl.row.attempt_count,
        remaining_attempts: 0,
        retry_after_seconds: retryAfter,
      },
    });
    return {
      ok: false,
      response: {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          'Retry-After': String(retryAfter),
        },
        body: {
          valid: false,
          code: 'PIN_RATE_LIMITED',
          detail: 'Too many PIN requests. Please wait before trying again.',
          retry_after_seconds: retryAfter,
          locked_until: rl.row.locked_until,
          remaining_attempts: 0,
        },
      },
    };
  }

  return { ok: true };
}

async function verifyFreshPasswordReauth(params: {
  user: VerifiedAuthUser;
  password: unknown;
  verifyPasswordForUser: VerifyPasswordForUserFn;
  rpc: PinSecurityRpcDeps;
  auditEventType: string;
  auditContext?: SecurityAuditContext;
}): Promise<{ ok: true } | { ok: false; response: BalancePinOperationResponse }> {
  // Never allow password injection for Google-only accounts; fail closed cleanly.
  if (params.user.is_google_only || !params.user.has_password_identity) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY',
      auditContext: params.auditContext,
      metadata: { http_status: 403 },
    });
    return {
      ok: false,
      response: {
        status: 403,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY',
          detail:
            'Google-only accounts cannot create passwords or perform password reauthentication for Balance PIN setup/reset.',
        },
      },
    };
  }

  if (typeof params.password !== 'string' || !params.password.trim() || !params.user.email) {
    return {
      ok: false,
      response: {
        status: 400,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'CURRENT_PASSWORD_REQUIRED',
          detail: 'Current account password is required to authenticate this PIN change',
        },
      },
    };
  }

  let verifyResult: { verifiedUserId: string | null; error: unknown | null };
  try {
    verifyResult = await params.verifyPasswordForUser({
      email: params.user.email,
      password: params.password,
    });
  } catch (err) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'AUTH_SERVICE_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      ok: false,
      response: {
        status: 503,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service is temporarily unavailable',
        },
      },
    };
  }

  if (verifyResult.error) {
    if (isAuthInfrastructureError(verifyResult.error)) {
      await emitPinAudit(params.rpc.writeSecurityAuditLog, {
        eventType: params.auditEventType,
        outcome: 'failure',
        user: params.user,
        reasonCode: 'AUTH_SERVICE_UNAVAILABLE',
        auditContext: params.auditContext,
        metadata: { http_status: 503 },
      });
      return {
        ok: false,
        response: {
          status: 503,
          headers: { ...NO_STORE_HEADERS },
          body: {
            code: 'AUTH_SERVICE_UNAVAILABLE',
            detail: 'Authentication service is temporarily unavailable',
          },
        },
      };
    }

    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'CURRENT_PASSWORD_INVALID',
      auditContext: params.auditContext,
      metadata: { http_status: 401 },
    });
    return {
      ok: false,
      response: {
        status: 401,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'CURRENT_PASSWORD_INVALID',
          detail: 'Current account password is incorrect',
        },
      },
    };
  }

  if (!verifyResult.verifiedUserId) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'failure',
      user: params.user,
      reasonCode: 'CURRENT_PASSWORD_INVALID',
      auditContext: params.auditContext,
      metadata: { http_status: 401 },
    });
    return {
      ok: false,
      response: {
        status: 401,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'CURRENT_PASSWORD_INVALID',
          detail: 'Current account password is incorrect',
        },
      },
    };
  }

  if (verifyResult.verifiedUserId !== params.user.id) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: params.auditEventType,
      outcome: 'blocked',
      user: params.user,
      reasonCode: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
      auditContext: params.auditContext,
      metadata: { http_status: 403 },
    });
    return {
      ok: false,
      response: {
        status: 403,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'ACCOUNT_SUBSTITUTION_FORBIDDEN',
          detail: 'Reauthenticated account does not match the active session',
        },
      },
    };
  }

  return { ok: true };
}

/**
 * Shared handler for `POST /api/profiles/me/verify-pin`.
 */
export function isPinAuthorizationFailure(
  result: PinAuthorizationCheckResult
): result is PinAuthorizationFailure {
  return result.ok === false;
}

function isPepperFailure(
  result: ReturnType<typeof resolveBalancePinPepper>
): result is { ok: false; status: 503; code: 'PIN_PEPPER_UNAVAILABLE'; detail: string } {
  return result.ok === false;
}

function isFailedStepResponse(
  result: { ok: true } | { ok: false; response: BalancePinOperationResponse }
): result is { ok: false; response: BalancePinOperationResponse } {
  return result.ok === false;
}

function isFailedVerifyPinStep(
  result:
    | { ok: true; pinVersion: number; pinAuthGeneration: number }
    | { ok: false; response: BalancePinOperationResponse }
): result is { ok: false; response: BalancePinOperationResponse } {
  return result.ok === false;
}

export async function executeBalancePinVerification(params: {
  user: VerifiedAuthUser;
  pin: unknown;
  rawPepper: string | null | undefined;
  rpc: PinSecurityRpcDeps;
  auditContext?: SecurityAuditContext;
  nowSeconds?: number;
}): Promise<BalancePinOperationResponse> {
  const pepperCheck = resolveBalancePinPepper(params.rawPepper);
  if (isPepperFailure(pepperCheck)) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: 'pin_verify',
      outcome: 'failure',
      user: params.user,
      reasonCode: pepperCheck.code,
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      status: 503,
      headers: { ...NO_STORE_HEADERS },
      body: { valid: false, code: pepperCheck.code, detail: pepperCheck.detail },
    };
  }

  if (!isValidFourDigitPin(params.pin)) {
    return {
      status: 400,
      headers: { ...NO_STORE_HEADERS },
      body: {
        valid: false,
        code: 'PIN_FORMAT_INVALID',
        detail: 'Balance PIN must be exactly 4 numeric digits',
      },
    };
  }

  const rlGuard = await consumePinRateLimitGuard({
    user: params.user,
    policy: PIN_VERIFY_RATE_LIMIT,
    rpc: params.rpc,
    auditEventType: 'pin_verify',
    auditContext: params.auditContext,
  });
  if (isFailedStepResponse(rlGuard)) return rlGuard.response;

  const verified = await verifyExistingPinAtomically({
    user: params.user,
    pin: params.pin,
    pepperBytes: pepperCheck.pepperBytes,
    rpc: params.rpc,
    auditEventType: 'pin_verify',
    auditContext: params.auditContext,
  });
  if (isFailedVerifyPinStep(verified)) return verified.response;

  const issued = await issuePinAuthorizationToken({
    userId: params.user.id,
    sessionId: params.user.session_id,
    pinAuthGeneration: verified.pinAuthGeneration,
    pinVersion: verified.pinVersion,
    pepperBytes: pepperCheck.pepperBytes,
    nowSeconds: params.nowSeconds,
  });

  await emitPinAudit(params.rpc.writeSecurityAuditLog, {
    eventType: 'pin_verify',
    outcome: 'success',
    user: params.user,
    reasonCode: 'OK',
    auditContext: params.auditContext,
    metadata: {
      http_status: 200,
      pin_version: verified.pinVersion,
      pin_auth_generation: verified.pinAuthGeneration,
    },
  });

  return {
    status: 200,
    headers: { ...NO_STORE_HEADERS },
    body: {
      valid: true,
      pin_auth_token: issued.token,
      expires_in: issued.expiresIn,
      expires_at: issued.expiresAt,
      pin_version: verified.pinVersion,
      pin_auth_generation: verified.pinAuthGeneration,
    },
  };
}

/**
 * Shared handler for `PUT /api/profiles/me/balance-pin`.
 * - Initial setup or legacy PIN replacement (`!user.has_balance_pin`): requires fresh password reauth
 *   (Google-only accounts fail closed with `403 PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY`).
 * - Existing PIN change (`user.has_balance_pin`): requires atomic `current_pin` verification.
 */
export async function executeBalancePinUpdate(params: {
  user: VerifiedAuthUser;
  currentPin?: unknown;
  currentPassword?: unknown;
  newPin: unknown;
  rawPepper: string | null | undefined;
  rpc: PinSecurityRpcDeps;
  verifyPasswordForUser: VerifyPasswordForUserFn;
  auditContext?: SecurityAuditContext;
}): Promise<BalancePinOperationResponse> {
  const pepperCheck = resolveBalancePinPepper(params.rawPepper);
  if (isPepperFailure(pepperCheck)) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: 'pin_update',
      outcome: 'failure',
      user: params.user,
      reasonCode: pepperCheck.code,
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      status: 503,
      headers: { ...NO_STORE_HEADERS },
      body: { code: pepperCheck.code, detail: pepperCheck.detail },
    };
  }

  if (!isValidFourDigitPin(params.newPin)) {
    return {
      status: 400,
      headers: { ...NO_STORE_HEADERS },
      body: {
        code: 'PIN_FORMAT_INVALID',
        detail: 'New Balance PIN must be exactly 4 numeric digits',
      },
    };
  }

  const rlGuard = await consumePinRateLimitGuard({
    user: params.user,
    policy: PIN_UPDATE_RATE_LIMIT,
    rpc: params.rpc,
    auditEventType: 'pin_update',
    auditContext: params.auditContext,
  });
  if (isFailedStepResponse(rlGuard)) return rlGuard.response;

  if (params.user.has_balance_pin) {
    if (!isValidFourDigitPin(params.currentPin)) {
      return {
        status: 400,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'CURRENT_PIN_REQUIRED',
          detail: 'Current 4-digit Balance PIN is required',
        },
      };
    }
    if (params.currentPin === params.newPin) {
      return {
        status: 400,
        headers: { ...NO_STORE_HEADERS },
        body: {
          code: 'PIN_UNCHANGED',
          detail: 'New Balance PIN must be different from the current PIN',
        },
      };
    }

    const verified = await verifyExistingPinAtomically({
      user: params.user,
      pin: params.currentPin,
      pepperBytes: pepperCheck.pepperBytes,
      rpc: params.rpc,
      auditEventType: 'pin_update',
      auditContext: params.auditContext,
    });
    if (isFailedVerifyPinStep(verified)) return verified.response;
  } else {
    const reauth = await verifyFreshPasswordReauth({
      user: params.user,
      password: params.currentPassword,
      verifyPasswordForUser: params.verifyPasswordForUser,
      rpc: params.rpc,
      auditEventType: 'pin_update',
      auditContext: params.auditContext,
    });
    if (isFailedStepResponse(reauth)) return reauth.response;
  }

  const saltHex = generateRandomPinSaltHex();
  const pinHashHex = await deriveBalancePinHashHex({
    userId: params.user.id,
    pin: params.newPin,
    saltHex,
    iterations: PIN_PBKDF2_ITERATIONS,
    pepperBytes: pepperCheck.pepperBytes,
  });

  const saved = await params.rpc.setUserPin({
    userId: params.user.id,
    pinHash: pinHashHex,
    pinSalt: saltHex,
    pinIterations: PIN_PBKDF2_ITERATIONS,
    pinHashAlgorithm: PIN_HASH_ALGORITHM,
  });

  if (saved.error || !saved.row) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: 'pin_update',
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      status: 503,
      headers: { ...NO_STORE_HEADERS },
      body: {
        code: 'PIN_SECURITY_UNAVAILABLE',
        detail: 'Unable to save Balance PIN right now',
      },
    };
  }

  await emitPinAudit(params.rpc.writeSecurityAuditLog, {
    eventType: 'pin_update',
    outcome: 'success',
    user: params.user,
    reasonCode: 'OK',
    auditContext: params.auditContext,
    metadata: {
      http_status: 200,
      pin_version: saved.row.pin_version,
      pin_auth_generation: saved.row.pin_auth_generation,
      pin_iterations: PIN_PBKDF2_ITERATIONS,
      pin_hash_algorithm: PIN_HASH_ALGORITHM,
    },
  });

  return {
    status: 200,
    headers: { ...NO_STORE_HEADERS },
    body: {
      status: 'updated',
      has_balance_pin: true,
      pin_version: saved.row.pin_version,
      pin_auth_generation: saved.row.pin_auth_generation,
    },
  };
}

/**
 * Shared handler for `PUT /api/profiles/me/reset-balance-pin`.
 */
export async function executeBalancePinReset(params: {
  user: VerifiedAuthUser;
  password: unknown;
  newPin: unknown;
  rawPepper: string | null | undefined;
  rpc: PinSecurityRpcDeps;
  verifyPasswordForUser: VerifyPasswordForUserFn;
  auditContext?: SecurityAuditContext;
}): Promise<BalancePinOperationResponse> {
  const pepperCheck = resolveBalancePinPepper(params.rawPepper);
  if (isPepperFailure(pepperCheck)) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: 'pin_reset',
      outcome: 'failure',
      user: params.user,
      reasonCode: pepperCheck.code,
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      status: 503,
      headers: { ...NO_STORE_HEADERS },
      body: { code: pepperCheck.code, detail: pepperCheck.detail },
    };
  }

  if (!isValidFourDigitPin(params.newPin)) {
    return {
      status: 400,
      headers: { ...NO_STORE_HEADERS },
      body: {
        code: 'PIN_FORMAT_INVALID',
        detail: 'New Balance PIN must be exactly 4 numeric digits',
      },
    };
  }

  const rlGuard = await consumePinRateLimitGuard({
    user: params.user,
    policy: PIN_RESET_RATE_LIMIT,
    rpc: params.rpc,
    auditEventType: 'pin_reset',
    auditContext: params.auditContext,
  });
  if (isFailedStepResponse(rlGuard)) return rlGuard.response;

  const reauth = await verifyFreshPasswordReauth({
    user: params.user,
    password: params.password,
    verifyPasswordForUser: params.verifyPasswordForUser,
    rpc: params.rpc,
    auditEventType: 'pin_reset',
    auditContext: params.auditContext,
  });
  if (isFailedStepResponse(reauth)) return reauth.response;

  const saltHex = generateRandomPinSaltHex();
  const pinHashHex = await deriveBalancePinHashHex({
    userId: params.user.id,
    pin: params.newPin,
    saltHex,
    iterations: PIN_PBKDF2_ITERATIONS,
    pepperBytes: pepperCheck.pepperBytes,
  });

  const saved = await params.rpc.setUserPin({
    userId: params.user.id,
    pinHash: pinHashHex,
    pinSalt: saltHex,
    pinIterations: PIN_PBKDF2_ITERATIONS,
    pinHashAlgorithm: PIN_HASH_ALGORITHM,
  });

  if (saved.error || !saved.row) {
    await emitPinAudit(params.rpc.writeSecurityAuditLog, {
      eventType: 'pin_reset',
      outcome: 'failure',
      user: params.user,
      reasonCode: 'PIN_SECURITY_UNAVAILABLE',
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      status: 503,
      headers: { ...NO_STORE_HEADERS },
      body: {
        code: 'PIN_SECURITY_UNAVAILABLE',
        detail: 'Unable to reset Balance PIN right now',
      },
    };
  }

  await emitPinAudit(params.rpc.writeSecurityAuditLog, {
    eventType: 'pin_reset',
    outcome: 'success',
    user: params.user,
    reasonCode: 'OK',
    auditContext: params.auditContext,
    metadata: {
      http_status: 200,
      pin_version: saved.row.pin_version,
      pin_auth_generation: saved.row.pin_auth_generation,
      pin_iterations: PIN_PBKDF2_ITERATIONS,
      pin_hash_algorithm: PIN_HASH_ALGORITHM,
    },
  });

  return {
    status: 200,
    headers: { ...NO_STORE_HEADERS },
    body: {
      status: 'reset',
      has_balance_pin: true,
      pin_version: saved.row.pin_version,
      pin_auth_generation: saved.row.pin_auth_generation,
    },
  };
}

/**
 * Shared server-side guard enforcing short-lived PIN authorization on protected balance endpoints.
 */
export async function authorizeBalancePinRequest(params: {
  user: VerifiedAuthUser;
  pinAuthHeader: string | null | undefined;
  rawPepper: string | null | undefined;
  auditLog?: SecurityAuditLogWriter;
  auditContext?: SecurityAuditContext;
  nowSeconds?: number;
}): Promise<PinAuthorizationCheckResult> {
  const pepperCheck = resolveBalancePinPepper(params.rawPepper);
  if (isPepperFailure(pepperCheck)) {
    await emitPinAudit(params.auditLog, {
      eventType: 'pin_protected_access',
      outcome: 'failure',
      user: params.user,
      reasonCode: pepperCheck.code,
      auditContext: params.auditContext,
      metadata: { http_status: 503 },
    });
    return {
      ok: false,
      status: 503,
      code: pepperCheck.code,
      detail: pepperCheck.detail,
    };
  }

  const check = await verifyPinAuthorizationToken({
    token: params.pinAuthHeader,
    user: params.user,
    pepperBytes: pepperCheck.pepperBytes,
    nowSeconds: params.nowSeconds,
  });

  if (isPinAuthorizationFailure(check)) {
    await emitPinAudit(params.auditLog, {
      eventType: 'pin_protected_access',
      outcome: 'blocked',
      user: params.user,
      reasonCode: check.code,
      auditContext: params.auditContext,
      metadata: {
        http_status: check.status,
        pin_version: params.user.pin_version,
        pin_auth_generation: params.user.pin_auth_generation,
        retry_after_seconds: check.retryAfterSeconds,
      },
    });
  }

  return check;
}
