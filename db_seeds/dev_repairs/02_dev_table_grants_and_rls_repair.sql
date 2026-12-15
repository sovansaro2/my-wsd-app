-- ============================================================================
-- WSD APP — Phase 03.2.4B.3B.3 (Final PostgreSQL 17.12 DEV Compatibility)
-- SCRIPT 02: REFINED LEAST-PRIVILEGE DEV TABLE GRANTS & TRIGGER REPAIR
-- Target Project: nsneeisugsqdymbadkeh ONLY (DO NOT RUN ON PRODUCTION)
-- Target Engine: PostgreSQL 17.12 (170012), session role `postgres`
--
-- Pre-conditions (MANDATORY):
--   1. Run Script 01 (`01_dev_readonly_evidence_followup.sql`) FIRST and archive
--      all pre-repair snapshots (especially Snapshots 4A, 4B, 6, 7, 9, and 10).
--   2. Manually confirm your Supabase Dashboard URL displays DEV project ref:
--        https://supabase.com/dashboard/project/nsneeisugsqdymbadkeh
--   3. In Section 0 below, intentionally replace the placeholder value
--      'CHANGE_ME_TO_nsneeisugsqdymbadkeh' with 'nsneeisugsqdymbadkeh' ONLY
--      after confirming you are in the DEV SQL Editor.
--
-- Security guarantees enforced inside a single atomic transaction:
--   - Fail-closed 3-layer DEV safety checks (operator confirmation GUC,
--     Production/foreign URL denylist, and expected WSD schema check).
--     NOTE: These are defense-in-depth safety checks — PostgreSQL SQL Editor
--     cannot natively guarantee Supabase project identity verification on its
--     own, so operator confirmation of the Dashboard URL remains mandatory.
--   - Resets ALL existing `service_role` privileges FIRST (including PG 17
--     `MAINTAIN`, plus `TRUNCATE`, `TRIGGER`, `REFERENCES`) on all 12 tables
--     and `public_profiles` view before granting exact minimal CRUD.
--   - Revokes ALL table AND explicit column-level privileges (including the
--     7 `anon` and 15 `authenticated` column SELECT grants on `profiles`)
--     from `PUBLIC`, `anon`, and `authenticated` across all 12 tables and
--     `public_profiles` view.
--   - Preserves `public.public_profiles` view definition untouched while
--     revoking ALL privileges from `PUBLIC`, `anon`, `authenticated`, and
--     `service_role` (0 application dependencies).
--   - Preserves `public.posts` table and RLS untouched while assigning ZERO
--     grants (obsolete `author_name`/`author_id` sync removed from Express
--     and Worker; 0 application dependencies).
--   - Grants exact verified Express/Worker CRUD only (no `GRANT ALL`, no
--     `DELETE` on `profiles` or `donation_khqr_config`, no `UPDATE` on
--     `app_notifications`, no grants on unused `posts` or `public_profiles`).
--   - Hardens `public.handle_new_user()` with `SET search_path = ''`, standard
--     SQL `COALESCE(...)`, and schema-qualified `public.profiles`, revoking
--     client `EXECUTE` while preserving trigger `on_auth_user_created`.
--   - Retains ALL 41 existing reviewed `public` RLS policies untouched (no
--     duplicate `monastery_events` policies).
--   - Executes comprehensive pre-COMMIT assertions covering all 8 PostgreSQL 17
--     table privileges (including `MAINTAIN`), effective column privileges
--     (`has_column_privilege`), direct ACL inspection (`aclexplode` for `PUBLIC`
--     and client column ACLs), exact trigger function OID + `AFTER INSERT FOR
--     EACH ROW` + normal execution state (`'O'`), and RLS status. Any failure
--     raises an exception and triggers automatic ROLLBACK.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. FAIL-CLOSED DEV SAFETY CHECKS (DEFENSE-IN-DEPTH)
--    IMPORTANT: `current_database()` is always `postgres` on every Supabase
--    project, and PostgreSQL SQL Editor does not guarantee native project-ref
--    introspection. These 3 safety checks reduce accidental cross-environment
--    execution risk, but do NOT replace verifying the Supabase Dashboard URL:
--      (a) Mandatory explicit operator confirmation GUC (ships with safe placeholder)
--      (b) Production ref (`vstwhhuqgeimssqxfmij`) & foreign host denylist
--          across `pg_settings` and stored Supabase Storage URLs
--      (c) Non-client session role + exact 12-table WSD schema presence check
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
  v_missing_tables     text[];
BEGIN
  -- Safety Check 1: Require explicit operator confirmation matching DEV project ref
  v_operator_ref := pg_catalog.current_setting('wsd.target_project_ref', TRUE);
  IF v_operator_ref IS DISTINCT FROM v_expected_dev_ref THEN
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK 1]: wsd.target_project_ref is "%" (expected "%"). '
      'Confirm Supabase Dashboard URL is DEV project % and update Section 0 before running.',
      COALESCE(v_operator_ref, '<unset>'), v_expected_dev_ref, v_expected_dev_ref;
  END IF;

  -- Must not run as low-privilege client role
  IF CURRENT_USER IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK]: Refusing to run repair script as client role "%".', CURRENT_USER;
  END IF;

  -- Safety Check 2A: Scan pg_settings for blocked Production project ref or mismatched Supabase host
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

  -- Safety Check 2B: Scan stored Supabase Storage URLs in application tables for Production or foreign project ref
  IF pg_catalog.to_regclass('public.profiles') IS NOT NULL THEN
    SELECT (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1]
    INTO v_foreign_host
    FROM public.profiles
    WHERE avatar_url ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> v_expected_dev_ref
    LIMIT 1;

    IF v_foreign_host IS NOT NULL THEN
      RAISE EXCEPTION
        'ABORTED [DEV SAFETY CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" detected in public.profiles.avatar_url. Rolling back.',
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
        'ABORTED [DEV SAFETY CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" detected in public.monastery_structure_portraits.photo_url. Rolling back.',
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

  -- Safety Check 3: Verify all 12 expected WSD application tables exist in schema `public`
  SELECT pg_catalog.array_agg(expected_tbl ORDER BY expected_tbl)
  INTO v_missing_tables
  FROM pg_catalog.unnest(ARRAY[
    'app_notifications',
    'donation_khqr_config',
    'financial_records',
    'monastery_events',
    'monastery_structure_portraits',
    'name_list_categories',
    'name_list_records',
    'online_donations',
    'posts',
    'profiles',
    'push_subscriptions',
    'seil_periods'
  ]) AS expected_tbl
  WHERE pg_catalog.to_regclass(pg_catalog.format('public.%I', expected_tbl)) IS NULL;

  IF v_missing_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'ABORTED [DEV SAFETY CHECK 3]: Expected WSD public tables missing: %. Rolling back.',
      v_missing_tables;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Schema `public`: USAGE only for `service_role`; revoke CREATE from all
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO service_role;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Guarantee RLS remains ENABLED on all 12 application tables (never disabled)
--    Existing 41 audited RLS policies (including `monastery_events`) are retained.
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seil_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.name_list_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.name_list_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monastery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monastery_structure_portraits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.donation_khqr_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.online_donations ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 3. Revoke ALL table & column-level privileges from client roles
--    (`PUBLIC`, `anon`, `authenticated`) across all 12 tables.
--    - Removes PG 17 `MAINTAIN`, plus `TRUNCATE`, `TRIGGER`, `REFERENCES`,
--      and direct table access.
--    - Revokes existing explicit column-level SELECT grants on `public.profiles`
--      (7 columns for `anon`, 15 columns for `authenticated`).
--    (In PostgreSQL, REVOKE ALL PRIVILEGES ON TABLE revokes both table-level
--     and column-level privileges on that table for the specified grantees.)
-- ----------------------------------------------------------------------------
REVOKE ALL PRIVILEGES ON TABLE
  public.profiles,
  public.posts,
  public.app_notifications,
  public.seil_periods,
  public.financial_records,
  public.name_list_categories,
  public.name_list_records,
  public.push_subscriptions,
  public.monastery_events,
  public.monastery_structure_portraits,
  public.donation_khqr_config,
  public.online_donations
FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Reset ALL existing `service_role` privileges on all 12 tables FIRST
--    before re-granting ONLY the exact verified CRUD matrix below.
--    Removes any pre-existing `MAINTAIN`, `TRUNCATE`, `TRIGGER`, `REFERENCES`,
--    or unverified table/column privileges cleanly.
-- ----------------------------------------------------------------------------
REVOKE ALL PRIVILEGES ON TABLE
  public.profiles,
  public.posts,
  public.app_notifications,
  public.seil_periods,
  public.financial_records,
  public.name_list_categories,
  public.name_list_records,
  public.push_subscriptions,
  public.monastery_events,
  public.monastery_structure_portraits,
  public.donation_khqr_config,
  public.online_donations
FROM service_role;

-- Preserve `public.public_profiles` view definition untouched, but revoke ALL
-- privileges from `PUBLIC`, `anon`, `authenticated`, and `service_role`
-- (0 application dependencies; view uses `security_invoker = false`).
DO $$
BEGIN
  IF pg_catalog.to_regclass('public.public_profiles') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.public_profiles FROM PUBLIC, anon, authenticated, service_role';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Grant ONLY the exact verified CRUD matrix to `service_role`
--    Every grant below is verified directly against Express (`server/`) and
--    Cloudflare Worker (`worker/`) `.from(...)` queries (ZERO assumptions).
--    NOTE: `public.posts` and `public.public_profiles` have ZERO application
--    dependencies (obsolete `posts` author sync removed from Express/Worker)
--    and therefore receive ZERO grants.
-- ----------------------------------------------------------------------------

-- 5A. Full CRUD (SELECT, INSERT, UPDATE, DELETE) — 8 verified tables:
--   seil_periods, financial_records, name_list_categories, name_list_records,
--   monastery_events, monastery_structure_portraits, online_donations, push_subscriptions
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.seil_periods,
  public.financial_records,
  public.name_list_categories,
  public.name_list_records,
  public.monastery_events,
  public.monastery_structure_portraits,
  public.online_donations,
  public.push_subscriptions
TO service_role;

-- 5B. SELECT, INSERT, UPDATE ONLY (NO DELETE) — 2 verified tables:
--   profiles: Express/Worker perform SELECT, upsert(INSERT+UPDATE), UPDATE; ZERO DELETE calls
--     (Clean Slate Reset in server/excelImportEngine.ts explicitly preserves profiles & events).
--   donation_khqr_config: Express/Worker perform SELECT and admin upsert(INSERT+UPDATE); ZERO DELETE calls.
GRANT SELECT, INSERT, UPDATE ON TABLE
  public.profiles,
  public.donation_khqr_config
TO service_role;

-- 5C. SELECT, INSERT, DELETE ONLY (NO UPDATE) — 1 verified table:
--   app_notifications: Express/Worker perform SELECT, INSERT, and DELETE; ZERO UPDATE calls.
GRANT SELECT, INSERT, DELETE ON TABLE
  public.app_notifications
TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Harden `public.handle_new_user()` trigger function
--    - Enforces `SECURITY DEFINER` with `SET search_path = ''` (empty search_path)
--    - Uses standard SQL `COALESCE(...)` and schema-qualified `public.profiles`
--    - Preserves exact profile creation behavior and safe `'user'` default role
--    - Revokes unnecessary `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`
--    - Preserves existing `on_auth_user_created` trigger on `auth.users` untouched
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, latin_name, email, role)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'latin_name',
    NEW.email,
    'user'
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
    latin_name = COALESCE(EXCLUDED.latin_name, public.profiles.latin_name),
    email = COALESCE(EXCLUDED.email, public.profiles.email);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 7. PRE-COMMIT TRANSACTION-LEVEL SECURITY & PERMISSION ASSERTIONS (PG 17.12)
--    Checks:
--      - Effective table/view privileges via `pg_catalog.has_table_privilege`
--        across ALL 8 PostgreSQL 17 privileges (including `MAINTAIN`)
--      - Effective column-level privileges via `pg_catalog.has_column_privilege`
--        across every non-dropped column in `pg_catalog.pg_attribute`
--      - Direct ACL inspection via `pg_catalog.aclexplode` on schema (`nspacl`),
--        tables/views (`relacl`), columns (`attacl`, confirming `profiles` 7/15
--        column grants are cleared), and function (`proacl`)
--      - Exact trigger check on `auth.users`: `on_auth_user_created` invokes
--        `public.handle_new_user()` OID, fires `AFTER INSERT FOR EACH ROW`, and
--        has normal execution state (`tgenabled = 'O'`)
--      - RLS enabled on all 12 tables and zero permissive client-write policies
--        on `monastery_events`
--    ANY assertion failure raises an exception and AUTOMATICALLY ROLLS BACK
--    the entire transaction before COMMIT.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_app_tables CONSTANT text[] := ARRAY[
    'app_notifications',
    'donation_khqr_config',
    'financial_records',
    'monastery_events',
    'monastery_structure_portraits',
    'name_list_categories',
    'name_list_records',
    'online_donations',
    'posts',
    'profiles',
    'push_subscriptions',
    'seil_periods'
  ];
  v_all_privs  CONSTANT text[] := ARRAY[
    'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'
  ];
  v_col_privs  CONSTANT text[] := ARRAY[
    'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
  ];
  v_client_roles CONSTANT text[] := ARRAY['public', 'anon', 'authenticated'];

  v_tbl              text;
  v_role             text;
  v_priv             text;
  v_expected         boolean;
  v_actual           boolean;
  v_rls_disabled     text[];
  v_rel              record;
  v_col              record;
  v_acl_violation    record;
  v_func_rec         record;
  v_trigger_rec      record;
  v_unsafe_ev_pol    integer;
BEGIN
  -- Assert 7.1: Schema `public` USAGE for service_role; ZERO CREATE for client/service roles
  --             + direct PUBLIC ACL inspection on `pg_namespace.nspacl`
  IF NOT pg_catalog.has_schema_privilege('service_role', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'ASSERTION FAILED [7.1]: service_role lacks USAGE on schema public.';
  END IF;

  FOREACH v_role IN ARRAY ARRAY['public', 'anon', 'authenticated', 'service_role'] LOOP
    IF pg_catalog.has_schema_privilege(v_role, 'public', 'CREATE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED [7.1]: role "%" still has CREATE on schema public.', v_role;
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace n
    CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) AS acl
    WHERE n.nspname = 'public'
      AND n.nspacl IS NOT NULL
      AND acl.grantee = 0::oid
      AND acl.privilege_type = 'CREATE'
  ) THEN
    RAISE EXCEPTION 'ASSERTION FAILED [7.1]: PUBLIC (grantee=0) still holds CREATE in public schema ACL.';
  END IF;

  -- Assert 7.2: All 12 application tables MUST have RLS enabled
  SELECT pg_catalog.array_agg(c.relname ORDER BY c.relname)
  INTO v_rls_disabled
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = ANY(v_app_tables)
    AND c.relrowsecurity IS DISTINCT FROM TRUE;

  IF v_rls_disabled IS NOT NULL THEN
    RAISE EXCEPTION 'ASSERTION FAILED [7.2]: RLS is NOT enabled on tables: %.', v_rls_disabled;
  END IF;

  -- Assert 7.3: ZERO effective table/view privileges (`has_table_privilege`) for
  --             `PUBLIC`, `anon`, `authenticated` across all 12 tables + `public_profiles`
  --             (including PostgreSQL 17 `MAINTAIN`) + direct PUBLIC ACL inspection (`relacl`)
  FOR v_rel IN
    SELECT c.oid, c.relname, c.relacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND (c.relname = ANY(v_app_tables) OR c.relname = 'public_profiles')
      AND c.relkind IN ('r', 'p', 'v')
  LOOP
    -- Direct PUBLIC ACL check on relation (`grantee = 0`)
    IF v_rel.relacl IS NOT NULL THEN
      SELECT acl.privilege_type
      INTO v_acl_violation
      FROM pg_catalog.aclexplode(v_rel.relacl) AS acl
      WHERE acl.grantee = 0::oid
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION
          'ASSERTION FAILED [7.3]: PUBLIC (grantee=0) still has % in relacl on public.%.',
          v_acl_violation.privilege_type, v_rel.relname;
      END IF;
    END IF;

    -- Effective table/view privilege checks (direct + inherited, all 8 PG 17 privileges)
    FOREACH v_role IN ARRAY v_client_roles LOOP
      FOREACH v_priv IN ARRAY v_all_privs LOOP
        IF pg_catalog.has_table_privilege(v_role, v_rel.oid, v_priv) THEN
          RAISE EXCEPTION
            'ASSERTION FAILED [7.3]: Client role "%" still has effective % privilege on public.% (direct or inherited).',
            v_role, v_priv, v_rel.relname;
        END IF;
      END LOOP;
    END LOOP;

    -- Unused relations (`public_profiles` view and `posts` table) must have ZERO privileges for `service_role`
    IF v_rel.relname IN ('public_profiles', 'posts') THEN
      FOREACH v_priv IN ARRAY v_all_privs LOOP
        IF pg_catalog.has_table_privilege('service_role', v_rel.oid, v_priv) THEN
          RAISE EXCEPTION
            'ASSERTION FAILED [7.3]: service_role still has effective % privilege on unused relation public.%.',
            v_priv, v_rel.relname;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Assert 7.4: Effective column-level privilege checks via `pg_catalog.has_column_privilege`
  --             AND direct column ACL inspection via `pg_catalog.aclexplode(a.attacl)`
  --             across EVERY non-dropped column of all 12 tables + `public_profiles`.
  --             Confirms legacy `profiles` column SELECT grants (7 anon, 15 authenticated)
  --             are completely revoked and `service_role` matches exact allowed matrix.
  FOR v_col IN
    SELECT c.oid AS reloid, c.relname, a.attnum, a.attname, a.attacl
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    WHERE n.nspname = 'public'
      AND (c.relname = ANY(v_app_tables) OR c.relname = 'public_profiles')
      AND c.relkind IN ('r', 'p', 'v')
      AND a.attnum > 0
      AND NOT a.attisdropped
  LOOP
    -- Direct column ACL check (`attacl`): ZERO entries for PUBLIC (0), `anon`, or `authenticated`
    IF v_col.attacl IS NOT NULL THEN
      SELECT acl.privilege_type
      INTO v_acl_violation
      FROM pg_catalog.aclexplode(v_col.attacl) AS acl
      WHERE acl.grantee = 0::oid
         OR acl.grantee = pg_catalog.to_regrole('anon')::oid
         OR acl.grantee = pg_catalog.to_regrole('authenticated')::oid
      LIMIT 1;

      IF FOUND THEN
        RAISE EXCEPTION
          'ASSERTION FAILED [7.4]: Client role or PUBLIC still has % in attacl on public.%.%.',
          v_acl_violation.privilege_type, v_col.relname, v_col.attname;
      END IF;
    END IF;

    -- Client roles MUST have ZERO effective column privileges on every column
    FOREACH v_role IN ARRAY v_client_roles LOOP
      FOREACH v_priv IN ARRAY v_col_privs LOOP
        IF pg_catalog.has_column_privilege(v_role, v_col.reloid, v_col.attnum, v_priv) THEN
          RAISE EXCEPTION
            'ASSERTION FAILED [7.4]: Client role "%" still has effective column % privilege on public.%.%.',
            v_role, v_priv, v_col.relname, v_col.attname;
        END IF;
      END LOOP;
    END LOOP;

    -- `service_role` effective column privileges MUST match exact allowed matrix
    FOREACH v_priv IN ARRAY v_col_privs LOOP
      v_expected := CASE
        WHEN v_priv = 'REFERENCES' THEN FALSE
        WHEN v_col.relname IN ('public_profiles', 'posts') THEN FALSE
        WHEN v_col.relname IN (
          'seil_periods',
          'financial_records',
          'name_list_categories',
          'name_list_records',
          'monastery_events',
          'monastery_structure_portraits',
          'online_donations',
          'push_subscriptions',
          'profiles',
          'donation_khqr_config'
        ) THEN v_priv IN ('SELECT', 'INSERT', 'UPDATE')
        WHEN v_col.relname = 'app_notifications' THEN
          v_priv IN ('SELECT', 'INSERT')
        ELSE FALSE
      END;

      v_actual := pg_catalog.has_column_privilege('service_role', v_col.reloid, v_col.attnum, v_priv);
      IF v_actual IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION
          'ASSERTION FAILED [7.4]: service_role effective column % mismatch on public.%.% (expected %, got %).',
          v_priv, v_col.relname, v_col.attname, v_expected, v_actual;
      END IF;
    END LOOP;
  END LOOP;

  -- Assert 7.5: Exact effective `service_role` table CRUD matrix across all 12 tables x 8 PG 17 privileges
  FOREACH v_tbl IN ARRAY v_app_tables LOOP
    FOREACH v_priv IN ARRAY v_all_privs LOOP
      v_expected := CASE
        WHEN v_priv IN ('TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN') THEN FALSE
        WHEN v_tbl IN (
          'seil_periods',
          'financial_records',
          'name_list_categories',
          'name_list_records',
          'monastery_events',
          'monastery_structure_portraits',
          'online_donations',
          'push_subscriptions'
        ) THEN v_priv IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        WHEN v_tbl IN ('profiles', 'donation_khqr_config') THEN
          v_priv IN ('SELECT', 'INSERT', 'UPDATE')
        WHEN v_tbl = 'app_notifications' THEN
          v_priv IN ('SELECT', 'INSERT', 'DELETE')
        WHEN v_tbl = 'posts' THEN FALSE
        ELSE FALSE
      END;

      v_actual := pg_catalog.has_table_privilege(
        'service_role',
        pg_catalog.format('public.%I', v_tbl),
        v_priv
      );

      IF v_actual IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION
          'ASSERTION FAILED [7.5]: service_role effective privilege mismatch on public.% for % (expected %, got %).',
          v_tbl, v_priv, v_expected, v_actual;
      END IF;
    END LOOP;
  END LOOP;

  -- Assert 7.6: `public.handle_new_user()` is SECURITY DEFINER, search_path='',
  --             non-executable by clients (`has_function_privilege`), AND has no PUBLIC
  --             grant in `pg_proc.proacl` (including rejecting default NULL proacl, which
  --             implicitly grants EXECUTE to PUBLIC in PostgreSQL)
  SELECT p.oid, p.prosecdef, p.proconfig, p.proacl
  INTO v_func_rec
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'handle_new_user'
    AND p.pronargs = 0;

  IF v_func_rec.oid IS NULL THEN
    RAISE EXCEPTION 'ASSERTION FAILED [7.6]: Function public.handle_new_user() not found.';
  END IF;

  IF v_func_rec.prosecdef IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ASSERTION FAILED [7.6]: public.handle_new_user() is not SECURITY DEFINER.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.unnest(COALESCE(v_func_rec.proconfig, ARRAY[]::text[])) AS cfg
    WHERE cfg IN ('search_path=', 'search_path=""')
  ) THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.6]: public.handle_new_user() does not have empty search_path (proconfig=%).',
      v_func_rec.proconfig;
  END IF;

  IF v_func_rec.proacl IS NULL THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.6]: public.handle_new_user() has NULL proacl (PostgreSQL default grants EXECUTE to PUBLIC).';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.aclexplode(v_func_rec.proacl) AS acl
    WHERE acl.grantee = 0::oid
  ) THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.6]: PUBLIC (grantee=0) still holds privilege in proacl on public.handle_new_user().';
  END IF;

  FOREACH v_role IN ARRAY v_client_roles LOOP
    IF pg_catalog.has_function_privilege(v_role, v_func_rec.oid, 'EXECUTE') THEN
      RAISE EXCEPTION
        'ASSERTION FAILED [7.6]: Client role "%" still has EXECUTE privilege on public.handle_new_user().',
        v_role;
    END IF;
  END LOOP;

  -- Assert 7.7: Trigger `on_auth_user_created` on `auth.users` invokes the exact
  --             `public.handle_new_user()` OID, fires AFTER INSERT FOR EACH ROW,
  --             and runs in normal origin execution state (`tgenabled = 'O'`).
  --             PostgreSQL `pg_trigger.tgtype` bitmask:
  --               1=ROW, 2=BEFORE, 4=INSERT, 8=DELETE, 16=UPDATE, 32=TRUNCATE, 64=INSTEAD OF
  SELECT t.tgfoid, t.tgenabled, t.tgtype
  INTO v_trigger_rec
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'auth'
    AND c.relname = 'users'
    AND t.tgname = 'on_auth_user_created'
    AND NOT t.tgisinternal;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.7]: Trigger on_auth_user_created on auth.users not found.';
  END IF;

  IF v_trigger_rec.tgfoid IS DISTINCT FROM v_func_rec.oid THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.7]: Trigger on_auth_user_created invokes function OID % instead of public.handle_new_user() OID %.',
      v_trigger_rec.tgfoid, v_func_rec.oid;
  END IF;

  IF v_trigger_rec.tgenabled IS DISTINCT FROM 'O' THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.7]: Trigger on_auth_user_created is not in normal execution state (expected ''O'', got "%").',
      v_trigger_rec.tgenabled;
  END IF;

  IF (v_trigger_rec.tgtype & 1) = 0
     OR (v_trigger_rec.tgtype & 66) <> 0
     OR (v_trigger_rec.tgtype & 4) = 0
     OR (v_trigger_rec.tgtype & 56) <> 0 THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.7]: Trigger on_auth_user_created is not AFTER INSERT FOR EACH ROW (tgtype=%).',
      v_trigger_rec.tgtype;
  END IF;

  -- Assert 7.8: Verify ZERO permissive client-write RLS policy exists on `monastery_events`
  --             (read-only verification; retains existing audited policies without duplicates).
  --             Handles PostgreSQL pg_policies NULL semantics per command (INSERT has qual=NULL,
  --             DELETE has with_check=NULL, UPDATE/ALL may omit with_check).
  SELECT COUNT(*)
  INTO v_unsafe_ev_pol
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND tablename = 'monastery_events'
    AND permissive = 'PERMISSIVE'
    AND roles && ARRAY['public', 'anon', 'authenticated']::name[]
    AND (
      (
        cmd = 'INSERT'
        AND COALESCE(pg_catalog.lower(pg_catalog.btrim(with_check)), '') NOT IN ('false', '(false)')
      )
      OR (
        cmd = 'DELETE'
        AND COALESCE(pg_catalog.lower(pg_catalog.btrim(qual)), '') NOT IN ('false', '(false)')
      )
      OR (
        cmd IN ('UPDATE', 'ALL')
        AND (
          COALESCE(pg_catalog.lower(pg_catalog.btrim(qual)), '') NOT IN ('false', '(false)')
          OR (
            with_check IS NOT NULL
            AND pg_catalog.lower(pg_catalog.btrim(with_check)) NOT IN ('false', '(false)')
          )
        )
      )
    );

  IF v_unsafe_ev_pol > 0 THEN
    RAISE EXCEPTION
      'ASSERTION FAILED [7.8]: Found % permissive client-write policy(ies) on public.monastery_events.',
      v_unsafe_ev_pol;
  END IF;
END $$;

COMMIT;

-- Reload PostgREST schema cache so new `service_role` privileges take effect immediately
NOTIFY pgrst, 'reload schema';
