import { completeRead } from '../../shared/completeRead';
import { reconcile, totals, checkTransaction, validWrite } from '../../shared/ledger';
import { financialReplayId, reconcileFinancialInsert } from '../../shared/financialReplay';
import { Hono, type MiddlewareHandler } from 'hono';
import type { HonoBindings, WorkerEnv } from '../types';
import { getDirectAdminClient, getSupabaseAdmin } from '../lib/supabase';
import {
  requireAdmin as defaultRequireAdmin,
  requireAuth as defaultRequireAuth,
  resolveOptionalAuth as defaultResolveOptionalAuth,
} from '../middleware/auth';
import {
  ACCESS_SCOPE_HEADER,
  ACCESS_SCOPE_PRIVILEGED,
  ACCESS_SCOPE_PUBLIC,
  DB_SERVICE_UNAVAILABLE_CODE,
  DB_SERVICE_UNAVAILABLE_DETAIL,
  filterPublicFinancialRecords,
  isPrivateFinancialScopeRequested,
  resolveDatabaseErrorResponse,
  sanitizeAdminFinancialRecord,
  sanitizePublicFinancialRecord,
  sanitizeAdminSeilPeriod,
  sanitizePublicSeilPeriod,
} from '../../shared/dataPrivacy';
import {
  isVerifiedAdminSession,
  type SecurityAuditEvent,
  type VerifiedAuthUser,
} from '../../shared/authSecurity';
import {
  authorizeBalancePinRequest,
  isPinAuthorizationFailure,
  PIN_AUTH_HEADER,
} from '../../shared/balancePinSecurity';
import {
  createSupabaseSecurityRpcAdapter,
  type SupabaseSecurityRpcClientLike,
} from '../../shared/securityRpc';

const SEIL_PERIOD_PUBLIC_COLUMNS = 'id, name, date_range_text, created_at';
const SEIL_PERIOD_ADMIN_COLUMNS = 'id, name, date_range_text, previous_balance, created_at';
const FINANCIAL_RECORD_COLUMNS =
  'id, seil_id, type, description, amount, record_date, note, is_high_level, notify_public, created_at';

function buildWritableFinancialPayload(rawBody: Record<string, any>, isInsert: boolean): Record<string, any> {
  const allowedFields = [
    'seil_id',
    'type',
    'description',
    'amount',
    'record_date',
    'note',
    'is_high_level',
    'notify_public',
  ] as const;

  const payload: Record<string, any> = {};
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(rawBody, field) && rawBody[field] !== undefined) {
      payload[field] = rawBody[field];
    }
  }
  if (isInsert && payload.notify_public === undefined) {
    payload.notify_public = false;
  } else if (payload.notify_public !== undefined) {
    payload.notify_public = Boolean(payload.notify_public);
  }
  return payload;
}

function buildWritableSeilPayload(rawBody: Record<string, any>): Record<string, any> {
  const allowedFields = ['name', 'date_range_text', 'previous_balance'] as const;
  const payload: Record<string, any> = {};
  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(rawBody, field) && rawBody[field] !== undefined) {
      payload[field] = rawBody[field];
    }
  }
  return payload;
}

export interface WorkerFinancialRouteDeps {
  getAdminClient: (env: WorkerEnv) => any;
  getDirectClient: (env: WorkerEnv) => any;
  requireAuth: MiddlewareHandler<HonoBindings>;
  requireAdmin: MiddlewareHandler<HonoBindings>;
  resolveOptionalAuth: (
    c: Parameters<MiddlewareHandler<HonoBindings>>[0]
  ) => Promise<
    | { ok: true; user: Record<string, any> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
  getBalancePinPepper: (env: WorkerEnv) => string | undefined;
  auditLog?: (env: WorkerEnv, event: SecurityAuditEvent) => Promise<void>;
  nowSeconds?: () => number;
}

function defaultWorkerDeps(): WorkerFinancialRouteDeps {
  return {
    getAdminClient: (env) => getSupabaseAdmin(env),
    getDirectClient: (env) => getDirectAdminClient(env),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    resolveOptionalAuth: defaultResolveOptionalAuth as WorkerFinancialRouteDeps['resolveOptionalAuth'],
    getBalancePinPepper: (env) => env.BALANCE_PIN_PEPPER,
    auditLog: async (env, event) => {
      const adapter = createSupabaseSecurityRpcAdapter(
        getSupabaseAdmin(env) as unknown as SupabaseSecurityRpcClientLike,
        'worker'
      );
      await adapter.writeSecurityAuditLog(event);
    },
  };
}

function normalizeWorkerPinAuthUser(raw: Record<string, any>): VerifiedAuthUser {
  return {
    id: String(raw.id || ''),
    email: String(raw.email || ''),
    role: raw.role === 'admin' ? 'admin' : 'user',
    session_id: String(raw.session_id || ''),
    auth_methods: Array.isArray(raw.auth_methods) ? raw.auth_methods : [],
    admin_session_verified: Boolean(raw.admin_session_verified),
    auth_providers: Array.isArray(raw.auth_providers) ? raw.auth_providers : [],
    has_password_identity: Boolean(raw.has_password_identity),
    is_google_only: Boolean(raw.is_google_only),
    is_legacy_synthetic_email: Boolean(raw.is_legacy_synthetic_email),
    has_balance_pin: Boolean(raw.has_balance_pin),
    pin_version: typeof raw.pin_version === 'number' ? raw.pin_version : 0,
    pin_auth_generation: typeof raw.pin_auth_generation === 'number' ? raw.pin_auth_generation : 0,
    pin_locked_until: raw.pin_locked_until ?? null,
    legacy_pin_replacement_required: Boolean(raw.legacy_pin_replacement_required),
    user_metadata: raw.user_metadata,
  };
}

export function createWorkerFinancialRoutes(
  overrides: Partial<WorkerFinancialRouteDeps> = {}
): Hono<HonoBindings> {
  const deps: WorkerFinancialRouteDeps = { ...defaultWorkerDeps(), ...overrides };
  const financialRoutes = new Hono<HonoBindings>();

  // Server-side PIN-enforced temple balance endpoint (Phase 03.2.4E.2C)
  financialRoutes.get('/financial-balance', deps.requireAuth, deps.requireAdmin, async (c) => {
    c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
    c.header('Cache-Control', 'private, no-store, max-age=0');
    c.header('Pragma', 'no-cache');
    c.header('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

    const user = c.get('user')!;
    const pinCheck = await authorizeBalancePinRequest({
      user: normalizeWorkerPinAuthUser(user),
      pinAuthHeader: c.req.header(PIN_AUTH_HEADER),
      rawPepper: deps.getBalancePinPepper(c.env),
      auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
      auditContext: {
        runtime: 'worker',
        method: c.req.method,
        endpoint: '/api/financial-balance',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isPinAuthorizationFailure(pinCheck)) {
      if (pinCheck.retryAfterSeconds) {
        c.header('Retry-After', String(pinCheck.retryAfterSeconds));
      }
      return c.json(
        {
          detail: pinCheck.detail,
          code: pinCheck.code,
          ...(pinCheck.retryAfterSeconds ? { retry_after_seconds: pinCheck.retryAfterSeconds } : {}),
          ...(pinCheck.lockedUntil ? { locked_until: pinCheck.lockedUntil } : {}),
          ...(pinCheck.legacyPinReplacementRequired !== undefined
            ? { legacy_pin_replacement_required: pinCheck.legacyPinReplacementRequired }
            : {}),
        },
        pinCheck.status as any
      );
    }

    try {
      const supabaseAdmin = deps.getAdminClient(c.env);
      const [seils, financials] = await Promise.all([
        completeRead(supabaseAdmin.from('seil_periods').select(SEIL_PERIOD_ADMIN_COLUMNS,{count:'exact'}).order('created_at',{ascending:false})),
        completeRead(supabaseAdmin.from('financial_records').select(FINANCIAL_RECORD_COLUMNS,{count:'exact'}).order('created_at',{ascending:false})),
      ]);
      const {income:totalIncome,expense:totalExpense} = totals(financials);
      const balance = reconcile([...seils].reverse(),financials,'latest').ending_balance;

      return c.json({
        access_scope: ACCESS_SCOPE_PRIVILEGED,
        balance,
        total_income: totalIncome,
        total_expense: totalExpense,
        seil_count: seils.length,
        latest_seil_id: seils[0]?.id ?? null,
        latest_seil_name: seils[0]?.name ?? null,
        pin_auth_expires_at: new Date(pinCheck.payload.exp * 1000).toISOString(),
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.get('/seil-periods', async (c) => {
    try {
      const wantsPrivate = isPrivateFinancialScopeRequested({
        scope: c.req.query('scope'),
        include_private: c.req.query('include_private'),
      });

      const supabaseAdmin = deps.getAdminClient(c.env);

      if (wantsPrivate) {
        c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        c.header('Cache-Control', 'private, no-store, max-age=0');
        c.header('Pragma', 'no-cache');
        c.header('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

        const authResult = await deps.resolveOptionalAuth(c);
        if (authResult.ok === false) {
          return c.json({ detail: authResult.detail, code: authResult.code }, authResult.status);
        }

        const verifiedUser = authResult.user;
        if (!verifiedUser) {
          return c.json(
            {
              detail: 'Authentication required to access private seil period balances',
              code: 'AUTH_TOKEN_MISSING',
            },
            401
          );
        }
        if (!isVerifiedAdminSession(verifiedUser as any)) {
          return c.json(
            {
              detail: 'Admin access required to access private seil period balances',
              code: 'FORBIDDEN_ADMIN_REQUIRED',
            },
            403
          );
        }

        const pinCheck = await authorizeBalancePinRequest({
          user: normalizeWorkerPinAuthUser(verifiedUser as Record<string, any>),
          pinAuthHeader: c.req.header(PIN_AUTH_HEADER),
          rawPepper: deps.getBalancePinPepper(c.env),
          auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
          auditContext: {
            runtime: 'worker',
            method: c.req.method,
            endpoint: '/api/seil-periods',
          },
          nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
        });

        if (isPinAuthorizationFailure(pinCheck)) {
          if (pinCheck.retryAfterSeconds) {
            c.header('Retry-After', String(pinCheck.retryAfterSeconds));
          }
          return c.json(
            {
              detail: pinCheck.detail,
              code: pinCheck.code,
              ...(pinCheck.retryAfterSeconds ? { retry_after_seconds: pinCheck.retryAfterSeconds } : {}),
              ...(pinCheck.lockedUntil ? { locked_until: pinCheck.lockedUntil } : {}),
              ...(pinCheck.legacyPinReplacementRequired !== undefined
                ? { legacy_pin_replacement_required: pinCheck.legacyPinReplacementRequired }
                : {}),
            },
            pinCheck.status as any
          );
        }

        const data = await completeRead(
          supabaseAdmin
            .from('seil_periods')
            .select(SEIL_PERIOD_ADMIN_COLUMNS, { count: 'exact' })
            .order('created_at', { ascending: false })
        );
        return c.json((data || []).map((row: Record<string, any>) => sanitizeAdminSeilPeriod(row)));
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      const data = await completeRead(
        supabaseAdmin
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS, { count: 'exact' })
          .order('created_at', { ascending: false })
      );

      return c.json((data || []).map((row: Record<string, any>) => sanitizePublicSeilPeriod(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.post('/seil-periods', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const rawBody = (await c.req.json()) || {};
      if (!validWrite(rawBody)) return c.json({detail:'Invalid KHR or date'},400);
      const payload = buildWritableSeilPayload(rawBody);
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('seil_periods')
        .insert([payload])
        .select(SEIL_PERIOD_ADMIN_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('seil_periods')
          .insert([payload])
          .select(SEIL_PERIOD_ADMIN_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json(
          { detail: DB_SERVICE_UNAVAILABLE_DETAIL, code: DB_SERVICE_UNAVAILABLE_CODE },
          503
        );
      }
      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store, max-age=0');
      return c.json(sanitizeAdminSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.put('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const rawBody = (await c.req.json()) || {};
      if (!validWrite(rawBody)) return c.json({detail:'Invalid KHR or date'},400);
      const payload = buildWritableSeilPayload(rawBody);
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('seil_periods')
        .update(payload)
        .eq('id', id)
        .select(SEIL_PERIOD_ADMIN_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('seil_periods')
          .update(payload)
          .eq('id', id)
          .select(SEIL_PERIOD_ADMIN_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json({ detail: 'Seil period not found', code: 'NOT_FOUND' }, 404);
      }
      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store, max-age=0');
      return c.json(sanitizeAdminSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.delete('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const supabaseAdmin = deps.getAdminClient(c.env);

      let { error: recErr } = await supabaseAdmin.from('financial_records').delete().eq('seil_id', id);
      if (recErr && (recErr.code === '42501' || recErr.message?.includes('row-level security'))) {
        const retryRec = await deps
          .getDirectClient(c.env)
          .from('financial_records')
          .delete()
          .eq('seil_id', id);
        recErr = retryRec.error;
      }
      if (recErr) {
        const mapped = resolveDatabaseErrorResponse(recErr);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      let { error } = await supabaseAdmin.from('seil_periods').delete().eq('id', id).select('id');
      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('seil_periods')
          .delete()
          .eq('id', id)
          .select('id');
        error = retry.error;
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      return c.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.get('/financial-records', async (c) => {
    try {
      const authResult = await deps.resolveOptionalAuth(c);
      if (authResult.ok === false) {
        return c.json(
          { detail: authResult.detail, code: authResult.code },
          authResult.status
        );
      }

      const verifiedUser = authResult.user;
      const isVerifiedAdmin = isVerifiedAdminSession(verifiedUser as any);
      const wantsPrivate = isPrivateFinancialScopeRequested({
        scope: c.req.query('scope'),
        include_private: c.req.query('include_private'),
      });

      if (wantsPrivate && !isVerifiedAdmin) {
        if (!verifiedUser) {
          return c.json(
            {
              detail: 'Authentication required to access private financial records',
              code: 'AUTH_TOKEN_MISSING',
            },
            401
          );
        }
        return c.json(
          {
            detail: 'Admin access required to access private financial records',
            code: 'FORBIDDEN_ADMIN_REQUIRED',
          },
          403
        );
      }

      const seilId = (c.req.query('seil_id') || '').trim();
      const supabaseAdmin = deps.getAdminClient(c.env);
      let query = supabaseAdmin
        .from('financial_records')
        .select(FINANCIAL_RECORD_COLUMNS,{count:'exact'})
        .order('created_at', { ascending: false });

      if (seilId) {
        query = query.eq('seil_id', seilId);
      }
      if (!isVerifiedAdmin) {
        query = query.eq('notify_public', true);
      }

      const rows = (await completeRead(query)).map(checkTransaction);

      if (isVerifiedAdmin) {
        c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        c.header('Cache-Control', 'private, no-store');
        return c.json(rows.map((row: Record<string, any>) => sanitizeAdminFinancialRecord(row)));
      }

      const publicRows = filterPublicFinancialRecords(rows).map((row) =>
        sanitizePublicFinancialRecord(row)
      );
      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      return c.json(publicRows);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.post('/financial-records', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const rawBody = (await c.req.json()) || {};
      const { seil_name } = rawBody;
      if (!validWrite(rawBody)) return c.json({detail:'Invalid KHR or date'},400);
      const recordBody = buildWritableFinancialPayload(rawBody, true);
      const mutationId = rawBody?.client_mutation_id;
      if (mutationId !== undefined) {
        if (!financialReplayId(mutationId)) return c.json({ detail: 'Invalid mutation ID' }, 400);
        recordBody.id = mutationId;
      }

      const supabaseAdmin = deps.getAdminClient(c.env);

      let { data, error } = await supabaseAdmin
        .from('financial_records')
        .insert([recordBody])
        .select(FINANCIAL_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
        delete recordBody.is_high_level;
        const retry = await supabaseAdmin
          .from('financial_records')
          .insert([recordBody])
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('financial_records')
          .insert([recordBody])
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error?.code === '23505' && recordBody.id) {
        const existing = await reconcileFinancialInsert(supabaseAdmin, recordBody, FINANCIAL_RECORD_COLUMNS);
        if (!existing) return c.json({ detail: 'Financial conflict' }, 409);
        c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        c.header('Cache-Control', 'private, no-store');
        return c.json(sanitizeAdminFinancialRecord(existing));
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json(
          { detail: DB_SERVICE_UNAVAILABLE_DETAIL, code: DB_SERVICE_UNAVAILABLE_CODE },
          503
        );
      }

      if (recordBody.notify_public === true) {
        try {
          const f = data[0];
          await supabaseAdmin.from('app_notifications').insert([
            {
              title: f.type === 'income' ? 'ចំណូលថ្មីត្រូវបានបន្ថែម' : 'ចំណាយថ្មីត្រូវបានបន្ថែម',
              message: `${f.description} (${Number(f.amount || 0).toLocaleString()}៛) ក្នុង ${seil_name || 'បញ្ជីសីល'}`,
              type: f.type,
              target_tab: 'records',
            },
          ]);
        } catch (err) {
          console.error('Failed to insert notification:', err);
        }
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store');
      return c.json(sanitizeAdminFinancialRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.put('/financial-records/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const rawBody = (await c.req.json()) || {};
      if (!validWrite(rawBody)) return c.json({detail:'Invalid KHR or date'},400);
      const recordBody = buildWritableFinancialPayload(rawBody, false);
      const supabaseAdmin = deps.getAdminClient(c.env);

      let { data, error } = await supabaseAdmin
        .from('financial_records')
        .update(recordBody)
        .eq('id', id)
        .select(FINANCIAL_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
        delete recordBody.is_high_level;
        if (Object.keys(recordBody).length === 0) {
          const existing = await supabaseAdmin
            .from('financial_records')
            .select(FINANCIAL_RECORD_COLUMNS)
            .eq('id', id);
          data = existing.data;
          error = existing.error;
        } else {
          const retry = await supabaseAdmin
            .from('financial_records')
            .update(recordBody)
            .eq('id', id)
            .select(FINANCIAL_RECORD_COLUMNS);
          data = retry.data;
          error = retry.error;
        }
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('financial_records')
          .update(recordBody)
          .eq('id', id)
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      if (!data || data.length === 0) {
        return c.json({ detail: 'Financial record not found', code: 'NOT_FOUND' }, 404);
      }

      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store');
      return c.json(sanitizeAdminFinancialRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.delete('/financial-records/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { error } = await supabaseAdmin.from('financial_records').delete().eq('id', id);
      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps.getDirectClient(c.env).from('financial_records').delete().eq('id', id);
        error = retry.error;
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }
      return c.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.get('/financial-summary', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      c.header('Cache-Control', 'private, no-store, max-age=0');
      c.header('Pragma', 'no-cache');
      c.header('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

      const verifiedUser = c.get('user')!;
      const pinCheck = await authorizeBalancePinRequest({
        user: normalizeWorkerPinAuthUser(verifiedUser as Record<string, any>),
        pinAuthHeader: c.req.header(PIN_AUTH_HEADER),
        rawPepper: deps.getBalancePinPepper(c.env),
        auditLog: deps.auditLog ? (event) => deps.auditLog!(c.env, event) : undefined,
        auditContext: {
          runtime: 'worker',
          method: c.req.method,
          endpoint: '/api/financial-summary',
        },
        nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
      });

      if (isPinAuthorizationFailure(pinCheck)) {
        if (pinCheck.retryAfterSeconds) {
          c.header('Retry-After', String(pinCheck.retryAfterSeconds));
        }
        return c.json(
          {
            detail: pinCheck.detail,
            code: pinCheck.code,
            ...(pinCheck.retryAfterSeconds ? { retry_after_seconds: pinCheck.retryAfterSeconds } : {}),
            ...(pinCheck.lockedUntil ? { locked_until: pinCheck.lockedUntil } : {}),
            ...(pinCheck.legacyPinReplacementRequired !== undefined
              ? { legacy_pin_replacement_required: pinCheck.legacyPinReplacementRequired }
              : {}),
          },
          pinCheck.status as any
        );
      }

      const supabaseAdmin = deps.getAdminClient(c.env);
      const year = c.req.query('year');
      const quarter = c.req.query('quarter') ?? 'all';
      if ((year !== undefined && (typeof year !== 'string' || !/^[1-9]\d{3}$/.test(year))) ||
          typeof quarter !== 'string' || !/^(all|[1-4])$/.test(quarter)) {
        return c.json({detail:'Invalid report period'},400);
      }
      const [seils, raw] = await Promise.all([
        completeRead(supabaseAdmin.from('seil_periods').select(SEIL_PERIOD_ADMIN_COLUMNS,{count:'exact'}).order('created_at')),
        completeRead(supabaseAdmin.from('financial_records').select(FINANCIAL_RECORD_COLUMNS,{count:'exact'}).order('created_at')),
      ]);
      const summary = reconcile(seils, raw, year as string | undefined, quarter);

      return c.json({
        access_scope: ACCESS_SCOPE_PRIVILEGED,
        ...summary,
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  return financialRoutes;
}

export default createWorkerFinancialRoutes();
