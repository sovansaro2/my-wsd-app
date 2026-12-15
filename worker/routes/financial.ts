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
  sanitizeFinancialSummaryItem,
  sanitizePublicFinancialRecord,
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

const SEIL_PERIOD_PUBLIC_COLUMNS = 'id, name, date_range_text, previous_balance, created_at';
const FINANCIAL_RECORD_COLUMNS =
  'id, seil_id, type, description, amount, record_date, note, is_high_level, notify_public, created_at';

const KHMER_MONTHS_MAP: [string, number][] = [
  ['មករា', 1],
  ['កុម្ភៈ', 2],
  ['មីនា', 3],
  ['មេសា', 4],
  ['ឧសភា', 5],
  ['មិថុនា', 6],
  ['កក្កដា', 7],
  ['សីហា', 8],
  ['កញ្ញា', 9],
  ['តុលា', 10],
  ['វិច្ឆិកា', 11],
  ['ធ្នូ', 12],
];

function resolveFinancialRecordDate(
  f: any,
  seil: any
): { year: number; month: number; quarter: number; dateStr: string } {
  if (f.record_date) {
    const d = new Date(f.record_date);
    if (!isNaN(d.getTime())) {
      const m = d.getMonth() + 1;
      return {
        year: d.getFullYear(),
        month: m,
        quarter: Math.floor((m - 1) / 3) + 1,
        dateStr: f.record_date,
      };
    }
  }

  if (seil?.date_range_text) {
    const text = seil.date_range_text;
    for (const [mName, mNum] of KHMER_MONTHS_MAP) {
      if (text.includes(mName)) {
        const mm = String(mNum).padStart(2, '0');
        return {
          year: 2026,
          month: mNum,
          quarter: Math.floor((mNum - 1) / 3) + 1,
          dateStr: `2026-${mm}-15`,
        };
      }
    }
  }

  if (seil?.created_at) {
    const d = new Date(seil.created_at);
    const m = d.getMonth() + 1;
    return {
      year: d.getFullYear(),
      month: m,
      quarter: Math.floor((m - 1) / 3) + 1,
      dateStr: seil.created_at.split('T')[0],
    };
  }

  const d = new Date(f.created_at || Date.now());
  const m = d.getMonth() + 1;
  return {
    year: d.getFullYear(),
    month: m,
    quarter: Math.floor((m - 1) / 3) + 1,
    dateStr: f.created_at ? f.created_at.split('T')[0] : '2026-01-01',
  };
}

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
      const [seilsRes, finRes] = await Promise.all([
        supabaseAdmin
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS)
          .order('created_at', { ascending: false }),
        supabaseAdmin
          .from('financial_records')
          .select(FINANCIAL_RECORD_COLUMNS)
          .order('created_at', { ascending: false }),
      ]);

      if (seilsRes.error || finRes.error) {
        const mapped = resolveDatabaseErrorResponse(seilsRes.error || finRes.error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      const seils = (seilsRes.data || []).map((row: Record<string, any>) =>
        sanitizePublicSeilPeriod(row)
      );
      const financials = (finRes.data || []).map((row: Record<string, any>) =>
        sanitizeAdminFinancialRecord(row)
      );

      let totalIncome = 0;
      let totalExpense = 0;
      for (const record of financials) {
        if (record.type === 'income') totalIncome += record.amount;
        if (record.type === 'expense') totalExpense += record.amount;
      }

      let balance = 0;
      if (seils.length > 0) {
        const latestSeil = seils[0];
        let latestIncome = 0;
        let latestExpense = 0;
        for (const f of financials) {
          if (f.seil_id === latestSeil.id) {
            if (f.type === 'income') latestIncome += f.amount;
            if (f.type === 'expense') latestExpense += f.amount;
          }
        }
        balance = (latestSeil.previous_balance || 0) + latestIncome - latestExpense;
      } else {
        balance = totalIncome - totalExpense;
      }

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
      const supabaseAdmin = deps.getAdminClient(c.env);
      const { data, error } = await supabaseAdmin
        .from('seil_periods')
        .select(SEIL_PERIOD_PUBLIC_COLUMNS)
        .order('created_at', { ascending: false });

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      return c.json((data || []).map((row: Record<string, any>) => sanitizePublicSeilPeriod(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.post('/seil-periods', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const payload = buildWritableSeilPayload((await c.req.json()) || {});
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('seil_periods')
        .insert([payload])
        .select(SEIL_PERIOD_PUBLIC_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('seil_periods')
          .insert([payload])
          .select(SEIL_PERIOD_PUBLIC_COLUMNS);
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
      return c.json(sanitizePublicSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  financialRoutes.put('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (c) => {
    try {
      const id = c.req.param('id');
      const payload = buildWritableSeilPayload((await c.req.json()) || {});
      const supabaseAdmin = deps.getAdminClient(c.env);
      let { data, error } = await supabaseAdmin
        .from('seil_periods')
        .update(payload)
        .eq('id', id)
        .select(SEIL_PERIOD_PUBLIC_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient(c.env)
          .from('seil_periods')
          .update(payload)
          .eq('id', id)
          .select(SEIL_PERIOD_PUBLIC_COLUMNS);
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
      return c.json(sanitizePublicSeilPeriod(data[0]));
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
        .select(FINANCIAL_RECORD_COLUMNS)
        .order('created_at', { ascending: false });

      if (seilId) {
        query = query.eq('seil_id', seilId);
      }
      if (!isVerifiedAdmin) {
        query = query.eq('notify_public', true);
      }

      const { data, error } = await query;
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      const rows = Array.isArray(data) ? data : [];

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
      const recordBody = buildWritableFinancialPayload((await c.req.json()) || {}, false);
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

  financialRoutes.get('/financial-summary', async (c) => {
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
              detail: 'Authentication required to access private financial summary',
              code: 'AUTH_TOKEN_MISSING',
            },
            401
          );
        }
        return c.json(
          {
            detail: 'Admin access required to access private financial summary',
            code: 'FORBIDDEN_ADMIN_REQUIRED',
          },
          403
        );
      }

      // Enforce server-side short-lived Balance PIN authorization for privileged financial summary
      if (isVerifiedAdmin && verifiedUser) {
        c.header(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        c.header('Cache-Control', 'private, no-store, max-age=0');
        c.header('Pragma', 'no-cache');
        c.header('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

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
      }

      const supabaseAdmin = deps.getAdminClient(c.env);
      let finQuery = supabaseAdmin
        .from('financial_records')
        .select(FINANCIAL_RECORD_COLUMNS)
        .order('created_at', { ascending: true });

      if (!isVerifiedAdmin) {
        finQuery = finQuery.eq('notify_public', true);
      }

      const [seilsRes, finRes] = await Promise.all([
        supabaseAdmin
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS)
          .order('created_at', { ascending: true }),
        finQuery,
      ]);

      if (seilsRes.error || finRes.error) {
        const mapped = resolveDatabaseErrorResponse(seilsRes.error || finRes.error);
        return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
      }

      const seils = (seilsRes.data || []).map((row: Record<string, any>) =>
        sanitizePublicSeilPeriod(row)
      );
      const rawFinancials = Array.isArray(finRes.data) ? finRes.data : [];
      const financials = isVerifiedAdmin
        ? rawFinancials.map((row: Record<string, any>) => sanitizeAdminFinancialRecord(row))
        : filterPublicFinancialRecords(rawFinancials).map((row) =>
            sanitizePublicFinancialRecord(row)
          );

      const seilMap: Record<string, any> = {};
      seils.forEach((s) => {
        seilMap[s.id] = s;
      });

      const initialStartingBalance = seils.length > 0 ? Number(seils[0].previous_balance) || 0 : 0;

      const enrichedFinancials = financials.map((f) => {
        const s = f.seil_id ? seilMap[f.seil_id] : null;
        const resolved = resolveFinancialRecordDate(f, s);
        return {
          ...f,
          seil_name: s?.name || 'មិនស្គាល់',
          resolved_year: resolved.year,
          resolved_month: resolved.month,
          resolved_quarter: resolved.quarter,
          resolved_date: resolved.dateStr,
        };
      });

      const yearsSet = new Set<number>();
      enrichedFinancials.forEach((f) => {
        if (f.resolved_year) yearsSet.add(f.resolved_year);
      });

      yearsSet.add(new Date().getFullYear());
      yearsSet.add(2026);
      const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

      const yearQuery = c.req.query('year');
      const quarterQuery = c.req.query('quarter');
      const selectedYear = yearQuery ? parseInt(yearQuery, 10) : availableYears[0];
      const selectedQuarter = quarterQuery || 'all';

      const khmerMonths = [
        'មករា',
        'កុម្ភៈ',
        'មីនា',
        'មេសា',
        'ឧសភា',
        'មិថុនា',
        'កក្កដា',
        'សីហា',
        'កញ្ញា',
        'តុលា',
        'វិច្ឆិកា',
        'ធ្នូ',
      ];

      const detailedSeils = seils.map((s, idx) => {
        const sFins = enrichedFinancials.filter((f) => f.seil_id === s.id);
        const inc = sFins
          .filter((f) => f.type === 'income')
          .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
        const exp = sFins
          .filter((f) => f.type === 'expense')
          .reduce((sum, f) => sum + (Number(f.amount) || 0), 0);
        const prev = Number(s.previous_balance) || 0;
        const end = prev + inc - exp;

        let monthIdx = 7;
        const text = s.date_range_text || '';
        if (text.includes('ឧសភា')) monthIdx = 4;
        else if (text.includes('មិថុនា')) monthIdx = 5;
        else if (text.includes('កក្កដា')) monthIdx = 6;
        else if (text.includes('សីហា')) {
          if (idx === 10 || text.includes('ដល់')) monthIdx = 8;
          else monthIdx = 7;
        }

        return {
          id: s.id,
          name: s.name,
          date_range_text: s.date_range_text,
          previous_balance: prev,
          income: inc,
          expense: exp,
          net: inc - exp,
          ending_balance: end,
          month_idx: monthIdx,
          month_name: khmerMonths[monthIdx],
          quarter: Math.floor(monthIdx / 3) + 1,
          created_at: s.created_at,
        };
      });

      let rollingBalance = initialStartingBalance;
      const monthlyData = khmerMonths.map((mName, mIdx) => {
        const mSeils = detailedSeils.filter((s) => s.month_idx === mIdx);
        const openBal = rollingBalance;
        let mInc = 0;
        let mExp = 0;

        if (mSeils.length > 0) {
          mInc = mSeils.reduce((sum, s) => sum + s.income, 0);
          mExp = mSeils.reduce((sum, s) => sum + s.expense, 0);
          rollingBalance = mSeils[mSeils.length - 1].ending_balance;
        }

        return {
          month: mIdx + 1,
          month_name: mName,
          opening_balance: openBal,
          income: mInc,
          expense: mExp,
          net: mInc - mExp,
          cumulative_balance: rollingBalance,
        };
      });

      let beginningBalance = initialStartingBalance;
      let endingBalance = initialStartingBalance;
      let periodIncome = 0;
      let periodExpense = 0;
      let incomeCount = 0;
      let expenseCount = 0;
      const filteredRecords: any[] = [];

      if (selectedQuarter === 'all') {
        beginningBalance = initialStartingBalance;
        endingBalance =
          detailedSeils.length > 0
            ? detailedSeils[detailedSeils.length - 1].ending_balance
            : initialStartingBalance;
      } else {
        const qNum = parseInt(selectedQuarter, 10);
        const startMonthIdx = Math.max(0, Math.min(9, (qNum - 1) * 3));
        const endMonthIdx = Math.min(11, startMonthIdx + 2);
        beginningBalance = monthlyData[startMonthIdx].opening_balance;
        endingBalance = monthlyData[endMonthIdx].cumulative_balance;
      }

      enrichedFinancials.forEach((f) => {
        if (f.resolved_year !== selectedYear) return;
        if (selectedQuarter !== 'all' && f.resolved_quarter !== parseInt(selectedQuarter, 10)) return;

        const amt = Number(f.amount) || 0;
        filteredRecords.push(f);

        if (f.type === 'income') {
          periodIncome += amt;
          incomeCount++;
        } else {
          periodExpense += amt;
          expenseCount++;
        }
      });

      const periodNet = periodIncome - periodExpense;
      const carriedAdjustment = endingBalance - (beginningBalance + periodNet);

      const topExpenses = [...filteredRecords]
        .filter((f) => f.type === 'expense')
        .sort((a, b) => Number(b.amount) - Number(a.amount))
        .slice(0, 5)
        .map((item) => sanitizeFinancialSummaryItem(item));

      const topIncomes = [...filteredRecords]
        .filter((f) => f.type === 'income')
        .sort((a, b) => Number(b.amount) - Number(a.amount))
        .slice(0, 5)
        .map((item) => sanitizeFinancialSummaryItem(item));

      const filteredSeils =
        selectedQuarter === 'all'
          ? detailedSeils
          : detailedSeils.filter((s) => s.quarter === parseInt(selectedQuarter, 10));

      const accessScope = isVerifiedAdmin ? ACCESS_SCOPE_PRIVILEGED : ACCESS_SCOPE_PUBLIC;
      c.header(ACCESS_SCOPE_HEADER, accessScope);
      if (isVerifiedAdmin) {
        c.header('Cache-Control', 'private, no-store, max-age=0');
        c.header('Pragma', 'no-cache');
        c.header('Vary', `Authorization, ${PIN_AUTH_HEADER}`);
      }

      return c.json({
        access_scope: accessScope,
        selected_year: selectedYear,
        selected_quarter: selectedQuarter,
        available_years: availableYears,
        initial_starting_balance: initialStartingBalance,
        beginning_balance: beginningBalance,
        total_income: periodIncome,
        total_expense: periodExpense,
        period_net: periodNet,
        carried_adjustment: carriedAdjustment,
        net_balance: endingBalance,
        ending_balance: endingBalance,
        income_count: incomeCount,
        expense_count: expenseCount,
        top_expenses: topExpenses,
        top_incomes: topIncomes,
        monthly_data: monthlyData,
        seil_breakdown: filteredSeils.map((s) => ({
          name: s.name,
          range: s.date_range_text,
          previous_balance: s.previous_balance,
          income: s.income,
          expense: s.expense,
          net: s.net,
          ending_balance: s.ending_balance,
        })),
        seil_periods_detailed: detailedSeils,
        total_records_count: filteredRecords.length,
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return c.json({ detail: mapped.detail, code: mapped.code }, mapped.status);
    }
  });

  return financialRoutes;
}

export default createWorkerFinancialRoutes();
