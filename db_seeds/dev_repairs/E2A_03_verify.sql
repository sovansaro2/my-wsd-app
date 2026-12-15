-- ============================================================================
-- WSD APP — Phase 03.2.4E.2A.1 (Database Security Migration Preparation)
-- SCRIPT 03: INDEPENDENT VERIFICATION & ROLLBACK-ONLY FUNCTIONAL SQL TESTS
-- Target Project: nsneeisugsqdymbadkeh ONLY (DEV — DO NOT RUN ON PRODUCTION)
--
-- Structure:
--   * SECTION A: Independent DRY-RUN ROLLBACK Verification (run after dry-run
--                ROLLBACK to confirm zero new objects were left behind).
--   * SECTION B: Independent POST-COMMIT Schema, Privilege, Function & Exact
--                Data-Preservation Verification (read-only).
--   * SECTION C: Rollback-Only Functional SQL Tests using Synthetic Fixtures
--                (runs inside BEGIN ... ROLLBACK; verifies rate limiting,
--                 unbounded session revocation, stale/replayed/replaced PIN
--                 concurrency, audit metadata allowlist, immutability trigger,
--                 and account-deletion compatibility with ZERO persisted rows).
-- ============================================================================

-- ============================================================================
-- SECTION A: INDEPENDENT DRY-RUN ROLLBACK VERIFICATION (READ-ONLY)
--   * Expected after DRY-RUN ROLLBACK: 0 tables, 0 functions.
--   * Expected after FINAL COMMIT:     4 tables, 9 functions (automatic pruning disabled).
-- ============================================================================
SELECT
  'target_tables_present'                                   AS check_name,
  pg_catalog.count(*)::INTEGER                              AS actual_count
FROM pg_catalog.pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind = 'r'
  AND c.relname IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
UNION ALL
SELECT
  'target_functions_present'                                AS check_name,
  pg_catalog.count(*)::INTEGER                              AS actual_count
FROM pg_catalog.pg_proc AS p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN (
    'wsd_consume_rate_limit',
    'wsd_begin_pin_attempt',
    'wsd_complete_pin_success',
    'wsd_set_user_pin',
    'wsd_revoke_user_session',
    'wsd_set_session_cutoff',
    'wsd_check_session_security',
    'wsd_write_security_audit_log',
    'wsd_prevent_security_audit_log_mutation'
  )
UNION ALL
SELECT
  'disabled_pruning_functions_present'                      AS check_name,
  pg_catalog.count(*)::INTEGER                              AS actual_count
FROM pg_catalog.pg_proc AS p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname = 'wsd_prune_expired_revoked_sessions';

-- ============================================================================
-- SECTION B: POST-COMMIT SCHEMA, PRIVILEGE, FUNCTION & EXACT DATA VERIFICATION
-- ============================================================================

-- B1. Verify All 4 Security Tables Have RLS Enabled & Forced
SELECT
  c.relname                                                 AS table_name,
  c.relrowsecurity                                          AS rls_enabled,
  c.relforcerowsecurity                                     AS rls_forced
FROM pg_catalog.pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind = 'r'
  AND c.relname IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
ORDER BY c.relname;

-- B2. Verify Columns, Constraints, and Indexes
SELECT
  table_name,
  ordinal_position,
  column_name,
  data_type,
  is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
ORDER BY table_name, ordinal_position;

SELECT
  cl.relname                                                AS table_name,
  co.conname                                                AS constraint_name,
  co.contype                                                AS constraint_type,
  pg_catalog.pg_get_constraintdef(co.oid)                   AS definition
FROM pg_catalog.pg_constraint AS co
JOIN pg_catalog.pg_class AS cl ON cl.oid = co.conrelid
WHERE cl.relnamespace = 'public'::regnamespace
  AND cl.relname IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
ORDER BY cl.relname, co.contype, co.conname;

SELECT
  tablename                                                 AS table_name,
  indexname,
  indexdef
FROM pg_catalog.pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
ORDER BY tablename, indexname;

-- B3. Verify Effective Table Privileges Matrix
--     Expected: anon/authenticated all FALSE; service_role all FALSE except
--     SELECT=TRUE on `security_audit_logs`.
WITH targets(table_name) AS (
  VALUES
    ('user_security_state'),
    ('revoked_user_sessions'),
    ('security_rate_limits'),
    ('security_audit_logs')
),
roles(role_name) AS (
  VALUES ('anon'), ('authenticated'), ('service_role')
)
SELECT
  t.table_name,
  r.role_name,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'SELECT')     AS can_select,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'INSERT')     AS can_insert,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'UPDATE')     AS can_update,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'DELETE')     AS can_delete,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'TRUNCATE')   AS can_truncate,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'REFERENCES') AS can_references,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'TRIGGER')    AS can_trigger,
  pg_catalog.has_table_privilege(r.role_name, 'public.' || t.table_name, 'MAINTAIN')   AS can_maintain
FROM targets AS t
CROSS JOIN roles AS r
ORDER BY t.table_name, r.role_name;

-- B4. Verify Effective Column & Sequence Privileges (Expected: 0 rows for unauthorized column privileges)
SELECT
  c.relname                                                 AS table_name,
  a.attname                                                 AS column_name,
  r.role_name
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_attribute AS a
  ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name)
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN (
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  )
  AND (
    (
      r.role_name IN ('anon', 'authenticated')
      AND (
        pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'INSERT')
        OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'UPDATE')
      )
    )
    OR (
      r.role_name = 'service_role'
      AND c.relname <> 'security_audit_logs'
      AND (
        pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'SELECT')
        OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'INSERT')
        OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'UPDATE')
      )
    )
    OR (
      r.role_name = 'service_role'
      AND c.relname = 'security_audit_logs'
      AND (
        pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'INSERT')
        OR pg_catalog.has_column_privilege(r.role_name, c.oid, a.attnum, 'UPDATE')
      )
    )
  );

SELECT
  r.role_name,
  pg_catalog.has_sequence_privilege(r.role_name, 'public.security_audit_logs_id_seq', 'USAGE')  AS seq_usage,
  pg_catalog.has_sequence_privilege(r.role_name, 'public.security_audit_logs_id_seq', 'SELECT') AS seq_select,
  pg_catalog.has_sequence_privilege(r.role_name, 'public.security_audit_logs_id_seq', 'UPDATE') AS seq_update
FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(role_name);

-- B5. Verify Function Ownership (`postgres`), SECURITY DEFINER, Empty search_path & EXECUTE Grants
--     Expected: 9 functions; `wsd_prune_expired_revoked_sessions` MUST NOT exist (0 rows).
SELECT
  p.proname                                                 AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid)      AS args,
  pg_catalog.pg_get_userbyid(p.proowner)                    AS owner_role,
  p.prosecdef                                               AS security_definer,
  p.proconfig                                               AS config_settings,
  (p.proacl IS NOT NULL)                                    AS has_explicit_acl,
  pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE')        AS public_exec,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_exec
FROM pg_catalog.pg_proc AS p
WHERE p.pronamespace = 'public'::regnamespace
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
ORDER BY p.proname;

-- B6. Verify Zero PIN / Salt / Pepper Exposure Outside `user_security_state` (Expected: 0 rows)
SELECT
  table_name,
  column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name <> 'user_security_state'
  AND (
    column_name ILIKE '%pin_hash%'
    OR column_name ILIKE '%pin_salt%'
    OR column_name ILIKE '%pepper%'
  );

-- B7. Exact After-Migration Data-Preservation Check (Compare Exact Counts to E2A_01_preflight.sql)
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
ORDER BY table_name;

-- ============================================================================
-- SECTION C: ROLLBACK-ONLY FUNCTIONAL SQL TESTS (SYNTHETIC FIXTURES ONLY)
--   * Run ONLY AFTER committing E2A_02_security_migration.sql.
--   * Executes strictly inside BEGIN ... ROLLBACK so ZERO synthetic rows persist.
--   * Never touches real users or Supabase-managed `auth.sessions`.
-- ============================================================================
BEGIN;

DO $$
DECLARE
  v_fixture_uid     CONSTANT UUID := '00000000-0000-4000-8000-00000000e2a1'::UUID;
  v_hash_v1         CONSTANT TEXT := pg_catalog.repeat('a', 64);
  v_salt_v1         CONSTANT TEXT := pg_catalog.repeat('b', 32);
  v_hash_v2         CONSTANT TEXT := pg_catalog.repeat('c', 64);
  v_salt_v2         CONSTANT TEXT := pg_catalog.repeat('d', 32);
  v_rl              RECORD;
  v_pin_set         RECORD;
  v_att1            RECORD;
  v_att2            RECORD;
  v_att3            RECORD;
  v_att_lock        RECORD;
  v_done            RECORD;
  v_rev1            RECORD;
  v_rev2            RECORD;
  v_rev3            RECORD;
  v_chk             RECORD;
  v_cutoff1         RECORD;
  v_cutoff2         RECORD;
  v_audit_id        BIGINT;
  v_caught          BOOLEAN;
  v_i               INTEGER;
BEGIN
  -- 0. Create synthetic test user inside rolled-back transaction (never committed)
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  VALUES (
    v_fixture_uid,
    '00000000-0000-0000-0000-000000000000'::UUID,
    'authenticated',
    'authenticated',
    'e2a-fixture@example.invalid',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    pg_catalog.now(),
    pg_catalog.now()
  );

  -- TEST 1: Atomic Rate Limiting (3 allowed, 4th blocked with lockout)
  FOR v_i IN 1..3 LOOP
    SELECT * INTO v_rl
    FROM public.wsd_consume_rate_limit('e2a_test:' || v_fixture_uid::TEXT, 'pin_verify', 3, 60, 120);
    IF NOT v_rl.out_allowed OR v_rl.out_attempt_count <> v_i THEN
      RAISE EXCEPTION 'TEST 1 FAILED on attempt %: %', v_i, v_rl;
    END IF;
  END LOOP;

  SELECT * INTO v_rl
  FROM public.wsd_consume_rate_limit('e2a_test:' || v_fixture_uid::TEXT, 'pin_verify', 3, 60, 120);
  IF v_rl.out_allowed OR v_rl.out_retry_after_seconds < 1 OR v_rl.out_locked_until IS NULL THEN
    RAISE EXCEPTION 'TEST 1 FAILED: 4th attempt should be blocked: %', v_rl;
  END IF;

  -- TEST 2: Permanent Session Revocation (Never expires after >30d or >400d, signOut-failure safe,
  --         monotonic confirmation, >70 sessions never evicted, unrelated device preserved, pruning disabled)
  SELECT * INTO v_rev1
  FROM public.wsd_revoke_user_session(
    v_fixture_uid,
    'sess-signout-failed-0001',
    'signout_fallback',
    FALSE,
    NULL
  );
  IF v_rev1.out_permanent_invalidation_confirmed THEN
    RAISE EXCEPTION 'TEST 2A FAILED: unconfirmed revocation should start FALSE: %', v_rev1;
  END IF;

  -- Simulate 400 days having elapsed while Supabase signOut remained unconfirmed -> MUST STILL BE REVOKED
  UPDATE public.revoked_user_sessions
  SET revoked_at = pg_catalog.now() - INTERVAL '400 days'
  WHERE session_id = 'sess-signout-failed-0001'
    AND user_id = v_fixture_uid;

  SELECT * INTO v_chk FROM public.wsd_check_session_security(v_fixture_uid, 'sess-signout-failed-0001');
  IF NOT v_chk.out_is_session_revoked THEN
    RAISE EXCEPTION 'TEST 2B FAILED: revoked session regained access after 400 days!';
  END IF;

  -- Start unconfirmed (FALSE), upgrade to confirmed (TRUE), then attempt downgrade (TRUE -> FALSE must stay TRUE)
  PERFORM public.wsd_revoke_user_session(
    v_fixture_uid,
    'sess-device-a-0001',
    'logout',
    FALSE,
    NULL
  );

  SELECT * INTO v_rev2
  FROM public.wsd_revoke_user_session(
    v_fixture_uid,
    'sess-device-a-0001',
    'logout',
    TRUE,
    'supabase_signout_verified'
  );
  IF NOT v_rev2.out_permanent_invalidation_confirmed OR v_rev2.out_permanent_invalidation_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'TEST 2C FAILED: confirmation upgrade did not record TRUE/timestamp: %', v_rev2;
  END IF;

  SELECT * INTO v_rev3
  FROM public.wsd_revoke_user_session(
    v_fixture_uid,
    'sess-device-a-0001',
    'logout',
    FALSE,
    NULL
  );
  IF NOT v_rev3.out_permanent_invalidation_confirmed
     OR v_rev3.out_permanent_invalidation_confirmed_at IS DISTINCT FROM v_rev2.out_permanent_invalidation_confirmed_at THEN
    RAISE EXCEPTION 'TEST 2D FAILED: confirmed invalidation was downgraded (% vs %)', v_rev3, v_rev2;
  END IF;

  -- Confirm TRUE without invalidation source MUST be rejected
  v_caught := FALSE;
  BEGIN
    PERFORM public.wsd_revoke_user_session(
      v_fixture_uid,
      'sess-bad-confirm-0001',
      'logout',
      TRUE,
      NULL
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST 2D-2 FAILED: TRUE confirmation with NULL source was not rejected';
  END IF;

  -- Insert 70 more revoked sessions -> earlier revocations MUST NOT be evicted
  FOR v_i IN 1..70 LOOP
    PERFORM public.wsd_revoke_user_session(
      v_fixture_uid,
      'sess-bulk-' || pg_catalog.lpad(v_i::TEXT, 4, '0'),
      'logout',
      FALSE,
      NULL
    );
  END LOOP;

  SELECT * INTO v_chk FROM public.wsd_check_session_security(v_fixture_uid, 'sess-device-a-0001');
  IF NOT v_chk.out_is_session_revoked THEN
    RAISE EXCEPTION 'TEST 2E FAILED: sess-device-a-0001 was evicted or not revoked';
  END IF;

  SELECT * INTO v_chk FROM public.wsd_check_session_security(v_fixture_uid, 'sess-signout-failed-0001');
  IF NOT v_chk.out_is_session_revoked THEN
    RAISE EXCEPTION 'TEST 2F FAILED: sess-signout-failed-0001 was evicted or not revoked';
  END IF;

  SELECT * INTO v_chk FROM public.wsd_check_session_security(v_fixture_uid, 'sess-unrelated-device-b');
  IF v_chk.out_is_session_revoked THEN
    RAISE EXCEPTION 'TEST 2G FAILED: unrelated device session was erroneously revoked';
  END IF;

  -- Automatic pruning MUST remain disabled (absent function + zero DELETE privilege for service_role)
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname = 'wsd_prune_expired_revoked_sessions'
  ) OR pg_catalog.has_table_privilege('service_role', 'public.revoked_user_sessions', 'DELETE') THEN
    RAISE EXCEPTION 'TEST 2H FAILED: automatic pruning or service_role DELETE is unexpectedly enabled';
  END IF;

  -- Session cutoff monotonicity (earlier cutoff MUST NOT roll back a newer cutoff)
  SELECT * INTO v_cutoff1
  FROM public.wsd_set_session_cutoff(v_fixture_uid, TRUE, TRUE, pg_catalog.now() + INTERVAL '10 minutes');
  SELECT * INTO v_cutoff2
  FROM public.wsd_set_session_cutoff(v_fixture_uid, TRUE, TRUE, pg_catalog.now() - INTERVAL '10 minutes');
  IF v_cutoff2.out_session_valid_after < v_cutoff1.out_session_valid_after
     OR v_cutoff2.out_admin_fresh_auth_after < v_cutoff1.out_admin_fresh_auth_after THEN
    RAISE EXCEPTION 'TEST 2I FAILED: session cutoff moved backwards (% vs %)', v_cutoff2, v_cutoff1;
  END IF;

  -- TEST 3: PIN Attempt Binding, Stale/Replay Rejection, Version Replacement & Lockout
  SELECT * INTO v_pin_set
  FROM public.wsd_set_user_pin(v_fixture_uid, v_hash_v1, v_salt_v1, 100000, 'pbkdf2_hmac_sha256_v1');
  IF v_pin_set.out_pin_version <> 1 OR v_pin_set.out_pin_auth_generation <> 1 THEN
    RAISE EXCEPTION 'TEST 3A FAILED: unexpected initial pin version/gen: %', v_pin_set;
  END IF;

  -- Reserve A1, then reserve A2 -> A1 becomes stale/superseded
  SELECT * INTO v_att1 FROM public.wsd_begin_pin_attempt(v_fixture_uid, 5, 300, 30);
  SELECT * INTO v_att2 FROM public.wsd_begin_pin_attempt(v_fixture_uid, 5, 300, 30);

  SELECT * INTO v_done
  FROM public.wsd_complete_pin_success(v_fixture_uid, v_att1.out_attempt_id, v_att1.out_pin_version);
  IF v_done.out_completed OR v_done.out_reason_code <> 'PIN_ATTEMPT_STALE_OR_SUPERSEDED' THEN
    RAISE EXCEPTION 'TEST 3B FAILED: stale attempt A1 should be rejected: %', v_done;
  END IF;

  -- Complete A2 once -> succeeds; replay A2 -> rejected
  SELECT * INTO v_done
  FROM public.wsd_complete_pin_success(v_fixture_uid, v_att2.out_attempt_id, v_att2.out_pin_version);
  IF NOT v_done.out_completed THEN
    RAISE EXCEPTION 'TEST 3C FAILED: valid attempt A2 should succeed: %', v_done;
  END IF;

  SELECT * INTO v_done
  FROM public.wsd_complete_pin_success(v_fixture_uid, v_att2.out_attempt_id, v_att2.out_pin_version);
  IF v_done.out_completed OR v_done.out_reason_code <> 'PIN_ATTEMPT_ALREADY_CONSUMED' THEN
    RAISE EXCEPTION 'TEST 3D FAILED: replayed attempt A2 should be rejected: %', v_done;
  END IF;

  -- Reserve A3 on v1, replace PIN to v2 -> completing A3 MUST fail PIN_VERSION_MISMATCH
  SELECT * INTO v_att3 FROM public.wsd_begin_pin_attempt(v_fixture_uid, 5, 300, 30);
  SELECT * INTO v_pin_set
  FROM public.wsd_set_user_pin(v_fixture_uid, v_hash_v2, v_salt_v2, 100000, 'pbkdf2_hmac_sha256_v1');
  IF v_pin_set.out_pin_version <> 2 OR v_pin_set.out_pin_auth_generation <> 2 THEN
    RAISE EXCEPTION 'TEST 3E FAILED: PIN replacement did not increment version/generation: %', v_pin_set;
  END IF;

  SELECT * INTO v_done
  FROM public.wsd_complete_pin_success(v_fixture_uid, v_att3.out_attempt_id, v_att3.out_pin_version);
  IF v_done.out_completed OR v_done.out_reason_code <> 'PIN_VERSION_MISMATCH' THEN
    RAISE EXCEPTION 'TEST 3F FAILED: old-PIN attempt A3 should fail after replacement: %', v_done;
  END IF;

  -- Exhaust 5 attempts -> 6th must be blocked with NULL pin_hash
  FOR v_i IN 1..5 LOOP
    SELECT * INTO v_att_lock FROM public.wsd_begin_pin_attempt(v_fixture_uid, 5, 300, 30);
    IF NOT v_att_lock.out_allowed THEN
      RAISE EXCEPTION 'TEST 3G FAILED: attempt % should be allowed before lockout', v_i;
    END IF;
  END LOOP;

  SELECT * INTO v_att_lock FROM public.wsd_begin_pin_attempt(v_fixture_uid, 5, 300, 30);
  IF v_att_lock.out_allowed OR v_att_lock.out_pin_hash IS NOT NULL OR v_att_lock.out_retry_after_seconds < 1 THEN
    RAISE EXCEPTION 'TEST 3H FAILED: 6th attempt should be locked out with NULL hash: %', v_att_lock;
  END IF;

  -- TEST 4: Audit Log Metadata Allowlist, Immutability Trigger & Account Deletion Compatibility
  v_audit_id := public.wsd_write_security_audit_log(
    'pin_verify_locked',
    'blocked',
    v_fixture_uid,
    v_fixture_uid,
    'sess-device-a-0001',
    'db_rpc',
    'PIN_LOCKED_OUT',
    '{"scope":"pin_verify","attempts":5,"retry_after_seconds":300}'::jsonb
  );
  IF v_audit_id IS NULL THEN
    RAISE EXCEPTION 'TEST 4A FAILED: valid audit log insert returned NULL id';
  END IF;

  -- Unapproved sensitive key MUST fail
  v_caught := FALSE;
  BEGIN
    PERFORM public.wsd_write_security_audit_log(
      'pin_verify',
      'failure',
      v_fixture_uid,
      v_fixture_uid,
      NULL,
      'db_rpc',
      'BAD_META',
      '{"pin":"1234"}'::jsonb
    );
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST 4B FAILED: sensitive metadata key was not rejected';
  END IF;

  -- Direct UPDATE on security_audit_logs MUST fail
  v_caught := FALSE;
  BEGIN
    UPDATE public.security_audit_logs SET outcome = 'success' WHERE id = v_audit_id;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST 4C FAILED: UPDATE on security_audit_logs was not blocked';
  END IF;

  -- Direct DELETE on security_audit_logs MUST fail
  v_caught := FALSE;
  BEGIN
    DELETE FROM public.security_audit_logs WHERE id = v_audit_id;
  EXCEPTION WHEN OTHERS THEN
    v_caught := TRUE;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'TEST 4D FAILED: DELETE on security_audit_logs was not blocked';
  END IF;

  -- Account deletion in `auth.users` MUST SUCCEED without conflicting with audit trigger
  DELETE FROM auth.users WHERE id = v_fixture_uid;

  IF NOT EXISTS (SELECT 1 FROM public.security_audit_logs WHERE id = v_audit_id) THEN
    RAISE EXCEPTION 'TEST 4E FAILED: audit log row missing after account deletion';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_security_state WHERE user_id = v_fixture_uid)
     OR EXISTS (SELECT 1 FROM public.revoked_user_sessions WHERE user_id = v_fixture_uid) THEN
    RAISE EXCEPTION 'TEST 4F FAILED: user security rows did not cascade on account deletion';
  END IF;

  RAISE NOTICE 'ALL PHASE 03.2.4E.2A.1 ROLLBACK-ONLY FUNCTIONAL SQL TESTS PASSED.';
END
$$;

ROLLBACK;
