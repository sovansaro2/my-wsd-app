-- Create donation_khqr_config & online_donations tables for ACLEDA Dynamic KHQR donations
-- SAFETY WARNING: Reference migration ONLY. Do NOT run blindly on Production.
CREATE TABLE IF NOT EXISTS public.donation_khqr_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  bakong_account_id TEXT NOT NULL DEFAULT '016759264@aclb',
  merchant_name TEXT NOT NULL DEFAULT 'WAT SNAY DUOC',
  merchant_city TEXT NOT NULL DEFAULT 'Takeo',
  phone_number TEXT NOT NULL DEFAULT '016759264',
  acleda_account TEXT NOT NULL DEFAULT '016759264',
  raw_static_khqr TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL DEFAULT ''
);

INSERT INTO public.donation_khqr_config (
  id, bakong_account_id, merchant_name, merchant_city, phone_number, acleda_account, raw_static_khqr
)
VALUES (
  'default', '016759264@aclb', 'WAT SNAY DUOC', 'Takeo', '016759264', '016759264', ''
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.donation_khqr_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read on donation_khqr_config" ON public.donation_khqr_config;
CREATE POLICY "Allow public read on donation_khqr_config"
  ON public.donation_khqr_config
  FOR SELECT
  USING (TRUE);

DROP POLICY IF EXISTS "Block direct inserts on donation_khqr_config" ON public.donation_khqr_config;
CREATE POLICY "Block direct inserts on donation_khqr_config"
  ON public.donation_khqr_config
  FOR INSERT TO anon, authenticated
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Block direct updates on donation_khqr_config" ON public.donation_khqr_config;
CREATE POLICY "Block direct updates on donation_khqr_config"
  ON public.donation_khqr_config
  FOR UPDATE TO anon, authenticated
  USING (FALSE);

DROP POLICY IF EXISTS "Block direct deletes on donation_khqr_config" ON public.donation_khqr_config;
CREATE POLICY "Block direct deletes on donation_khqr_config"
  ON public.donation_khqr_config
  FOR DELETE TO anon, authenticated
  USING (FALSE);

-- Online Donations & Verification Receipts Table
CREATE TABLE IF NOT EXISTS public.online_donations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL DEFAULT '',
  donor_name TEXT NOT NULL,
  fund_key TEXT NOT NULL CHECK (fund_key IN ('electricity', 'food', 'construction', 'supplies')),
  fund_label TEXT NOT NULL,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL CHECK (currency IN ('KHR', 'USD')),
  bank_app TEXT NOT NULL DEFAULT 'acleda',
  note TEXT NOT NULL DEFAULT '',
  slip_image TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  verified_at TIMESTAMPTZ,
  verified_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_online_donations_user_created
  ON public.online_donations (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_online_donations_status_created
  ON public.online_donations (status, created_at DESC);

ALTER TABLE public.online_donations ENABLE ROW LEVEL SECURITY;

-- Accessed exclusively via authenticated backend proxy (service_role)
DROP POLICY IF EXISTS "No direct public access to online_donations" ON public.online_donations;
CREATE POLICY "No direct public access to online_donations"
  ON public.online_donations
  FOR ALL TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

REVOKE ALL PRIVILEGES ON TABLE public.donation_khqr_config, public.online_donations FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.donation_khqr_config, public.online_donations FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.donation_khqr_config TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.online_donations TO service_role;

-- Refresh Supabase PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
