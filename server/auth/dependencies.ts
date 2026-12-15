import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { supabaseAdmin } from '../database';
import { resolveServerSupabaseConfig } from '../config';
import {
  authorizeAdminUser,
  isAuthFailure,
  verifyAuthenticatedRequest,
  type ProfileRowLike,
  type SecurityAuditLogWriter,
  type SessionSecurityCheckFn,
  type SupabaseAuthUserLike,
} from '../../shared/authSecurity';
import { createSupabaseSecurityRpcAdapter } from '../../shared/securityRpc';

export interface ExpressAuthMiddlewareDeps {
  getExpectedProjectRef: () => string | null;
  getUserByToken: (
    token: string
  ) => Promise<{ user: SupabaseAuthUserLike | null; error: unknown | null }>;
  getProfileById: (
    userId: string
  ) => Promise<{ profile: ProfileRowLike | null; error: unknown | null }>;
  checkSessionSecurity: SessionSecurityCheckFn;
  auditLog?: SecurityAuditLogWriter;
  nowSeconds?: () => number;
}

function defaultDeps(): ExpressAuthMiddlewareDeps {
  const securityRpc = createSupabaseSecurityRpcAdapter(supabaseAdmin as any, 'express');
  return {
    getExpectedProjectRef: () => resolveServerSupabaseConfig().projectRef,
    getUserByToken: async (token: string) => {
      const { data, error } = await supabaseAdmin.auth.getUser(token);
      return { user: (data?.user as SupabaseAuthUserLike | null) ?? null, error: error ?? null };
    },
    getProfileById: async (userId: string) => {
      const { data, error } = await supabaseAdmin
        .from('profiles')
        .select('id, email, role, full_name, latin_name, avatar_url')
        .eq('id', userId)
        .single();
      return { profile: (data as ProfileRowLike | null) ?? null, error: error ?? null };
    },
    checkSessionSecurity: securityRpc.checkSessionSecurity,
    auditLog: securityRpc.writeSecurityAuditLog,
  };
}

export function createExpressAuthMiddleware(
  overrides: Partial<ExpressAuthMiddlewareDeps> = {}
): {
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveOptionalAuth: (
    req: Request
  ) => Promise<
    | { ok: true; user: NonNullable<Request['user']> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
} {
  const deps: ExpressAuthMiddlewareDeps = {
    ...defaultDeps(),
    ...overrides,
  };

  const requireAuth: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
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
        endpoint: req.originalUrl || req.path,
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isAuthFailure(result)) {
      return res.status(result.status).json({
        detail: result.detail,
        code: result.code,
      });
    }

    req.user = result.user;
    return next();
  };

  const requireAdmin: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const authz = authorizeAdminUser(req.user as any);
    if (isAuthFailure(authz)) {
      return res.status(authz.status).json({
        detail: authz.detail,
        code: authz.code,
      });
    }
    return next();
  };

  const resolveOptionalAuth = async (
    req: Request
  ): Promise<
    | { ok: true; user: NonNullable<Request['user']> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  > => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !String(authHeader).trim()) {
      return { ok: true, user: null };
    }

    let expectedProjectRef: string | null = null;
    try {
      expectedProjectRef = deps.getExpectedProjectRef();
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
      getUserByToken: deps.getUserByToken,
      getProfileById: deps.getProfileById,
      checkSessionSecurity: deps.checkSessionSecurity,
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: req.originalUrl || req.path,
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

    req.user = result.user;
    return { ok: true, user: result.user };
  };

  return { requireAuth, requireAdmin, resolveOptionalAuth };
}

const defaultMiddleware = createExpressAuthMiddleware();

export const requireAuth = defaultMiddleware.requireAuth;
export const requireAdmin = defaultMiddleware.requireAdmin;
export const resolveOptionalAuth = defaultMiddleware.resolveOptionalAuth;
