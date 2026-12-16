import { BLOCKED_PRODUCTION_PROJECT_REF, DEV_SUPABASE_PROJECT_REF } from './supabaseIsolation';

/** The Production gate is an additional explicit opt-in after tenant validation. */
export function phase05Allowed(
  config: { ok: boolean; environment?: string; supabaseProjectRef?: string | null },
  approvedProductionRef?: string,
) {
  if (!config.ok) return false;
  if (config.environment === 'dev') return config.supabaseProjectRef === DEV_SUPABASE_PROJECT_REF;
  return config.environment === 'production' &&
    approvedProductionRef === BLOCKED_PRODUCTION_PROJECT_REF &&
    config.supabaseProjectRef === approvedProductionRef;
}
