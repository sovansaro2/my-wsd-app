import { Hono, type MiddlewareHandler } from 'hono';
import type { AuthUser, HonoBindings, WorkerEnv } from '../types';
import { createAuthClient, getSupabaseAdmin } from '../lib/supabase';
import { requireAdmin as defaultRequireAdmin, requireAuth as defaultRequireAuth } from '../middleware/auth';
import {
  createInMemorySlidingWindowRateLimiter,
  DEFAULT_DISABLED_ADMIN_RESET_CONTROLS,
  evaluateAdminRolePromotionSafety,
  executeAdminPasswordResetPolicy,
  executeUserScopedPasswordChange,
  executeUserScopedPasswordReauthentication,
  isAdminResetFailure,
  isAuthFailure,
  isAuthInfrastructureError,
  isPasswordFailure,
  isValidAppRole,
  resolveVerifiedProfileRole,
  sanitizeSelfProfileUpdatePayload,
  type AdminResetSecurityControlsState,
  type ProfileRowLike,
  type RateLimitCheckResult,
  type SupabaseAuthUserLike,
  type UserScopedAuthClientLike,
  type VerifiedAuthUser,
} from '../../shared/authSecurity';
import {
  executeBalancePinReset,
  executeBalancePinUpdate,
  executeBalancePinVerification,
  type PinSecurityRpcDeps,
  type VerifyPasswordForUserFn,
} from '../../shared/balancePinSecurity';
import {
  createSupabaseSecurityRpcAdapter,
  type SupabaseSecurityRpcClientLike,
} from '../../shared/securityRpc';

export function generateUserCodeFromDob(dob: string | null | undefined): string | null {
  if (!dob || typeof dob !== 'string' || dob.trim() === '') return null;
  const clean = dob.trim();
  let day = '';
  let month = '';
  let yearTail = '';

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-');
    day = d.padStart(2, '0');
    month = m.padStart(2, '0');
    yearTail = y.slice(-1);
  } else if (/^\d{2}[/-]\d{2}[/-]\d{4}$/.test(clean)) {
    const parts = clean.split(/[/-]/);
    day = parts[0].padStart(2, '0');
    month = parts[1].padStart(2, '0');
    yearTail = parts[2].slice(-1);
  } else {
    const dateObj = new Date(clean);
    if (!isNaN(dateObj.getTime())) {
      day = String(dateObj.getDate()).padStart(2, '0');
      month = String(dateObj.getMonth() + 1).padStart(2, '0');
      yearTail = String(dateObj.getFullYear()).slice(-1);
    }
  }

  if (day && month && yearTail) {
    return `WSD-${day}${month}-${yearTail}`;
  }
  return null;
}

export interface WorkerProfilesRouteDeps {
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
  getSupabaseAdmin: (env: WorkerEnv) => ReturnType<typeof getSupabaseAdmin>;
  createUserScopedAuthClient: (env: WorkerEnv) => UserScopedAuthClientLike;
  getAuthUserById: (
    env: WorkerEnv,
    userId: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getTargetProfileById: (
    env: WorkerEnv,
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  checkAdminResetRateLimit: (adminId: string, targetUserId: string) => RateLimitCheckResult;
  verifyIndependentOwnership: (params: {
    targetUserId: string;
    token: string;
    method: string | null;
  }) => Promise<{ verified: boolean; reason?: string }>;
  getAdminResetSecurityControlsState: () => AdminResetSecurityControlsState;
  revokeTargetUserSessions: (targetUserId: string) => Promise<{ revoked: boolean; error?: unknown }>;
  isFreshAdminSessionEnforcementAvailable: () => boolean;
  getBalancePinPepper: (env: WorkerEnv) => string | undefined;
  getPinSecurityRpc: (env: WorkerEnv) => PinSecurityRpcDeps;
  verifyPasswordForUser: (
    env: WorkerEnv,
    params: Parameters<VerifyPasswordForUserFn>[0]
  ) => ReturnType<VerifyPasswordForUserFn>;
  nowSeconds?: () => number;
}

function defaultWorkerProfilesDeps(): WorkerProfilesRouteDeps {
  const adminBurstLimiter = createInMemorySlidingWindowRateLimiter({
    maxRequests: 5,
    windowMs: 15 * 60 * 1000,
  });
  const targetBurstLimiter = createInMemorySlidingWindowRateLimiter({
    maxRequests: 3,
    windowMs: 15 * 60 * 1000,
  });

  return {
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    getSupabaseAdmin: (env: WorkerEnv) => getSupabaseAdmin(env),
    createUserScopedAuthClient: (env: WorkerEnv) =>
      createAuthClient(env) as unknown as UserScopedAuthClientLike,
    getAuthUserById: async (env: WorkerEnv, userId: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
      return {
        user: (data?.user as SupabaseAuthUserLike | null) ?? null,
        error: error ?? null,
      };
    },
    getTargetProfileById: async (env: WorkerEnv, userId: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('id, email, role')
        .eq('id', userId)
        .single();
      return {
        profile: (data as ProfileRowLike | null) ?? null,
        error: error ?? null,
      };
    },
    checkAdminResetRateLimit: (adminId: string, targetUserId: string) => {
      const adminRes = adminBurstLimiter.check(`admin:${adminId}`);
      if (!adminRes.allowed) return adminRes;
      return targetBurstLimiter.check(`admin:${adminId}:target:${targetUserId}`);
    },
    // Default no-migration runtime fails closed: no persistent independent ownership verifier exists yet.
    verifyIndependentOwnership: async () => ({
      verified: false,
      reason: 'Independent ownership verification control is not yet provisioned',
    }),
    getAdminResetSecurityControlsState: () => ({ ...DEFAULT_DISABLED_ADMIN_RESET_CONTROLS }),
    // No officially supported target-user session revocation API exists in @supabase/auth-js v2.120.0.
    // Never execute speculative SQL against auth.sessions.
    revokeTargetUserSessions: async () => ({ revoked: false }),
    // Fail closed on unsafe admin role promotion until fresh-session enforcement migration is implemented.
    isFreshAdminSessionEnforcementAvailable: () => false,
    getBalancePinPepper: (env: WorkerEnv) => env.BALANCE_PIN_PEPPER,
    getPinSecurityRpc: (env: WorkerEnv) =>
      createSupabaseSecurityRpcAdapter(
        getSupabaseAdmin(env) as unknown as SupabaseSecurityRpcClientLike,
        'worker'
      ),
    verifyPasswordForUser: async (env, { email, password }) => {
      const authClient = createAuthClient(env);
      const { data, error } = await authClient.auth.signInWithPassword({ email, password });
      return {
        verifiedUserId: data?.user?.id ?? null,
        error: error ?? null,
      };
    },
  };
}

export function createWorkerProfilesRoutes(
  overrides: Partial<WorkerProfilesRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerProfilesRouteDeps = {
    ...defaultWorkerProfilesDeps(),
    ...overrides,
  };
  const profilesRoutes = new Hono<HonoBindings>();
  const { requireAuth, requireAdmin } = deps;

  profilesRoutes.get('/', requireAuth, requireAdmin, async (c) => {
    const supabaseAdmin = deps.getSupabaseAdmin(c.env);
    let { data, error } = await supabaseAdmin
      .from('profiles')
      .select(
        'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
      )
      .order('created_at', { ascending: false });

    if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
      const fallback: any = await supabaseAdmin
        .from('profiles')
        .select(
          'id, family_name, given_name, full_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .order('created_at', { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      if (isAuthInfrastructureError(error)) {
        return c.json(
          { detail: 'Unable to load profiles right now', code: 'PROFILE_LOOKUP_FAILED' },
          503
        );
      }
      return c.json({ detail: error.message }, 400);
    }

    const profilesWithCode = (data || []).map((p: any) => ({
      ...p,
      user_code:
        p.user_code ||
        generateUserCodeFromDob(p.date_of_birth) ||
        `WSD-${p.id ? p.id.replace(/-/g, '').substring(0, 4).toUpperCase() : '0810'}`,
    }));

    return c.json(profilesWithCode);
  });

  profilesRoutes.put('/:id/role', requireAuth, requireAdmin, async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = String(c.req.param('id') || '').trim();
    const body = await c.req.json().catch(() => ({}));
    const { role } = body || {};
    if (!isValidAppRole(role)) {
      return c.json({ detail: 'Invalid role', code: 'INVALID_PROFILE_ROLE' }, 400);
    }

    if (!id) {
      return c.json({ detail: 'Target user ID is required', code: 'TARGET_USER_NOT_FOUND' }, 400);
    }

    // Before promoting any account to administrator:
    // 1. Verify trusted server-side Supabase Auth identities (reject Google-only / OAuth-only,
    //    missing password identity, unverified email, or anonymous accounts).
    // 2. Fail closed until reliable fresh-session enforcement is implemented so pre-promotion
    //    password sessions cannot silently acquire administrator privileges.
    if (role === 'admin') {
      let targetAuthUser: SupabaseAuthUserLike | null = null;
      let lookupError: unknown = null;
      try {
        const resAuth = await deps.getAuthUserById(c.env, id);
        targetAuthUser = resAuth?.user ?? null;
        lookupError = resAuth?.error ?? null;
      } catch (err) {
        lookupError = err;
      }

      if (lookupError) {
        if (isAuthInfrastructureError(lookupError)) {
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        const errStatus = Number((lookupError as any)?.status || 0);
        const errMsg = String((lookupError as any)?.message || '').toLowerCase();
        if (errStatus === 404 || errMsg.includes('not found')) {
          return c.json(
            { detail: 'Target account not found', code: 'TARGET_USER_NOT_FOUND' },
            404
          );
        }
        return c.json(
          {
            detail: 'Unable to verify target account identity right now',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          },
          503
        );
      }

      if (!targetAuthUser) {
        return c.json({ detail: 'Target account not found', code: 'TARGET_USER_NOT_FOUND' }, 404);
      }

      const promotionCheck = evaluateAdminRolePromotionSafety({
        targetAuthUser,
        freshAdminSessionEnforcementAvailable: deps.isFreshAdminSessionEnforcementAvailable(),
      });
      if (isPasswordFailure(promotionCheck)) {
        return c.json(
          { detail: promotionCheck.detail, code: promotionCheck.code },
          promotionCheck.status
        );
      }
    }

    const supabaseAdmin = deps.getSupabaseAdmin(c.env);
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update({ role })
      .eq('id', id)
      .select(
        'id, email, full_name, role, avatar_url, created_at, family_name, given_name, date_of_birth, gender, address, phone_number'
      )
      .single();

    if (error) {
      if (isAuthInfrastructureError(error)) {
        return c.json(
          { detail: 'Unable to update user role right now', code: 'PROFILE_LOOKUP_FAILED' },
          503
        );
      }
      return c.json({ detail: error.message }, 400);
    }

    return c.json(data);
  });

  // Hardened administrator password recovery (Phase 03.2.4D.2.4).
  // Fail-closed: enforces verified admin session, fresh reauthentication, target identity/role
  // restrictions, rate limiting, independent ownership proof, and runtime session-revocation controls.
  profilesRoutes.put('/:id/reset-password', requireAuth, requireAdmin, async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = String(c.req.param('id') || '').trim();
    const body = await c.req.json().catch(() => ({}));
    const user = c.get('user')!;
    const supabaseAdmin = deps.getSupabaseAdmin(c.env);

    const result = await executeAdminPasswordResetPolicy({
      verifiedAdmin: {
        id: user.id,
        email: user.email || '',
        role: user.role as 'admin' | 'user',
        admin_session_verified: Boolean(user.admin_session_verified),
        auth_methods: Array.isArray(user.auth_methods) ? user.auth_methods : [],
      },
      targetUserId: id,
      rawBody: body,
      checkRateLimit: deps.checkAdminResetRateLimit,
      getTargetProfileById: (targetId) => deps.getTargetProfileById(c.env, targetId),
      getTargetAuthUserById: (targetId) => deps.getAuthUserById(c.env, targetId),
      createUserScopedClient: () => deps.createUserScopedAuthClient(c.env),
      verifyIndependentOwnership: deps.verifyIndependentOwnership,
      getSecurityControlsState: deps.getAdminResetSecurityControlsState,
      updateTargetPassword: async (uid, nextPassword) => {
        const { error } = await supabaseAdmin.auth.admin.updateUserById(uid, {
          password: nextPassword,
        });
        return { error: error ?? null };
      },
      revokeTargetUserSessions: deps.revokeTargetUserSessions,
    });

    if (isAdminResetFailure(result)) {
      if (result.retryAfterSeconds) {
        c.header('Retry-After', String(result.retryAfterSeconds));
      }
      return c.json({ detail: result.detail, code: result.code }, result.status);
    }

    return c.json({ success: true, message: 'ពាក្យសម្ងាត់ត្រូវបានកែប្រែដោយជោគជ័យ' });
  });

  profilesRoutes.get('/me', requireAuth, async (c) => {
    const user = c.get('user')!;
    const supabaseAdmin = deps.getSupabaseAdmin(c.env);
    let { data, error } = await supabaseAdmin
      .from('profiles')
      .select(
        'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
      )
      .eq('id', user.id)
      .maybeSingle();

    if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
      const fallback: any = await supabaseAdmin
        .from('profiles')
        .select(
          'id, family_name, given_name, full_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .eq('id', user.id)
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    const roleCheck = resolveVerifiedProfileRole(data, error);
    if (isAuthFailure(roleCheck)) {
      return c.json({ detail: roleCheck.detail, code: roleCheck.code }, roleCheck.status);
    }

    const userCode =
      roleCheck.profile.user_code ||
      generateUserCodeFromDob(roleCheck.profile.date_of_birth) ||
      user.user_metadata?.user_code ||
      'WSD-0810';
    const latinName = roleCheck.profile.latin_name || user.user_metadata?.latin_name || null;

    return c.json({
      ...roleCheck.profile,
      role: roleCheck.role,
      latin_name: latinName,
      user_code: userCode,
      has_balance_pin: Boolean(user.has_balance_pin),
      pin_locked_until: user.pin_locked_until ?? null,
      legacy_pin_replacement_required: Boolean(user.legacy_pin_replacement_required),
      has_password_identity: Boolean(user.has_password_identity),
      is_google_only: Boolean(user.is_google_only),
      is_legacy_synthetic_email: Boolean(user.is_legacy_synthetic_email),
    });
  });

  // Self-service secure password change via isolated, user-scoped Supabase Auth client.
  // Never uses service-role admin.updateUserById and never logs/caches credentials.
  profilesRoutes.put('/me/password', requireAuth, async (c) => {
    c.header('Cache-Control', 'no-store');
    const user = c.get('user')!;
    const rawBody = await c.req.json().catch(() => ({}));

    const result = await executeUserScopedPasswordChange({
      verifiedUser: {
        id: user.id,
        has_password_identity: Boolean(user.has_password_identity),
        is_google_only: Boolean(user.is_google_only),
        auth_providers: Array.isArray(user.auth_providers) ? user.auth_providers : [],
      },
      authHeader: c.req.header('Authorization'),
      rawBody,
      createUserScopedClient: () => deps.createUserScopedAuthClient(c.env),
    });

    if (isPasswordFailure(result)) {
      return c.json({ detail: result.detail, code: result.code }, result.status);
    }

    return c.json({
      success: true,
      message: 'បានផ្លាស់ប្ដូរពាក្យសម្ងាត់ដោយជោគជ័យ',
    });
  });

  // Nonce-based reauthentication trigger for Supabase Secure Password Change (>24h sessions).
  profilesRoutes.post('/me/password/reauthenticate', requireAuth, async (c) => {
    c.header('Cache-Control', 'no-store');
    const user = c.get('user')!;
    const rawBody = await c.req.json().catch(() => ({}));

    const result = await executeUserScopedPasswordReauthentication({
      verifiedUser: {
        id: user.id,
        has_password_identity: Boolean(user.has_password_identity),
        is_google_only: Boolean(user.is_google_only),
        auth_providers: Array.isArray(user.auth_providers) ? user.auth_providers : [],
      },
      authHeader: c.req.header('Authorization'),
      rawBody,
      createUserScopedClient: () => deps.createUserScopedAuthClient(c.env),
    });

    if (isPasswordFailure(result)) {
      return c.json({ detail: result.detail, code: result.code }, result.status);
    }

    return c.json({
      success: true,
      reauthentication_sent: true,
      message: 'បានផ្ញើលេខកូដផ្ទៀងផ្ទាត់ទៅកាន់អ៊ីមែលរបស់អ្នក។',
    });
  });

  // Ordinary self-profile updates ONLY (never email, never password, never role).
  profilesRoutes.put('/me', requireAuth, async (c) => {
    const user = c.get('user')!;
    const rawBody = await c.req.json().catch(() => ({}));
    const sanitized = sanitizeSelfProfileUpdatePayload(rawBody);
    if (isAuthFailure(sanitized)) {
      return c.json({ detail: sanitized.detail, code: sanitized.code }, sanitized.status);
    }

    const updates: Record<string, any> = { ...sanitized.updates };
    const supabaseAdmin = deps.getSupabaseAdmin(c.env);

    if (updates.date_of_birth !== undefined) {
      if (!updates.date_of_birth || typeof updates.date_of_birth !== 'string' || updates.date_of_birth.trim() === '') {
        updates.date_of_birth = null;
      } else {
        const trimmedDate = updates.date_of_birth.trim();
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmedDate)) {
          const [d, m, y] = trimmedDate.split('/');
          updates.date_of_birth = `${y}-${m}-${d}`;
        }
        const generatedCode = generateUserCodeFromDob(updates.date_of_birth);
        if (generatedCode) updates.user_code = generatedCode;
      }
    }

    if (updates.user_code || updates.latin_name !== undefined) {
      try {
        const nextMetadata: Record<string, any> = {
          ...(user.user_metadata || {}),
          ...(updates.user_code ? { user_code: updates.user_code } : {}),
          ...(updates.latin_name !== undefined ? { latin_name: updates.latin_name } : {}),
        };
        delete nextMetadata.role;
        delete nextMetadata.balance_pin_hash;
        await supabaseAdmin.auth.admin.updateUserById(user.id, {
          user_metadata: nextMetadata,
        });
      } catch (err) {
        console.warn('Could not update user metadata:', err);
      }
    }

    if (typeof updates.family_name === 'string' && updates.family_name.trim() === '') updates.family_name = null;
    if (typeof updates.given_name === 'string' && updates.given_name.trim() === '') updates.given_name = null;
    if (typeof updates.latin_name === 'string' && updates.latin_name.trim() === '') updates.latin_name = null;
    if (typeof updates.address === 'string' && updates.address.trim() === '') updates.address = null;
    if (typeof updates.phone_number === 'string' && updates.phone_number.trim() === '') updates.phone_number = null;

    if (updates.gender) {
      if (updates.gender === 'ប្រុស' || updates.gender === 'Male') updates.gender = 'Male';
      else if (updates.gender === 'ស្រី' || updates.gender === 'Female') updates.gender = 'Female';
      else if (updates.gender === 'ផ្សេងទៀត' || updates.gender === 'Other') updates.gender = 'Other';
      else updates.gender = 'Male';
    }

    if (!updates.full_name || (typeof updates.full_name === 'string' && updates.full_name.trim() === '')) {
      const combined = [updates.family_name, updates.given_name].filter(Boolean).join(' ');
      if (combined) updates.full_name = combined;
    }

    let data: any = null;
    let error: any = null;

    if (Object.keys(updates).length > 0) {
      const resPrimary = await supabaseAdmin
        .from('profiles')
        .update(updates)
        .eq('id', user.id)
        .select(
          'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .single();
      data = resPrimary.data;
      error = resPrimary.error;

      if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
        const { user_code: _uc, latin_name: _ln, ...updatesWithoutCode } = updates;
        const fallback: any = await supabaseAdmin
          .from('profiles')
          .update(updatesWithoutCode)
          .eq('id', user.id)
          .select(
            'id, family_name, given_name, full_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
          )
          .single();
        data = fallback.data;
        error = fallback.error;
        if (data) {
          data.user_code = updates.user_code || generateUserCodeFromDob(data.date_of_birth) || 'WSD-0810';
          data.latin_name = updates.latin_name || null;
        }
      }
    } else {
      const resRead = await supabaseAdmin
        .from('profiles')
        .select(
          'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .eq('id', user.id)
        .single();
      data = resRead.data;
      error = resRead.error;
    }

    const roleCheck = resolveVerifiedProfileRole(data, error);
    if (isAuthFailure(roleCheck)) {
      return c.json({ detail: roleCheck.detail, code: roleCheck.code }, roleCheck.status);
    }

    return c.json({
      ...roleCheck.profile,
      role: roleCheck.role,
      latin_name: roleCheck.profile.latin_name || updates.latin_name || null,
      user_code:
        roleCheck.profile.user_code ||
        updates.user_code ||
        generateUserCodeFromDob(roleCheck.profile.date_of_birth) ||
        'WSD-0810',
      has_balance_pin: Boolean(user.has_balance_pin),
      pin_locked_until: user.pin_locked_until ?? null,
      legacy_pin_replacement_required: Boolean(user.legacy_pin_replacement_required),
      has_password_identity: Boolean(user.has_password_identity),
      is_google_only: Boolean(user.is_google_only),
      is_legacy_synthetic_email: Boolean(user.is_legacy_synthetic_email),
    });
  });

  const toVerifiedPinUser = (u: AuthUser): VerifiedAuthUser => ({
    id: u.id,
    email: u.email || '',
    role: u.role === 'admin' ? 'admin' : 'user',
    session_id: u.session_id || '',
    auth_methods: Array.isArray(u.auth_methods) ? u.auth_methods : [],
    admin_session_verified: Boolean(u.admin_session_verified),
    auth_providers: Array.isArray(u.auth_providers) ? u.auth_providers : [],
    has_password_identity: Boolean(u.has_password_identity),
    is_google_only: Boolean(u.is_google_only),
    is_legacy_synthetic_email: Boolean(u.is_legacy_synthetic_email),
    has_balance_pin: Boolean(u.has_balance_pin),
    pin_version: typeof u.pin_version === 'number' ? u.pin_version : 0,
    pin_auth_generation: typeof u.pin_auth_generation === 'number' ? u.pin_auth_generation : 0,
    pin_locked_until: u.pin_locked_until ?? null,
    legacy_pin_replacement_required: Boolean(u.legacy_pin_replacement_required),
    user_metadata: u.user_metadata,
  });

  // Balance PIN verification (Phase 03.2.4E.2C — PBKDF2-HMAC-SHA256 + atomic E.2A RPCs + short-lived token)
  profilesRoutes.post('/me/verify-pin', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => ({}));
    const result = await executeBalancePinVerification({
      user: toVerifiedPinUser(user),
      pin: body?.pin,
      rawPepper: deps.getBalancePinPepper(c.env),
      rpc: deps.getPinSecurityRpc(c.env),
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/profiles/me/verify-pin',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        c.header(k, v);
      }
    }
    return c.json(result.body, result.status as any);
  });

  // Balance PIN setup (fresh password reauth) & change (atomic current_pin verify)
  profilesRoutes.put('/me/balance-pin', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => ({}));
    const result = await executeBalancePinUpdate({
      user: toVerifiedPinUser(user),
      currentPin: body?.current_pin,
      currentPassword: body?.current_password,
      newPin: body?.new_pin,
      rawPepper: deps.getBalancePinPepper(c.env),
      rpc: deps.getPinSecurityRpc(c.env),
      verifyPasswordForUser: (params) => deps.verifyPasswordForUser(c.env, params),
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/profiles/me/balance-pin',
      },
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        c.header(k, v);
      }
    }
    return c.json(result.body, result.status as any);
  });

  // Balance PIN reset (fresh password reauth, Google-only fail-closed, legacy @wsd.local compatible)
  profilesRoutes.put('/me/reset-balance-pin', requireAuth, async (c) => {
    const user = c.get('user')!;
    const body = await c.req.json().catch(() => ({}));
    const result = await executeBalancePinReset({
      user: toVerifiedPinUser(user),
      password: body?.password,
      newPin: body?.new_pin,
      rawPepper: deps.getBalancePinPepper(c.env),
      rpc: deps.getPinSecurityRpc(c.env),
      verifyPasswordForUser: (params) => deps.verifyPasswordForUser(c.env, params),
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/profiles/me/reset-balance-pin',
      },
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        c.header(k, v);
      }
    }
    return c.json(result.body, result.status as any);
  });

  return profilesRoutes;
}

const profilesRoutes = createWorkerProfilesRoutes();
export default profilesRoutes;
