import { Router } from 'express';
import { supabaseAdmin, createAuthClient } from '../database';
import { resolveServerSupabaseConfig, getServerGoogleOAuthConfig } from '../config';
import { SignupSchema, VerifyOtpSchema, LoginSchema } from './schemas';
import {
  buildNonEnumeratingSignupResponse,
  decodeJwtPayloadUnverified,
  executeSecureLogout,
  extractBearerToken,
  isAuthFailure,
  isAuthInfrastructureError,
  isLegacyBypassToken,
  isLikelyDuplicateSignupError,
  isSignupEmailFailure,
  isSyntheticLegacyEmail,
  resolveVerifiedProfileRole,
  validateSignupEmailForRealVerification,
  verifyAuthenticatedRequest,
  verifyIssuedSessionPolicy,
  verifyRefreshedSessionSecurity,
  type ProfileRowLike,
  type RevokeUserSessionFn,
  type SecurityAuditLogWriter,
  type SessionSecurityCheckFn,
  type SignOutLocalSessionFn,
  type SupabaseAuthUserLike,
} from '../../shared/authSecurity';
import { createSupabaseSecurityRpcAdapter } from '../../shared/securityRpc';
import {
  buildNonDestructiveGoogleProfileBackfill,
  type SafeGoogleProfileBackfill,
  type ServerGoogleOAuthConfig,
} from '../../shared/googleOAuth';

export interface ExpressAuthRouteDeps {
  getExpectedProjectRef: () => string | null;
  createAuthClient: () => {
    auth: {
      signUp: (params: any) => Promise<{ data: any; error: any }>;
      verifyOtp: (params: any) => Promise<{ data: any; error: any }>;
      signInWithPassword: (params: any) => Promise<{ data: any; error: any }>;
      refreshSession: (params: any) => Promise<{ data: any; error: any }>;
    };
  };
  getUserByToken: (
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getProfileById: (
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  updateNonPrivilegedProfileFields: (
    userId: string,
    fields: { full_name?: string; latin_name?: string | null; avatar_url?: string }
  ) => Promise<void>;
  getGoogleOAuthConfig: () => ServerGoogleOAuthConfig;
  checkSessionSecurity: SessionSecurityCheckFn;
  revokeUserSession: RevokeUserSessionFn;
  signOutLocalSession: SignOutLocalSessionFn;
  auditLog?: SecurityAuditLogWriter;
  nowSeconds?: () => number;
}

function defaultDeps(): ExpressAuthRouteDeps {
  const securityRpc = createSupabaseSecurityRpcAdapter(supabaseAdmin as any, 'express');
  return {
    getExpectedProjectRef: () => resolveServerSupabaseConfig().projectRef,
    createAuthClient: () => createAuthClient() as any,
    getUserByToken: async (token: string) => {
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      return { user: (data?.user as SupabaseAuthUserLike | null) ?? null, error: error ?? null };
    },
    getProfileById: async (userId: string) => {
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
      return { profile: (data as ProfileRowLike | null) ?? null, error: error ?? null };
    },
    updateNonPrivilegedProfileFields: async (userId, fields) => {
      // Never sets or modifies `role`; default `'user'` is enforced by the database trigger.
      const patch: Record<string, any> = {};
      if (typeof fields.full_name === 'string' && fields.full_name.trim()) {
        patch.full_name = fields.full_name.trim();
      }
      if (typeof fields.latin_name === 'string' && fields.latin_name.trim()) {
        patch.latin_name = fields.latin_name.trim();
      }
      if (typeof fields.avatar_url === 'string' && fields.avatar_url.trim()) {
        patch.avatar_url = fields.avatar_url.trim();
      }
      if (Object.keys(patch).length === 0) return;
      await supabaseAdmin.from('profiles').update(patch).eq('id', userId);
    },
    getGoogleOAuthConfig: () => getServerGoogleOAuthConfig(),
    checkSessionSecurity: securityRpc.checkSessionSecurity,
    revokeUserSession: securityRpc.revokeUserSession,
    signOutLocalSession: securityRpc.signOutLocalSession,
    auditLog: securityRpc.writeSecurityAuditLog,
  };
}

export function createAuthRouter(overrides: Partial<ExpressAuthRouteDeps> = {}): Router {
  const deps: ExpressAuthRouteDeps = {
    ...defaultDeps(),
    ...overrides,
  };
  const router = Router();

  // Enforce non-cacheable headers on every authentication response (tokens, logout, refresh, me).
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // POST /api/auth/signup
  // Rejects synthetic/non-routable emails, never auto-confirms unverified emails, never elevates role,
  // and returns a uniform non-enumerating response so existing accounts cannot be probed.
  router.post('/signup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = SignupSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        detail: parsed.error.issues[0]?.message || 'Invalid signup input',
        code: 'AUTH_INVALID_INPUT',
      });
    }

    const { email, password, full_name, latin_name } = parsed.data;
    const emailValidation = validateSignupEmailForRealVerification(email);
    if (isSignupEmailFailure(emailValidation)) {
      return res.status(emailValidation.status).json({
        detail: emailValidation.detail,
        code: emailValidation.code,
      });
    }
    const normalizedEmail = emailValidation.normalizedEmail;
    const cleanedFullName = full_name.trim();
    const cleanedLatinName = latin_name?.trim() || undefined;

    try {
      const authClient = deps.createAuthClient();
      const { data, error } = await authClient.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            full_name: cleanedFullName,
            ...(cleanedLatinName ? { latin_name: cleanedLatinName } : {}),
          },
        },
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        // Prevent account enumeration if provider reports an already-registered email
        if (isLikelyDuplicateSignupError(error)) {
          return res.status(201).json(
            buildNonEnumeratingSignupResponse({
              email: normalizedEmail,
              fullName: cleanedFullName,
              latinName: cleanedLatinName,
            })
          );
        }
        return res.status(400).json({
          detail: 'Unable to register account',
          code: 'AUTH_SIGNUP_FAILED',
        });
      }

      if (!data?.user?.id) {
        return res.status(400).json({
          detail: 'Unable to register account',
          code: 'AUTH_SIGNUP_FAILED',
        });
      }

      // When email confirmation is enabled, Supabase returns an obfuscated user with empty identities
      // if the email is already registered. Never auto-confirm, link, mutate existing profile fields,
      // or reveal account existence via a distinct status code.
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return res.status(201).json(
          buildNonEnumeratingSignupResponse({
            email: normalizedEmail,
            fullName: cleanedFullName,
            latinName: cleanedLatinName,
          })
        );
      }

      // Sync optional display names onto the trigger-created profile row without touching `role`
      try {
        await deps.updateNonPrivilegedProfileFields(data.user.id, {
          full_name: cleanedFullName,
          latin_name: cleanedLatinName ?? null,
        });
      } catch {
        // Non-fatal: DB trigger `handle_new_user()` already initialized the profile with role='user'
      }

      return res.status(201).json(
        buildNonEnumeratingSignupResponse({
          email: data.user.email || normalizedEmail,
          fullName: cleanedFullName,
          latinName: cleanedLatinName,
        })
      );
    } catch (e: any) {
      if (isAuthInfrastructureError(e)) {
        return res.status(503).json({
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }
      return res.status(503).json({
        detail: 'Authentication service is temporarily unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
  });

  // POST /api/auth/verify-otp
  router.post('/verify-otp', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = VerifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        detail: parsed.error.issues[0]?.message || 'Invalid OTP payload',
        code: 'AUTH_INVALID_INPUT',
      });
    }

    const { email, token: tokenField, otp: otpField, type } = parsed.data;
    const otpToken = (tokenField || otpField || '').trim();
    if (!otpToken) {
      return res.status(400).json({
        detail: 'Verification code is required',
        code: 'AUTH_INVALID_INPUT',
      });
    }
    const normalizedEmail = email.trim().toLowerCase();

    try {
      const authClient = deps.createAuthClient();
      const { data, error } = await authClient.auth.verifyOtp({
        email: normalizedEmail,
        token: otpToken,
        type: type || 'signup',
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        return res.status(401).json({
          detail: 'Invalid or expired verification code',
          code: 'AUTH_OTP_INVALID',
        });
      }

      if (!data?.session?.access_token || !data?.user?.id) {
        return res.status(401).json({
          detail: 'OTP verification did not produce a valid session',
          code: 'AUTH_OTP_INVALID',
        });
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef();
      } catch {
        return res.status(503).json({
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }

      const { profile, error: profileError } = await deps.getProfileById(data.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return res.status(roleCheck.status).json({
          detail: roleCheck.detail,
          code: roleCheck.code,
        });
      }

      // OTP-only verification must NEVER grant an administrator session
      if (roleCheck.role === 'admin') {
        return res.status(403).json({
          detail: 'Administrator access requires an approved password-authenticated session',
          code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
        });
      }

      const sessionPolicy = verifyIssuedSessionPolicy({
        accessToken: data.session.access_token,
        expectedProjectRef,
        authUser: data.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionPolicy)) {
        return res.status(sessionPolicy.status).json({
          detail: sessionPolicy.detail,
          code: sessionPolicy.code,
        });
      }

      return res.json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: {
          ...roleCheck.profile,
          id: data.user.id,
          email: data.user.email || roleCheck.profile.email || normalizedEmail,
          role: roleCheck.role,
        },
      });
    } catch (e: any) {
      if (isAuthInfrastructureError(e)) {
        return res.status(503).json({
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }
      return res.status(503).json({
        detail: 'Authentication service is temporarily unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
  });

  // POST /api/auth/login
  // Strictly verifies credentials with Supabase Auth and resolves role solely from public.profiles.role.
  // Preserves login compatibility for existing legacy username-derived (`@wsd.local`) accounts.
  router.post('/login', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        detail: parsed.error.issues[0]?.message || 'Invalid login input',
        code: 'AUTH_INVALID_INPUT',
      });
    }

    const { email, password } = parsed.data;
    const normalizedEmail = email.trim().toLowerCase();

    try {
      const authClient = deps.createAuthClient();
      const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (authError) {
        if (isAuthInfrastructureError(authError)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        return res.status(401).json({
          detail: 'អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ',
          code: 'AUTH_INVALID_CREDENTIALS',
        });
      }

      if (!authData?.session?.access_token || !authData?.user?.id) {
        return res.status(401).json({
          detail: 'អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ',
          code: 'AUTH_INVALID_CREDENTIALS',
        });
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef();
      } catch {
        return res.status(503).json({
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }

      const { profile, error: profileError } = await deps.getProfileById(authData.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return res.status(roleCheck.status).json({
          detail: roleCheck.detail,
          code: roleCheck.code,
        });
      }

      const sessionPolicy = verifyIssuedSessionPolicy({
        accessToken: authData.session.access_token,
        expectedProjectRef,
        authUser: authData.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionPolicy)) {
        return res.status(sessionPolicy.status).json({
          detail: sessionPolicy.detail,
          code: sessionPolicy.code,
        });
      }

      const resolvedEmail = authData.user.email || roleCheck.profile.email || normalizedEmail;

      return res.json({
        access_token: authData.session.access_token,
        refresh_token: authData.session.refresh_token,
        user: {
          ...roleCheck.profile,
          id: authData.user.id,
          email: resolvedEmail,
          role: roleCheck.role,
          is_legacy_synthetic_email: isSyntheticLegacyEmail(resolvedEmail),
        },
      });
    } catch (err: any) {
      if (isAuthInfrastructureError(err)) {
        return res.status(503).json({
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }
      return res.status(503).json({
        detail: 'Authentication service is temporarily unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
  });

  // POST /api/auth/refresh
  router.post('/refresh', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const refreshToken = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token.trim() : '';
    if (!refreshToken) {
      return res.status(400).json({
        detail: 'Missing refresh token',
        code: 'AUTH_TOKEN_MISSING',
      });
    }

    if (isLegacyBypassToken(refreshToken)) {
      return res.status(401).json({
        detail: 'Legacy or forged refresh tokens are not accepted',
        code: 'AUTH_BYPASS_TOKEN_REJECTED',
      });
    }

    // Optional cross-account substitution constraint from body or current Bearer token subject
    let expectedUserId: string | null =
      typeof req.body?.expected_user_id === 'string' && req.body.expected_user_id.trim()
        ? req.body.expected_user_id.trim()
        : null;
    if (!expectedUserId && req.headers.authorization) {
      const extractedBearer = extractBearerToken(req.headers.authorization);
      if (!isAuthFailure(extractedBearer)) {
        const priorClaims = decodeJwtPayloadUnverified(extractedBearer.token);
        if (typeof priorClaims?.sub === 'string' && priorClaims.sub.trim()) {
          expectedUserId = priorClaims.sub.trim();
        }
      }
    }

    try {
      const authClient = deps.createAuthClient();
      const { data, error } = await authClient.auth.refreshSession({
        refresh_token: refreshToken,
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        return res.status(401).json({
          detail: 'Session expired. Please log in again.',
          code: 'AUTH_TOKEN_INVALID',
        });
      }

      if (!data?.session?.access_token || !data?.user?.id) {
        return res.status(401).json({
          detail: 'Session expired. Please log in again.',
          code: 'AUTH_TOKEN_INVALID',
        });
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef();
      } catch {
        return res.status(503).json({
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
      }

      const { profile, error: profileError } = await deps.getProfileById(data.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return res.status(roleCheck.status).json({
          detail: roleCheck.detail,
          code: roleCheck.code,
        });
      }

      // Fail closed on revoked sessions, cutoffs (`session_valid_after`, `admin_fresh_auth_after`),
      // cross-account substitution, missing/invalid session_id, or forbidden admin AMR.
      const sessionSecurity = await verifyRefreshedSessionSecurity({
        accessToken: data.session.access_token,
        expectedProjectRef,
        authUser: data.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        expectedUserId,
        checkSessionSecurity: deps.checkSessionSecurity,
        auditLog: deps.auditLog,
        auditContext: {
          runtime: 'express',
          method: req.method,
          endpoint: '/api/auth/refresh',
        },
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionSecurity)) {
        return res.status(sessionSecurity.status).json({
          detail: sessionSecurity.detail,
          code: sessionSecurity.code,
        });
      }

      return res.json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: {
          ...roleCheck.profile,
          id: data.user.id,
          email: data.user.email || roleCheck.profile.email || '',
          role: roleCheck.role,
        },
      });
    } catch {
      return res.status(503).json({
        detail: 'Authentication service is temporarily unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
  });

  // GET /api/auth/me
  router.get('/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef();
    } catch {
      return res.status(503).json({
        detail: 'Authentication configuration is unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }

    const result = await verifyAuthenticatedRequest({
      authHeader: req.headers.authorization,
      expectedProjectRef,
      getUserByToken: deps.getUserByToken,
      getProfileById: deps.getProfileById,
      checkSessionSecurity: deps.checkSessionSecurity,
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/auth/me',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    return res.json({
      ...result.profile,
      id: result.user.id,
      email: result.user.email,
      role: result.user.role,
      has_balance_pin: Boolean(result.user.has_balance_pin),
      pin_locked_until: result.user.pin_locked_until ?? null,
      legacy_pin_replacement_required: Boolean(result.user.legacy_pin_replacement_required),
      has_password_identity: result.user.has_password_identity,
      is_google_only: result.user.is_google_only,
      is_legacy_synthetic_email: result.user.is_legacy_synthetic_email,
    });
  });

  // GET /api/auth/oauth-config
  // Exposes strictly non-secret OAuth feature flag & environment safety status (never cached).
  router.get('/oauth-config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const oauthConfig = deps.getGoogleOAuthConfig();
    return res.json(oauthConfig);
  });

  // POST /api/auth/oauth/verify
  // Verifies a Supabase PKCE OAuth access token on the backend, enforces GOOGLE_OAUTH_ENABLED,
  // resolves authoritative `public.profiles.role`, and optionally fills ONLY blank full_name/avatar_url.
  router.post('/oauth/verify', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const oauthConfig = deps.getGoogleOAuthConfig();
    if (!oauthConfig.google_oauth_enabled) {
      return res.status(403).json({
        detail: 'Google OAuth is disabled in this environment',
        code: oauthConfig.blocked_code || 'GOOGLE_OAUTH_DISABLED',
      });
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef();
    } catch {
      return res.status(503).json({
        detail: 'Authentication configuration is unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }

    const result = await verifyAuthenticatedRequest({
      authHeader: req.headers.authorization,
      expectedProjectRef,
      getUserByToken: deps.getUserByToken,
      getProfileById: deps.getProfileById,
      checkSessionSecurity: deps.checkSessionSecurity,
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/auth/oauth/verify',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    // Defense-in-depth: OAuth verification endpoint must NEVER grant or backfill administrator access
    if (result.user.role === 'admin') {
      return res.status(403).json({
        detail: 'Administrator accounts cannot access WSD APP using OAuth authentication',
        code: 'ADMIN_OAUTH_FORBIDDEN',
      });
    }

    // Non-destructive backfill: ONLY populates blank full_name / https avatar_url;
    // NEVER overwrites user-edited fields or `role`.
    const backfill: SafeGoogleProfileBackfill = buildNonDestructiveGoogleProfileBackfill(
      result.profile,
      result.user.user_metadata
    );
    let finalProfile = result.profile;
    if (Object.keys(backfill).length > 0) {
      try {
        await deps.updateNonPrivilegedProfileFields(result.user.id, backfill);
        finalProfile = {
          ...result.profile,
          ...backfill,
        };
      } catch {
        // Non-fatal: verified profile and authoritative role remain intact
      }
    }

    return res.json({
      user: {
        ...finalProfile,
        id: result.user.id,
        email: result.user.email,
        role: result.user.role,
        has_balance_pin: Boolean(result.user.has_balance_pin),
        pin_locked_until: result.user.pin_locked_until ?? null,
        legacy_pin_replacement_required: Boolean(result.user.legacy_pin_replacement_required),
        has_password_identity: result.user.has_password_identity,
        is_google_only: result.user.is_google_only,
        is_legacy_synthetic_email: result.user.is_legacy_synthetic_email,
      },
    });
  });

  // POST /api/auth/logout
  // Validates authenticated Bearer token + session_id, persists permanent DB session revocation
  // via `wsd_revoke_user_session`, and calls Supabase local-session signOut without revoking other devices.
  router.post('/logout', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef();
    } catch {
      return res.status(503).json({
        success: false,
        server_revoked: false,
        detail: 'Authentication configuration is unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }

    const logoutResult = await executeSecureLogout({
      authHeader: req.headers.authorization,
      expectedProjectRef,
      getUserByToken: deps.getUserByToken,
      revokeUserSession: deps.revokeUserSession,
      signOutLocalSession: deps.signOutLocalSession,
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/auth/logout',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(logoutResult)) {
      return res.status(logoutResult.status).json({
        success: false,
        server_revoked: false,
        detail: logoutResult.detail,
        code: logoutResult.code,
      });
    }

    return res.status(200).json({
      success: true,
      server_revoked: true,
      supabase_signout_confirmed: logoutResult.supabaseSignOutConfirmed,
    });
  });

  // POST /api/auth/verify-password
  router.post('/verify-password', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      return res.status(400).json({ detail: 'Password required', code: 'AUTH_INVALID_INPUT' });
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef();
    } catch {
      return res.status(503).json({
        detail: 'Authentication configuration is unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }

    const verified = await verifyAuthenticatedRequest({
      authHeader: req.headers.authorization,
      expectedProjectRef,
      getUserByToken: deps.getUserByToken,
      getProfileById: deps.getProfileById,
      checkSessionSecurity: deps.checkSessionSecurity,
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/auth/verify-password',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(verified)) {
      return res.status(verified.status).json({
        detail: verified.detail,
        code: verified.code,
      });
    }

    try {
      const authClient = deps.createAuthClient();
      const { error } = await authClient.auth.signInWithPassword({
        email: verified.user.email,
        password,
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return res.status(503).json({
            detail: 'Authentication service is temporarily unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          });
        }
        return res.status(401).json({
          detail: 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ',
          code: 'AUTH_INVALID_CREDENTIALS',
        });
      }

      return res.json({ verified: true });
    } catch {
      return res.status(503).json({
        detail: 'Authentication service is temporarily unavailable',
        code: 'AUTH_SERVICE_UNAVAILABLE',
      });
    }
  });

  return router;
}

const router = createAuthRouter();
export default router;
