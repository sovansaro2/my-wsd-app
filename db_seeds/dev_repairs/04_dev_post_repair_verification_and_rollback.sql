-- ============================================================================
-- WSD APP — Phase 03.2.4B.3B.4 (Aligned Zero-Policy Storage Verification)
-- SCRIPT 04: POST-REPAIR SECURITY VERIFICATION & SAFE ROLLBACK GUIDE (DEV ONLY)
-- Target Project: nsneeisugsqdymbadkeh
-- Target Engine: PostgreSQL 17.12 (170012)
-- ============================================================================

-- ============================================================================
-- PART A: READ-ONLY POST-REPAIR SECURITY VERIFICATION QUERIES
-- Run immediately after Scripts 02 and 03 to confirm PASS/FAIL status.
-- ============================================================================

-- Check 1: All 12 public tables MUST have rls_enabled = true (EXPECT: 0 rows)
SELECT
  c.relname AS table_without_rls
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relrowsecurity = FALSE;

-- Check 2: Client roles (`PUBLIC`, `anon`, `authenticated`) MUST have 0 effective
--          privileges (direct OR inherited) across all 12 tables + `public_profiles`
--          including PostgreSQL 17 `MAINTAIN` (EXPECT: 0 rows)
WITH target_relations AS (
  SELECT c.oid, c.relname AS relation_name
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v')
),
roles(role_name) AS (
  VALUES ('public'), ('anon'), ('authenticated')
),
privs(privilege_type) AS (
  VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER'), ('REFERENCES'), ('MAINTAIN')
)
SELECT
  r.relation_name,
  ro.role_name,
  p.privilege_type AS unexpected_effective_privilege
FROM target_relations r
CROSS JOIN roles ro
CROSS JOIN privs p
WHERE pg_catalog.has_table_privilege(ro.role_name, r.oid, p.privilege_type)
ORDER BY r.relation_name, ro.role_name, p.privilege_type;

-- Check 3A: ZERO effective column-level privileges (`has_column_privilege`) for
--           `PUBLIC`, `anon`, `authenticated` on every column in schema `public`
--           (Confirms legacy `profiles` 7 anon / 15 authenticated column SELECT
--            grants are revoked and `name_list_records` has 0 column leaks)
--           (EXPECT: 0 rows)
SELECT
  c.relname AS relation_name,
  a.attname AS column_name,
  ro.role_name,
  pr.priv_name AS unexpected_effective_column_privilege
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated')) AS ro(role_name)
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS pr(priv_name)
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v')
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND pg_catalog.has_column_privilege(ro.role_name, c.oid, a.attnum, pr.priv_name)
ORDER BY c.relname, a.attnum, ro.role_name, pr.priv_name;

-- Check 3B: Direct `PUBLIC` (`grantee = 0`) & client column ACL audit via `aclexplode`
--           (EXPECT: 0 rows — confirms no PUBLIC grants on relations, columns,
--            schema CREATE, or `handle_new_user()` including NULL default ACL,
--            and no explicit client `attacl` entries on `profiles` or other tables)
SELECT 'SCHEMA_CREATE' AS object_type, n.nspname AS object_name, acl.privilege_type
FROM pg_catalog.pg_namespace n
CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) AS acl
WHERE n.nspname = 'public' AND n.nspacl IS NOT NULL AND acl.grantee = 0::oid AND acl.privilege_type = 'CREATE'
UNION ALL
SELECT 'RELATION_PUBLIC', c.relname, acl.privilege_type
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) AS acl
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') AND c.relacl IS NOT NULL AND acl.grantee = 0::oid
UNION ALL
SELECT 'COLUMN_CLIENT_ACL', c.relname || '.' || a.attname, acl.privilege_type
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS acl
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') AND a.attnum > 0 AND NOT a.attisdropped
  AND a.attacl IS NOT NULL
  AND (
    acl.grantee = 0::oid
    OR acl.grantee = pg_catalog.to_regrole('anon')::oid
    OR acl.grantee = pg_catalog.to_regrole('authenticated')::oid
  )
UNION ALL
SELECT 'FUNCTION_PUBLIC', p.proname, CASE WHEN p.proacl IS NULL THEN 'EXECUTE (DEFAULT NULL ACL)' ELSE acl.privilege_type END
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS acl ON acl.grantee = 0::oid
WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'
  AND (p.proacl IS NULL OR acl.grantee = 0::oid)
ORDER BY object_type, object_name, privilege_type;

-- Check 4: `service_role` MUST have 0 dangerous privileges (TRUNCATE, TRIGGER,
--          REFERENCES, PG 17 MAINTAIN) and 0 privileges on unused `public_profiles`
--          and `posts` (EXPECT: 0 rows)
WITH target_relations AS (
  SELECT c.oid, c.relname AS relation_name
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v')
),
privs(privilege_type) AS (
  VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('TRIGGER'), ('REFERENCES'), ('MAINTAIN')
)
SELECT
  r.relation_name,
  p.privilege_type AS forbidden_service_role_privilege
FROM target_relations r
CROSS JOIN privs p
WHERE pg_catalog.has_table_privilege('service_role', r.oid, p.privilege_type)
  AND (
    p.privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN')
    OR r.relation_name IN ('public_profiles', 'posts')
    OR (r.relation_name IN ('profiles', 'donation_khqr_config') AND p.privilege_type = 'DELETE')
    OR (r.relation_name = 'app_notifications' AND p.privilege_type = 'UPDATE')
  )
ORDER BY r.relation_name, p.privilege_type;

-- Check 5: Verify exact effective `service_role` CRUD matrix across all 13 relations (8 PG 17 privs)
--          EXPECTED:
--            app_notifications             : S=t I=t U=f D=t (Tr=f Tg=f Rf=f Mt=f)
--            donation_khqr_config          : S=t I=t U=t D=f (Tr=f Tg=f Rf=f Mt=f)
--            financial_records             : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            monastery_events              : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            monastery_structure_portraits : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            name_list_categories          : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            name_list_records             : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            online_donations              : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            posts (UNUSED TABLE)          : S=f I=f U=f D=f (Tr=f Tg=f Rf=f Mt=f)
--            profiles                      : S=t I=t U=t D=f (Tr=f Tg=f Rf=f Mt=f)
--            public_profiles (UNUSED VIEW) : S=f I=f U=f D=f (Tr=f Tg=f Rf=f Mt=f)
--            push_subscriptions            : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
--            seil_periods                  : S=t I=t U=t D=t (Tr=f Tg=f Rf=f Mt=f)
SELECT
  c.relname AS relation_name,
  CASE c.relkind WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END AS relation_type,
  pg_catalog.has_table_privilege('service_role', c.oid, 'SELECT') AS s,
  pg_catalog.has_table_privilege('service_role', c.oid, 'INSERT') AS i,
  pg_catalog.has_table_privilege('service_role', c.oid, 'UPDATE') AS u,
  pg_catalog.has_table_privilege('service_role', c.oid, 'DELETE') AS d,
  pg_catalog.has_table_privilege('service_role', c.oid, 'TRUNCATE') AS tr,
  pg_catalog.has_table_privilege('service_role', c.oid, 'TRIGGER') AS tg,
  pg_catalog.has_table_privilege('service_role', c.oid, 'REFERENCES') AS rf,
  pg_catalog.has_table_privilege('service_role', c.oid, 'MAINTAIN') AS mt
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v')
ORDER BY c.relname;

-- Check 6: Verify `public.handle_new_user()` is hardened (SECURITY DEFINER, search_path='',
--          non-executable by clients) AND trigger `on_auth_user_created` matches exact
--          function OID, AFTER INSERT FOR EACH ROW (`tgtype & 127 = 5`), and normal state `'O'`
SELECT
  p.oid AS handle_new_user_oid,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
  t.tgname AS trigger_name,
  (t.tgfoid = p.oid) AS trigger_matches_func_oid,
  (t.tgenabled = 'O') AS trigger_normal_state,
  ((t.tgtype & 1) <> 0 AND (t.tgtype & 66) = 0 AND (t.tgtype & 4) <> 0 AND (t.tgtype & 56) = 0) AS trigger_is_after_insert_row
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace pn ON pn.oid = p.pronamespace
LEFT JOIN pg_catalog.pg_trigger t
  ON t.tgname = 'on_auth_user_created'
  AND NOT t.tgisinternal
  AND t.tgrelid = pg_catalog.to_regclass('auth.users')
WHERE pn.nspname = 'public'
  AND p.proname = 'handle_new_user'
  AND p.pronargs = 0;

-- Check 7: Verify `monastery_events` RLS policies remain intact without duplicates
SELECT
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename = 'monastery_events'
ORDER BY cmd, policyname;

-- Check 8: Verify Storage buckets configuration (expect 4 public buckets with exact limits:
--          avatars: 5 MiB JPEG/PNG/WebP; post_images: 5 MiB JPEG/PNG/WebP;
--          payment_qr: 2 MiB JPEG/PNG/WebP; structure_portraits: 2 MiB JPEG/PNG/WebP/JSON)
SELECT
  id,
  public,
  file_size_limit,
  allowed_mime_types
FROM storage.buckets
ORDER BY id;

-- Check 9: Verify `storage.objects` RLS is ENABLED (EXPECT: 1 row with rls_enabled = TRUE)
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'storage'
  AND c.relname = 'objects';

-- Check 10: Verify ZERO policies remain on `storage.objects` (Owner-applied zero-policy design)
--           EXPECT: 0 rows.
--           - Public asset URLs (`/storage/v1/object/public/<bucket>/<path>`) work via
--             `storage.buckets.public = TRUE`.
--           - Direct client listing (`POST /storage/v1/object/list/<bucket>`) returns `[]`
--             and direct client writes are strictly default-DENY under RLS.
--           - Backend `service_role` bypasses RLS for authorized server-side uploads/ops.
SELECT
  policyname,
  roles,
  cmd,
  qual AS using_expr,
  with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
ORDER BY cmd, policyname;


-- ============================================================================
-- PART B: SAFE ROLLBACK PLAYBOOK (COMMENTED — DO NOT RUN BY DEFAULT)
-- ============================================================================
-- CRITICAL SECURITY RULE:
--   NEVER roll back by re-granting MAINTAIN/TRUNCATE/TRIGGER/REFERENCES to
--   client roles (`PUBLIC`, `anon`, `authenticated`) or recreating `bucket_id <> ...`
--   `FOR ALL` Storage policies. Both are confirmed security vulnerabilities.
--
-- Prerequisites for any rollback:
--   1. Manually confirm Supabase Dashboard URL is DEV project `nsneeisugsqdymbadkeh`.
--   2. Have your archived Script 01 pre-repair snapshots ready (especially #9 & #10).
--
-- ----------------------------------------------------------------------------
-- ROLLBACK 1: Revoke Script 02 `service_role` CRUD grants (returns to denied
--             state for `service_role` without re-exposing client roles)
-- ----------------------------------------------------------------------------
-- BEGIN;
-- SELECT pg_catalog.set_config('wsd.target_project_ref', 'nsneeisugsqdymbadkeh', TRUE);
-- DO $$ BEGIN
--   IF pg_catalog.current_setting('wsd.target_project_ref', TRUE) IS DISTINCT FROM 'nsneeisugsqdymbadkeh' THEN
--     RAISE EXCEPTION 'Rollback aborted: target project ref mismatch.';
--   END IF;
-- END $$;
--
-- REVOKE ALL PRIVILEGES ON TABLE
--   public.profiles, public.posts, public.app_notifications,
--   public.seil_periods, public.financial_records, public.name_list_categories,
--   public.name_list_records, public.push_subscriptions, public.monastery_events,
--   public.monastery_structure_portraits, public.donation_khqr_config,
--   public.online_donations
-- FROM service_role;
-- COMMIT;
-- NOTIFY pgrst, 'reload schema';
--
-- ----------------------------------------------------------------------------
-- ROLLBACK 2: Restore previous `public.handle_new_user()` definition verbatim
--             from Script 01 Snapshot #9 (trigger `on_auth_user_created` stays intact)
-- ----------------------------------------------------------------------------
-- BEGIN;
-- -- Paste the EXACT `function_definition` saved from Script 01 Snapshot #9 here:
-- -- CREATE OR REPLACE FUNCTION public.handle_new_user() ... ;
-- -- Keep client EXECUTE revoked:
-- REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
-- COMMIT;
--
-- ----------------------------------------------------------------------------
-- ROLLBACK 3: Roll back Script 03 `storage.objects` zero-policy state (SAFE ONLY)
--             Only run if an explicit client-side Storage listing requirement is
--             approved later. Direct public asset URLs do NOT require SELECT policies.
-- ----------------------------------------------------------------------------
-- BEGIN;
-- -- Re-create ONLY explicitly audited positive-equality (`bucket_id = '...'`)
-- -- `FOR SELECT` policies from Script 01 Snapshot #10 if ever required.
-- -- NEVER recreate `bucket_id <> ...` or `FOR ALL` client policies.
-- COMMIT;
--
-- ----------------------------------------------------------------------------
-- ROLLBACK 4: Revert bucket configuration (USE SUPPORTED DASHBOARD / STORAGE API)
-- ----------------------------------------------------------------------------
-- -- Do NOT mutate `storage.buckets` directly via SQL.
-- -- Use Supabase Dashboard (`Storage -> Buckets`) or Supabase Storage API:
-- --   1. Only delete `post_images` if 0 objects exist inside it:
-- --        SELECT COUNT(*) FROM storage.objects WHERE bucket_id = 'post_images';
-- --   2. Restore `structure_portraits` size/MIME settings via Dashboard if needed.
-- --   3. Leave `avatars` and `payment_qr` untouched.
