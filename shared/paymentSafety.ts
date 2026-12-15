/**
 * Shared isomorphic fail-closed DEV Payment Safety & Isolation Guard.
 * Used across Express backend, Cloudflare Worker, and Vite/React frontend.
 *
 * Security invariants:
 * - Real payment functionality is ALWAYS disabled in DEV (`nsneeisugsqdymbadkeh`).
 * - Unknown, missing, invalid, or conflicting environments MUST fail closed.
 * - No database flag, cached config, admin role, MockDB fallback, or environment
 *   variable override can enable payments in DEV or unknown environments.
 * - Zero hardcoded production banking accounts, phone numbers, merchant names, or KHQR strings.
 */

import {
  DEV_SUPABASE_PROJECT_REF,
  cleanEnvValue,
  extractSupabaseProjectRef,
  isPlaceholderValue,
  type SupabaseEnvSource,
} from './supabaseIsolation';

export const DEV_PAYMENTS_DISABLED_CODE = 'DEV_PAYMENTS_DISABLED' as const;
export const DEV_PAYMENTS_DISABLED_MESSAGE_KM =
  'មុខងារបរិច្ចាគត្រូវបានផ្អាកជាបណ្ដោះអាសន្ន។' as const;

export type PaymentEnvironmentClassification = 'dev' | 'production' | 'unknown';

export type PaymentSafetyReason =
  | 'ALLOWED_PRODUCTION'
  | 'DEV_ENVIRONMENT'
  | 'DEV_PROJECT_REF'
  | 'DEV_HOST_OR_URL'
  | 'UNKNOWN_OR_INVALID_ENVIRONMENT'
  | 'CONFLICTING_ENVIRONMENT'
  | 'ISOLATION_UNHEALTHY'
  | 'MISSING_PRODUCTION_PROJECT_REF'
  | 'VITE_DEV_MODE';

export interface PaymentSafetyDecision {
  paymentsEnabled: boolean;
  environment: PaymentEnvironmentClassification;
  code: typeof DEV_PAYMENTS_DISABLED_CODE | null;
  reason: PaymentSafetyReason;
  message: string | null;
}

export interface SanitizedDonationConfigResponse {
  id: string;
  is_active: boolean;
  payments_enabled: boolean;
  disabled_code: string | null;
  message: string | null;
  bakong_account_id: string;
  merchant_name: string;
  merchant_city: string;
  phone_number: string;
  acleda_account: string;
  raw_static_khqr: string;
  raw_static_khqr_khr: string;
  raw_static_khqr_usd: string;
  static_qr_image_url: string;
}

export interface PaymentsDisabledErrorPayload {
  code: typeof DEV_PAYMENTS_DISABLED_CODE;
  detail: string;
  message: string;
  payments_enabled: false;
}

export interface ServerPaymentSafetyOptions {
  isolationOk?: boolean;
  resolvedProjectRef?: string | null;
}

export interface FrontendPaymentEnvSource {
  DEV?: boolean;
  MODE?: string;
  VITE_APP_ENV?: string;
  VITE_API_BASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  VITE_EXPECTED_SUPABASE_REF?: string;
}

export interface FrontendPaymentRuntimeContext {
  hostname?: string;
}

function classifyExplicitEnv(raw?: string | null): PaymentEnvironmentClassification | null {
  const cleaned = cleanEnvValue(raw).toLowerCase();
  if (!cleaned) return null;
  if (cleaned === 'production' || cleaned === 'prod') return 'production';
  if (cleaned === 'dev' || cleaned === 'development' || cleaned === 'staging') return 'dev';
  return 'unknown';
}

function isDevHostOrUrl(raw?: string | null): boolean {
  const cleaned = cleanEnvValue(raw).toLowerCase();
  if (!cleaned) return false;

  let host = cleaned;
  if (cleaned.includes('://')) {
    try {
      host = new URL(cleaned).hostname.toLowerCase();
    } catch {
      host = cleaned;
    }
  } else {
    host = cleaned.split('/')[0].split(':')[0];
  }

  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-') ||
    cleaned.includes('ais-dev-') ||
    cleaned.includes('ais-pre-')
  );
}

function failClosed(
  environment: PaymentEnvironmentClassification,
  reason: PaymentSafetyReason
): PaymentSafetyDecision {
  return {
    paymentsEnabled: false,
    environment,
    code: DEV_PAYMENTS_DISABLED_CODE,
    reason,
    message: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
  };
}

/**
 * Backend (Express & Cloudflare Worker) fail-closed payment safety evaluator.
 * Intentionally ignores any override variables (e.g., ENABLE_DEV_PAYMENTS, ALLOW_PAYMENTS_IN_DEV).
 */
export function evaluateServerPaymentSafety(
  env: SupabaseEnvSource,
  options: ServerPaymentSafetyOptions = {}
): PaymentSafetyDecision {
  // 1. Evaluate all explicit app environment variables strictly (reject unknown or conflicting)
  const explicitValues = [
    classifyExplicitEnv(env.WSD_APP_ENV),
    classifyExplicitEnv(env.APP_ENV),
    classifyExplicitEnv(env.VITE_APP_ENV),
  ].filter((v): v is PaymentEnvironmentClassification => v !== null);

  if (explicitValues.includes('unknown')) {
    return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
  }

  const hasExplicitDev = explicitValues.includes('dev');
  const hasExplicitProd = explicitValues.includes('production');

  if (hasExplicitDev && hasExplicitProd) {
    return failClosed('unknown', 'CONFLICTING_ENVIRONMENT');
  }

  if (hasExplicitDev) {
    return failClosed('dev', 'DEV_ENVIRONMENT');
  }

  if (!hasExplicitProd) {
    // No explicit WSD_APP_ENV/APP_ENV/VITE_APP_ENV provided: inspect NODE_ENV strictly
    const nodeEnv = cleanEnvValue(env.NODE_ENV).toLowerCase();
    if (!nodeEnv) {
      return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
    }
    if (nodeEnv === 'development' || nodeEnv === 'dev' || nodeEnv === 'test') {
      return failClosed('dev', 'DEV_ENVIRONMENT');
    }
    if (nodeEnv !== 'production') {
      return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
    }
  }

  // 2. Block AI Studio DEV/Preview & localhost APP_URLs even if NODE_ENV/APP_ENV claims production
  if (isDevHostOrUrl(env.APP_URL)) {
    return failClosed('dev', 'DEV_HOST_OR_URL');
  }

  // 3. Block any DEV project ref signal across URL, expected ref, or resolved isolation ref
  const urlRefs = [
    extractSupabaseProjectRef(env.SUPABASE_URL),
    extractSupabaseProjectRef(env.VITE_SUPABASE_URL),
    cleanEnvValue(env.WSD_EXPECTED_SUPABASE_REF).toLowerCase() || null,
    cleanEnvValue(env.VITE_EXPECTED_SUPABASE_REF).toLowerCase() || null,
    cleanEnvValue(options.resolvedProjectRef).toLowerCase() || null,
  ].filter((ref): ref is string => Boolean(ref));

  if (urlRefs.some((ref) => ref === DEV_SUPABASE_PROJECT_REF)) {
    return failClosed('dev', 'DEV_PROJECT_REF');
  }

  // 4. Require healthy isolation & a verified non-DEV Supabase project ref
  if (options.isolationOk === false) {
    return failClosed('unknown', 'ISOLATION_UNHEALTHY');
  }

  const effectiveProjectRef =
    cleanEnvValue(options.resolvedProjectRef).toLowerCase() ||
    extractSupabaseProjectRef(env.SUPABASE_URL) ||
    extractSupabaseProjectRef(env.VITE_SUPABASE_URL);

  if (!effectiveProjectRef || isPlaceholderValue(effectiveProjectRef)) {
    return failClosed('unknown', 'MISSING_PRODUCTION_PROJECT_REF');
  }

  return {
    paymentsEnabled: true,
    environment: 'production',
    code: null,
    reason: 'ALLOWED_PRODUCTION',
    message: null,
  };
}

/**
 * Frontend (Vite/React) fail-closed payment safety evaluator.
 * Intentionally ignores any VITE_ENABLE_PAYMENTS / override flags.
 */
export function evaluateFrontendPaymentSafety(
  env: FrontendPaymentEnvSource,
  runtime: FrontendPaymentRuntimeContext = {},
  isolationOk = true
): PaymentSafetyDecision {
  // 1. Vite dev server mode is always blocked
  if (env.DEV === true) {
    return failClosed('dev', 'VITE_DEV_MODE');
  }

  // 2. Inspect explicit VITE_APP_ENV strictly
  const explicit = classifyExplicitEnv(
    typeof env.VITE_APP_ENV === 'string' ? env.VITE_APP_ENV : undefined
  );
  if (explicit === 'unknown') {
    return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
  }
  if (explicit === 'dev') {
    return failClosed('dev', 'DEV_ENVIRONMENT');
  }

  // 3. Inspect Vite MODE strictly
  const mode = cleanEnvValue(typeof env.MODE === 'string' ? env.MODE : undefined).toLowerCase();
  if (mode) {
    if (mode === 'development' || mode === 'dev' || mode === 'staging' || mode === 'test') {
      return failClosed('dev', 'DEV_ENVIRONMENT');
    }
    if (mode !== 'production') {
      return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
    }
  } else if (explicit !== 'production') {
    // Neither explicit VITE_APP_ENV=production nor MODE=production is set -> fail closed
    return failClosed('unknown', 'UNKNOWN_OR_INVALID_ENVIRONMENT');
  }

  // 4. Block local / AI Studio preview hostnames or API base URLs
  if (isDevHostOrUrl(runtime.hostname) || isDevHostOrUrl(env.VITE_API_BASE_URL as string)) {
    return failClosed('dev', 'DEV_HOST_OR_URL');
  }

  // 5. Block DEV Supabase project ref in client env
  const urlRef = extractSupabaseProjectRef(
    typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL : undefined
  );
  const expectedRef = cleanEnvValue(
    typeof env.VITE_EXPECTED_SUPABASE_REF === 'string' ? env.VITE_EXPECTED_SUPABASE_REF : undefined
  ).toLowerCase();

  if (urlRef === DEV_SUPABASE_PROJECT_REF || expectedRef === DEV_SUPABASE_PROJECT_REF) {
    return failClosed('dev', 'DEV_PROJECT_REF');
  }

  if (!isolationOk) {
    return failClosed('unknown', 'ISOLATION_UNHEALTHY');
  }

  return {
    paymentsEnabled: true,
    environment: 'production',
    code: null,
    reason: 'ALLOWED_PRODUCTION',
    message: null,
  };
}

/**
 * Returns a sanitized, completely empty & inactive payment configuration.
 * Contains ZERO real or production banking identifiers.
 */
export function getSanitizedInactivePaymentConfig(
  disabledCode: string | null = DEV_PAYMENTS_DISABLED_CODE
): SanitizedDonationConfigResponse {
  return {
    id: 'disabled',
    is_active: false,
    payments_enabled: false,
    disabled_code: disabledCode,
    message: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
    bakong_account_id: '',
    merchant_name: '',
    merchant_city: '',
    phone_number: '',
    acleda_account: '',
    raw_static_khqr: '',
    raw_static_khqr_khr: '',
    raw_static_khqr_usd: '',
    static_qr_image_url: '',
  };
}

export function buildPaymentsDisabledErrorPayload(): PaymentsDisabledErrorPayload {
  return {
    code: DEV_PAYMENTS_DISABLED_CODE,
    detail: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
    message: DEV_PAYMENTS_DISABLED_MESSAGE_KM,
    payments_enabled: false,
  };
}

export function unpackRawKhqrFields(cfg: Record<string, any> | null | undefined): {
  raw: string;
  khr: string;
  usd: string;
} {
  let raw = typeof cfg?.raw_static_khqr === 'string' ? cfg.raw_static_khqr.trim() : '';
  let khr = typeof cfg?.raw_static_khqr_khr === 'string' ? cfg.raw_static_khqr_khr.trim() : '';
  let usd = typeof cfg?.raw_static_khqr_usd === 'string' ? cfg.raw_static_khqr_usd.trim() : '';

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!khr && typeof parsed.khr === 'string') khr = parsed.khr.trim();
        if (!usd && typeof parsed.usd === 'string') usd = parsed.usd.trim();
        raw = typeof parsed.raw === 'string' ? parsed.raw.trim() : '';
      }
    } catch {
      // Leave raw untouched if not JSON
    }
  }
  return { raw, khr, usd };
}

/**
 * Sanitizes a database/API payment configuration against the active PaymentSafetyDecision.
 * - In DEV or unknown environments: ALWAYS returns inactive empty config regardless of DB values.
 * - In Production: fails closed to inactive empty config if DB row is missing, inactive, or incomplete.
 *   Never substitutes hardcoded banking defaults.
 */
export function sanitizeDonationConfigForSafety(
  rawCfg: Record<string, any> | null | undefined,
  safety: PaymentSafetyDecision
): SanitizedDonationConfigResponse {
  if (!safety.paymentsEnabled) {
    return getSanitizedInactivePaymentConfig(DEV_PAYMENTS_DISABLED_CODE);
  }

  if (!rawCfg || typeof rawCfg !== 'object') {
    return getSanitizedInactivePaymentConfig(null);
  }

  if (rawCfg.is_active === false || rawCfg.payments_enabled === false) {
    return getSanitizedInactivePaymentConfig(null);
  }

  const unpacked = unpackRawKhqrFields(rawCfg);
  const bakongAccountId = cleanEnvValue(rawCfg.bakong_account_id);
  const merchantName = cleanEnvValue(rawCfg.merchant_name);
  const merchantCity = cleanEnvValue(rawCfg.merchant_city);
  const phoneNumber = cleanEnvValue(rawCfg.phone_number);
  const acledaAccount = cleanEnvValue(rawCfg.acleda_account);
  const staticQrImageUrl = cleanEnvValue(rawCfg.static_qr_image_url);

  const hasUsablePaymentTarget = Boolean(
    unpacked.raw ||
      unpacked.khr ||
      unpacked.usd ||
      (bakongAccountId && merchantName && merchantCity)
  );

  if (!hasUsablePaymentTarget) {
    return getSanitizedInactivePaymentConfig(null);
  }

  return {
    id: cleanEnvValue(rawCfg.id) || 'default',
    is_active: true,
    payments_enabled: true,
    disabled_code: null,
    message: null,
    bakong_account_id: bakongAccountId,
    merchant_name: merchantName,
    merchant_city: merchantCity,
    phone_number: phoneNumber,
    acleda_account: acledaAccount,
    raw_static_khqr: unpacked.raw,
    raw_static_khqr_khr: unpacked.khr,
    raw_static_khqr_usd: unpacked.usd,
    static_qr_image_url: staticQrImageUrl,
  };
}

/**
 * Identifies API paths and browser storage keys related to donation/KHQR payment configuration
 * so stale payment caches can be excluded and purged reliably.
 */
export function isPaymentApiPath(path: string): boolean {
  const normalized = path.trim().toLowerCase();
  return normalized === '/api/donations' || normalized.startsWith('/api/donations/') || normalized.startsWith('/api/donations?');
}

export function isPaymentStorageKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  return (
    lower.includes('donation_khqr') ||
    lower.includes('donation_config') ||
    lower.includes('cached_donation') ||
    lower.includes('cached_khqr') ||
    lower.includes('khqr_config') ||
    lower.includes('wsd_khqr') ||
    lower.includes('wsd_donation')
  );
}
