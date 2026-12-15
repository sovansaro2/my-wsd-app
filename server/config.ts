import dotenv from 'dotenv';
import crypto from 'crypto';
import {
  evaluateSupabaseConfig,
  getJwtRole,
  resolveSupabaseConfigOrThrow,
  SupabaseIsolationError,
  type AppEnvironment,
  type ResolvedSupabaseConfig,
  type SupabaseEnvSource,
  type SupabaseIsolationDiagnostic,
} from '../shared/supabaseIsolation';

import {
  evaluateServerPaymentSafety,
  type PaymentSafetyDecision,
} from '../shared/paymentSafety';
import {
  evaluateServerGoogleOAuthConfig,
  type ServerGoogleOAuthConfig,
} from '../shared/googleOAuth';

dotenv.config();

const ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');

export { getJwtRole, SupabaseIsolationError };
export type {
  AppEnvironment,
  PaymentSafetyDecision,
  ResolvedSupabaseConfig,
  ServerGoogleOAuthConfig,
  SupabaseIsolationDiagnostic,
};

function inferDefaultServerEnvironment(env: SupabaseEnvSource): AppEnvironment {
  const appUrl = (env.APP_URL || '').toLowerCase();
  if (appUrl.includes('ais-dev-') || appUrl.includes('ais-pre-')) {
    return 'dev';
  }
  return env.NODE_ENV === 'production' ? 'production' : 'dev';
}

export function evaluateServerSupabaseConfig(
  env: SupabaseEnvSource = process.env
): { config: ResolvedSupabaseConfig | null; diagnostic: SupabaseIsolationDiagnostic } {
  return evaluateSupabaseConfig(env, {
    defaultEnv: inferDefaultServerEnvironment(env),
  });
}

export function resolveServerSupabaseConfig(
  env: SupabaseEnvSource = process.env
): ResolvedSupabaseConfig {
  return resolveSupabaseConfigOrThrow(env, {
    defaultEnv: inferDefaultServerEnvironment(env),
  });
}

export function getServerSupabaseDiagnostics(
  env: SupabaseEnvSource = process.env
): SupabaseIsolationDiagnostic {
  return evaluateServerSupabaseConfig(env).diagnostic;
}

export function getServerPaymentSafety(
  env: SupabaseEnvSource = process.env
): PaymentSafetyDecision {
  const diag = getServerSupabaseDiagnostics(env);
  return evaluateServerPaymentSafety(env, {
    isolationOk: diag.ok,
    resolvedProjectRef: diag.supabaseProjectRef,
  });
}

export function getServerGoogleOAuthConfig(
  env: SupabaseEnvSource = process.env
): ServerGoogleOAuthConfig {
  const diag = getServerSupabaseDiagnostics(env);
  return evaluateServerGoogleOAuthConfig(env.GOOGLE_OAUTH_ENABLED, {
    isolationOk: diag.ok,
    environment: diag.environment,
    supabaseProjectRef: diag.supabaseProjectRef,
  });
}

export function getJwtSecret(env: SupabaseEnvSource = process.env): string {
  const configured = (env.JWT_SECRET_KEY || '').trim();
  return configured || ephemeralJwtSecret;
}

export function getBalancePinPepper(
  env: Record<string, string | undefined> = process.env
): string | undefined {
  const raw = env.BALANCE_PIN_PEPPER;
  return typeof raw === 'string' ? raw : undefined;
}

/**
 * Backward-compatible read-only config accessor (strictly env-driven, zero hardcoded credentials).
 */
export const config = {
  get SUPABASE_URL(): string {
    return resolveServerSupabaseConfig().supabaseUrl;
  },
  get SUPABASE_ANON_KEY(): string {
    return resolveServerSupabaseConfig().publicKey;
  },
  get SUPABASE_SERVICE_ROLE_KEY(): string {
    return resolveServerSupabaseConfig().privilegedKey;
  },
  get JWT_SECRET(): string {
    return getJwtSecret();
  },
};
