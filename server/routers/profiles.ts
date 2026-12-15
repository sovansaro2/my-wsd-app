import { Router, type RequestHandler } from 'express';
import { createAuthClient, supabaseAdmin } from '../database';
import { getBalancePinPepper } from '../config';
import { requireAuth as defaultRequireAuth, requireAdmin as defaultRequireAdmin } from '../auth/dependencies';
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
  } else if (/^\d{2}[\/\-]\d{2}[\/\-]\d{4}$/.test(clean)) {
    const parts = clean.split(/[\/\-]/);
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

export interface ExpressProfilesRouteDeps {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  getSupabaseAdmin: () => typeof supabaseAdmin;
  createUserScopedAuthClient: () => UserScopedAuthClientLike;
  getAuthUserById: (
    userId: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getTargetProfileById: (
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
  getBalancePinPepper: () => string | undefined;
  getPinSecurityRpc: () => PinSecurityRpcDeps;
  verifyPasswordForUser: VerifyPasswordForUserFn;
  nowSeconds?: () => number;
}

function defaultDeps(): ExpressProfilesRouteDeps {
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
    getSupabaseAdmin: () => supabaseAdmin,
    createUserScopedAuthClient: () => createAuthClient() as unknown as UserScopedAuthClientLike,
    getAuthUserById: async (userId: string) => {
      const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
      return {
        user: (data?.user as SupabaseAuthUserLike | null) ?? null,
        error: error ?? null,
      };
    },
    getTargetProfileById: async (userId: string) => {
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
    getBalancePinPepper: () => getBalancePinPepper(),
    getPinSecurityRpc: () =>
      createSupabaseSecurityRpcAdapter(
        supabaseAdmin as unknown as SupabaseSecurityRpcClientLike,
        'express'
      ),
    verifyPasswordForUser: async ({ email, password }) => {
      const authClient = createAuthClient();
      const { data, error } = await authClient.auth.signInWithPassword({ email, password });
      return {
        verifiedUserId: data?.user?.id ?? null,
        error: error ?? null,
      };
    },
  };
}

export function createProfilesRouter(overrides: Partial<ExpressProfilesRouteDeps> = {}): Router {
  const deps: ExpressProfilesRouteDeps = {
    ...defaultDeps(),
    ...overrides,
  };
  const router = Router();
  const { requireAuth, requireAdmin } = deps;

  router.get('/', requireAuth, requireAdmin, async (_req, res) => {
    const adminDb = deps.getSupabaseAdmin();
    let { data, error } = await adminDb
      .from('profiles')
      .select(
        'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
      )
      .order('created_at', { ascending: false });

    if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
      const fallback: any = await adminDb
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
        return res.status(503).json({
          detail: 'Unable to load profiles right now',
          code: 'PROFILE_LOOKUP_FAILED',
        });
      }
      return res.status(400).json({ detail: error.message });
    }

    const profilesWithCode = (data || []).map((p: any) => ({
      ...p,
      user_code:
        p.user_code ||
        generateUserCodeFromDob(p.date_of_birth) ||
        `WSD-${p.id ? p.id.replace(/-/g, '').substring(0, 4).toUpperCase() : '0810'}`,
    }));

    res.json(profilesWithCode);
  });

  router.put('/:id/role', requireAuth, requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { role } = req.body || {};
    if (!isValidAppRole(role)) {
      return res.status(400).json({ detail: 'Invalid role', code: 'INVALID_PROFILE_ROLE' });
    }

    const targetId = String(req.params.id || '').trim();
    if (!targetId) {
      return res.status(400).json({ detail: 'Target user ID is required', code: 'TARGET_USER_NOT_FOUND' });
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
        const resAuth = await deps.getAuthUserById(targetId);
        targetAuthUser = resAuth?.user ?? null;
        lookupError = resAuth?.error ?? null;
      } catch (err) {
        lookupError = err;
      }

      if (lookupError) {
        if (isAuthInfrastructureError(lookupError)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        const errStatus = Number((lookupError as any)?.status || 0);
        const errMsg = String((lookupError as any)?.message || '').toLowerCase();
        if (errStatus === 404 || errMsg.includes('not found')) {
          return res.status(404).json({
            detail: 'Target account not found',
            code: 'TARGET_USER_NOT_FOUND',
          });
        }
        return res.status(503).json({
          detail: 'Unable to verify target account identity right now',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }

      if (!targetAuthUser) {
        return res.status(404).json({
          detail: 'Target account not found',
          code: 'TARGET_USER_NOT_FOUND',
        });
      }

      const promotionCheck = evaluateAdminRolePromotionSafety({
        targetAuthUser,
        freshAdminSessionEnforcementAvailable: deps.isFreshAdminSessionEnforcementAvailable(),
      });
      if (isPasswordFailure(promotionCheck)) {
        return res.status(promotionCheck.status).json({
          detail: promotionCheck.detail,
          code: promotionCheck.code,
        });
      }
    }

    const adminDb = deps.getSupabaseAdmin();
    const { data, error } = await adminDb
      .from('profiles')
      .update({ role })
      .eq('id', targetId)
      .select(
        'id, email, full_name, role, avatar_url, created_at, family_name, given_name, date_of_birth, gender, address, phone_number'
      )
      .single();

    if (error) {
      if (isAuthInfrastructureError(error)) {
        return res.status(503).json({
          detail: 'Unable to update user role right now',
          code: 'PROFILE_LOOKUP_FAILED',
        });
      }
      return res.status(400).json({ detail: error.message });
    }

    res.json(data);
  });

  // Hardened administrator password recovery (Phase 03.2.4D.2.4).
  // Fail-closed: enforces verified admin session, fresh reauthentication, target identity/role
  // restrictions, rate limiting, independent ownership proof, and runtime session-revocation controls.
  router.put('/:id/reset-password', requireAuth, requireAdmin, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const targetId = String(req.params.id || '').trim();
    const adminDb = deps.getSupabaseAdmin();

    const result = await executeAdminPasswordResetPolicy({
      verifiedAdmin: {
        id: req.user!.id,
        email: req.user!.email || '',
        role: req.user!.role as 'admin' | 'user',
        admin_session_verified: Boolean(req.user!.admin_session_verified),
        auth_methods: Array.isArray(req.user!.auth_methods) ? req.user!.auth_methods : [],
      },
      targetUserId: targetId,
      rawBody: req.body,
      checkRateLimit: deps.checkAdminResetRateLimit,
      getTargetProfileById: deps.getTargetProfileById,
      getTargetAuthUserById: deps.getAuthUserById,
      createUserScopedClient: deps.createUserScopedAuthClient,
      verifyIndependentOwnership: deps.verifyIndependentOwnership,
      getSecurityControlsState: deps.getAdminResetSecurityControlsState,
      updateTargetPassword: async (uid, nextPassword) => {
        const { error } = await adminDb.auth.admin.updateUserById(uid, {
          password: nextPassword,
        });
        return { error: error ?? null };
      },
      revokeTargetUserSessions: deps.revokeTargetUserSessions,
    });

    if (isAdminResetFailure(result)) {
      if (result.retryAfterSeconds) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
      }
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    res.json({ success: true, message: 'ពាក្យសម្ងាត់ត្រូវបានកែប្រែដោយជោគជ័យ' });
  });

  router.get('/me', requireAuth, async (req, res) => {
    const adminDb = deps.getSupabaseAdmin();
    let { data, error } = await adminDb
      .from('profiles')
      .select(
        'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
      )
      .eq('id', req.user!.id)
      .maybeSingle();

    if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
      const fallback: any = await adminDb
        .from('profiles')
        .select(
          'id, family_name, given_name, full_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .eq('id', req.user!.id)
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }

    const roleCheck = resolveVerifiedProfileRole(data, error);
    if (isAuthFailure(roleCheck)) {
      return res.status(roleCheck.status).json({
        detail: roleCheck.detail,
        code: roleCheck.code,
      });
    }

    const userCode =
      roleCheck.profile.user_code ||
      generateUserCodeFromDob(roleCheck.profile.date_of_birth) ||
      req.user!.user_metadata?.user_code ||
      'WSD-0810';
    const latinName = roleCheck.profile.latin_name || req.user!.user_metadata?.latin_name || null;

    res.json({
      ...roleCheck.profile,
      role: roleCheck.role,
      latin_name: latinName,
      user_code: userCode,
      has_balance_pin: Boolean(req.user!.has_balance_pin),
      pin_locked_until: req.user!.pin_locked_until ?? null,
      legacy_pin_replacement_required: Boolean(req.user!.legacy_pin_replacement_required),
      has_password_identity: Boolean(req.user!.has_password_identity),
      is_google_only: Boolean(req.user!.is_google_only),
      is_legacy_synthetic_email: Boolean(req.user!.is_legacy_synthetic_email),
    });
  });

  // Self-service secure password change via isolated, user-scoped Supabase Auth client.
  // Never uses service-role admin.updateUserById and never logs/caches credentials.
  router.put('/me/password', requireAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await executeUserScopedPasswordChange({
      verifiedUser: {
        id: req.user!.id,
        has_password_identity: Boolean(req.user!.has_password_identity),
        is_google_only: Boolean(req.user!.is_google_only),
        auth_providers: Array.isArray(req.user!.auth_providers) ? req.user!.auth_providers : [],
      },
      authHeader: req.headers.authorization,
      rawBody: req.body,
      createUserScopedClient: deps.createUserScopedAuthClient,
    });

    if (isPasswordFailure(result)) {
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    return res.json({
      success: true,
      message: 'បានផ្លាស់ប្ដូរពាក្យសម្ងាត់ដោយជោគជ័យ',
    });
  });

  // Nonce-based reauthentication trigger for Supabase Secure Password Change (>24h sessions).
  router.post('/me/password/reauthenticate', requireAuth, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await executeUserScopedPasswordReauthentication({
      verifiedUser: {
        id: req.user!.id,
        has_password_identity: Boolean(req.user!.has_password_identity),
        is_google_only: Boolean(req.user!.is_google_only),
        auth_providers: Array.isArray(req.user!.auth_providers) ? req.user!.auth_providers : [],
      },
      authHeader: req.headers.authorization,
      rawBody: req.body,
      createUserScopedClient: deps.createUserScopedAuthClient,
    });

    if (isPasswordFailure(result)) {
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    return res.json({
      success: true,
      reauthentication_sent: true,
      message: 'បានផ្ញើលេខកូដផ្ទៀងផ្ទាត់ទៅកាន់អ៊ីមែលរបស់អ្នក។',
    });
  });

  // Ordinary self-profile updates ONLY (never email, never password, never role).
  router.put('/me', requireAuth, async (req, res) => {
    const sanitized = sanitizeSelfProfileUpdatePayload(req.body);
    if (isAuthFailure(sanitized)) {
      return res.status(sanitized.status).json({
        detail: sanitized.detail,
        code: sanitized.code,
      });
    }

    const updates: Record<string, any> = { ...sanitized.updates };
    const adminDb = deps.getSupabaseAdmin();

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
        if (generatedCode) {
          updates.user_code = generatedCode;
        }
      }
    }

    if (updates.user_code || updates.latin_name !== undefined) {
      try {
        const nextMetadata: Record<string, any> = {
          ...(req.user!.user_metadata || {}),
          ...(updates.user_code ? { user_code: updates.user_code } : {}),
          ...(updates.latin_name !== undefined ? { latin_name: updates.latin_name } : {}),
        };
        delete nextMetadata.role;
        delete nextMetadata.balance_pin_hash;
        await adminDb.auth.admin.updateUserById(req.user!.id, {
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
      if (updates.gender === 'ប្រុស' || updates.gender === 'Male') {
        updates.gender = 'Male';
      } else if (updates.gender === 'ស្រី' || updates.gender === 'Female') {
        updates.gender = 'Female';
      } else if (updates.gender === 'ផ្សេងទៀត' || updates.gender === 'Other') {
        updates.gender = 'Other';
      } else {
        updates.gender = 'Male';
      }
    }

    if (!updates.full_name || (typeof updates.full_name === 'string' && updates.full_name.trim() === '')) {
      const combined = [updates.family_name, updates.given_name].filter(Boolean).join(' ');
      if (combined) {
        updates.full_name = combined;
      }
    }

    // Strictly update existing profile row with allowlisted non-privileged fields only (never role/id/email/password)
    let data: any = null;
    let error: any = null;

    if (Object.keys(updates).length > 0) {
      const resPrimary = await adminDb
        .from('profiles')
        .update(updates)
        .eq('id', req.user!.id)
        .select(
          'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .single();
      data = resPrimary.data;
      error = resPrimary.error;

      if (error && (error.message?.includes('user_code') || error.message?.includes('latin_name'))) {
        const { user_code: _uc, latin_name: _ln, ...updatesWithoutCode } = updates;
        const fallback: any = await adminDb
          .from('profiles')
          .update(updatesWithoutCode)
          .eq('id', req.user!.id)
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
      const resRead = await adminDb
        .from('profiles')
        .select(
          'id, user_code, family_name, given_name, full_name, latin_name, gender, date_of_birth, address, email, phone_number, role, avatar_url, created_at'
        )
        .eq('id', req.user!.id)
        .single();
      data = resRead.data;
      error = resRead.error;
    }

    const roleCheck = resolveVerifiedProfileRole(data, error);
    if (isAuthFailure(roleCheck)) {
      return res.status(roleCheck.status).json({
        detail: roleCheck.detail,
        code: roleCheck.code,
      });
    }

    res.json({
      ...roleCheck.profile,
      role: roleCheck.role,
      latin_name: roleCheck.profile.latin_name || updates.latin_name || null,
      user_code:
        roleCheck.profile.user_code ||
        updates.user_code ||
        generateUserCodeFromDob(roleCheck.profile.date_of_birth) ||
        'WSD-0810',
      has_balance_pin: Boolean(req.user!.has_balance_pin),
      pin_locked_until: req.user!.pin_locked_until ?? null,
      legacy_pin_replacement_required: Boolean(req.user!.legacy_pin_replacement_required),
      has_password_identity: Boolean(req.user!.has_password_identity),
      is_google_only: Boolean(req.user!.is_google_only),
      is_legacy_synthetic_email: Boolean(req.user!.is_legacy_synthetic_email),
    });
  });

  const toVerifiedPinUser = (reqUser: NonNullable<Express.Request['user']>): VerifiedAuthUser => ({
    id: reqUser.id,
    email: reqUser.email || '',
    role: reqUser.role === 'admin' ? 'admin' : 'user',
    session_id: reqUser.session_id || '',
    auth_methods: Array.isArray(reqUser.auth_methods) ? reqUser.auth_methods : [],
    admin_session_verified: Boolean(reqUser.admin_session_verified),
    auth_providers: Array.isArray(reqUser.auth_providers) ? reqUser.auth_providers : [],
    has_password_identity: Boolean(reqUser.has_password_identity),
    is_google_only: Boolean(reqUser.is_google_only),
    is_legacy_synthetic_email: Boolean(reqUser.is_legacy_synthetic_email),
    has_balance_pin: Boolean(reqUser.has_balance_pin),
    pin_version: typeof reqUser.pin_version === 'number' ? reqUser.pin_version : 0,
    pin_auth_generation: typeof reqUser.pin_auth_generation === 'number' ? reqUser.pin_auth_generation : 0,
    pin_locked_until: reqUser.pin_locked_until ?? null,
    legacy_pin_replacement_required: Boolean(reqUser.legacy_pin_replacement_required),
    user_metadata: reqUser.user_metadata,
  });

  // Balance PIN verification (Phase 03.2.4E.2C — PBKDF2-HMAC-SHA256 + atomic E.2A RPCs + short-lived token)
  router.post('/me/verify-pin', requireAuth, async (req, res) => {
    const result = await executeBalancePinVerification({
      user: toVerifiedPinUser(req.user!),
      pin: req.body?.pin,
      rawPepper: deps.getBalancePinPepper(),
      rpc: deps.getPinSecurityRpc(),
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/profiles/me/verify-pin',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    return res.status(result.status).json(result.body);
  });

  // Balance PIN setup (fresh password reauth) & change (atomic current_pin verify)
  router.put('/me/balance-pin', requireAuth, async (req, res) => {
    const result = await executeBalancePinUpdate({
      user: toVerifiedPinUser(req.user!),
      currentPin: req.body?.current_pin,
      currentPassword: req.body?.current_password,
      newPin: req.body?.new_pin,
      rawPepper: deps.getBalancePinPepper(),
      rpc: deps.getPinSecurityRpc(),
      verifyPasswordForUser: deps.verifyPasswordForUser,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/profiles/me/balance-pin',
      },
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    return res.status(result.status).json(result.body);
  });

  // Balance PIN reset (fresh password reauth, Google-only fail-closed, legacy @wsd.local compatible)
  router.put('/me/reset-balance-pin', requireAuth, async (req, res) => {
    const result = await executeBalancePinReset({
      user: toVerifiedPinUser(req.user!),
      password: req.body?.password,
      newPin: req.body?.new_pin,
      rawPepper: deps.getBalancePinPepper(),
      rpc: deps.getPinSecurityRpc(),
      verifyPasswordForUser: deps.verifyPasswordForUser,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/profiles/me/reset-balance-pin',
      },
    });
    if (result.headers) {
      for (const [k, v] of Object.entries(result.headers)) {
        res.setHeader(k, v);
      }
    }
    return res.status(result.status).json(result.body);
  });

  return router;
}

const router = createProfilesRouter();
export default router;
