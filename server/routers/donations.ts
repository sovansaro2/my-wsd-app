import { Router } from 'express';
import { z } from 'zod';
import { supabaseAdmin, getDirectAdminClient } from '../database';
import { requireAuth, requireAdmin } from '../auth/dependencies';
import { MockDB } from '../mockDb';
import { appendCachedNotification } from './notifications';

const router = Router();

const FUND_KEYS = ['electricity', 'food', 'construction', 'supplies'] as const;
const CURRENCIES = ['KHR', 'USD'] as const;
const BANK_APPS = ['acleda', 'aba', 'bakong', 'wing', 'other'] as const;
const STATUSES = ['pending', 'approved', 'rejected'] as const;

const DEFAULT_CONFIG = {
  id: 'default',
  bakong_account_id: '016759264@aclb',
  merchant_name: 'WAT SNAY DUOC',
  merchant_city: 'Takeo',
  phone_number: '016759264',
  acleda_account: '016759264',
  raw_static_khqr: '',
  raw_static_khqr_khr: '',
  raw_static_khqr_usd: '',
};

const khqrConfigSchema = z.object({
  bakong_account_id: z.string().trim().min(3).max(64),
  merchant_name: z.string().trim().min(2).max(60),
  merchant_city: z.string().trim().min(2).max(40),
  phone_number: z.string().trim().max(30).optional().default('016759264'),
  acleda_account: z.string().trim().min(3).max(40).default('016759264'),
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

const unpackRawKhqrFields = (cfg: any): { raw: string; khr: string; usd: string } => {
  let raw = typeof cfg?.raw_static_khqr === 'string' ? cfg.raw_static_khqr : '';
  let khr = typeof cfg?.raw_static_khqr_khr === 'string' ? cfg.raw_static_khqr_khr : '';
  let usd = typeof cfg?.raw_static_khqr_usd === 'string' ? cfg.raw_static_khqr_usd : '';

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (!khr && typeof parsed.khr === 'string') khr = parsed.khr;
        if (!usd && typeof parsed.usd === 'string') usd = parsed.usd;
        raw = typeof parsed.raw === 'string' ? parsed.raw : '';
      }
    } catch {
      // Leave raw untouched if not JSON
    }
  }
  return { raw, khr, usd };
};

const normalizeConfig = (cfg: any) => {
  if (!cfg) return DEFAULT_CONFIG;
  const isLegacyPlaceholder = cfg.bakong_account_id === 'watsnayduoc@aclb' && !cfg.acleda_account;
  if (isLegacyPlaceholder) return DEFAULT_CONFIG;
  const unpacked = unpackRawKhqrFields(cfg);
  return {
    ...DEFAULT_CONFIG,
    ...cfg,
    acleda_account: cfg.acleda_account || DEFAULT_CONFIG.acleda_account,
    bakong_account_id: cfg.bakong_account_id || DEFAULT_CONFIG.bakong_account_id,
    raw_static_khqr: unpacked.raw,
    raw_static_khqr_khr: unpacked.khr,
    raw_static_khqr_usd: unpacked.usd,
  };
};

// GET public monastery KHQR configuration
router.get('/config', async (_req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('donation_khqr_config')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      return res.json(normalizeConfig(data));
    }

    const stored = MockDB.get('donation_khqr_config');
    if (Array.isArray(stored) && stored.length > 0) {
      return res.json(normalizeConfig(stored[0]));
    }
    return res.json(DEFAULT_CONFIG);
  } catch {
    const stored = MockDB.get('donation_khqr_config');
    if (Array.isArray(stored) && stored.length > 0) {
      return res.json(normalizeConfig(stored[0]));
    }
    return res.json(DEFAULT_CONFIG);
  }
});

// PUT update monastery KHQR configuration (Admin only)
router.put('/config', requireAuth, requireAdmin, async (req, res) => {
  const parsed = khqrConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ detail: parsed.error.issues[0]?.message || 'ទិន្នន័យមិនត្រឹមត្រូវ' });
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

  const normalizedPayload = normalizeConfig({
    ...dbPayload,
    raw_static_khqr_khr: parsed.data.raw_static_khqr_khr || '',
    raw_static_khqr_usd: parsed.data.raw_static_khqr_usd || '',
  });

  try {
    let { data, error } = await supabaseAdmin
      .from('donation_khqr_config')
      .upsert([dbPayload], { onConflict: 'id' })
      .select()
      .maybeSingle();

    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      const retry = await getDirectAdminClient()
        .from('donation_khqr_config')
        .upsert([dbPayload], { onConflict: 'id' })
        .select()
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    // Mirror into MockDB so fallback stays consistent
    const existing = MockDB.get('donation_khqr_config');
    if (Array.isArray(existing) && existing.length > 0) {
      MockDB.update('donation_khqr_config', existing[0].id, normalizedPayload);
    } else {
      MockDB.insert('donation_khqr_config', normalizedPayload);
    }

    if (!error && data) {
      return res.json(normalizeConfig(data));
    }
    return res.json(normalizedPayload);
  } catch {
    const existing = MockDB.get('donation_khqr_config');
    if (Array.isArray(existing) && existing.length > 0) {
      MockDB.update('donation_khqr_config', existing[0].id, normalizedPayload);
    } else {
      MockDB.insert('donation_khqr_config', normalizedPayload);
    }
    return res.json(normalizedPayload);
  }
});

// GET donations list (Admin sees all; regular users see only their own receipts)
router.get('/', requireAuth, async (req, res) => {
  const isAdmin = req.user?.role === 'admin';
  const userId = req.user?.id;
  const scope = req.query.scope === 'mine' ? 'mine' : isAdmin ? 'all' : 'mine';

  try {
    let query = supabaseAdmin
      .from('online_donations')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (scope === 'mine' || !isAdmin) {
      query = query.eq('user_id', userId);
    }

    const { data, error } = await query;

    if (!error && Array.isArray(data)) {
      return res.json(data);
    }

    const fallback: any[] = MockDB.get('online_donations') || [];
    const filtered =
      scope === 'mine' || !isAdmin
        ? fallback.filter((item) => item.user_id === userId)
        : fallback;
    filtered.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    return res.json(filtered);
  } catch {
    const fallback: any[] = MockDB.get('online_donations') || [];
    const filtered =
      scope === 'mine' || !isAdmin
        ? fallback.filter((item) => item.user_id === userId)
        : fallback;
    filtered.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    return res.json(filtered);
  }
});

// POST submit a new KHQR donation receipt (Authenticated user)
router.post('/', requireAuth, async (req, res) => {
  const parsed = createDonationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ detail: parsed.error.issues[0]?.message || 'ទិន្នន័យបរិច្ចាគមិនត្រឹមត្រូវ' });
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

  let savedRecord: any = null;

  try {
    let { data, error } = await supabaseAdmin
      .from('online_donations')
      .insert([record])
      .select();

    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      const retry = await getDirectAdminClient()
        .from('online_donations')
        .insert([record])
        .select();
      data = retry.data;
      error = retry.error;
    }

    if (!error && data && data[0]) {
      savedRecord = data[0];
    } else {
      const created = MockDB.insert('online_donations', record);
      savedRecord = created[0] || record;
    }
  } catch {
    const created = MockDB.insert('online_donations', record);
    savedRecord = created[0] || record;
  }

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
    appendCachedNotification(notif);
    await supabaseAdmin.from('app_notifications').insert([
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
});

// PUT approve or reject a donation (Admin only)
router.put('/:id/status', requireAuth, requireAdmin, async (req, res) => {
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
    let { data, error } = await supabaseAdmin
      .from('online_donations')
      .update(updates)
      .eq('id', id)
      .select();

    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      const retry = await getDirectAdminClient()
        .from('online_donations')
        .update(updates)
        .eq('id', id)
        .select();
      data = retry.data;
      error = retry.error;
    }

    if (!error && data && data[0]) {
      return res.json(data[0]);
    }

    const updated = MockDB.update('online_donations', id, updates);
    if (updated[0]) {
      return res.json(updated[0]);
    }
    return res.status(404).json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' });
  } catch {
    const updated = MockDB.update('online_donations', id, updates);
    if (updated[0]) {
      return res.json(updated[0]);
    }
    return res.status(404).json({ detail: 'រកមិនឃើញទិន្នន័យបរិច្ចាគនេះទេ' });
  }
});

// DELETE donation record (Admin, or owner while still pending)
router.delete('/:id', requireAuth, async (req, res) => {
  const { id } = req.params;
  const isAdmin = req.user?.role === 'admin';
  const userId = req.user?.id;

  try {
    if (!isAdmin) {
      const { data: existing } = await supabaseAdmin
        .from('online_donations')
        .select('id, user_id, status')
        .eq('id', id)
        .maybeSingle();

      if (existing && (existing.user_id !== userId || existing.status !== 'pending')) {
        return res.status(403).json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' });
      }
    }

    let { error } = await supabaseAdmin.from('online_donations').delete().eq('id', id);
    if (error && (error.code === '42501' || error.message?.includes('row-level security'))) {
      const retry = await getDirectAdminClient().from('online_donations').delete().eq('id', id);
      error = retry.error;
    }

    const localList: any[] = MockDB.get('online_donations') || [];
    const localTarget = localList.find((item) => item.id === id);
    if (localTarget) {
      if (!isAdmin && (localTarget.user_id !== userId || localTarget.status !== 'pending')) {
        return res.status(403).json({ detail: 'អ្នកមិនមានសិទ្ធិលុបវិក្កយបត្រនេះទេ' });
      }
      MockDB.delete('online_donations', id);
    }

    return res.json({ success: true });
  } catch {
    MockDB.delete('online_donations', id);
    return res.json({ success: true });
  }
});

export default router;
