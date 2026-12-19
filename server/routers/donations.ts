import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import { requireAuth, requireAdmin } from '../auth/dependencies';
import { getServerPaymentSafety, type PaymentSafetyDecision } from '../config';
import { appendCachedNotification } from './notifications';
import {
  DEV_PAYMENTS_DISABLED_CODE,
  PAYMENT_CONFIG_UNAVAILABLE_CODE,
  PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
  buildPaymentsDisabledErrorPayload,
  getSanitizedInactivePaymentConfig,
  sanitizeDonationConfigForSafety,
} from '../../shared/paymentSafety';
import { isVerifiedAdminSession } from '../../shared/authSecurity';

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

export interface DonationsRouterDependencies {
  getPaymentSafety?: () => PaymentSafetyDecision;
  getAdminClient?: () => any;
  getDirectClient?: () => any;
  authMiddleware?: RequestHandler;
  adminMiddleware?: RequestHandler;
  onNotifyAdmin?: (notif: {
    id: string;
    title: string;
    message: string;
    type: string;
    created_at: string;
  }) => void;
}

export function createDonationsRouter(deps: DonationsRouterDependencies = {}): Router {
  const router = Router();
  const resolveSafety = deps.getPaymentSafety ?? (() => getServerPaymentSafety());
  const resolveAdminClient = deps.getAdminClient ?? (() => supabaseAdmin);
  const resolveDirectClient = deps.getDirectClient ?? (() => getDirectAdminClient());
  const authGuard: RequestHandler = deps.authMiddleware ?? requireAuth;
  const adminGuard: RequestHandler = deps.adminMiddleware ?? requireAdmin;
  const notifyAdmin = deps.onNotifyAdmin ?? appendCachedNotification;

  // GET public monastery KHQR configuration
  // Fail-closed: in DEV or unknown environments, immediately returns sanitized inactive config
  // BEFORE any database read, never exposing real/production banking details.
  router.get('/config', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    const safety = resolveSafety();
    if (!safety.paymentsEnabled) {
      return res.json(getSanitizedInactivePaymentConfig(DEV_PAYMENTS_DISABLED_CODE));
    }

    try {
      const { data, error } = await resolveAdminClient()
        .from('donation_khqr_config')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (error || !data) {
        return res.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE));
      }

      const sanitized = sanitizeDonationConfigForSafety(data, safety);
      if (!sanitized.is_active || !sanitized.payments_enabled) {
        return res.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE));
      }

      return res.json(sanitized);
    } catch {
      return res.json(getSanitizedInactivePaymentConfig(PAYMENT_CONFIG_UNAVAILABLE_CODE));
    }
  });

  // Strict fail-closed payment kill-switch middleware for ALL other payment endpoints.
  // Runs BEFORE authentication, authorization, input parsing, database access, or external calls.
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const safety = resolveSafety();
    if (!safety.paymentsEnabled) {
      return res.status(403).json(buildPaymentsDisabledErrorPayload());
    }
    return next();
  });

  // PUT update monastery KHQR configuration (Admin only, Production only)
  router.put('/config', authGuard, adminGuard, async (req, res) => {
    const safety = resolveSafety();
    if (!safety.paymentsEnabled) {
      return res.status(403).json(buildPaymentsDisabledErrorPayload());
    }

    const parsed = khqrConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ detail: parsed.error.issues[0]?.message || 'ទិន្នន័យមិនត្រឹមត្រូវ' });
    }

    const packedRaw = packRawKhqrField(
      parsed.data.raw_static_khqr || '',
      parsed.data.raw_static_khqr_khr || '',
      parsed.data.raw_static_khqr_usd || ''
    );

    const dbPayload = {
      id: 'default',
      bakong_account_id: parsed.data.bakong_account_id,
      merchant_name: parsed.data.merchant_name,
      merchant_city: parsed.data.merchant_city,
      phone_number: parsed.data.phone_number,
      acleda_account: parsed.data.acleda_account,
      raw_static_khqr: packedRaw,
      updated_at: new Date().toISOString(),
      updated_by: req.user?.email || 'admin',
    };

    try {
      let { data, error } = await resolveAdminClient()
        .from('donation_khqr_config')
        .upsert([dbPayload], { onConflict: 'id' })
        .select()
        .maybeSingle();

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await resolveDirectClient()
          .from('donation_khqr_config')
          .upsert([dbPayload], { onConflict: 'id' })
          .select()
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data) {
        return res.status(503).json({
          code: 'PAYMENT_CONFIG_SAVE_FAILED',
          detail: 'មិនអាចរក្សាទុកការកំណត់បរិច្ចាគបានទេ',
        });
      }

      return res.json(sanitizeDonationConfigForSafety(data, safety));
    } catch {
      return res.status(503).json({
        code: 'PAYMENT_CONFIG_SAVE_FAILED',
        detail: 'មិនអាចរក្សាទុកការកំណត់បរិច្ចាគបានទេ',
      });
    }
  });

  // GET donations list (Admin sees all; regular users see only their own receipts; Production only)
  router.get('/', authGuard, async (req, res) => {
    const isAdmin = isVerifiedAdminSession(req.user as any);
    const userId = req.user?.id;
    const scope = req.query.scope === 'mine' ? 'mine' : isAdmin ? 'all' : 'mine';

    try {
      let query = resolveAdminClient()
        .from('online_donations')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (scope === 'mine' || !isAdmin) {
        query = query.eq('user_id', userId);
      }

      const { data, error } = await query;

      if (error || !Array.isArray(data)) {
        return res.status(503).json({
          code: 'DONATIONS_UNAVAILABLE',
          detail: 'មិនអាចទាញយកប្រវត្តិបរិច្ចាគបានទេ',
        });
      }

      return res.json(data);
    } catch {
      return res.status(503).json({
        code: 'DONATIONS_UNAVAILABLE',
        detail: 'មិនអាចទាញយកប្រវត្តិបរិច្ចាគបានទេ',
      });
    }
  });

  // POST submit a new KHQR donation receipt (Authenticated user, Production only)
  router.post('/', authGuard, async (req, res) => {
    const parsed = createDonationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ detail: parsed.error.issues[0]?.message || 'ទិន្នន័យបរិច្ចាគមិនត្រឹមត្រូវ' });
    }

    const nowIso = new Date().toISOString();
    const receiptNo = parsed.data.reference_no || generateReceiptNo();

    const record = {
      receipt_no: receiptNo,
      user_id: req.user?.id || 'unknown',
      user_email: req.user?.email || '',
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
      // Fail closed if Production KHQR config is missing, inactive, or unusable
      const safety = resolveSafety();
      const { data: cfgData, error: cfgError } = await resolveAdminClient()
        .from('donation_khqr_config')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      const sanitizedCfg = sanitizeDonationConfigForSafety(cfgData, safety);
      if (cfgError || !sanitizedCfg.is_active || !sanitizedCfg.payments_enabled) {
        return res.status(503).json({
          code: PAYMENT_CONFIG_UNAVAILABLE_CODE,
          detail: PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
          message: PAYMENT_CONFIG_UNAVAILABLE_MESSAGE_KM,
          payments_enabled: false,
        });
      }

      let { data, error } = await resolveAdminClient()
        .from('online_donations')
        .insert([record])
        .select();

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await resolveDirectClient()
          .from('online_donations')
          .insert([record])
          .select();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data || !data[0]) {
        return res.status(503).json({
          code: 'DONATION_SUBMIT_FAILED',
          detail: 'មិនអាចរក្សាទុកវិក្កយបត្របរិច្ចាគបានទេ',
        });
      }

      const savedRecord = data[0];

      // Notify monastery admin via app_notifications (best-effort)
      const amountFormatted =
        record.currency === 'USD'
          ? `$${record.amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : `${Math.round(record.amount).toLocaleString('en-US')} ៛`;

      const notif = {
        id: `don-${Date.now()}`,
        title: `ការបរិច្ចាគថ្មី · ${record.fund_label}`,
        message: `${record.donor_name} បានបញ្ជាក់បង់ប្រាក់ ${amountFormatted} (${record.receipt_no})`,
        type: 'donation',
        created_at: nowIso,
      };

      try {
        notifyAdmin(notif);
        await resolveAdminClient()
          .from('app_notifications')
          .insert([
            {
              title: notif.title,
              message: notif.message,
              type: notif.type,
              created_at: nowIso,
            },
          ]);
      } catch {
        // Non-blocking notification failure
      }

      return res.status(201).json(savedRecord);
    } catch {
      return res.status(503).json({
        code: 'DONATION_SUBMIT_FAILED',
        detail: 'មិនអាចរក្សាទុកវិក្កយបត្របរិច្ចាគបានទេ',
      });
    }
  });

  // PUT approve or reject a donation (Admin only, Production only)
  router.put('/:id/status', authGuard, adminGuard, async (req, res) => {
    const { id } = req.params;
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ detail: 'ស្ថានភាពមិនត្រឹមត្រូវ' });
    }

    const updates = {
      status: parsed.data.status,
      admin_note: parsed.data.admin_note || '',
      verified_at: new Date().toISOString(),
      verified_by: req.user?.user_metadata?.full_name || req.user?.email || 'Admin',
    };

    try {
      // Atomic conditional update: only transition receipts that are still `pending`
      let { data, error } = await resolveAdminClient()
        .from('online_donations')
        .update(updates)
        .eq('id', id)
        .eq('status', 'pending')
        .select();

      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await resolveDirectClient()
          .from('online_donations')
          .update(updates)
          .eq('id', id)
          .eq('status', 'pending')
          .select();
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return res.status(503).json({
          code: 'DONATION_UPDATE_FAILED',
          detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
        });
      }

      if (data && data[0]) {
        return res.json(data[0]);
      }

      const { data: existing, error: lookupError } = await resolveAdminClient()
        .from('online_donations')
        .select('id, status')
        .eq('id', id)
        .maybeSingle();

      if (lookupError) {
        return res.status(503).json({
          code: 'DONATION_UPDATE_FAILED',
          detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
        });
      }

      if (existing) {
        return res.status(409).json({
          code: 'DONATION_STATUS_ALREADY_FINALIZED',
          detail: 'វិក្កយបត្រនេះត្រូវបានផ្ទៀងផ្ទាត់រួចហើយ',
        });
      }

      return res.status(404).json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' });
    } catch {
      return res.status(503).json({
        code: 'DONATION_UPDATE_FAILED',
        detail: 'មិនអាចធ្វើបច្ចុប្បន្នភាពស្ថានភាពបរិច្ចាគបានទេ',
      });
    }
  });

  // DELETE donation record (Admin, or owner while still pending via atomic conditional delete)
  router.delete('/:id', authGuard, async (req, res) => {
    const { id } = req.params;
    const isAdmin = isVerifiedAdminSession(req.user as any);
    const userId = req.user?.id;

    try {
      if (isAdmin) {
        let { data, error } = await resolveAdminClient()
          .from('online_donations')
          .delete()
          .eq('id', id)
          .select('id');
        if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
          const retry = await resolveDirectClient()
            .from('online_donations')
            .delete()
            .eq('id', id)
            .select('id');
          data = retry.data;
          error = retry.error;
        }
        if (error) {
          return res.status(503).json({
            code: 'DONATION_DELETE_FAILED',
            detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
          });
        }
        if (!data || data.length === 0) {
          return res.status(404).json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' });
        }
        return res.json({ success: true });
      }

      if (!userId) {
        return res.status(403).json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' });
      }

      let { data, error } = await resolveAdminClient()
        .from('online_donations')
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
        .eq('status', 'pending')
        .select('id');
      if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
        const retry = await resolveDirectClient()
          .from('online_donations')
          .delete()
          .eq('id', id)
          .eq('user_id', userId)
          .eq('status', 'pending')
          .select('id');
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        return res.status(503).json({
          code: 'DONATION_DELETE_FAILED',
          detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
        });
      }

      if (!data || data.length === 0) {
        return res.status(403).json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' });
      }

      return res.json({ success: true });
    } catch {
      return res.status(503).json({
        code: 'DONATION_DELETE_FAILED',
        detail: 'មិនអាចលុបវិក្កយបត្រនេះបានទេ',
      });
    }
  });

  return router;
}

export default createDonationsRouter();
