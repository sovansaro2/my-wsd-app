import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Request } from 'express';
import WebSocket from 'ws';
import { resolveServerSupabaseConfig } from './config';
import { buildSupabaseAdminHeaders } from '../shared/supabaseIsolation';

if (typeof (globalThis as any).WebSocket === 'undefined') {
  (globalThis as any).WebSocket = WebSocket;
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminSignature: string | null = null;

const UPSTREAM_SUPABASE_TIMEOUT_MS = 10000;

function createTimedSupabaseFetch(timeoutMs = UPSTREAM_SUPABASE_TIMEOUT_MS): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const externalSignal = init?.signal;
    const onExternalAbort = () => controller.abort();

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  };
}

function createValidatedAdminClient(): SupabaseClient {
  const cfg = resolveServerSupabaseConfig();
  const headers = buildSupabaseAdminHeaders(cfg.privilegedKey, cfg.privilegedKeyFormat);

  return createClient(cfg.supabaseUrl, cfg.privilegedKey, {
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

export function getValidatedAdminClient(): SupabaseClient {
  const cfg = resolveServerSupabaseConfig();
  const signature = `${cfg.supabaseUrl}::${cfg.privilegedKeyFormat}::${cfg.privilegedKey.length}`;
  if (cachedAdminClient && cachedAdminSignature === signature) {
    return cachedAdminClient;
  }
  cachedAdminClient = createValidatedAdminClient();
  cachedAdminSignature = signature;
  return cachedAdminClient;
}

/**
 * Lazy fail-closed Supabase admin proxy:
 * - Never crashes server startup when secrets are not yet configured.
 * - Validates DEV isolation and explicit credentials before any Supabase operation.
 */
export const supabaseAdmin: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getValidatedAdminClient();
    const value = (client as any)[prop];
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export const createAuthClient = (): SupabaseClient => {
  const cfg = resolveServerSupabaseConfig();
  return createClient(cfg.supabaseUrl, cfg.publicKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createTimedSupabaseFetch(),
    },
  });
};

export const getDirectAdminClient = (): SupabaseClient => {
  return createValidatedAdminClient();
};

export const getAuthClient = (token: string): SupabaseClient => {
  const cfg = resolveServerSupabaseConfig();
  return createClient(cfg.supabaseUrl, cfg.publicKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      fetch: createTimedSupabaseFetch(),
    },
  });
};

export const getClient = (_req?: Request): SupabaseClient => {
  return getValidatedAdminClient();
};

export function resetDatabaseClientCache(): void {
  cachedAdminClient = null;
  cachedAdminSignature = null;
}
