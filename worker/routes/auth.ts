import { Hono } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import {
  createAuthClient,
  getSupabaseAdmin,
  getWorkerConfig,
  getWorkerSupabaseDiagnostics,
} from '../lib/supabase';
import { SignupSchema, VerifyOtpSchema, LoginSchema } from '../../server/auth/schemas';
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
  type RevokeUserSessionParams,
  type RevokeUserSessionResultRow,
  type SecurityAuditEvent,
  type SessionSecurityState,
  type SupabaseAuthUserLike,
} from '../../shared/authSecurity';
import { createSupabaseSecurityRpcAdapter } from '../../shared/securityRpc';
import {
  buildNonDestructiveGoogleProfileBackfill,
  evaluateServerGoogleOAuthConfig,
  type SafeGoogleProfileBackfill,
  type ServerGoogleOAuthConfig,
} from '../../shared/googleOAuth';

export interface WorkerAuthRouteDeps {
  getExpectedProjectRef: (env: WorkerEnv) => string | null;
  createAuthClient: (env: WorkerEnv) => {
    auth: {
      signUp: (params: any) => Promise<{ data: any; error: any }>;
      verifyOtp: (params: any) => Promise<{ data: any; error: any }>;
      signInWithPassword: (params: any) => Promise<{ data: any; error: any }>;
      refreshSession: (params: any) => Promise<{ data: any; error: any }>;
    };
  };
  getUserByToken: (
    env: WorkerEnv,
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getProfileById: (
    env: WorkerEnv,
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  updateNonPrivilegedProfileFields: (
    env: WorkerEnv,
    userId: string,
    fields: { full_name?: string; latin_name?: string | null; avatar_url?: string }
  ) => Promise<void>;
  getGoogleOAuthConfig: (env: WorkerEnv) => ServerGoogleOAuthConfig;
  checkSessionSecurity: (
    env: WorkerEnv,
    params: { userId: string; sessionId: string }
  ) => Promise<{ state: SessionSecurityState | null; error: unknown | null }>;
  revokeUserSession: (
    env: WorkerEnv,
    params: RevokeUserSessionParams
  ) => Promise<{ row: RevokeUserSessionResultRow | null; error: unknown | null }>;
  signOutLocalSession: (env: WorkerEnv, token: string) => Promise<{ error: unknown | null }>;
  auditLog?: (env: WorkerEnv, event: SecurityAuditEvent) => Promise<void>;
  nowSeconds?: () => number;
}

function defaultWorkerAuthDeps(): WorkerAuthRouteDeps {
  return {
    getExpectedProjectRef: (env: WorkerEnv) => getWorkerConfig(env).SUPABASE_PROJECT_REF,
    createAuthClient: (env: WorkerEnv) => createAuthClient(env) as any,
    getUserByToken: async (env: WorkerEnv, token: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      return { user: (data?.user as SupabaseAuthUserLike | null) ?? null, error: error ?? null };
    },
    getProfileById: async (env: WorkerEnv, userId: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
      return { profile: (data as ProfileRowLike | null) ?? null, error: error ?? null };
    },
    updateNonPrivilegedProfileFields: async (env, userId, fields) => {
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
      const supabaseAdmin = getSupabaseAdmin(env);
      await supabaseAdmin.from('profiles').update(patch).eq('id', userId);
    },
    getGoogleOAuthConfig: (env: WorkerEnv) => {
      const diag = getWorkerSupabaseDiagnostics(env);
      return evaluateServerGoogleOAuthConfig(env.GOOGLE_OAUTH_ENABLED, {
        isolationOk: diag.ok,
        environment: diag.environment,
        supabaseProjectRef: diag.supabaseProjectRef,
      });
    },
    checkSessionSecurity: async (env, params) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      return rpc.checkSessionSecurity(params);
    },
    revokeUserSession: async (env, params) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      return rpc.revokeUserSession(params);
    },
    signOutLocalSession: async (env, token) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      return rpc.signOutLocalSession(token);
    },
    auditLog: async (env, event) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      await rpc.writeSecurityAuditLog(event);
    },
  };
}

export function createWorkerAuthRoutes(
  overrides: Partial<WorkerAuthRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerAuthRouteDeps = {
    ...defaultWorkerAuthDeps(),
    ...overrides,
  };
  const authRoutes = new Hono<HonoBindings>();

  // Enforce non-cacheable headers on every authentication response (tokens, logout, refresh, me).
  authRoutes.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
  });

  // POST /api/auth/signup
  // Rejects synthetic/non-routable emails, never auto-confirms unverified emails, never elevates role,
  // and returns a uniform non-enumerating response so existing accounts cannot be probed.
  authRoutes.post('/signup', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await c.req.json().catch(() => ({}));
    const parsed = SignupSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          detail: parsed.error.issues[0]?.message || 'Invalid signup input',
          code: 'AUTH_INVALID_INPUT',
        },
        400
      );
    }

    const { email, password, full_name, latin_name } = parsed.data;
    const emailValidation = validateSignupEmailForRealVerification(email);
    if (isSignupEmailFailure(emailValidation)) {
      return c.json(
        {
          detail: emailValidation.detail,
          code: emailValidation.code,
        },
        emailValidation.status
      );
    }
    const normalizedEmail = emailValidation.normalizedEmail;
    const cleanedFullName = full_name.trim();
    const cleanedLatinName = latin_name?.trim() || undefined;

    try {
      const authClient = deps.createAuthClient(c.env);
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
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        if (isLikelyDuplicateSignupError(error)) {
          return c.json(
            buildNonEnumeratingSignupResponse({
              email: normalizedEmail,
              fullName: cleanedFullName,
              latinName: cleanedLatinName,
            }),
            201
          );
        }
        return c.json(
          {
            detail: 'Unable to register account',
            code: 'AUTH_SIGNUP_FAILED',
          },
          400
        );
      }

      if (!data?.user?.id) {
        return c.json(
          {
            detail: 'Unable to register account',
            code: 'AUTH_SIGNUP_FAILED',
          },
          400
        );
      }

      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return c.json(
          buildNonEnumeratingSignupResponse({
            email: normalizedEmail,
            fullName: cleanedFullName,
            latinName: cleanedLatinName,
          }),
          201
        );
      }

      try {
        await deps.updateNonPrivilegedProfileFields(c.env, data.user.id, {
          full_name: cleanedFullName,
          latin_name: cleanedLatinName ?? null,
        });
      } catch {
        // Non-fatal: DB trigger `handle_new_user()` initializes profile with role='user'
      }

      return c.json(
        buildNonEnumeratingSignupResponse({
          email: data.user.email || normalizedEmail,
          fullName: cleanedFullName,
          latinName: cleanedLatinName,
        }),
        201
      );
    } catch {
      return c.json(
        {
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }
  });

  // POST /api/auth/verify-otp
  authRoutes.post('/verify-otp', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await c.req.json().catch(() => ({}));
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          detail: parsed.error.issues[0]?.message || 'Invalid OTP payload',
          code: 'AUTH_INVALID_INPUT',
        },
        400
      );
    }

    const { email, token: tokenField, otp: otpField, type } = parsed.data;
    const otpToken = (tokenField || otpField || '').trim();
    if (!otpToken) {
      return c.json(
        {
          detail: 'Verification code is required',
          code: 'AUTH_INVALID_INPUT',
        },
        400
      );
    }
    const normalizedEmail = email.trim().toLowerCase();

    try {
      const authClient = deps.createAuthClient(c.env);
      const { data, error } = await authClient.auth.verifyOtp({
        email: normalizedEmail,
        token: otpToken,
        type: type || 'signup',
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        return c.json(
          {
            detail: 'Invalid or expired verification code',
            code: 'AUTH_OTP_INVALID',
          },
          401
        );
      }

      if (!data?.session?.access_token || !data?.user?.id) {
        return c.json(
          {
            detail: 'OTP verification did not produce a valid session',
            code: 'AUTH_OTP_INVALID',
          },
          401
        );
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef(c.env);
      } catch {
        return c.json(
          {
            detail: 'Authentication configuration is unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          },
          503
        );
      }

      const { profile, error: profileError } = await deps.getProfileById(c.env, data.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return c.json({ detail: roleCheck.detail, code: roleCheck.code }, roleCheck.status);
      }

      // OTP-only verification must NEVER grant an administrator session
      if (roleCheck.role === 'admin') {
        return c.json(
          {
            detail: 'Administrator access requires an approved password-authenticated session',
            code: 'ADMIN_AUTH_METHOD_FORBIDDEN',
          },
          403
        );
      }

      const sessionPolicy = verifyIssuedSessionPolicy({
        accessToken: data.session.access_token,
        expectedProjectRef,
        authUser: data.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionPolicy)) {
        return c.json({ detail: sessionPolicy.detail, code: sessionPolicy.code }, sessionPolicy.status);
      }

      return c.json({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        user: {
          ...roleCheck.profile,
          id: data.user.id,
          email: data.user.email || roleCheck.profile.email || normalizedEmail,
          role: roleCheck.role,
        },
      });
    } catch {
      return c.json(
        {
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }
  });

  // POST /api/auth/login
  // Preserves login compatibility for existing legacy username-derived (`@wsd.local`) accounts.
  authRoutes.post('/login', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await c.req.json().catch(() => ({}));
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          detail: parsed.error.issues[0]?.message || 'Invalid login input',
          code: 'AUTH_INVALID_INPUT',
        },
        400
      );
    }

    const { email, password } = parsed.data;
    const normalizedEmail = email.trim().toLowerCase();

    try {
      const authClient = deps.createAuthClient(c.env);
      const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (authError) {
        if (isAuthInfrastructureError(authError)) {
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        return c.json(
          {
            detail: 'អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ',
            code: 'AUTH_INVALID_CREDENTIALS',
          },
          401
        );
      }

      if (!authData?.session?.access_token || !authData?.user?.id) {
        return c.json(
          {
            detail: 'អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ',
            code: 'AUTH_INVALID_CREDENTIALS',
          },
          401
        );
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef(c.env);
      } catch {
        return c.json(
          {
            detail: 'Authentication configuration is unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          },
          503
        );
      }

      const { profile, error: profileError } = await deps.getProfileById(c.env, authData.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return c.json({ detail: roleCheck.detail, code: roleCheck.code }, roleCheck.status);
      }

      const sessionPolicy = verifyIssuedSessionPolicy({
        accessToken: authData.session.access_token,
        expectedProjectRef,
        authUser: authData.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionPolicy)) {
        return c.json({ detail: sessionPolicy.detail, code: sessionPolicy.code }, sessionPolicy.status);
      }

      const resolvedEmail = authData.user.email || roleCheck.profile.email || normalizedEmail;

      return c.json({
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
    } catch {
      return c.json(
        {
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }
  });

  // POST /api/auth/refresh
  authRoutes.post('/refresh', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await c.req.json().catch(() => ({}));
    const refreshToken = typeof body?.refresh_token === 'string' ? body.refresh_token.trim() : '';
    if (!refreshToken) {
      return c.json({ detail: 'Missing refresh token', code: 'AUTH_TOKEN_MISSING' }, 400);
    }

    if (isLegacyBypassToken(refreshToken)) {
      return c.json(
        {
          detail: 'Legacy or forged refresh tokens are not accepted',
          code: 'AUTH_BYPASS_TOKEN_REJECTED',
        },
        401
      );
    }

    // Optional cross-account substitution constraint from body or current Bearer token subject
    let expectedUserId: string | null =
      typeof body?.expected_user_id === 'string' && body.expected_user_id.trim()
        ? body.expected_user_id.trim()
        : null;
    const authHeader = c.req.header('Authorization');
    if (!expectedUserId && authHeader) {
      const extractedBearer = extractBearerToken(authHeader);
      if (!isAuthFailure(extractedBearer)) {
        const priorClaims = decodeJwtPayloadUnverified(extractedBearer.token);
        if (typeof priorClaims?.sub === 'string' && priorClaims.sub.trim()) {
          expectedUserId = priorClaims.sub.trim();
        }
      }
    }

    try {
      const authClient = deps.createAuthClient(c.env);
      const { data, error } = await authClient.auth.refreshSession({
        refresh_token: refreshToken,
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        return c.json(
          { detail: 'Session expired. Please log in again.', code: 'AUTH_TOKEN_INVALID' },
          401
        );
      }

      if (!data?.session?.access_token || !data?.user?.id) {
        return c.json(
          { detail: 'Session expired. Please log in again.', code: 'AUTH_TOKEN_INVALID' },
          401
        );
      }

      let expectedProjectRef: string | null = null;
      try {
        expectedProjectRef = deps.getExpectedProjectRef(c.env);
      } catch {
        return c.json(
          {
            detail: 'Authentication configuration is unavailable',
            code: 'AUTH_SERVICE_UNAVAILABLE',
          },
          503
        );
      }

      const { profile, error: profileError } = await deps.getProfileById(c.env, data.user.id);
      const roleCheck = resolveVerifiedProfileRole(profile, profileError);
      if (isAuthFailure(roleCheck)) {
        return c.json({ detail: roleCheck.detail, code: roleCheck.code }, roleCheck.status);
      }

      // Fail closed on revoked sessions, cutoffs (`session_valid_after`, `admin_fresh_auth_after`),
      // cross-account substitution, missing/invalid session_id, or forbidden admin AMR.
      const sessionSecurity = await verifyRefreshedSessionSecurity({
        accessToken: data.session.access_token,
        expectedProjectRef,
        authUser: data.user as SupabaseAuthUserLike,
        role: roleCheck.role,
        expectedUserId,
        checkSessionSecurity: (params) => deps.checkSessionSecurity(c.env, params),
        auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
        auditContext: {
          runtime: 'worker',
          method: c.req.method,
          endpoint: '/api/auth/refresh',
        },
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });
      if (isAuthFailure(sessionSecurity)) {
        return c.json(
          { detail: sessionSecurity.detail, code: sessionSecurity.code },
          sessionSecurity.status
        );
      }

      return c.json({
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
      return c.json(
        {
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }
  });

  // GET /api/auth/me
  authRoutes.get('/me', async (c) => {
    c.header('Cache-Control', 'no-store');
    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef(c.env);
    } catch {
      return c.json(
        {
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }

    const result = await verifyAuthenticatedRequest({
      authHeader: c.req.header('Authorization'),
      expectedProjectRef,
      getUserByToken: (token) => deps.getUserByToken(c.env, token),
      getProfileById: (userId) => deps.getProfileById(c.env, userId),
      checkSessionSecurity: (params) => deps.checkSessionSecurity(c.env, params),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/auth/me',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return c.json({ detail: result.detail, code: result.code }, result.status);
    }

    return c.json({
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
  authRoutes.get('/oauth-config', (c) => {
    c.header('Cache-Control', 'no-store');
    const oauthConfig = deps.getGoogleOAuthConfig(c.env);
    return c.json(oauthConfig);
  });

  // POST /api/auth/oauth/verify
  authRoutes.post('/oauth/verify', async (c) => {
    c.header('Cache-Control', 'no-store');
    const oauthConfig = deps.getGoogleOAuthConfig(c.env);
    if (!oauthConfig.google_oauth_enabled) {
      return c.json(
        {
          detail: 'Google OAuth is disabled in this environment',
          code: oauthConfig.blocked_code || 'GOOGLE_OAUTH_DISABLED',
        },
        403
      );
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef(c.env);
    } catch {
      return c.json(
        {
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }

    const result = await verifyAuthenticatedRequest({
      authHeader: c.req.header('Authorization'),
      expectedProjectRef,
      getUserByToken: (token) => deps.getUserByToken(c.env, token),
      getProfileById: (userId) => deps.getProfileById(c.env, userId),
      checkSessionSecurity: (params) => deps.checkSessionSecurity(c.env, params),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/auth/oauth/verify',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return c.json({ detail: result.detail, code: result.code }, result.status);
    }

    // Defense-in-depth: OAuth verification endpoint must NEVER grant or backfill administrator access
    if (result.user.role === 'admin') {
      return c.json(
        {
          detail: 'Administrator accounts cannot access WSD APP using OAuth authentication',
          code: 'ADMIN_OAUTH_FORBIDDEN',
        },
        403
      );
    }

    const backfill: SafeGoogleProfileBackfill = buildNonDestructiveGoogleProfileBackfill(
      result.profile,
      result.user.user_metadata
    );
    let finalProfile = result.profile;
    if (Object.keys(backfill).length > 0) {
      try {
        await deps.updateNonPrivilegedProfileFields(c.env, result.user.id, backfill);
        finalProfile = {
          ...result.profile,
          ...backfill,
        };
      } catch {
        // Non-fatal: verified profile and authoritative role remain intact
      }
    }

    return c.json({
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
  authRoutes.post('/logout', async (c) => {
    c.header('Cache-Control', 'no-store');
    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef(c.env);
    } catch {
      return c.json(
        {
          success: false,
          server_revoked: false,
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }

    const logoutResult = await executeSecureLogout({
      authHeader: c.req.header('Authorization'),
      expectedProjectRef,
      getUserByToken: (token) => deps.getUserByToken(c.env, token),
      revokeUserSession: (params) => deps.revokeUserSession(c.env, params),
      signOutLocalSession: (token) => deps.signOutLocalSession(c.env, token),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/auth/logout',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(logoutResult)) {
      return c.json(
        {
          success: false,
          server_revoked: false,
          detail: logoutResult.detail,
          code: logoutResult.code,
        },
        logoutResult.status
      );
    }

    return c.json(
      {
        success: true,
        server_revoked: true,
        supabase_signout_confirmed: logoutResult.supabaseSignOutConfirmed,
      },
      200
    );
  });

  // POST /api/auth/verify-password
  authRoutes.post('/verify-password', async (c) => {
    c.header('Cache-Control', 'no-store');
    const body = await c.req.json().catch(() => ({}));
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!password) {
      return c.json({ detail: 'Password required', code: 'AUTH_INVALID_INPUT' }, 400);
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef(c.env);
    } catch {
      return c.json(
        {
          detail: 'Authentication configuration is unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }

    const verified = await verifyAuthenticatedRequest({
      authHeader: c.req.header('Authorization'),
      expectedProjectRef,
      getUserByToken: (token) => deps.getUserByToken(c.env, token),
      getProfileById: (userId) => deps.getProfileById(c.env, userId),
      checkSessionSecurity: (params) => deps.checkSessionSecurity(c.env, params),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/auth/verify-password',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(verified)) {
      return c.json({ detail: verified.detail, code: verified.code }, verified.status);
    }

    try {
      const authClient = deps.createAuthClient(c.env);
      const { error } = await authClient.auth.signInWithPassword({
        email: verified.user.email,
        password,
      });

      if (error) {
        if (isAuthInfrastructureError(error)) {
          return c.json(
            {
              detail: 'Authentication service is temporarily unavailable',
              code: 'AUTH_SERVICE_UNAVAILABLE',
            },
            503
          );
        }
        return c.json(
          { detail: 'ពាក្យសម្ងាត់មិនត្រឹមត្រូវ', code: 'AUTH_INVALID_CREDENTIALS' },
          401
        );
      }

      return c.json({ verified: true });
    } catch {
      return c.json(
        {
          detail: 'Authentication service is temporarily unavailable',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        },
        503
      );
    }
  });

  return authRoutes;
}

const authRoutes = createWorkerAuthRoutes();
export default authRoutes;
