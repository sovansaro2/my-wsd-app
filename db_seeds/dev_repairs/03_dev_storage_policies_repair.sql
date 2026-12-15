-- ============================================================================
-- WSD APP — Phase 03.2.4B.3B.4 (Aligned Zero-Policy Storage Design)
-- SCRIPT 03: TRANSACTIONAL DEV STORAGE RLS POLICIES REPAIR (NO DIRECT BUCKET DDL)
-- Target Project: nsneeisugsqdymbadkeh ONLY (DO NOT RUN ON PRODUCTION)
-- Target Engine: PostgreSQL 17.12 (170012), session role `postgres`
--
-- APPLIED LIVE DEV STATUS (CONFIRMED BY OWNER — DO NOT RE-RUN UNLESS NEEDED):
--   - Dry Run & COMMIT: PASS on DEV project `nsneeisugsqdymbadkeh`
--   - Final Storage Bucket Configuration (managed via Supabase Dashboard / API):
--       1. `avatars`             : public = TRUE, 5 MiB (5242880), image/jpeg, image/png, image/webp
--       2. `post_images`         : public = TRUE, 5 MiB (5242880), image/jpeg, image/png, image/webp
--       3. `payment_qr`          : public = TRUE, 2 MiB (2097152), image/jpeg, image/png, image/webp
--       4. `structure_portraits` : public = TRUE, 2 MiB (2097152), image/jpeg, image/png, image/webp, application/json
--   - Final `storage.objects` RLS State:
--       - RLS enabled (`relrowsecurity = TRUE`)
--       - Active `storage.objects` policies: ZERO (0 policies)
--
-- Security Architecture (Zero-Policy Default-DENY on `storage.objects`):
--   - Public object retrieval (`/storage/v1/object/public/<bucket>/<path>`) is
--     served by Supabase Storage using `storage.buckets.public = TRUE` without
--     requiring `FOR SELECT` RLS policies on `storage.objects`.
--   - Removing ALL six legacy policies (including the three unsafe `FOR ALL`
--     inequality `bucket_id <> ...` policies whose OR-composition defeated
--     write protection) and keeping ZERO policies on `storage.objects` ensures:
--       1. Direct client bucket listing (`POST /storage/v1/object/list/<bucket>`)
--          returns `[]` (0 accessible objects) under RLS default-DENY.
--       2. Direct client `INSERT`/`UPDATE`/`DELETE` operations are default-DENY.
--       3. All authorized uploads, manifest reads, and deletions execute solely
--          through backend `service_role`.
--
-- Pre-conditions (if ever re-applied on a fresh DEV reset):
--   1. Run Script 01 (`01_dev_readonly_evidence_followup.sql`) FIRST and archive
--      Snapshot #10 (`storage.buckets` and `storage.objects` policies).
--   2. Configure the 4 Storage buckets above via Supabase Dashboard
--      (`Storage -> Buckets`) or Supabase Storage Management API.
--      (This script does NOT execute direct SQL INSERT/UPDATE on `storage.buckets`.)
--   3. Manually confirm your Supabase Dashboard URL displays DEV project ref:
--        https://supabase.com/dashboard/project/nsneeisugsqdymbadkeh
--      and intentionally replace 'CHANGE_ME_TO_nsneeisugsqdymbadkeh' in Section 0.
--   - Does NOT delete any existing Storage objects.
--   - Does NOT modify `storage.buckets` rows or payment/KHQR logic.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. FAIL-CLOSED DEV SAFETY CHECKS (DEFENSE-IN-DEPTH)
--    NOTE: PostgreSQL SQL Editor cannot natively guarantee Supabase project
--    identity verification. These safety checks reduce accidental execution on
--    Production, but operator confirmation of the Dashboard URL remains mandatory.
-- ----------------------------------------------------------------------------
SELECT pg_catalog.set_config(
  'wsd.target_project_ref',
  'CHANGE_ME_TO_nsneeisugsqdymbadkeh',
  TRUE
);

DO $$
DECLARE
  v_expected_dev_ref   CONSTANT text := 'nsneeisugsqdymbadkeh';
  v_blocked_prod_ref   CONSTANT text := 'vstwhhuqgeimssqxfmij';
  v_operator_ref       text;
  v_setting_hit        record;
  v_foreign_host       text;
BEGIN
  -- Safety Check 1: Require explicit operator confirmation matching DEV project ref
  v_operator_ref := pg_catalog.current_setting('wsd.target_project_ref', TRUE);
  IF v_operator_ref IS DISTINCT FROM v_expected_dev_ref THEN
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK 1]: wsd.target_project_ref is "%" (expected "%"). '
      'Confirm Supabase Dashboard URL is DEV project % and update Section 0 before running.',
      COALESCE(v_operator_ref, '<unset>'), v_expected_dev_ref, v_expected_dev_ref;
  END IF;

  IF CURRENT_USER IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK]: Refusing to run Storage repair script as client role "%".', CURRENT_USER;
  END IF;

  -- Safety Check 2A: Scan pg_settings for blocked Production ref or mismatched Supabase host
  FOR v_setting_hit IN
    SELECT name, setting
    FROM pg_catalog.pg_settings
    WHERE setting IS NOT NULL
      AND (
        setting ILIKE '%' || v_blocked_prod_ref || '%'
        OR (
          name ~ '^(app\.|pgrst\.|supabase\.|cluster_name)'
          AND setting ~ 'https://[a-z0-9]{20}\.supabase\.co'
          AND setting NOT ILIKE '%' || v_expected_dev_ref || '%'
        )
      )
  LOOP
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK 2A]: Non-DEV or Production project reference detected in pg_settings ("%"). Rolling back.',
      v_setting_hit.name;
  END LOOP;

  -- Safety Check 2B: Scan stored Supabase Storage URLs for Production or foreign project ref
  IF pg_catalog.to_regclass('public.profiles') IS NOT NULL THEN
    SELECT (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1]
    INTO v_foreign_host
    FROM public.profiles
    WHERE avatar_url ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> v_expected_dev_ref
    LIMIT 1;

    IF v_foreign_host IS NOT NULL THEN
      RAISE EXCEPTION
        'ABORTED [DEV SAFETY CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" detected in public.profiles. Rolling back.',
        v_foreign_host;
    END IF;
  END IF;

  IF pg_catalog.to_regclass('public.monastery_structure_portraits') IS NOT NULL THEN
    SELECT (pg_catalog.regexp_match(photo_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1]
    INTO v_foreign_host
    FROM public.monastery_structure_portraits
    WHERE photo_url ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND (pg_catalog.regexp_match(photo_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> v_expected_dev_ref
    LIMIT 1;

    IF v_foreign_host IS NOT NULL THEN
      RAISE EXCEPTION
        'ABORTED [DEV SAFETY CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" detected in public.monastery_structure_portraits. Rolling back.',
        v_foreign_host;
    END IF;
  END IF;

  IF pg_catalog.to_regclass('public.online_donations') IS NOT NULL THEN
    SELECT (pg_catalog.regexp_match(slip_image, 'https://([a-z0-9]{20})\.supabase\.co'))[1]
    INTO v_foreign_host
    FROM public.online_donations
    WHERE slip_image ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND (pg_catalog.regexp_match(slip_image, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> v_expected_dev_ref
    LIMIT 1;

    IF v_foreign_host IS NOT NULL THEN
      RAISE EXCEPTION
        'ABORTED [DEV SAFETY CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" detected in public.online_donations.slip_image. Rolling back.',
        v_foreign_host;
    END IF;
  END IF;

  -- Safety Check 3: Confirm storage schema tables exist
  IF pg_catalog.to_regclass('storage.buckets') IS NULL OR pg_catalog.to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'ABORTED [DEV SAFETY CHECK 3]: storage.buckets or storage.objects not found. Rolling back.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. READ-ONLY PRE-FLIGHT BUCKET CHECK (NO DIRECT SQL BUCKET MUTATIONS)
--    Verifies that all 4 public buckets exist with size & MIME limits configured
--    via Supabase Dashboard (`Storage -> Buckets`) or Storage Management API:
--      - avatars             : public, 5 MiB (5242880), JPEG/PNG/WebP
--      - post_images         : public, 5 MiB (5242880), JPEG/PNG/WebP
--      - payment_qr          : public, 2 MiB (2097152), JPEG/PNG/WebP
--      - structure_portraits : public, 2 MiB (2097152), JPEG/PNG/WebP/JSON
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing_buckets  text[];
  v_unbounded        text[];
  v_non_public       text[];
BEGIN
  SELECT pg_catalog.array_agg(expected_b ORDER BY expected_b)
  INTO v_missing_buckets
  FROM pg_catalog.unnest(ARRAY[
    'avatars',
    'payment_qr',
    'post_images',
    'structure_portraits'
  ]) AS expected_b
  WHERE NOT EXISTS (
    SELECT 1 FROM storage.buckets b WHERE b.id = expected_b
  );

  IF v_missing_buckets IS NOT NULL THEN
    RAISE EXCEPTION
      'ABORTED [PRE-FLIGHT BUCKET CHECK]: Missing bucket(s): %. '
      'Create missing buckets via Supabase Dashboard (Storage -> Buckets) or Storage API before running Script 03.',
      v_missing_buckets;
  END IF;

  SELECT pg_catalog.array_agg(b.id ORDER BY b.id)
  INTO v_unbounded
  FROM storage.buckets b
  WHERE b.id IN ('avatars', 'payment_qr', 'post_images', 'structure_portraits')
    AND (b.file_size_limit IS NULL OR b.allowed_mime_types IS NULL);

  IF v_unbounded IS NOT NULL THEN
    RAISE EXCEPTION
      'ABORTED [PRE-FLIGHT BUCKET CHECK]: Bucket(s) missing file_size_limit or allowed_mime_types: %. '
      'Configure limits via Supabase Dashboard (Storage -> Buckets) or Storage API before running Script 03.',
      v_unbounded;
  END IF;

  SELECT pg_catalog.array_agg(b.id ORDER BY b.id)
  INTO v_non_public
  FROM storage.buckets b
  WHERE b.id IN ('avatars', 'payment_qr', 'post_images', 'structure_portraits')
    AND b.public IS DISTINCT FROM TRUE;

  IF v_non_public IS NOT NULL THEN
    RAISE EXCEPTION
      'ABORTED [PRE-FLIGHT BUCKET CHECK]: Expected public bucket(s) are not public: %. Rolling back.',
      v_non_public;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. REMOVE ALL POLICIES ON `storage.objects` (ZERO-POLICY DEFAULT-DENY DESIGN)
--    Drops all legacy policies (including unsafe inequality `bucket_id <> ...`
--    `FOR ALL` policies and unnecessary client `SELECT` listing policies).
--    Creates ZERO new policies on `storage.objects`.
--    - Direct public asset URLs still work via `storage.buckets.public = TRUE`.
--    - Direct client bucket listing & direct writes are strictly default-DENY.
--    - Backend `service_role` bypasses RLS for authorized server-side Storage ops.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_catalog.pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
  LOOP
    EXECUTE pg_catalog.format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. PRE-COMMIT STORAGE SECURITY ASSERTIONS (AUTO-ROLLBACK ON FAILURE)
--    Confirms `storage.objects` RLS is enabled and ZERO policies remain.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_rls_enabled   boolean;
  v_policy_count  integer;
BEGIN
  -- Assert 3.1: `storage.objects` MUST have RLS enabled
  SELECT c.relrowsecurity
  INTO v_rls_enabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage'
    AND c.relname = 'objects';

  IF v_rls_enabled IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ASSERTION FAILED [STORAGE 3.1]: RLS is not enabled on storage.objects.';
  END IF;

  -- Assert 3.2: ZERO policies remain on `storage.objects` (zero-policy design)
  SELECT COUNT(*)
  INTO v_policy_count
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects';

  IF v_policy_count <> 0 THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [STORAGE 3.2]: Expected 0 policies on storage.objects (zero-policy design), found %.',
      v_policy_count;
  END IF;
END $$;

COMMIT;
