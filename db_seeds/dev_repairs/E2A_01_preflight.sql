-- ============================================================================
-- WSD APP — Phase 03.2.4E.2A.1 (Database Security Migration Preparation)
-- SCRIPT 01: COMPLETE READ-ONLY PREFLIGHT SCHEMA, OBJECT & PRIVILEGE CHECK
-- Target Project: nsneeisugsqdymbadkeh ONLY (DEV — DO NOT RUN ON PRODUCTION)
-- Target Engine: PostgreSQL 17.x, Supabase DEV SQL Editor
--
-- IMPORTANT IDENTITY NOTICE:
--   PostgreSQL inside Supabase SQL Editor cannot cryptographically verify the
--   Supabase project ref on its own (`current_database()` is always `postgres`).
--   The operator MUST visually verify the Supabase Dashboard URL displays:
--     https://supabase.com/dashboard/project/nsneeisugsqdymbadkeh
--   The pg_settings / storage host scans below are defense-in-depth heuristics
--   only and do NOT replace manual Dashboard URL verification.
--
-- Purpose:
--   100% READ-ONLY preflight inspection BEFORE running E2A_02_security_migration.sql.
--   Executes ZERO DDL, ZERO DML, and ZERO mutations.
-- ============================================================================

-- 1. Environment & Session Context Snapshot (Read-Only)
SELECT
  pg_catalog.version()                                      AS pg_version,
  pg_catalog.current_database()                             AS current_db,
  CURRENT_USER                                              AS current_role,
  SESSION_USER                                              AS session_role,
  pg_catalog.now()                                          AS checked_at_utc;

-- 2. Heuristic Defense-in-Depth DEV Settings & Stored Host Scan (Expected: 0 rows)
SELECT
  'pg_settings'                                             AS source,
  name                                                      AS location,
  setting                                                   AS value_excerpt
FROM pg_catalog.pg_settings
WHERE setting IS NOT NULL
  AND (
    setting ILIKE '%vstwhhuqgeimssqxfmij%'
    OR (
      name ~ '^(app\.|pgrst\.|supabase\.|cluster_name)'
      AND setting ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND setting NOT ILIKE '%nsneeisugsqdymbadkeh%'
    )
  )
UNION ALL
SELECT
  'public.profiles.avatar_url'                              AS source,
  id::TEXT                                                  AS location,
  (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] AS value_excerpt
FROM public.profiles
WHERE avatar_url ~ 'https://[a-z0-9]{20}\.supabase\.co'
  AND (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> 'nsneeisugsqdymbadkeh';

-- 3. Exact Before-Migration Row Counts & RLS Baseline for All 12 Existing WSD Tables
--    Uses exact COUNT(*) (not approximate pg_stat_user_tables.n_live_tup) so
--    before/after data preservation can be verified accurately in E2A_03_verify.sql.
WITH exact_counts AS (
  SELECT 'app_notifications'             AS table_name, pg_catalog.count(*)::BIGINT AS exact_rows FROM public.app_notifications
  UNION ALL SELECT 'donation_khqr_config',          pg_catalog.count(*)::BIGINT FROM public.donation_khqr_config
  UNION ALL SELECT 'financial_records',             pg_catalog.count(*)::BIGINT FROM public.financial_records
  UNION ALL SELECT 'monastery_events',              pg_catalog.count(*)::BIGINT FROM public.monastery_events
  UNION ALL SELECT 'monastery_structure_portraits', pg_catalog.count(*)::BIGINT FROM public.monastery_structure_portraits
  UNION ALL SELECT 'name_list_categories',          pg_catalog.count(*)::BIGINT FROM public.name_list_categories
  UNION ALL SELECT 'name_list_records',             pg_catalog.count(*)::BIGINT FROM public.name_list_records
  UNION ALL SELECT 'online_donations',              pg_catalog.count(*)::BIGINT FROM public.online_donations
  UNION ALL SELECT 'posts',                         pg_catalog.count(*)::BIGINT FROM public.posts
  UNION ALL SELECT 'profiles',                      pg_catalog.count(*)::BIGINT FROM public.profiles
  UNION ALL SELECT 'push_subscriptions',            pg_catalog.count(*)::BIGINT FROM public.push_subscriptions
  UNION ALL SELECT 'seil_periods',                  pg_catalog.count(*)::BIGINT FROM public.seil_periods
)
SELECT
  ec.table_name,
  (c.oid IS NOT NULL)                                       AS table_exists,
  COALESCE(c.relrowsecurity, FALSE)                         AS rls_enabled,
  COALESCE(c.relforcerowsecurity, FALSE)                    AS rls_forced,
  ec.exact_rows
FROM exact_counts ec
LEFT JOIN pg_catalog.pg_class c
  ON c.relname = ec.table_name
  AND c.relnamespace = 'public'::regnamespace
  AND c.relkind = 'r'
ORDER BY ec.table_name;

-- 4. Check for Unexpected Existing Relations Matching Target Security Table Names
--    (Any relkind: table, view, materialized view, sequence, foreign table)
--    Expected BEFORE migration: 0 rows.
SELECT
  n.nspname                                                 AS schema_name,
  c.relname                                                 AS object_name,
  c.relkind                                                 AS object_kind,
  pg_catalog.pg_get_userbyid(c.relowner)                    AS owner_role,
  c.relrowsecurity                                          AS rls_enabled
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs',
    'security_audit_logs_id_seq'
  )
ORDER BY c.relname;

-- 5. Check for Unexpected or Incompatible Existing Function Signatures in `public`
--    (Inspects ALL overloads matching any Phase E.2A function name)
--    Expected BEFORE migration: 0 rows.
SELECT
  n.nspname                                                 AS schema_name,
  p.proname                                                 AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid)      AS identity_args,
  pg_catalog.pg_get_userbyid(p.proowner)                    AS owner_role,
  p.prosecdef                                               AS security_definer,
  p.proconfig                                               AS config_settings
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'wsd_consume_rate_limit',
    'wsd_begin_pin_attempt',
    'wsd_complete_pin_success',
    'wsd_set_user_pin',
    'wsd_revoke_user_session',
    'wsd_prune_expired_revoked_sessions',
    'wsd_set_session_cutoff',
    'wsd_check_session_security',
    'wsd_write_security_audit_log',
    'wsd_prevent_security_audit_log_mutation'
  )
ORDER BY p.proname, identity_args;

-- 6. Verify `public.profiles` and All Public Views Contain NO PIN / Pepper / Password Columns
--    Expected: 0 rows.
SELECT
  table_schema,
  table_name,
  column_name,
  data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    column_name ILIKE '%pin%'
    OR column_name ILIKE '%pepper%'
    OR column_name ILIKE '%password%'
  )
ORDER BY table_name, column_name;

-- 7. Read-Only Aggregate Counts of Legacy `user_metadata.balance_pin_hash` & `@wsd.local` Accounts
--    (Aggregate counts ONLY — never outputs hashes, emails, or PII)
SELECT
  pg_catalog.count(*)                                                                     AS total_auth_users,
  pg_catalog.count(*) FILTER (
    WHERE COALESCE(raw_user_meta_data ->> 'balance_pin_hash', '') <> ''
  )                                                                                       AS users_with_legacy_metadata_pin,
  pg_catalog.count(*) FILTER (
    WHERE LOWER(COALESCE(email, '')) LIKE '%@wsd.local'
  )                                                                                       AS legacy_synthetic_email_users
FROM auth.users;

-- 8. Existing `public` Schema Default Privileges Inspection
--    (Verify no unsafe default table/sequence/function grants to PUBLIC/anon/authenticated)
SELECT
  pg_catalog.pg_get_userbyid(d.defaclrole)                  AS grantor,
  n.nspname                                                 AS schema_name,
  d.defaclobjtype                                           AS object_type,
  d.defaclacl                                               AS default_acl
FROM pg_catalog.pg_default_acl d
LEFT JOIN pg_catalog.pg_namespace n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'public' OR d.defaclnamespace = 0
ORDER BY grantor, object_type;

-- 9. Check `pgcrypto` / `gen_random_uuid()` Availability (Built-in on PostgreSQL 13+)
SELECT
  'pg_catalog.gen_random_uuid'::TEXT                        AS uuid_generator,
  (pg_catalog.to_regprocedure('pg_catalog.gen_random_uuid()') IS NOT NULL) AS is_available;
