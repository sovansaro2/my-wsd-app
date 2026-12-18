-- ============================================================================
-- WSD APP v1.2.0 — Phase 04.4.7
-- Migration: Restrict direct `public.seil_periods` column access for `anon`
--            and `authenticated` roles (exclude `previous_balance`).
--
-- Purpose:
--   Prevent direct PostgREST / Supabase client queries using the publishable
--   key (`anon` / `authenticated`) from reading `seil_periods.previous_balance`
--   (or `SELECT *`), while preserving public period metadata (`id`, `name`,
--   `date_range_text`, `created_at`) and full `service_role` access for the
--   Cloudflare Worker / Express backend.
--
-- Preconditions:
--   - Apply to DEV (`nsneeisugsqdymbadkeh`) first and verify.
--   - Do NOT apply to Production (`vstwhhuqgeimssqxfmij`) until AFTER live
--     traffic has cut over from old static Worker #39 (`d5e87081-...`) to
--     v1.2.0 Worker, because legacy static clients query PostgREST directly.
-- ============================================================================

BEGIN;

-- 1. Remove all table-level privileges from PUBLIC, anon, and authenticated
--    (eliminates broad table-level SELECT/INSERT/UPDATE/DELETE/TRUNCATE/etc.).
REVOKE ALL PRIVILEGES ON TABLE public.seil_periods FROM PUBLIC, anon, authenticated;

-- 2. Grant strictly column-level SELECT on public period metadata only.
--    `previous_balance` and `updated_at` are intentionally NOT granted.
GRANT SELECT (id, name, date_range_text, created_at)
  ON TABLE public.seil_periods
  TO anon, authenticated;

-- 3. Ensure server-side Worker / Express backend (`service_role`) retains full access.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.seil_periods
  TO service_role;

COMMIT;
