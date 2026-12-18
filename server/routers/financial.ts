import { completeRead } from '../../shared/completeRead';
import { reconcile, totals, checkTransaction, validWrite } from '../../shared/ledger';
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
  sanitizePublicFinancialRecord,
  sanitizeAdminSeilPeriod,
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
      const [seils, financials] = await Promise.all([
        completeRead(client.from('seil_periods').select(SEIL_PERIOD_ADMIN_COLUMNS,{count:'exact'}).order('created_at',{ascending:false})),
        completeRead(client.from('financial_records').select(FINANCIAL_RECORD_COLUMNS,{count:'exact'}).order('created_at',{ascending:false})),
      ]);
      const {income:totalIncome,expense:totalExpense} = totals(financials);
      const balance = reconcile([...seils].reverse(),financials,'latest').ending_balance;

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

  router.get('/seil-periods', async (req, res) => {
    try {
      const wantsPrivate = isPrivateFinancialScopeRequested({
        scope: req.query.scope,
        include_private: req.query.include_private,
      });

      const client = deps.getAdminClient();

      if (wantsPrivate) {
        res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
        res.setHeader('Cache-Control', 'private, no-store, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

        const authResult = await deps.resolveOptionalAuth(req);
        if (authResult.ok === false) {
          return res.status(authResult.status).json({
            detail: authResult.detail,
            code: authResult.code,
          });
        }

        const verifiedUser = authResult.user;
        if (!verifiedUser) {
          return res.status(401).json({
            detail: 'Authentication required to access private seil period balances',
            code: 'AUTH_TOKEN_MISSING',
          });
        }
        if (!isVerifiedAdminSession(verifiedUser as any)) {
          return res.status(403).json({
            detail: 'Admin access required to access private seil period balances',
            code: 'FORBIDDEN_ADMIN_REQUIRED',
          });
        }

        const pinCheck = await authorizeBalancePinRequest({
          user: normalizePinAuthUser(verifiedUser as Record<string, any>),
          pinAuthHeader: req.header(PIN_AUTH_HEADER),
          rawPepper: deps.getBalancePinPepper(),
          auditLog: deps.auditLog,
          auditContext: {
            runtime: 'express',
            method: req.method,
            endpoint: '/api/seil-periods',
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

        const data = await completeRead(
          client
            .from('seil_periods')
            .select(SEIL_PERIOD_ADMIN_COLUMNS, { count: 'exact' })
            .order('created_at', { ascending: false })
        );
        return res.json((data || []).map((row: Record<string, any>) => sanitizeAdminSeilPeriod(row)));
      }

      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PUBLIC);
      const data = await completeRead(
        client
          .from('seil_periods')
          .select(SEIL_PERIOD_PUBLIC_COLUMNS, { count: 'exact' })
          .order('created_at', { ascending: false })
      );

      return res.json((data || []).map((row: Record<string, any>) => sanitizePublicSeilPeriod(row)));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.post('/seil-periods', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      if (!validWrite(req.body)) return res.status(400).json({detail:'Invalid KHR or date'});
      const payload = buildWritableSeilPayload(req.body || {});
      let { data, error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .insert([payload])
        .select(SEIL_PERIOD_ADMIN_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('seil_periods')
          .insert([payload])
          .select(SEIL_PERIOD_ADMIN_COLUMNS);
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
      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json(sanitizeAdminSeilPeriod(data[0]));
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  router.put('/seil-periods/:id', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      if (!validWrite(req.body)) return res.status(400).json({detail:'Invalid KHR or date'});
      const payload = buildWritableSeilPayload(req.body || {});
      let { data, error } = await deps
        .getAdminClient()
        .from('seil_periods')
        .update(payload)
        .eq('id', req.params.id)
        .select(SEIL_PERIOD_ADMIN_COLUMNS);

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await deps
          .getDirectClient()
          .from('seil_periods')
          .update(payload)
          .eq('id', req.params.id)
          .select(SEIL_PERIOD_ADMIN_COLUMNS);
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
      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      return res.json(sanitizeAdminSeilPeriod(data[0]));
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
        .select(FINANCIAL_RECORD_COLUMNS,{count:'exact'})
        .order('created_at', { ascending: false });

      if (seil_id) {
        query = query.eq('seil_id', seil_id);
      }

      if (!isVerifiedAdmin) {
        query = query.eq('notify_public', true);
      }

      const rows = (await completeRead(query)).map(checkTransaction);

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
      if (!validWrite(req.body)) return res.status(400).json({detail:'Invalid KHR or date'});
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
      if (!validWrite(req.body)) return res.status(400).json({detail:'Invalid KHR or date'});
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

  router.get('/financial-summary', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    try {
      res.setHeader(ACCESS_SCOPE_HEADER, ACCESS_SCOPE_PRIVILEGED);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Vary', `Authorization, ${PIN_AUTH_HEADER}`);

      const verifiedUser = req.user!;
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

      const client = deps.getAdminClient();
      const year = req.query.year;
      const quarter = req.query.quarter ?? 'all';
      if ((year !== undefined && (typeof year !== 'string' || !/^[1-9]\d{3}$/.test(year))) ||
          typeof quarter !== 'string' || !/^(all|[1-4])$/.test(quarter)) {
        return res.status(400).json({detail:'Invalid report period'});
      }
      const [seils, raw] = await Promise.all([
        completeRead(client.from('seil_periods').select(SEIL_PERIOD_ADMIN_COLUMNS,{count:'exact'}).order('created_at')),
        completeRead(client.from('financial_records').select(FINANCIAL_RECORD_COLUMNS,{count:'exact'}).order('created_at')),
      ]);
      const summary = reconcile(seils, raw, year as string | undefined, quarter);

      return res.json({
        access_scope: ACCESS_SCOPE_PRIVILEGED,
        ...summary,
      });
    } catch (error) {
      const mapped = resolveDatabaseErrorResponse(error);
      return res.status(mapped.status).json({ detail: mapped.detail, code: mapped.code });
    }
  });

  return router;
}

export default createFinancialRouter();
