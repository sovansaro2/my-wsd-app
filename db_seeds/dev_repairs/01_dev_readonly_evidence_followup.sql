-- ============================================================================
-- WSD APP — Phase 03.2.4B.3B.2
-- SCRIPT 01: PRE-REPAIR SNAPSHOT & READ-ONLY AUDIT QUERIES (DEV ONLY)
-- Target Project: nsneeisugsqdymbadkeh (DO NOT RUN ON PRODUCTION)
--
-- Purpose:
--   Capture exact pre-repair snapshots BEFORE running Script 02 or Script 03.
--   Archive ALL query outputs (CSV/JSON) so you have an exact baseline and
--   verbatim rollback reference for:
--     1. Target environment non-secret identity metadata & URL hosts
--     2. RLS status across all 12 `public` tables
--     3. Direct table & view grants (`information_schema.role_table_grants`)
--     4. Column-level privileges (`information_schema.column_privileges`)
--     5. Role membership / inheritance (`pg_auth_members`)
--     6. Effective `has_table_privilege` matrix (direct + inherited)
--     7. `public.public_profiles` view definition, `security_invoker`, columns & grants
--     8. `public.posts` schema columns (verifies `author_id`/`author_name` vs `user_id`)
--     9. Exact `public.handle_new_user()` definition & `on_auth_user_created` trigger
--    10. Exact `storage.buckets` & `storage.objects` policies snapshot
--
-- Safety: 100% READ-ONLY SELECT queries. Modifies ZERO data, grants, or policies.
--         Exposes ZERO credentials, JWT secrets, or tokens.
-- ============================================================================

-- Snapshot 1: Non-secret target environment identity & stored Supabase project hosts
SELECT
  current_database() AS database_name,
  current_user AS session_user_role,
  (
    SELECT jsonb_object_agg(name, setting)
    FROM pg_catalog.pg_settings
    WHERE name IN ('cluster_name', 'server_version')
       OR (
         name ~ '^(app\.|pgrst\.|supabase\.)'
         AND name !~* '(secret|key|password|token|jwt_secret)'
       )
  ) AS non_secret_pg_settings,
  (
    SELECT array_agg(DISTINCT host ORDER BY host)
    FROM (
      SELECT (regexp_match(avatar_url, 'https://([a-z0-9]{20}\.supabase\.co)'))[1] AS host
      FROM public.profiles WHERE avatar_url IS NOT NULL
      UNION
      SELECT (regexp_match(photo_url, 'https://([a-z0-9]{20}\.supabase\.co)'))[1] AS host
      FROM public.monastery_structure_portraits WHERE photo_url IS NOT NULL
      UNION
      SELECT (regexp_match(slip_image, 'https://([a-z0-9]{20}\.supabase\.co)'))[1] AS host
      FROM public.online_donations WHERE slip_image IS NOT NULL
    ) hosts
    WHERE host IS NOT NULL
  ) AS detected_storage_hosts;

-- Snapshot 2: RLS enabled/forced status & owner for ALL `public` tables
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  pg_get_userbyid(c.relowner) AS table_owner
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relrowsecurity ASC, c.relname ASC;

-- Snapshot 3: Complete direct table & view grants in `public` (grouped, un-truncated, PG 17 MAINTAIN aware)
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS direct_privileges,
  bool_or(privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN')) AS has_dangerous_priv
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- Snapshot 4A: Effective column-level privileges via `has_column_privilege` (direct + inherited)
SELECT
  c.relname AS relation_name,
  ro.role_name,
  pr.priv_name AS privilege_type,
  string_agg(a.attname, ', ' ORDER BY a.attnum) AS effective_columns
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN (VALUES ('public'), ('anon'), ('authenticated'), ('service_role')) AS ro(role_name)
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')) AS pr(priv_name)
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p', 'v')
  AND a.attnum > 0
  AND NOT a.attisdropped
  AND pg_catalog.has_column_privilege(ro.role_name, c.oid, a.attnum, pr.priv_name)
GROUP BY c.relname, ro.role_name, pr.priv_name
ORDER BY c.relname, ro.role_name, pr.priv_name;

-- Snapshot 4B: Direct `PUBLIC` (`grantee = 0`) ACL inspection via `aclexplode`
--              across public schema, tables/views (`relacl`), columns (`attacl`), and `handle_new_user()` (`proacl`)
SELECT 'SCHEMA' AS object_type, n.nspname AS object_name, acl.privilege_type
FROM pg_catalog.pg_namespace n
CROSS JOIN LATERAL pg_catalog.aclexplode(n.nspacl) AS acl
WHERE n.nspname = 'public' AND n.nspacl IS NOT NULL AND acl.grantee = 0::oid
UNION ALL
SELECT 'RELATION', c.relname, acl.privilege_type
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) AS acl
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') AND c.relacl IS NOT NULL AND acl.grantee = 0::oid
UNION ALL
SELECT 'COLUMN', c.relname || '.' || a.attname, acl.privilege_type
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) AS acl
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v') AND a.attnum > 0 AND NOT a.attisdropped
  AND a.attacl IS NOT NULL AND acl.grantee = 0::oid
UNION ALL
SELECT 'FUNCTION', p.proname, CASE WHEN p.proacl IS NULL THEN 'EXECUTE (DEFAULT NULL ACL)' ELSE acl.privilege_type END
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(p.proacl) AS acl ON acl.grantee = 0::oid
WHERE n.nspname = 'public' AND p.proname = 'handle_new_user'
  AND (p.proacl IS NULL OR acl.grantee = 0::oid)
ORDER BY object_type, object_name, privilege_type;

-- Snapshot 5: Role membership / inheritance graph for Supabase API roles
SELECT
  member_role.rolname AS member_role,
  parent_role.rolname AS inherits_from_role,
  m.admin_option
FROM pg_auth_members m
JOIN pg_roles member_role ON member_role.oid = m.member
JOIN pg_roles parent_role ON parent_role.oid = m.roleid
WHERE member_role.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
   OR parent_role.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
ORDER BY member_role.rolname, parent_role.rolname;

-- Snapshot 6: Effective `has_table_privilege` matrix (direct + inherited) across all 13 relations
WITH target_relations AS (
  SELECT c.relname AS relation_name,
         CASE c.relkind WHEN 'v' THEN 'VIEW' ELSE 'TABLE' END AS relation_type
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v')
),
roles(role_name) AS (
  VALUES ('public'), ('anon'), ('authenticated'), ('service_role')
)
SELECT
  r.relation_name,
  r.relation_type,
  ro.role_name,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'SELECT') AS can_select,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'INSERT') AS can_insert,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'UPDATE') AS can_update,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'DELETE') AS can_delete,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'TRUNCATE') AS can_truncate,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'TRIGGER') AS can_trigger,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'REFERENCES') AS can_references,
  has_table_privilege(ro.role_name, format('public.%I', r.relation_name), 'MAINTAIN') AS can_maintain
FROM target_relations r
CROSS JOIN roles ro
ORDER BY r.relation_name, ro.role_name;

-- Snapshot 7: Deep inspection of `public.public_profiles` view (definition, security_invoker, columns)
SELECT
  c.relname AS view_name,
  pg_get_userbyid(c.relowner) AS view_owner,
  c.reloptions AS view_security_options,
  (
    SELECT string_agg(column_name || ' (' || data_type || ')', ', ' ORDER BY ordinal_position)
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'public_profiles'
  ) AS exposed_columns,
  pg_get_viewdef(c.oid, TRUE) AS view_definition
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'public_profiles'
  AND c.relkind = 'v';

-- Snapshot 8: Inspect `public.posts` actual columns in live DEV
--             (Clarifies whether live DEV has `author_id`/`author_name` vs `user_id`/`content`)
SELECT
  ordinal_position,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'posts'
ORDER BY ordinal_position;

-- Snapshot 9: Exact `public.handle_new_user()` definition & `on_auth_user_created` trigger
--             ARCHIVE `function_definition` VERBATIM FOR SAFE ROLLBACK!
SELECT
  p.proname AS function_name,
  pg_get_userbyid(p.proowner) AS owner,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  pg_get_functiondef(p.oid) AS function_definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'handle_new_user';

SELECT
  t.tgname AS trigger_name,
  t.tgfoid AS trigger_function_oid,
  t.tgenabled AS trigger_enabled_state,
  t.tgtype AS trigger_type_mask,
  pg_get_triggerdef(t.oid) AS trigger_definition
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'auth'
  AND c.relname = 'users'
  AND NOT t.tgisinternal
ORDER BY t.tgname;

-- Snapshot 10: Exact `storage.buckets` & `storage.objects` policies snapshot
--              ARCHIVE THIS OUTPUT BEFORE RUNNING SCRIPT 03!
SELECT
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
FROM storage.buckets
ORDER BY id;

SELECT
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expr,
  with_check,
  (
    COALESCE(qual, '') ~ '(!=|<>)'
    OR COALESCE(with_check, '') ~ '(!=|<>)'
  ) AS uses_inequality_predicate
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
ORDER BY cmd, policyname;
