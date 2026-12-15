import { financialReplayId, reconcileFinancialInsert } from '../../shared/financialReplay';
import { Router, type Request, type RequestHandler } from 'express';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import { getBalancePinPepper } from '../config';
import {
  requireAuth as defaultRequireAuth,
  requireAdmin as defaultRequireAdmin,
  resolveOptionalAuth as defaultResolveOptionalAuth,
} from '../auth/dependencies';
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
  type SecurityAuditLogWriter,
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

  if (seil && seil.date_range_text) {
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

  if (seil && seil.created_at) {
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

export interface FinancialRouterDeps {
  getAdminClient: () => any;
  getDirectClient: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  resolveOptionalAuth: (
    req: Request
  ) => Promise<
    | { ok: true; user: Record<string, any> | null }
    | { ok: false; status: 401 | 403 | 503; code: string; detail: string }
  >;
  getBalancePinPepper: () => string | undefined;
  auditLog?: SecurityAuditLogWriter;
  nowSeconds?: () => number;
}

function defaultDeps(): FinancialRouterDeps {
  return {
    getAdminClient: () => supabaseAdmin,
    getDirectClient: () => getDirectAdminClient(),
    requireAuth: defaultRequireAuth,
    requireAdmin: defaultRequireAdmin,
    resolveOptionalAuth: defaultResolveOptionalAuth as FinancialRouterDeps['resolveOptionalAuth'],
    getBalancePinPepper: () => getBalancePinPepper(),
    auditLog: createSupabaseSecurityRpcAdapter(
      supabaseAdmin as unknown as SupabaseSecurityRpcClientLike,
      'express'
    ).writeSecurityAuditLog,
  };
}

function normalizePinAuthUser(raw: Record<string, any>): VerifiedAuthUser {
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

export function createFinancialRouter(overrides: Partial<FinancialRouterDeps> = {}): Router {
  const deps: FinancialRouterDeps = { ...defaultDeps(), ...overrides };
  const router = Router();

  // Server-side PIN-enforced temple balance endpoint (Phase 03.2.4E.2C)
  // Never cached, never persisted offline, requires verified admin session + valid X-WSD-Pin-Auth token.
  router.get('/financial-balance', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

    const pinCheck = await authorizeBalancePinRequest({
      user: normalizePinAuthUser(req.user!),
      pinAuthHeader: req.header(PIN_AUTH_HEADER),
      rawPepper: deps.getBalancePinPepper(),
      auditLog: deps.auditLog,
      auditContext: {
        runtime: 'express',
        method: req.method,
        endpoint: '/api/financial-balance',
      },
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
    });

    if (isPinAuthorizationFailure(pinCheck)) {
      if (pinCheck.retryAfterSeconds) {
        res.setHeader('Retry-After', String(pinCheck.retryAfterSeconds));
      }
      return res.status(pinCheck.status).json({
        detail: pinCheck.detail,
        code: pinCheck.code,
        ...(pinCheck.retryAfterSeconds ? { retry_after_seconds: pinCheck.retryAfterSeconds } : {}),
        ...(pinCheck.lockedUntil ? { locked_until: pinCheck.lockedUntil } : {}),
        ...(pinCheck.legacyPinReplacementRequired !== undefined
          ? { legacy_pin_replacement_required: pinCheck.legacyPinReplacementRequired }
          : {}),
      });
    }

    try {
      const client = deps.getAdminClient();
      const [seilsRes, finRes] = await Promise.all([
        client
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS)
          .order('created_at', { ascending: false }),
        client
          .from('financial_records')
          .select(FINANCIAL_RECORD_COLUMNS)
          .order('created_at', { ascending: false }),
      ]);

      if (seilsRes.error || finRes.error) {
        const mapped = resolveDatabaseErrorResponse(seilsRes.error || finRes.error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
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

      return res.json({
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
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/seil-periods', async (_req, res) => {
    try {
      const { data, error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .select(SEIL_PERIOD_PUBLIC_COLUMNS)
        .order('created_at', { ascending: false });

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      return res.json((data || []).map((row: Record<string, any>) => sanitizePublicSeilPeriod(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.post('/seil-periods', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const payload = buildWritableSeilPayload(req.body || {});
      let { data, error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .insert([payload])
        .select(SEIL_PERIOD_PUBLIC_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('seil_periods')
          .insert([payload])
          .select(SEIL_PERIOD_PUBLIC_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }
      return res.json(sanitizePublicSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.put('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const payload = buildWritableSeilPayload(req.body || {});
      let { data, error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .update(payload)
        .eq('id', req.params.id)
        .select(SEIL_PERIOD_PUBLIC_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('seil_periods')
          .update(payload)
          .eq('id', req.params.id)
          .select(SEIL_PERIOD_PUBLIC_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(404).json({ detail: 'Seil period not found', code: 'NOT_FOUND' });
      }
      return res.json(sanitizePublicSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.delete('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      let { error: recErr } = await deps
        .getAdminClient()
        .from('financial_records')
        .delete()
        .eq('seil_id', id);

      if (recErr && (recErr.code === '42501' || recErr.message?.includes('row-level security'))) {
        const retryRec = await deps
          .getDirectClient()
          .from('financial_records')
          .delete()
          .eq('seil_id', id);
        recErr = retryRec.error;
      }
      if (recErr) {
        const mapped = resolveDatabaseErrorResponse(recErr);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      let { error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .delete()
        .eq('id', id)
        .select('id');

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('seil_periods')
          .delete()
          .eq('id', id)
          .select('id');
        error = retry.error;
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      return res.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/financial-records', async (req, res) => {
    try {
      const authResult = await deps.resolveOptionalAuth(req);
      if (authResult.ok === false) {
        return res.status(authResult.status).json({
          detail: authResult.detail,
          code: authResult.code,
        });
      }

      const verifiedUser = authResult.user;
      const isVerifiedAdmin = isVerifiedAdminSession(verifiedUser as any);
      const wantsPrivate = isPrivateFinancialScopeRequested({
        scope: req.query.scope,
        include_private: req.query.include_private,
      });

      if (wantsPrivate && !isVerifiedAdmin) {
        if (!verifiedUser) {
          return res.status(401).json({
            detail: 'Authentication required to access private financial records',
            code: 'AUTH_TOKEN_MISSING',
          });
        }
        return res.status(403).json({
          detail: 'Admin access required to access private financial records',
          code: 'FORBIDDEN_ADMIN_REQUIRED',
        });
      }

      const seil_id = typeof req.query.seil_id === 'string' ? req.query.seil_id.trim() : '';
      let query = deps
        .getAdminClient()
        .from('financial_records')
        .select(FINANCIAL_RECORD_COLUMNS)
        .order('created_at', { ascending: false });

      if (seil_id) {
        query = query.eq('seil_id', seil_id);
      }

      if (!isVerifiedAdmin) {
        query = query.eq('notify_public', true);
      }

      const { data, error } = await query;
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      const rows = Array.isArray(data) ? data : [];

      if (isVerifiedAdmin) {
        res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(rows.map((row: Record<string, any>) => sanitizeAdminFinancialRecord(row)));
      }

      // Defense-in-depth strict filter ensuring non-public rows can never leak
      const publicRows = filterPublicFinancialRecords(rows).map((row) =>
        sanitizePublicFinancialRecord(row)
      );
      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      return res.json(publicRows);
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.post('/financial-records', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const { seil_name } = req.body || {};
      const recordBody = buildWritableFinancialPayload(req.body || {}, true);
      const mutationId = req.body?.client_mutation_id;
      if (mutationId !== undefined) {
        if (!financialReplayId(mutationId)) return res.status(400).json({ detail: 'Invalid mutation ID' });
        recordBody.id = mutationId;
      }


      let { data, error } = await deps
        .getAdminClient()
        .from('financial_records')
        .insert([recordBody])
        .select(FINANCIAL_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
        delete recordBody.is_high_level;
        const retry = await deps
          .getAdminClient()
          .from('financial_records')
          .insert([recordBody])
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('financial_records')
          .insert([recordBody])
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error?.code === '23505' && recordBody.id) {
        const existing = await reconcileFinancialInsert(deps.getAdminClient(), recordBody, FINANCIAL_RECORD_COLUMNS);
        if (!existing) return res.status(409).json({ detail: 'Financial conflict' });
        res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        res.setHeader('Cache-Control', 'private, no-store');
        return res.json(sanitizeAdminFinancialRecord(existing));
      }
      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(503).json({
          detail: DB_SERVICE_UNAVAILABLE_DETAIL,
          code: DB_SERVICE_UNAVAILABLE_CODE,
        });
      }

      if (recordBody.notify_public === true) {
        try {
          const f = data[0];
          await deps
            .getAdminClient()
            .from('app_notifications')
            .insert([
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

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(sanitizeAdminFinancialRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.put('/financial-records/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      const recordBody = buildWritableFinancialPayload(req.body || {}, false);
      let { data, error } = await deps
        .getAdminClient()
        .from('financial_records')
        .update(recordBody)
        .eq('id', req.params.id)
        .select(FINANCIAL_RECORD_COLUMNS);

      if (error && (error.code === '42703' || error.message?.includes('is_high_level'))) {
        delete recordBody.is_high_level;
        if (Object.keys(recordBody).length === 0) {
          const existing = await deps
            .getAdminClient()
            .from('financial_records')
            .select(FINANCIAL_RECORD_COLUMNS)
            .eq('id', req.params.id);
          data = existing.data;
          error = existing.error;
        } else {
          const retry = await deps
            .getAdminClient()
            .from('financial_records')
            .update(recordBody)
            .eq('id', req.params.id)
            .select(FINANCIAL_RECORD_COLUMNS);
          data = retry.data;
          error = retry.error;
        }
      }

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('financial_records')
          .update(recordBody)
          .eq('id', req.params.id)
          .select(FINANCIAL_RECORD_COLUMNS);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }
      if (!data || data.length === 0) {
        return res.status(404).json({ detail: 'Financial record not found', code: 'NOT_FOUND' });
      }

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(sanitizeAdminFinancialRecord(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.delete('/financial-records/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      let { error } = await deps
        .getAdminClient()
        .from('financial_records')
        .delete()
        .eq('id', req.params.id);

      if (error && (error.code === '42501' || error.message?.includes('row-level security policy'))) {
        const retry = await deps
          .getDirectClient()
          .from('financial_records')
          .delete()
          .eq('id', req.params.id);
        error = retry.error;
      }

      if (error) {
        const mapped = resolveDatabaseErrorResponse(error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
      }

      return res.json({ success: true });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.get('/financial-summary', async (req, res) => {
    try {
      const authResult = await deps.resolveOptionalAuth(req);
      if (authResult.ok === false) {
        return res.status(authResult.status).json({
          detail: authResult.detail,
          code: authResult.code,
        });
      }

      const verifiedUser = authResult.user;
      const isVerifiedAdmin = isVerifiedAdminSession(verifiedUser as any);
      const wantsPrivate = isPrivateFinancialScopeRequested({
        scope: req.query.scope,
        include_private: req.query.include_private,
      });

      if (wantsPrivate && !isVerifiedAdmin) {
        if (!verifiedUser) {
          return res.status(401).json({
            detail: 'Authentication required to access private financial summary',
            code: 'AUTH_TOKEN_MISSING',
          });
        }
        return res.status(403).json({
          detail: 'Admin access required to access private financial summary',
          code: 'FORBIDDEN_ADMIN_REQUIRED',
        });
      }

      // Enforce server-side short-lived Balance PIN authorization for privileged financial summary
      if (isVerifiedAdmin && verifiedUser) {
        res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

        const pinCheck = await authorizeBalancePinRequest({
          user: normalizePinAuthUser(verifiedUser as Record<string, any>),
          pinAuthHeader: req.header(PIN_AUTH_HEADER),
          rawPepper: deps.getBalancePinPepper(),
          auditLog: deps.auditLog,
          auditContext: {
            runtime: 'express',
            method: req.method,
            endpoint: '/api/financial-summary',
          },
          nowSeconds: deps.nowSeconds ? deps.nowSeconds() : undefined,
        });

        if (isPinAuthorizationFailure(pinCheck)) {
          if (pinCheck.retryAfterSeconds) {
            res.setHeader('Retry-After', String(pinCheck.retryAfterSeconds));
          }
          return res.status(pinCheck.status).json({
            detail: pinCheck.detail,
            code: pinCheck.code,
            ...(pinCheck.retryAfterSeconds ? { retry_after_seconds: pinCheck.retryAfterSeconds } : {}),
            ...(pinCheck.lockedUntil ? { locked_until: pinCheck.lockedUntil } : {}),
            ...(pinCheck.legacyPinReplacementRequired !== undefined
              ? { legacy_pin_replacement_required: pinCheck.legacyPinReplacementRequired }
              : {}),
          });
        }
      }

      const client = deps.getAdminClient();
      let finQuery = client
        .from('financial_records')
        .select(FINANCIAL_RECORD_COLUMNS)
        .order('created_at', { ascending: true });

      if (!isVerifiedAdmin) {
        finQuery = finQuery.eq('notify_public', true);
      }

      const [seilsRes, finRes] = await Promise.all([
        client
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS)
          .order('created_at', { ascending: true }),
        finQuery,
      ]);

      if (seilsRes.error || finRes.error) {
        const mapped = resolveDatabaseErrorResponse(seilsRes.error || finRes.error);
        return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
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

      const currentYear = new Date().getFullYear();
      yearsSet.add(currentYear);
      yearsSet.add(2026);
      const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

      const selectedYear = req.query.year ? parseInt(req.query.year as string, 10) : availableYears[0];
      const selectedQuarter = req.query.quarter ? (req.query.quarter as string) : 'all';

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
      res.setHeader(ACCESS_SCOPE_HEADER, accessScope);
      if (isVerifiedAdmin) {
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Vary', `Authorization, ${PIN_AUTH_HEADER}`);
      }

      return res.json({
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
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  return router;
}

export default createFinancialRouter();
