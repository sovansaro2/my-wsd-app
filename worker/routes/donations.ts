/**
 * Cloudflare Worker `/api/donations` Router — Express Parity + Fail-Closed DEV Isolation
 * ------------------------------------------------------------------------------------
 * Security invariants:
 * - In DEV or unknown/invalid environments:
 *     - `GET /api/donations/config` returns sanitized inactive config (`DEV_PAYMENTS_DISABLED`)
 *       BEFORE any database read.
 *     - All other donation endpoints return `403` with `code: "DEV_PAYMENTS_DISABLED"`
 *       BEFORE auth, parsing, or database operations.
 * - In verified Production environments (`paymentsEnabled === true`):
 *     - Serves all six donation endpoints via `service_role` Supabase client.
 *     - Receipt and admin mutation responses always emit `Cache-Control: private, no-store`.
 *     - Non-admin deletions use a single atomic conditional DELETE (`id`, `user_id`, `status = 'pending'`)
 *       to eliminate authorization/status TOCTOU race conditions.
 *     - Missing or incomplete DB KHQR config fails closed with `PAYMENT_CONFIG_UNAVAILABLE`
 *       (zero hardcoded banking defaults), while keeping admin `PUT /config` usable.
 */

import { Hono, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { HonoBindings, WorkerEnv } from '../types';
import { getSupabaseAdmin, getWorkerSupabaseDiagnostics } from '../lib/supabase';
import { requireAuth as defaultRequireAuth, requireAdmin as defaultRequireAdmin } from '../middleware/auth';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  PAYMENT_CONFIG_UNAVAILABLE_CODE,
  PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
  buildPaymentsDisabledErrorPayload,
  evaluateServerPaymentSafety,
  getSanitizedInactivePaymentConfig,
  sanitizeDonationConfigForSafety,
  type PaymentSafetyDecision,
} from '../../shared/paymentSafety';
import { isVerifiedAdminSession } from '../../shared/authSecurity';
import type { SupabaseEnvSource } from '../../shared/supabaseIsolation';

const FUND_KEYS = ['electricity', 'food', 'construction', 'supplies'] as const;
const CURRENCIES = ['KHR', 'USD'] as const;
const BANK_APPS = ['acleda', 'aba', 'bakong', 'wing', 'other'] as const;
const STATUSES = ['pending', 'approved', 'rejected'] as const;

const khqrConfigSchema = z.object({
  bakong_account_id: z.string().trim().min(3).max(64),
  merchant_name: z.string().trim().min(2).max(60),
  merchant_city: z.string().trim().min(2).max(40),
  phone_number: z.string().trim().max(30).optional().default(''),
  acleda_account: z.string().trim().min(3).max(40),
  raw_static_khqr: z.string().trim().max(1400).optional().default(''),
  raw_static_khqr_khr: z.string().trim().max(600).optional().default(''),
  raw_static_khqr_usd: z.string().trim().max(600).optional().default(''),
});

const createDonationSchema = z.object({
  fund_key: z.enum(FUND_KEYS),
  fund_label: z.string().trim().min(1).max(120),
  amount: z.number().finite().positive().max(1_000_000_000),
  currency: z.enum(CURRENCIES),
  bank_app: z.enum(BANK_APPS).optional().default('acleda'),
  donor_name: z.string().trim().min(1).max(120),
  note: z.string().trim().max(300).optional().default(''),
  reference_no: z.string().trim().min(4).max(40).optional(),
  slip_image: z
    .string()
    .max(2_000_000)
    .optional()
    .nullable()
    .refine(
      (val) => {
        if (!val) return true;
        return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
      },
      { message: 'ទម្រង់រូបភាពវិក្កយបត្រមិនត្រឹមត្រូវ' }
    ),
});

const updateStatusSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  admin_note: z.string().trim().max(250).optional().default(''),
});

const generateReceiptNo = () => {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `WSD${y}${m}${d}-${rand}`;
};

const packRawKhqrField = (raw: string, khr: string, usd: string): string => {
  if (khr || usd) {
    return JSON.stringify({ khr: khr || '', usd: usd || '', raw: raw || '' });
  }
  return raw || '';
};

function defaultGetWorkerPaymentSafety(env: WorkerEnv): PaymentSafetyDecision {
  const diag = getWorkerSupabaseDiagnostics(env);
  return evaluateServerPaymentSafety(env as unknown as SupabaseEnvSource, {
    isolationOk: diag.ok,
    resolvedProjectRef: diag.supabaseProjectRef,
  });
}

export interface WorkerDonationsRoutesDeps {
  getPaymentSafety?: (env: WorkerEnv) => PaymentSafetyDecision;
  getAdminClient?: (env: WorkerEnv) => any;
  requireAuth?: MiddlewareHandler<HonoBindings>;
  requireAdmin?: MiddlewareHandler<HonoBindings>;
}

export function createWorkerDonationsRoutes(deps: WorkerDonationsRoutesDeps = {}) {
  const routes = new Hono<HonoBindings>();
  const resolveSafety = deps.getPaymentSafety ?? defaultGetWorkerPaymentSafety;
  const resolveAdmin = deps.getAdminClient ?? getSupabaseAdmin;
  const authGuard = deps.requireAuth ?? defaultRequireAuth;
  const adminGuard = deps.requireAdmin ?? defaultRequireAdmin;

  // 1. GET /api/donations/config — public monastery KHQR configuration
  // Fail-closed BEFORE any database read in DEV or unknown environments.
  routes.get('/config', async (c) => {
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    const safety = resolveSafety(c.env);

    if (!safety.paymentsEnabled) {
      return c.json(getSanitizedInactivePaymentConfig(DEV_PAYMENTS_DISABLED_CODE), 200);
    }

    try {
      const supabaseAdmin = resolveAdmin(c.env);
      const { data, error } = await supabaseAdmin
        .from('donation_khqr_config')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (error || !data) {
        return c.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE), 200);
      }

      const sanitized = sanitizeDonationConfigForSafety(data, safety);
      if (!sanitized.is_active || !sanitized.payments_enabled) {
        return c.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE), 200);
      }

      return c.json(sanitized, 200);
    } catch {
      return c.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE), 200);
    }
  });

  // Strict fail-closed DEV payment kill-switch middleware for ALL other donation endpoints.
  // Runs BEFORE authentication, authorization, parsing, or database operations.
  routes.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path.endsWith('/config')) {
      return next();
    }
    const safety = resolveSafety(c.env);
    if (!safety.paymentsEnabled) {
      c.header('Cache-Control', 'private, no-store');
      return c.json(buildPaymentsDisabledErrorPayload(), 403);
    }
    return next();
  });

  // 2. PUT /api/donations/config — Admin KHQR configuration update (Production only)
  routes.put('/config', authGuard, adminGuard, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const safety = resolveSafety(c.env);
    if (!safety.paymentsEnabled) {
      return c.json(buildPaymentsDisabledErrorPayload(), 403);
    }

    const body = await c.req.json().catch(() => null);
    const parsed = khqrConfigSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { detail: parsed.error.issues[0]?.message || 'ទិន្នន័យមិនត្រឹមត្រូវ' },
        400
      );
    }

    const packedRaw = packRawKhqrField(
      parsed.data.raw_static_khqr || '',
      parsed.data.raw_static_khqr_khr || '',
      parsed.data.raw_static_khqr_usd || ''
    );

    const user = c.get('user');
    const dbPayload = {
      id: 'default',
      bakong_account_id: parsed.data.bakong_account_id,
      merchant_name: parsed.data.merchant_name,
      merchant_city: parsed.data.merchant_city,
      phone_number: parsed.data.phone_number,
      acleda_account: parsed.data.acleda_account,
      raw_static_khqr: packedRaw,
      updated_at: new Date().toISOString(),
      updated_by: user?.email || 'admin',
    };

    try {
      const supabaseAdmin = resolveAdmin(c.env);
      const { data, error } = await supabaseAdmin
        .from('donation_khqr_config')
        .upsert([dbPayload], { onConflict: 'id' })
        .select()
        .maybeSingle();

      if (error || !data) {
        return c.json(
          {
            code: 'PAYMENT_CONFIG_SAVE_FAILED',
            detail: 'មិនអាចរក្សាទុកការកំណត់បរិច្ចាគបានទេ',
          },
          503
        );
      }

      return c.json(sanitizeDonationConfigForSafety(data, safety), 200);
    } catch {
      return c.json(
        {
          code: 'PAYMENT_CONFIG_SAVE_FAILED',
          detail: 'មិនអាចរក្សាទុកការកំណត់បរិច្ចាគបានទេ',
        },
        503
      );
    }
  });

  // 3. GET /api/donations — Receipt history (Admin sees all; regular users see only own)
  routes.get('/', authGuard, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const user = c.get('user');
    const isAdmin = isVerifiedAdminSession(user as any);
    const userId = user?.id;
    const scopeParam = c.req.query('scope');
    const scope = scopeParam === 'mine' ? 'mine' : isAdmin ? 'all' : 'mine';

    if ((scope === 'mine' || !isAdmin) && !userId) {
      return c.json({ detail: 'សូមចូលគណនីជាមុនសិន' }, 401);
    }

    try {
      const supabaseAdmin = resolveAdmin(c.env);
      let query = supabaseAdmin
        .from('online_donations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (scope === 'mine' || !isAdmin) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query;

      if (error || !Array.isArray(data)) {
        return c.json(
          {
            code: 'DONATIONS_UNAVAILABLE',
            detail: 'មិនអាចទាញយកប្រវត្តិបរិច្ចាគបានទេ',
          },
          503
        );
      }

      return c.json(data, 200);
    } catch {
      return c.json(
        {
          code: 'DONATIONS_UNAVAILABLE',
          detail: 'មិនអាចទាញយកប្រវត្តិបរិច្ចាគបានទេ',
        },
        503
      );
    }
  });

  // 4. POST /api/donations — Submit a new KHQR donation receipt (Authenticated user)
  routes.post('/', authGuard, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const body = await c.req.json().catch(() => null);
    const parsed = createDonationSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { detail: parsed.error.issues[0]?.message || 'ទិន្នន័យបរិច្ចាគមិនត្រឹមត្រូវ' },
        400
      );
    }

    const user = c.get('user');
    if (!user?.id) {
      return c.json({ detail: 'សូមចូលគណនីជាមុនសិន' }, 401);
    }

    const nowIso = new Date().toISOString();
    const receiptNo = parsed.data.reference_no || generateReceiptNo();

    const record = {
      receipt_no: receiptNo,
      user_id: user.id,
      user_email: user.email || '',
      donor_name: parsed.data.donor_name,
      fund_key: parsed.data.fund_key,
      fund_label: parsed.data.fund_label,
      amount: parsed.data.amount,
      currency: parsed.data.currency,
      bank_app: parsed.data.bank_app,
      note: parsed.data.note || '',
      slip_image: parsed.data.slip_image || null,
      status: 'pending' as (typeof STATUSES)[number],
      admin_note: '',
      created_at: nowIso,
    };

    try {
      const supabaseAdmin = resolveAdmin(c.env);

      // Fail closed if Production KHQR config is missing, inactive, or unusable
      const safety = resolveSafety(c.env);
      const { data: cfgData, error: cfgError } = await supabaseAdmin
        .from('donation_khqr_config')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      const sanitizedCfg = sanitizeDonationConfigForSafety(cfgData, safety);
      if (cfgError || !sanitizedCfg.is_active || !sanitizedCfg.payments_enabled) {
        return c.json(
          {
            code: PAYMENT_CONFIG_UNAVAILABLE_CODE,
            detail: PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
            message: PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
            payments_enabled: false,
          },
          503
        );
      }

      const { data, error } = await supabaseAdmin
        .from('online_donations')
        .insert([record])
        .select();

      if (error || !data || !data[0]) {
        return c.json(
          {
            code: 'DONATION_SUBMIT_FAILED',
            detail: 'មិនអាចរក្សាទុកវិក្កយបត្របរិច្ចាគបានទេ',
          },
          503
        );
      }

      const savedRecord = data[0];

      // Best-effort admin notification insert
      const amountFormatted =
        record.currency === 'USD'
          ? `$${record.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : `${Math.round(record.amount).toLocaleString('en-US')} ៛`;

      try {
        await supabaseAdmin.from('app_notifications').insert([
          {
            title: `ការបរិច្ចាគថ្មី · ${record.fund_label}`,
            message: `${record.donor_name} បានបញ្ជាក់បង់ប្រាក់ ${amountFormatted} (${record.receipt_no})`,
            type: 'donation',
            created_at: nowIso,
          },
        ]);
      } catch {
        // Non-blocking notification failure
      }

      return c.json(savedRecord, 201);
    } catch {
      return c.json(
        {
          code: 'DONATION_SUBMIT_FAILED',
          detail: 'មិនអាចរក្សាទុកវិក្កយបត្របរិច្ចាគបានទេ',
        },
        503
      );
    }
  });

  // 5. PUT /api/donations/:id/status — Approve or reject a donation (Admin only)
  routes.put('/:id/status', authGuard, adminGuard, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const parsed = updateStatusSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ detail: 'ស្ថានភាពមិនត្រឹមត្រូវ' }, 400);
    }

    const user = c.get('user');
    const updates = {
      status: parsed.data.status,
      admin_note: parsed.data.admin_note || '',
      verified_at: new Date().toISOString(),
      verified_by: user?.user_metadata?.full_name || user?.email || 'Admin',
    };

    try {
      const supabaseAdmin = resolveAdmin(c.env);
      // Atomic conditional update: only transition receipts that are still `pending`
      const { data, error } = await supabaseAdmin
        .from('online_donations')
        .update(updates)
        .eq('id', id)
        .eq('status', 'pending')
        .select();

      if (error) {
        return c.json(
          {
            code: 'DONATION_UPDATE_FAILED',
            detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
          },
          503
        );
      }

      if (data && data[0]) {
        return c.json(data[0], 200);
      }

      // Distinguish 409 (already finalized) from 404 (not found)
      const { data: existing, error: lookupError } = await supabaseAdmin
        .from('online_donations')
        .select('id, status')
        .eq('id', id)
        .maybeSingle();

      if (lookupError) {
        return c.json(
          {
            code: 'DONATION_UPDATE_FAILED',
            detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
          },
          503
        );
      }

      if (existing) {
        return c.json(
          {
            code: 'DONATION_STATUS_ALREADY_FINALIZED',
            detail: 'វិក្កយបត្រនេះត្រូវបានផ្ទៀងផ្ទាត់រួចហើយ',
          },
          409
        );
      }

      return c.json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' }, 404);
    } catch {
      return c.json(
        {
          code: 'DONATION_UPDATE_FAILED',
          detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
        },
        503
      );
    }
  });

  // 6. DELETE /api/donations/:id — Admin, or donor while still pending (atomic conditional delete)
  routes.delete('/:id', authGuard, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const id = c.req.param('id');
    const user = c.get('user');
    const isAdmin = isVerifiedAdminSession(user as any);
    const userId = user?.id;

    try {
      const supabaseAdmin = resolveAdmin(c.env);

      if (isAdmin) {
        const { data, error } = await supabaseAdmin
          .from('online_donations')
          .delete()
          .eq('id', id)
          .select('id');

        if (error) {
          return c.json(
            {
              code: 'DONATION_DELETE_FAILED',
              detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
            },
            503
          );
        }

        if (!data || data.length === 0) {
          return c.json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' }, 404);
        }

        return c.json({ success: true }, 200);
      }

      if (!userId) {
        return c.json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' }, 403);
      }

      // Single atomic conditional DELETE prevents check-then-delete race conditions
      // (e.g., admin approving/rejecting between a separate SELECT and DELETE).
      const { data, error } = await supabaseAdmin
        .from('online_donations')
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('id');

      if (error) {
        return c.json(
          {
            code: 'DONATION_DELETE_FAILED',
            detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
          },
          503
        );
      }

      if (!data || data.length === 0) {
        return c.json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' }, 403);
      }

      return c.json({ success: true }, 200);
    } catch {
      return c.json(
        {
          code: 'DONATION_DELETE_FAILED',
          detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
        },
        503
      );
    }
  });

  return routes;
}

export default createWorkerDonationsRoutes();
