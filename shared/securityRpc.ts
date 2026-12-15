import {
  normalizeRevokeSessionRow,
  normalizeSessionSecurityRow,
  sanitizeSecurityAuditMetadata,
  type RevokeUserSessionFn,
  type SecurityAuditLogWriter,
  type SecurityAuditRuntime,
  type SessionSecurityCheckFn,
  type SignOutLocalSessionFn,
} from './authSecurity';
import {
  normalizeBeginPinAttemptRow,
  normalizeCompletePinSuccessRow,
  normalizePinRateLimitRow,
  normalizeSetUserPinRow,
  PIN_ATTEMPT_TTL_SECONDS,
  PIN_HASH_ALGORITHM,
  PIN_LOCKOUT_SECONDS,
  PIN_MAX_ATTEMPTS,
  type PinSecurityRpcDeps,
} from './balancePinSecurity';

export interface SupabaseSecurityRpcClientLike {
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: unknown }>;
  auth: {
    admin: {
      signOut: (jwt: string, scope?: 'global' | 'local' | 'others') => Promise<{ error: unknown }>;
    };
  };
}

export interface SupabaseSecurityRpcAdapter extends PinSecurityRpcDeps {
  checkSessionSecurity: SessionSecurityCheckFn;
  revokeUserSession: RevokeUserSessionFn;
  signOutLocalSession: SignOutLocalSessionFn;
  writeSecurityAuditLog: SecurityAuditLogWriter;
}

/**
 * Shared Supabase service-role RPC adapter for Phase E.2A/E.2B/E.2C security functions:
 * - `public.wsd_check_session_security`
 * - `public.wsd_revoke_user_session`
 * - `public.wsd_write_security_audit_log`
 * - `public.wsd_consume_rate_limit`
 * - `public.wsd_begin_pin_attempt`
 * - `public.wsd_complete_pin_success`
 * - `public.wsd_set_user_pin`
 * - `supabaseAdmin.auth.admin.signOut(jwt, 'local')`
 *
 * Used identically by Express (`server/*`) and Cloudflare Worker (`worker/*`).
 */
export function createSupabaseSecurityRpcAdapter(
  supabaseAdmin: SupabaseSecurityRpcClientLike,
  runtime: SecurityAuditRuntime
): SupabaseSecurityRpcAdapter {
  const checkSessionSecurity: SessionSecurityCheckFn = async ({ userId, sessionId }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_check_session_security', {
        p_user_id: userId,
        p_session_id: sessionId,
      });
      if (error) {
        return { state: null, error };
      }
      const normalized = normalizeSessionSecurityRow(data);
      if (!normalized) {
        return { state: null, error: new Error('Invalid session security RPC response') };
      }
      return { state: normalized, error: null };
    } catch (err) {
      return { state: null, error: err };
    }
  };

  const revokeUserSession: RevokeUserSessionFn = async ({
    userId,
    sessionId,
    reason = 'logout',
    permanentInvalidationConfirmed = false,
    invalidationSource = null,
  }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_revoke_user_session', {
        p_user_id: userId,
        p_session_id: sessionId,
        p_reason: reason,
        p_permanent_invalidation_confirmed: permanentInvalidationConfirmed,
        p_invalidation_source: permanentInvalidationConfirmed ? invalidationSource : null,
      });
      if (error) {
        return { row: null, error };
      }
      const normalized = normalizeRevokeSessionRow(data);
      if (!normalized) {
        return { row: null, error: new Error('Invalid session revocation RPC response') };
      }
      return { row: normalized, error: null };
    } catch (err) {
      return { row: null, error: err };
    }
  };

  const signOutLocalSession: SignOutLocalSessionFn = async (token: string) => {
    try {
      const { error } = await supabaseAdmin.auth.admin.signOut(token, 'local');
      return { error: error ?? null };
    } catch (err) {
      return { error: err };
    }
  };

  const consumeRateLimit: PinSecurityRpcDeps['consumeRateLimit'] = async ({
    bucketKey,
    scope,
    maxAttempts,
    windowSeconds,
    lockoutSeconds,
  }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_consume_rate_limit', {
        p_bucket_key: bucketKey,
        p_scope: scope,
        p_max_attempts: maxAttempts,
        p_window_seconds: windowSeconds,
        p_lockout_seconds: lockoutSeconds,
      });
      if (error) {
        return { row: null, error };
      }
      const normalized = normalizePinRateLimitRow(data);
      if (!normalized) {
        return { row: null, error: new Error('Invalid rate limit RPC response') };
      }
      return { row: normalized, error: null };
    } catch (err) {
      return { row: null, error: err };
    }
  };

  const beginPinAttempt: PinSecurityRpcDeps['beginPinAttempt'] = async ({
    userId,
    maxAttempts = PIN_MAX_ATTEMPTS,
    lockoutSeconds = PIN_LOCKOUT_SECONDS,
    attemptTtlSeconds = PIN_ATTEMPT_TTL_SECONDS,
  }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_begin_pin_attempt', {
        p_user_id: userId,
        p_max_attempts: maxAttempts,
        p_lockout_seconds: lockoutSeconds,
        p_attempt_ttl_seconds: attemptTtlSeconds,
      });
      if (error) {
        return { row: null, error };
      }
      const normalized = normalizeBeginPinAttemptRow(data);
      if (!normalized) {
        return { row: null, error: new Error('Invalid begin PIN attempt RPC response') };
      }
      return { row: normalized, error: null };
    } catch (err) {
      return { row: null, error: err };
    }
  };

  const completePinSuccess: PinSecurityRpcDeps['completePinSuccess'] = async ({
    userId,
    attemptId,
    pinVersion,
  }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_complete_pin_success', {
        p_user_id: userId,
        p_attempt_id: attemptId,
        p_pin_version: pinVersion,
      });
      if (error) {
        return { row: null, error };
      }
      const normalized = normalizeCompletePinSuccessRow(data);
      if (!normalized) {
        return { row: null, error: new Error('Invalid complete PIN success RPC response') };
      }
      return { row: normalized, error: null };
    } catch (err) {
      return { row: null, error: err };
    }
  };

  const setUserPin: PinSecurityRpcDeps['setUserPin'] = async ({
    userId,
    pinHash,
    pinSalt,
    pinIterations,
    pinHashAlgorithm = PIN_HASH_ALGORITHM,
  }) => {
    try {
      const { data, error } = await supabaseAdmin.rpc('wsd_set_user_pin', {
        p_user_id: userId,
        p_pin_hash: pinHash,
        p_pin_salt: pinSalt,
        p_pin_iterations: pinIterations,
        p_pin_hash_algorithm: pinHashAlgorithm,
      });
      if (error) {
        return { row: null, error };
      }
      const normalized = normalizeSetUserPinRow(data);
      if (!normalized) {
        return { row: null, error: new Error('Invalid set user PIN RPC response') };
      }
      return { row: normalized, error: null };
    } catch (err) {
      return { row: null, error: err };
    }
  };

  const writeSecurityAuditLog: SecurityAuditLogWriter = async (event) => {
    try {
      const safeMetadata = sanitizeSecurityAuditMetadata(event.metadata);
      await supabaseAdmin.rpc('wsd_write_security_audit_log', {
        p_event_type: event.eventType,
        p_outcome: event.outcome,
        p_actor_user_id: event.actorUserId ?? null,
        p_target_user_id: event.targetUserId ?? null,
        p_session_id: event.sessionId ?? null,
        p_runtime: event.runtime ?? runtime,
        p_reason_code: event.reasonCode ?? null,
        p_metadata: safeMetadata,
      });
    } catch {
      // Best-effort audit logging: never throw into auth responses or expose secrets
    }
  };

  return {
    checkSessionSecurity,
    revokeUserSession,
    signOutLocalSession,
    consumeRateLimit,
    beginPinAttempt,
    completePinSuccess,
    setUserPin,
    writeSecurityAuditLog,
  };
}
