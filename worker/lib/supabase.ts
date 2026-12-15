import { createTimedSupabaseFetch } from '../../shared/timedFetch';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { WorkerEnv } from '../types';
import {
  buildSupabaseAdminHeaders,
  decodeBase64UrlToUtf8,
  encodeUtf8ToBase64,
  evaluateSupabaseConfig,
  getJwtRole,
  resolveSupabaseConfigOrThrow,
  SupabaseIsolationError,
  type SupabaseEnvSource,
  type SupabaseIsolationDiagnostic,
} from '../../shared/supabaseIsolation';

export { decodeBase64UrlToUtf8, encodeUtf8ToBase64, getJwtRole, SupabaseIsolationError };

function toEnvSource(env: WorkerEnv): SupabaseEnvSource {
  return env as unknown as SupabaseEnvSource;
}

export function getWorkerSupabaseDiagnostics(env: WorkerEnv): SupabaseIsolationDiagnostic {
  return evaluateSupabaseConfig(toEnvSource(env), {
    defaultEnv: 'dev',
  }).diagnostic;
}

export function getWorkerConfig(env: WorkerEnv) {
  const resolved = resolveSupabaseConfigOrThrow(toEnvSource(env), {
    defaultEnv: 'dev',
  });

  return {
    ENVIRONMENT: resolved.environment,
    SUPABASE_URL: resolved.supabaseUrl,
    SUPABASE_PROJECT_REF: resolved.projectRef,
    SUPABASE_ANON_KEY: resolved.publicKey,
    SUPABASE_PUBLIC_KEY_FORMAT: resolved.publicKeyFormat,
    SUPABASE_SERVICE_ROLE_KEY: resolved.privilegedKey,
    SUPABASE_PRIVILEGED_KEY_FORMAT: resolved.privilegedKeyFormat,
    JWT_SECRET: (env.JWT_SECRET_KEY || '').trim(),
  };
}

export function getSupabaseAdmin(env: WorkerEnv): SupabaseClient {
  const cfg = getWorkerConfig(env);
  const headers = buildSupabaseAdminHeaders(
    cfg.SUPABASE_SERVICE_ROLE_KEY,
    cfg.SUPABASE_PRIVILEGED_KEY_FORMAT
  );

  return createClient(cfg.SUPABASE_URL, cfg.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      headers,
      fetch: createTimedSupabaseFetch(),
    },
  });
}

export function createAuthClient(env: WorkerEnv): SupabaseClient {
  const cfg = getWorkerConfig(env);
  return createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    global: { fetch: createTimedSupabaseFetch() },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export function getDirectAdminClient(env: WorkerEnv): SupabaseClient {
  return getSupabaseAdmin(env);
}
