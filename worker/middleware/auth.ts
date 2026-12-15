import type { MiddlewareHandler } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import { getSupabaseAdmin, getWorkerConfig } from '../lib/supabase';
import {
  authorizeAdminUser,
  isAuthFailure,
  verifyAuthenticatedRequest,
  type ProfileRowLike,
  type SecurityAuditEvent,
  type SessionSecurityState,
  type SupabaseAuthUserLike,
} from '../../shared/authSecurity';
import { createSupabaseSecurityRpcAdapter } from '../../shared/securityRpc';

export interface WorkerAuthMiddlewareDeps {
  getExpectedProjectRef: (env: WorkerEnv) => string | null;
  getUserByToken: (
    env: WorkerEnv,
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getProfileById: (
    env: WorkerEnv,
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  checkSessionSecurity: (
    env: WorkerEnv,
    params: { userId: string; sessionId: string }
  ) => Promise<{ state: SessionSecurityState | null; error: unknown | null }>;
  auditLog?: (env: WorkerEnv, event: SecurityAuditEvent) => Promise<void>;
  nowSeconds?: () => number;
}

function defaultWorkerDeps(): WorkerAuthMiddlewareDeps {
  return {
    getExpectedProjectRef: (env: WorkerEnv) => getWorkerConfig(env).SUPABASE_PROJECT_REF,
    getUserByToken: async (env: WorkerEnv, token: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      return { user: (data?.user as SupabaseAuthUserLike | null) ?? null, error: error ?? null };
    },
    getProfileById: async (env: WorkerEnv, userId: string) => {
      const supabaseAdmin = getSupabaseAdmin(env);
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('id, email, role, full_name, latin_name, avatar_url')
        .eq('id', userId)
        .single();
      return { profile: (data as ProfileRowLike | null) ?? null, error: error ?? null };
    },
    checkSessionSecurity: async (env: WorkerEnv, params) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      return rpc.checkSessionSecurity(params);
    },
    auditLog: async (env: WorkerEnv, event) => {
      const rpc = createSupabaseSecurityRpcAdapter(getSupabaseAdmin(env) as any, 'worker');
      await rpc.writeSecurityAuditLog(event);
    },
  };
}

export function createWorkerAuthMiddleware(
  overrides: Partial<WorkerAuthMiddlewareDeps> = {}
): {
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
  resolveOptionalAuth: (
    c: Parameters<MiddlewareHandler<HonoBindings>>[0]
  ) => Promise<
    | { ok: true; user: NonNullable<HonoBindings['Variables']['user']> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
} {
  const deps: WorkerAuthMiddlewareDeps = {
    ...defaultWorkerDeps(),
    ...overrides,
  };

  const requireAuth: MiddlewareHandler<HonoBindings> = async (c, next) => {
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
        endpoint: c.req.path,
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return c.json(
        {
          detail: result.detail,
          code: result.code,
        },
        result.status
      );
    }

    c.set('user', result.user);
    return next();
  };

  const requireAdmin: MiddlewareHandler<HonoBindings> = async (c, next) => {
    const user = c.get('user');
    const authz = authorizeAdminUser(user as any);
    if (isAuthFailure(authz)) {
      return c.json(
        {
          detail: authz.detail,
          code: authz.code,
        },
        authz.status
      );
    }
    return next();
  };

  const resolveOptionalAuth = async (
    c: Parameters<MiddlewareHandler<HonoBindings>>[0]
  ): Promise<
    | { ok: true; user: NonNullable<HonoBindings['Variables']['user']> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  > => {
    const authHeader = c.req.header('Authorization');
    if (!authHeader || !authHeader.trim()) {
      return { ok: true, user: null };
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef(c.env);
    } catch {
      return {
        ok: false,
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication configuration is unavailable',
      };
    }

    const result = await verifyAuthenticatedRequest({
      authHeader,
      expectedProjectRef,
      getUserByToken: (token) => deps.getUserByToken(c.env, token),
      getProfileById: (userId) => deps.getProfileById(c.env, userId),
      checkSessionSecurity: (params) => deps.checkSessionSecurity(c.env, params),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: c.req.path,
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return {
        ok: false,
        status: result.status,
        code: result.code,
        detail: result.detail,
      };
    }

    c.set('user', result.user);
    return { ok: true, user: result.user };
  };

  return { requireAuth, requireAdmin, resolveOptionalAuth };
}

const defaultMiddleware = createWorkerAuthMiddleware();

export const requireAuth = defaultMiddleware.requireAuth;
export const requireAdmin = defaultMiddleware.requireAdmin;
export const resolveOptionalAuth = defaultMiddleware.resolveOptionalAuth;
