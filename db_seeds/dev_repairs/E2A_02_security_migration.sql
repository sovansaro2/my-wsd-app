-- ============================================================================
-- WSD APP — Phase 03.2.4E.2A.1 (Database Security Migration Preparation)
-- SCRIPT 02: TRANSACTIONAL SESSION & BALANCE PIN SECURITY MIGRATION (CORRECTED)
-- Target Project: nsneeisugsqdymbadkeh ONLY (DEV — DO NOT RUN ON PRODUCTION)
-- Target Engine: PostgreSQL 17.x, Supabase DEV SQL Editor (role `postgres`)
--
-- MANDATORY PRE-EXECUTION PROCEDURE:
--   1. Run `E2A_01_preflight.sql` FIRST and archive its exact row counts and output.
--   2. MANUALLY verify the Supabase Dashboard URL displays DEV project ref:
--        https://supabase.com/dashboard/project/nsneeisugsqdymbadkeh
--      (IMPORTANT: Operator GUC confirmation below attests operator intent ONLY;
--       PostgreSQL SQL Editor cannot independently prove Supabase project identity.)
--   3. In Section 0 below, replace 'CHANGE_ME_TO_nsneeisugsqdymbadkeh' with
--      'nsneeisugsqdymbadkeh' ONLY after confirming you are in DEV SQL Editor.
--   4. FIRST RUN (DRY-RUN): Leave `ROLLBACK;` at the bottom unchanged and run.
--      Confirm "ALL PHASE 03.2.4E.2A.1 PRE-COMMIT ASSERTIONS PASSED." appears,
--      then run Section A (Rollback Verification) of `E2A_03_verify.sql` to
--      independently confirm ZERO objects were left behind.
--   5. FINAL APPLY (ONLY after owner approval & clean dry-run): Change the
--      final `ROLLBACK;` to `COMMIT;`, execute once, and run `E2A_03_verify.sql`
--      (Sections B & C).
--
-- Key Security Corrections Incorporated in E2A.1 / Final Revocation Hardening:
--   1. Dedicated indexed `public.revoked_user_sessions` table (PERMANENT REVOCATION):
--        - ZERO fixed retention expiry (`expires_at` removed) and ZERO 64-entry
--          eviction cap: a revoked session NEVER regains access merely because
--          30 days or access-token lifetime has elapsed (even if Supabase
--          `admin.signOut` failed transiently).
--        - Tracks monotonic `permanent_invalidation_confirmed` / `_confirmed_at` /
--          `_source` separately from revocation enforcement.
--        - Automatic pruning is DISABLED (`wsd_prune_expired_revoked_sessions`
--          is NOT created and `service_role` has ZERO DELETE privileges) because
--          safe deletion cannot be proven from fixed timers alone.
--        - NEVER modifies or deletes Supabase-managed `auth.sessions`.
--   2. Concurrency-proof PIN verification reservation:
--        - Each `wsd_begin_pin_attempt` binds a unique `attempt_id` (UUID) and
--          current `pin_version` with a short expiry window.
--        - `wsd_complete_pin_success` rejects stale, superseded, replayed,
--          expired, or old-version attempts (never clears newer failures/lockout).
--        - `wsd_set_user_pin` atomically increments `pin_version` AND
--          `pin_auth_generation` and clears active reservations, invalidating
--          any in-flight old-PIN verification and any prior PIN authorization.
--        - Never trusts or migrates legacy `user_metadata.balance_pin_hash`.
--        - Server-only pepper is NEVER stored in the database.
--   3. Append-only `public.security_audit_logs` compatible with account deletion:
--        - `actor_user_id` / `target_user_id` stored as immutable UUID columns
--          (NO `ON DELETE SET NULL` FK conflict with immutability trigger).
--        - Strict metadata key allowlist enforced in BOTH table CHECK constraint
--          and `wsd_write_security_audit_log` RPC (rejects sensitive keys).
--   4. Minimal `service_role` privileges (RPC-only writes):
--        - ZERO direct table privileges for `PUBLIC`, `anon`, `authenticated`.
--        - ZERO direct table writes (`INSERT`/`UPDATE`/`DELETE`) for `service_role`
--          on ANY of the 4 security tables; ZERO direct `SELECT` on `pin_hash` or
--          `pin_salt` (only `SELECT` on `security_audit_logs` + `EXECUTE` on RPCs).
--        - Every PL/pgSQL function uses `#variable_conflict error`, `out_`-prefixed
--          output columns, explicit table aliases, `SECURITY DEFINER`, `SET search_path = ''`,
--          verified non-client ownership (`postgres`), and `service_role`-only EXECUTE.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. FAIL-CLOSED DEV SAFEGUARDS (OPERATOR CONFIRMATION + HEURISTIC CHECKS)
--    NOTE:
--      - Check 1 is OPERATOR CONFIRMATION ONLY (not independent identity proof).
--      - Checks 2A/2B/3 are HEURISTIC DEFENSE-IN-DEPTH guards.
--      - Independent project identity confirmation MUST be performed visually
--        in the Supabase Dashboard URL (`nsneeisugsqdymbadkeh`).
-- ----------------------------------------------------------------------------
SELECT pg_catalog.set_config(
  'wsd.target_project_ref',
  'CHANGE_ME_TO_nsneeisugsqdymbadkeh',
  TRUE
);

DO $$
DECLARE
  v_expected_dev_ref     CONSTANT text := 'nsneeisugsqdymbadkeh';
  v_blocked_prod_ref     CONSTANT text := 'vstwhhuqgeimssqxfmij';
  v_operator_ref         text;
  v_setting_hit          record;
  v_foreign_host         text;
  v_missing_tables       text[];
  v_bad_object           record;
  v_bad_func             record;
BEGIN
  -- Safeguard 1 (Operator Confirmation): Require explicit target ref confirmation
  v_operator_ref := pg_catalog.current_setting('wsd.target_project_ref', TRUE);
  IF v_operator_ref IS DISTINCT FROM v_expected_dev_ref THEN
    RAISE EXCEPTION
      'ABORTED [OPERATOR CONFIRMATION]: wsd.target_project_ref is "%" (expected "%"). '
      'Confirm Supabase Dashboard URL is DEV (%) and update Section 0 before executing.',
      COALESCE(v_operator_ref, '<unset>'), v_expected_dev_ref, v_expected_dev_ref;
  END IF;

  -- Require privileged migration role (`postgres`) so SECURITY DEFINER ownership is verified
  IF CURRENT_USER <> 'postgres' THEN
    RAISE EXCEPTION
      'ABORTED [ROLE CHECK]: Migration must run as role "postgres" (current role: "%").',
      CURRENT_USER;
  END IF;

  -- Safeguard 2A (Heuristic): Reject blocked Production ref or non-DEV Supabase URLs in pg_settings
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
      'ABORTED [HEURISTIC CHECK 2A]: Non-DEV or Production ref detected in pg_settings ("%").',
      v_setting_hit.name;
  END LOOP;

  -- Safeguard 2B (Heuristic): Reject foreign/Production Supabase Storage hosts in existing tables
  IF pg_catalog.to_regclass('public.profiles') IS NOT NULL THEN
    SELECT (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1]
    INTO v_foreign_host
    FROM public.profiles
    WHERE avatar_url ~ 'https://[a-z0-9]{20}\.supabase\.co'
      AND (pg_catalog.regexp_match(avatar_url, 'https://([a-z0-9]{20})\.supabase\.co'))[1] <> v_expected_dev_ref
    LIMIT 1;

    IF v_foreign_host IS NOT NULL THEN
      RAISE EXCEPTION
        'ABORTED [HEURISTIC CHECK 2B]: Foreign/Production Supabase host "%.supabase.co" in public.profiles.',
        v_foreign_host;
    END IF;
  END IF;

  -- Safeguard 3 (Schema Baseline): Confirm all 12 expected WSD base tables exist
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
  WHERE pg_catalog.to_regclass('public.' || expected_tbl) IS NULL;

  IF v_missing_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'ABORTED [SCHEMA BASELINE CHECK]: Expected WSD base tables missing: %.',
      v_missing_tables;
  END IF;

  -- Safeguard 4 (Conflict Detection): Abort if an incompatible non-table relation uses a target name
  FOR v_bad_object IN
    SELECT c.relname, c.relkind
    FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname IN (
        'user_security_state',
        'revoked_user_sessions',
        'security_rate_limits',
        'security_audit_logs'
      )
      AND c.relkind <> 'r'
  LOOP
    RAISE EXCEPTION
      'ABORTED [CONFLICT CHECK]: public.% already exists with unexpected relkind "%".',
      v_bad_object.relname, v_bad_object.relkind;
  END LOOP;

  -- Safeguard 5 (Function Overload Check): Abort if incompatible signatures already exist
  FOR v_bad_func IN
    SELECT
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_catalog.pg_proc p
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
      AND (p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')') NOT IN (
        'wsd_consume_rate_limit(p_bucket_key text, p_scope text, p_max_attempts integer, p_window_seconds integer, p_lockout_seconds integer)',
        'wsd_begin_pin_attempt(p_user_id uuid, p_max_attempts integer, p_lockout_seconds integer, p_attempt_ttl_seconds integer)',
        'wsd_complete_pin_success(p_user_id uuid, p_attempt_id uuid, p_pin_version smallint)',
        'wsd_set_user_pin(p_user_id uuid, p_pin_hash text, p_pin_salt text, p_pin_iterations integer, p_pin_hash_algorithm text)',
        'wsd_revoke_user_session(p_user_id uuid, p_session_id text, p_reason text, p_permanent_invalidation_confirmed boolean, p_invalidation_source text)',
        'wsd_set_session_cutoff(p_user_id uuid, p_revoke_all_sessions boolean, p_require_fresh_admin_auth boolean, p_cutoff_at timestamp with time zone)',
        'wsd_check_session_security(p_user_id uuid, p_session_id text)',
        'wsd_write_security_audit_log(p_event_type text, p_outcome text, p_actor_user_id uuid, p_target_user_id uuid, p_session_id text, p_runtime text, p_reason_code text, p_metadata jsonb)',
        'wsd_prevent_security_audit_log_mutation()'
      )
  LOOP
    RAISE EXCEPTION
      'ABORTED [SIGNATURE CONFLICT]: Unexpected overload public.%(%) already exists.',
      v_bad_func.proname, v_bad_func.args;
  END LOOP;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. TABLE 1: public.user_security_state
--    Private per-user PIN & session-cutoff state (NEVER exposed via profiles).
--    - PIN encoding standard across Node & Worker:
--        * pin_hash_algorithm = 'pbkdf2_hmac_sha256_v1'
--        * pin_salt           = lowercase hex random >= 16 bytes (>= 32 hex chars)
--        * pin_hash           = lowercase hex 32-byte PBKDF2-HMAC-SHA256 digest (64 hex chars)
--        * pin_iterations     = 100,000..1,000,000 (stored per row)
--        * server-only pepper = NEVER stored in DB or frontend
--    - Attempt reservation & generation binding:
--        * pin_active_attempt_id / version / expires_at / consumed_at bind each
--          in-flight verification to a single unique UUID and PIN version.
--        * pin_auth_generation monotonically increments whenever PIN changes so
--          all prior PIN authorizations are invalidated immediately.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_security_state (
  user_id                        UUID PRIMARY KEY
                                   REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Balance PIN fields (server-only pepper is NEVER stored in DB)
  pin_hash                       TEXT,
  pin_hash_algorithm             TEXT
                                   CONSTRAINT chk_uss_pin_algorithm
                                   CHECK (
                                     pin_hash_algorithm IS NULL
                                     OR pin_hash_algorithm IN ('pbkdf2_hmac_sha256_v1')
                                   ),
  pin_salt                       TEXT,
  pin_iterations                 INTEGER
                                   CONSTRAINT chk_uss_pin_iterations
                                   CHECK (
                                     pin_iterations IS NULL
                                     OR (pin_iterations >= 100000 AND pin_iterations <= 1000000)
                                   ),
  pin_version                    SMALLINT NOT NULL DEFAULT 0
                                   CONSTRAINT chk_uss_pin_version
                                   CHECK (pin_version >= 0),
  pin_auth_generation            INTEGER NOT NULL DEFAULT 0
                                   CONSTRAINT chk_uss_pin_auth_generation
                                   CHECK (pin_auth_generation >= 0),
  pin_set_at                     TIMESTAMPTZ,
  pin_failed_attempts            SMALLINT NOT NULL DEFAULT 0
                                   CONSTRAINT chk_uss_pin_failed_attempts
                                   CHECK (pin_failed_attempts >= 0),
  pin_locked_until               TIMESTAMPTZ,
  pin_last_attempt_at            TIMESTAMPTZ,
  pin_last_verified_at           TIMESTAMPTZ,
  -- Unique reservation binding for concurrency-safe PIN verification
  pin_active_attempt_id          UUID,
  pin_active_attempt_version     SMALLINT
                                   CONSTRAINT chk_uss_attempt_version
                                   CHECK (pin_active_attempt_version IS NULL OR pin_active_attempt_version >= 1),
  pin_active_attempt_expires_at  TIMESTAMPTZ,
  pin_active_attempt_consumed_at TIMESTAMPTZ,
  -- Global session & admin freshness cutoffs
  session_valid_after            TIMESTAMPTZ,
  admin_fresh_auth_after         TIMESTAMPTZ,
  -- Verified email ownership marker (distinct from legacy auto-confirmed emails)
  email_ownership_verified_at    TIMESTAMPTZ,
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT chk_uss_pin_fields_complete CHECK (
    (
      pin_hash IS NULL
      AND pin_hash_algorithm IS NULL
      AND pin_salt IS NULL
      AND pin_iterations IS NULL
    )
    OR (
      pin_hash IS NOT NULL AND pin_hash ~ '^[0-9a-f]{64}$'
      AND pin_hash_algorithm IS NOT NULL
      AND pin_salt IS NOT NULL AND pin_salt ~ '^[0-9a-f]{32,128}$'
      AND pin_iterations IS NOT NULL
      AND pin_version >= 1
    )
  ),
  CONSTRAINT chk_uss_attempt_fields_consistent CHECK (
    (
      pin_active_attempt_id IS NULL
      AND pin_active_attempt_version IS NULL
      AND pin_active_attempt_expires_at IS NULL
      AND pin_active_attempt_consumed_at IS NULL
    )
    OR (
      pin_active_attempt_id IS NOT NULL
      AND pin_active_attempt_version IS NOT NULL
      AND pin_active_attempt_expires_at IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_user_security_state_pin_locked_until
  ON public.user_security_state (pin_locked_until)
  WHERE pin_locked_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_security_state_session_cutoffs
  ON public.user_security_state (user_id)
  WHERE session_valid_after IS NOT NULL OR admin_fresh_auth_after IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. TABLE 2: public.revoked_user_sessions
--    Dedicated indexed per-session permanent revocation table:
--      - NO fixed retention expiry (`expires_at` intentionally omitted):
--        a revoked session NEVER regains access merely because 30 days or
--        access-token lifetime has elapsed, even if Supabase signOut failed.
--      - ZERO automatic pruning (no pruning RPC; zero DELETE grant to app roles).
--      - Tracks monotonic `permanent_invalidation_confirmed` metadata so ops
--        can audit whether Supabase signOut succeeded without ever relaxing
--        enforcement.
--      - NEVER touches Supabase-managed `auth.sessions`.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.revoked_user_sessions (
  session_id                          TEXT PRIMARY KEY
                                        CONSTRAINT chk_rus_session_id_len
                                        CHECK (pg_catalog.length(pg_catalog.btrim(session_id)) BETWEEN 8 AND 128),
  user_id                             UUID NOT NULL
                                        REFERENCES auth.users(id) ON DELETE CASCADE,
  revoked_at                          TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  reason                              TEXT NOT NULL DEFAULT 'logout'
                                        CONSTRAINT chk_rus_reason
                                        CHECK (reason IN ('logout', 'admin_revoke', 'security_event', 'password_change', 'signout_fallback')),
  permanent_invalidation_confirmed    BOOLEAN NOT NULL DEFAULT FALSE,
  permanent_invalidation_confirmed_at TIMESTAMPTZ,
  permanent_invalidation_source       TEXT
                                        CONSTRAINT chk_rus_invalidation_source
                                        CHECK (
                                          permanent_invalidation_source IS NULL
                                          OR permanent_invalidation_source IN (
                                            'supabase_signout_verified',
                                            'user_global_cutoff',
                                            'manual_dba_verified'
                                          )
                                        ),
  CONSTRAINT chk_rus_invalidation_consistent CHECK (
    (
      permanent_invalidation_confirmed = FALSE
      AND permanent_invalidation_confirmed_at IS NULL
      AND permanent_invalidation_source IS NULL
    )
    OR (
      permanent_invalidation_confirmed = TRUE
      AND permanent_invalidation_confirmed_at IS NOT NULL
      AND permanent_invalidation_source IS NOT NULL
      AND permanent_invalidation_confirmed_at >= revoked_at
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_revoked_user_sessions_user_revoked
  ON public.revoked_user_sessions (user_id, revoked_at DESC);

CREATE INDEX IF NOT EXISTS idx_revoked_user_sessions_unconfirmed
  ON public.revoked_user_sessions (revoked_at)
  WHERE permanent_invalidation_confirmed = FALSE;

-- ----------------------------------------------------------------------------
-- 3. TABLE 3: public.security_rate_limits
--    Distributed atomic rate limiting shared between Express & Worker.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_rate_limits (
  bucket_key        TEXT PRIMARY KEY
                      CONSTRAINT chk_srl_bucket_key_len
                      CHECK (pg_catalog.length(pg_catalog.btrim(bucket_key)) BETWEEN 3 AND 256),
  scope             TEXT NOT NULL
                      CONSTRAINT chk_srl_scope
                      CHECK (
                        scope IN (
                          'pin_verify',
                          'pin_update',
                          'pin_reset',
                          'auth_login',
                          'auth_verify_password',
                          'admin_reset',
                          'account_recovery'
                        )
                      ),
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  window_seconds    INTEGER NOT NULL
                      CONSTRAINT chk_srl_window_seconds
                      CHECK (window_seconds BETWEEN 1 AND 86400),
  attempt_count     INTEGER NOT NULL DEFAULT 0
                      CONSTRAINT chk_srl_attempt_count
                      CHECK (attempt_count >= 0),
  locked_until      TIMESTAMPTZ,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_security_rate_limits_updated_at
  ON public.security_rate_limits (updated_at);

CREATE INDEX IF NOT EXISTS idx_security_rate_limits_locked_until
  ON public.security_rate_limits (locked_until)
  WHERE locked_until IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. TABLE 4: public.security_audit_logs (APPEND-ONLY & ACCOUNT-DELETE SAFE)
--    - `actor_user_id` & `target_user_id` intentionally have NO `ON DELETE SET NULL`
--      FK so deleting an `auth.users` row NEVER triggers a blocked UPDATE on
--      this immutable audit table and historical forensic IDs are preserved.
--    - `metadata` is strictly restricted to small non-sensitive JSONB objects
--      validated by BOTH table CHECK constraint and `wsd_write_security_audit_log`.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type      TEXT NOT NULL
                    CONSTRAINT chk_sal_event_type_len
                    CHECK (pg_catalog.length(pg_catalog.btrim(event_type)) BETWEEN 3 AND 80),
  outcome         TEXT NOT NULL
                    CONSTRAINT chk_sal_outcome
                    CHECK (outcome IN ('success', 'failure', 'blocked', 'revoked')),
  actor_user_id   UUID,
  target_user_id  UUID,
  session_id      TEXT
                    CONSTRAINT chk_sal_session_id_len
                    CHECK (session_id IS NULL OR pg_catalog.length(session_id) <= 128),
  runtime         TEXT NOT NULL DEFAULT 'unknown'
                    CONSTRAINT chk_sal_runtime
                    CHECK (runtime IN ('express', 'worker', 'db_rpc', 'unknown')),
  reason_code     TEXT
                    CONSTRAINT chk_sal_reason_code_len
                    CHECK (reason_code IS NULL OR pg_catalog.length(reason_code) <= 80),
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb
                    CONSTRAINT chk_sal_metadata_safe
                    CHECK (
                      pg_catalog.jsonb_typeof(metadata) = 'object'
                      AND pg_catalog.octet_length(metadata::TEXT) <= 2048
                      AND NOT (metadata ?| ARRAY[
                        'pin', 'new_pin', 'current_pin', 'pin_hash', 'pin_salt', 'pepper',
                        'password', 'current_password', 'new_password', 'password_hash',
                        'token', 'access_token', 'refresh_token', 'jwt', 'otp', 'nonce',
                        'secret', 'authorization', 'cookie', 'email'
                      ])
                    ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_logs_created_at
  ON public.security_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_security_audit_logs_actor
  ON public.security_audit_logs (actor_user_id, created_at DESC)
  WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_security_audit_logs_target
  ON public.security_audit_logs (target_user_id, created_at DESC)
  WHERE target_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_security_audit_logs_event_type
  ON public.security_audit_logs (event_type, created_at DESC);

-- Append-only immutability trigger (blocks ALL UPDATE & DELETE)
CREATE OR REPLACE FUNCTION public.wsd_prevent_security_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
BEGIN
  RAISE EXCEPTION 'public.security_audit_logs is append-only; % is forbidden.', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_security_audit_logs_immutable ON public.security_audit_logs;
CREATE TRIGGER trg_security_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.security_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.wsd_prevent_security_audit_log_mutation();

-- ----------------------------------------------------------------------------
-- 5. ROW LEVEL SECURITY (ENABLED + FORCED + DENY-ALL FOR anon & authenticated)
-- ----------------------------------------------------------------------------
ALTER TABLE public.user_security_state   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_security_state   FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.revoked_user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revoked_user_sessions FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.security_rate_limits  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_rate_limits  FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.security_audit_logs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_audit_logs   FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny all client access on user_security_state"   ON public.user_security_state;
CREATE POLICY "Deny all client access on user_security_state"
  ON public.user_security_state
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Deny all client access on revoked_user_sessions" ON public.revoked_user_sessions;
CREATE POLICY "Deny all client access on revoked_user_sessions"
  ON public.revoked_user_sessions
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Deny all client access on security_rate_limits"  ON public.security_rate_limits;
CREATE POLICY "Deny all client access on security_rate_limits"
  ON public.security_rate_limits
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

DROP POLICY IF EXISTS "Deny all client access on security_audit_logs"   ON public.security_audit_logs;
CREATE POLICY "Deny all client access on security_audit_logs"
  ON public.security_audit_logs
  AS RESTRICTIVE
  FOR ALL
  TO anon, authenticated
  USING (FALSE)
  WITH CHECK (FALSE);

-- ----------------------------------------------------------------------------
-- 6. ATOMIC CONCURRENCY-SAFE RPC FUNCTIONS
--    - Every function uses `#variable_conflict error`, `out_`-prefixed output
--      columns, explicit table aliases, `SECURITY DEFINER`, `SET search_path = ''`,
--      owned by `postgres`, and executable by `service_role` ONLY.
-- ----------------------------------------------------------------------------

-- 6A. Atomic Distributed Rate Limiter
CREATE OR REPLACE FUNCTION public.wsd_consume_rate_limit(
  p_bucket_key      TEXT,
  p_scope           TEXT,
  p_max_attempts    INTEGER,
  p_window_seconds  INTEGER,
  p_lockout_seconds INTEGER DEFAULT 0
)
RETURNS TABLE (
  out_allowed             BOOLEAN,
  out_attempt_count       INTEGER,
  out_remaining_attempts  INTEGER,
  out_retry_after_seconds INTEGER,
  out_locked_until        TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now         CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_clean_key   TEXT := pg_catalog.btrim(COALESCE(p_bucket_key, ''));
  v_row         public.security_rate_limits%ROWTYPE;
  v_next_count  INTEGER;
  v_lock_until  TIMESTAMPTZ;
  v_retry_secs  INTEGER;
BEGIN
  IF pg_catalog.length(v_clean_key) < 3 OR pg_catalog.length(v_clean_key) > 256 THEN
    RAISE EXCEPTION 'Invalid rate limit bucket key';
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 1000 THEN
    RAISE EXCEPTION 'Invalid p_max_attempts';
  END IF;
  IF p_window_seconds IS NULL OR p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid p_window_seconds';
  END IF;
  IF p_lockout_seconds IS NULL OR p_lockout_seconds < 0 OR p_lockout_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid p_lockout_seconds';
  END IF;

  INSERT INTO public.security_rate_limits AS srl (
    bucket_key, scope, window_started_at, window_seconds, attempt_count, locked_until, updated_at
  )
  VALUES (v_clean_key, p_scope, v_now, p_window_seconds, 0, NULL, v_now)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT srl.*
  INTO v_row
  FROM public.security_rate_limits AS srl
  WHERE srl.bucket_key = v_clean_key
  FOR UPDATE;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
    v_retry_secs := GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::INTEGER);
    RETURN QUERY SELECT FALSE, v_row.attempt_count, 0, v_retry_secs, v_row.locked_until;
    RETURN;
  END IF;

  IF (v_row.locked_until IS NOT NULL AND v_row.locked_until <= v_now)
     OR (v_row.window_started_at + pg_catalog.make_interval(secs => v_row.window_seconds) <= v_now) THEN
    v_row.window_started_at := v_now;
    v_row.attempt_count := 0;
    v_row.locked_until := NULL;
  END IF;

  IF v_row.attempt_count >= p_max_attempts THEN
    IF p_lockout_seconds > 0 THEN
      v_lock_until := v_now + pg_catalog.make_interval(secs => p_lockout_seconds);
    ELSE
      v_lock_until := v_row.window_started_at + pg_catalog.make_interval(secs => p_window_seconds);
    END IF;

    UPDATE public.security_rate_limits AS srl
    SET locked_until = v_lock_until,
        updated_at   = v_now
    WHERE srl.bucket_key = v_clean_key;

    v_retry_secs := GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM (v_lock_until - v_now)))::INTEGER);
    RETURN QUERY SELECT FALSE, v_row.attempt_count, 0, v_retry_secs, v_lock_until;
    RETURN;
  END IF;

  v_next_count := v_row.attempt_count + 1;

  UPDATE public.security_rate_limits AS srl
  SET scope             = p_scope,
      window_started_at = v_row.window_started_at,
      window_seconds    = p_window_seconds,
      attempt_count     = v_next_count,
      locked_until      = NULL,
      updated_at        = v_now
  WHERE srl.bucket_key = v_clean_key;

  RETURN QUERY SELECT
    TRUE,
    v_next_count,
    GREATEST(0, p_max_attempts - v_next_count),
    0,
    NULL::TIMESTAMPTZ;
END;
$$;

-- 6B. Atomic Concurrent PIN Attempt Reservation (Unique attempt_id + pin_version binding)
CREATE OR REPLACE FUNCTION public.wsd_begin_pin_attempt(
  p_user_id             UUID,
  p_max_attempts        INTEGER DEFAULT 5,
  p_lockout_seconds     INTEGER DEFAULT 300,
  p_attempt_ttl_seconds INTEGER DEFAULT 30
)
RETURNS TABLE (
  out_allowed             BOOLEAN,
  out_has_pin             BOOLEAN,
  out_attempt_id          UUID,
  out_pin_version         SMALLINT,
  out_pin_hash            TEXT,
  out_pin_salt            TEXT,
  out_pin_hash_algorithm  TEXT,
  out_pin_iterations      INTEGER,
  out_failed_attempts     SMALLINT,
  out_locked_until        TIMESTAMPTZ,
  out_retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now         CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_row         public.user_security_state%ROWTYPE;
  v_next_fails  SMALLINT;
  v_lock_until  TIMESTAMPTZ;
  v_retry_secs  INTEGER;
  v_attempt_id  UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;
  IF p_max_attempts IS NULL OR p_max_attempts < 1 OR p_max_attempts > 20 THEN
    RAISE EXCEPTION 'Invalid p_max_attempts';
  END IF;
  IF p_lockout_seconds IS NULL OR p_lockout_seconds < 30 OR p_lockout_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid p_lockout_seconds';
  END IF;
  IF p_attempt_ttl_seconds IS NULL OR p_attempt_ttl_seconds < 5 OR p_attempt_ttl_seconds > 120 THEN
    RAISE EXCEPTION 'Invalid p_attempt_ttl_seconds';
  END IF;

  SELECT uss.*
  INTO v_row
  FROM public.user_security_state AS uss
  WHERE uss.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.pin_hash IS NULL THEN
    RETURN QUERY SELECT
      FALSE, FALSE, NULL::UUID, NULL::SMALLINT,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::INTEGER,
      0::SMALLINT, NULL::TIMESTAMPTZ, 0;
    RETURN;
  END IF;

  IF v_row.pin_locked_until IS NOT NULL AND v_row.pin_locked_until > v_now THEN
    v_retry_secs := GREATEST(1, pg_catalog.ceil(EXTRACT(EPOCH FROM (v_row.pin_locked_until - v_now)))::INTEGER);
    RETURN QUERY SELECT
      FALSE, TRUE, NULL::UUID, v_row.pin_version,
      NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::INTEGER,
      v_row.pin_failed_attempts, v_row.pin_locked_until, v_retry_secs;
    RETURN;
  END IF;

  IF v_row.pin_locked_until IS NOT NULL AND v_row.pin_locked_until <= v_now THEN
    v_row.pin_failed_attempts := 0;
    v_row.pin_locked_until := NULL;
  END IF;

  v_attempt_id := pg_catalog.gen_random_uuid();
  v_next_fails := LEAST(32767, v_row.pin_failed_attempts + 1)::SMALLINT;
  IF v_next_fails >= p_max_attempts THEN
    v_lock_until := v_now + pg_catalog.make_interval(secs => p_lockout_seconds);
  ELSE
    v_lock_until := NULL;
  END IF;

  -- Bind this reservation exclusively to `v_attempt_id` + `v_row.pin_version`.
  -- Any older in-flight attempt is immediately superseded and cannot clear
  -- this attempt's failure count or lockout.
  UPDATE public.user_security_state AS uss
  SET pin_failed_attempts            = v_next_fails,
      pin_locked_until               = v_lock_until,
      pin_last_attempt_at            = v_now,
      pin_active_attempt_id          = v_attempt_id,
      pin_active_attempt_version     = v_row.pin_version,
      pin_active_attempt_expires_at  = v_now + pg_catalog.make_interval(secs => p_attempt_ttl_seconds),
      pin_active_attempt_consumed_at = NULL,
      updated_at                     = v_now
  WHERE uss.user_id = p_user_id;

  RETURN QUERY SELECT
    TRUE,
    TRUE,
    v_attempt_id,
    v_row.pin_version,
    v_row.pin_hash,
    v_row.pin_salt,
    v_row.pin_hash_algorithm,
    v_row.pin_iterations,
    v_next_fails,
    v_lock_until,
    CASE
      WHEN v_lock_until IS NOT NULL THEN p_lockout_seconds
      ELSE 0
    END;
END;
$$;

-- 6C. Atomic PIN Verification Success Transition (Bound to attempt_id + pin_version)
--     Rejects stale, superseded, replayed, expired, or old-PIN-version attempts.
CREATE OR REPLACE FUNCTION public.wsd_complete_pin_success(
  p_user_id     UUID,
  p_attempt_id  UUID,
  p_pin_version SMALLINT
)
RETURNS TABLE (
  out_completed           BOOLEAN,
  out_reason_code         TEXT,
  out_pin_version         SMALLINT,
  out_pin_auth_generation INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_row public.user_security_state%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_attempt_id IS NULL OR p_pin_version IS NULL THEN
    RAISE EXCEPTION 'p_user_id, p_attempt_id, and p_pin_version are required';
  END IF;

  SELECT uss.*
  INTO v_row
  FROM public.user_security_state AS uss
  WHERE uss.user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_row.pin_hash IS NULL THEN
    RETURN QUERY SELECT FALSE, 'PIN_NOT_CONFIGURED'::TEXT, 0::SMALLINT, 0;
    RETURN;
  END IF;

  IF v_row.pin_version IS DISTINCT FROM p_pin_version THEN
    RETURN QUERY SELECT FALSE, 'PIN_VERSION_MISMATCH'::TEXT, v_row.pin_version, v_row.pin_auth_generation;
    RETURN;
  END IF;

  IF v_row.pin_active_attempt_id IS DISTINCT FROM p_attempt_id
     OR v_row.pin_active_attempt_version IS DISTINCT FROM p_pin_version THEN
    RETURN QUERY SELECT FALSE, 'PIN_ATTEMPT_STALE_OR_SUPERSEDED'::TEXT, v_row.pin_version, v_row.pin_auth_generation;
    RETURN;
  END IF;

  IF v_row.pin_active_attempt_consumed_at IS NOT NULL THEN
    RETURN QUERY SELECT FALSE, 'PIN_ATTEMPT_ALREADY_CONSUMED'::TEXT, v_row.pin_version, v_row.pin_auth_generation;
    RETURN;
  END IF;

  IF v_row.pin_active_attempt_expires_at IS NULL OR v_row.pin_active_attempt_expires_at <= v_now THEN
    RETURN QUERY SELECT FALSE, 'PIN_ATTEMPT_EXPIRED'::TEXT, v_row.pin_version, v_row.pin_auth_generation;
    RETURN;
  END IF;

  UPDATE public.user_security_state AS uss
  SET pin_failed_attempts            = 0,
      pin_locked_until               = NULL,
      pin_last_verified_at           = v_now,
      pin_active_attempt_consumed_at = v_now,
      updated_at                     = v_now
  WHERE uss.user_id = p_user_id;

  RETURN QUERY SELECT TRUE, 'OK'::TEXT, v_row.pin_version, v_row.pin_auth_generation;
END;
$$;

-- 6D. Atomic Set / Replace User PIN (Called ONLY after server-verified reauthentication)
--     Increments BOTH `pin_version` and `pin_auth_generation` and clears active
--     attempt reservations so in-flight old-PIN checks and prior PIN authorizations
--     are immediately invalidated.
CREATE OR REPLACE FUNCTION public.wsd_set_user_pin(
  p_user_id            UUID,
  p_pin_hash           TEXT,
  p_pin_salt           TEXT,
  p_pin_iterations     INTEGER,
  p_pin_hash_algorithm TEXT DEFAULT 'pbkdf2_hmac_sha256_v1'
)
RETURNS TABLE (
  out_pin_version         SMALLINT,
  out_pin_auth_generation INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now         CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_clean_hash  TEXT := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_pin_hash, '')));
  v_clean_salt  TEXT := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_pin_salt, '')));
  v_version     SMALLINT;
  v_generation  INTEGER;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;
  IF v_clean_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid p_pin_hash (expected 64-char lowercase hex)';
  END IF;
  IF v_clean_salt !~ '^[0-9a-f]{32,128}$' THEN
    RAISE EXCEPTION 'Invalid p_pin_salt (expected 32..128-char lowercase hex)';
  END IF;
  IF p_pin_iterations IS NULL OR p_pin_iterations < 100000 OR p_pin_iterations > 1000000 THEN
    RAISE EXCEPTION 'Invalid p_pin_iterations';
  END IF;
  IF p_pin_hash_algorithm IS DISTINCT FROM 'pbkdf2_hmac_sha256_v1' THEN
    RAISE EXCEPTION 'Unsupported p_pin_hash_algorithm';
  END IF;

  INSERT INTO public.user_security_state AS uss (
    user_id,
    pin_hash,
    pin_hash_algorithm,
    pin_salt,
    pin_iterations,
    pin_version,
    pin_auth_generation,
    pin_set_at,
    pin_failed_attempts,
    pin_locked_until,
    pin_active_attempt_id,
    pin_active_attempt_version,
    pin_active_attempt_expires_at,
    pin_active_attempt_consumed_at,
    created_at,
    updated_at
  )
  VALUES (
    p_user_id,
    v_clean_hash,
    p_pin_hash_algorithm,
    v_clean_salt,
    p_pin_iterations,
    1,
    1,
    v_now,
    0,
    NULL,
    NULL,
    NULL,
    NULL,
    NULL,
    v_now,
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE
  SET pin_hash                       = EXCLUDED.pin_hash,
      pin_hash_algorithm             = EXCLUDED.pin_hash_algorithm,
      pin_salt                       = EXCLUDED.pin_salt,
      pin_iterations                 = EXCLUDED.pin_iterations,
      pin_version                    = LEAST(32767, uss.pin_version + 1)::SMALLINT,
      pin_auth_generation            = uss.pin_auth_generation + 1,
      pin_set_at                     = v_now,
      pin_failed_attempts            = 0,
      pin_locked_until               = NULL,
      pin_active_attempt_id          = NULL,
      pin_active_attempt_version     = NULL,
      pin_active_attempt_expires_at  = NULL,
      pin_active_attempt_consumed_at = NULL,
      updated_at                     = v_now
  RETURNING uss.pin_version, uss.pin_auth_generation
  INTO v_version, v_generation;

  RETURN QUERY SELECT v_version, v_generation;
END;
$$;

-- 6E. Atomic Permanent Single-Session Revocation (No Fixed Expiry; Automatic Pruning Disabled)
--     - Does NOT invalidate unrelated devices (keyed by `session_id`).
--     - Preserves revocation permanently regardless of elapsed time or failed
--       Supabase `admin.signOut` (covers refreshed access tokens sharing the
--       same `session_id` indefinitely).
--     - Tracks monotonic confirmation (`FALSE` -> `TRUE` only; NEVER downgrades).
--     - Automatic pruning is intentionally disabled (`wsd_prune_expired_revoked_sessions`
--       is omitted) until permanent upstream invalidation can be proven safely.
--     - NEVER modifies or deletes Supabase-managed `auth.sessions`.
CREATE OR REPLACE FUNCTION public.wsd_revoke_user_session(
  p_user_id                          UUID,
  p_session_id                       TEXT,
  p_reason                           TEXT DEFAULT 'logout',
  p_permanent_invalidation_confirmed BOOLEAN DEFAULT FALSE,
  p_invalidation_source              TEXT DEFAULT NULL
)
RETURNS TABLE (
  out_session_id                          TEXT,
  out_revoked_at                          TIMESTAMPTZ,
  out_permanent_invalidation_confirmed    BOOLEAN,
  out_permanent_invalidation_confirmed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now          CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_clean_sid    TEXT := pg_catalog.btrim(COALESCE(p_session_id, ''));
  v_clean_reason TEXT := pg_catalog.btrim(COALESCE(p_reason, 'logout'));
  v_confirmed    BOOLEAN := COALESCE(p_permanent_invalidation_confirmed, FALSE);
  v_source       TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_invalidation_source, '')), '');
  v_confirmed_at TIMESTAMPTZ;
  v_existing     public.revoked_user_sessions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;
  IF pg_catalog.length(v_clean_sid) < 8 OR pg_catalog.length(v_clean_sid) > 128 THEN
    RAISE EXCEPTION 'Invalid p_session_id';
  END IF;
  IF v_confirmed AND v_source IS NULL THEN
    RAISE EXCEPTION 'p_invalidation_source is required when p_permanent_invalidation_confirmed is TRUE';
  END IF;
  IF NOT v_confirmed AND v_source IS NOT NULL THEN
    RAISE EXCEPTION 'p_invalidation_source must be NULL when p_permanent_invalidation_confirmed is FALSE';
  END IF;

  v_confirmed_at := CASE WHEN v_confirmed THEN v_now ELSE NULL END;

  SELECT rus.*
  INTO v_existing
  FROM public.revoked_user_sessions AS rus
  WHERE rus.session_id = v_clean_sid
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'Session ID belongs to a different user';
    END IF;

    UPDATE public.revoked_user_sessions AS rus
    SET permanent_invalidation_confirmed = (rus.permanent_invalidation_confirmed OR v_confirmed),
        permanent_invalidation_confirmed_at = CASE
          WHEN rus.permanent_invalidation_confirmed THEN rus.permanent_invalidation_confirmed_at
          WHEN v_confirmed THEN GREATEST(rus.revoked_at, v_now)
          ELSE NULL
        END,
        permanent_invalidation_source = CASE
          WHEN rus.permanent_invalidation_confirmed THEN rus.permanent_invalidation_source
          WHEN v_confirmed THEN v_source
          ELSE NULL
        END
    WHERE rus.session_id = v_clean_sid
    RETURNING
      rus.session_id,
      rus.revoked_at,
      rus.permanent_invalidation_confirmed,
      rus.permanent_invalidation_confirmed_at
    INTO
      out_session_id,
      out_revoked_at,
      out_permanent_invalidation_confirmed,
      out_permanent_invalidation_confirmed_at;

    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.revoked_user_sessions AS rus (
    session_id,
    user_id,
    revoked_at,
    reason,
    permanent_invalidation_confirmed,
    permanent_invalidation_confirmed_at,
    permanent_invalidation_source
  )
  VALUES (
    v_clean_sid,
    p_user_id,
    v_now,
    v_clean_reason,
    v_confirmed,
    v_confirmed_at,
    v_source
  )
  ON CONFLICT (session_id) DO UPDATE
  SET permanent_invalidation_confirmed = (rus.permanent_invalidation_confirmed OR EXCLUDED.permanent_invalidation_confirmed),
      permanent_invalidation_confirmed_at = CASE
        WHEN rus.permanent_invalidation_confirmed THEN rus.permanent_invalidation_confirmed_at
        WHEN EXCLUDED.permanent_invalidation_confirmed THEN GREATEST(rus.revoked_at, EXCLUDED.permanent_invalidation_confirmed_at)
        ELSE NULL
      END,
      permanent_invalidation_source = CASE
        WHEN rus.permanent_invalidation_confirmed THEN rus.permanent_invalidation_source
        WHEN EXCLUDED.permanent_invalidation_confirmed THEN EXCLUDED.permanent_invalidation_source
        ELSE NULL
      END
  WHERE rus.user_id = EXCLUDED.user_id
  RETURNING
    rus.session_id,
    rus.revoked_at,
    rus.permanent_invalidation_confirmed,
    rus.permanent_invalidation_confirmed_at
  INTO
    out_session_id,
    out_revoked_at,
    out_permanent_invalidation_confirmed,
    out_permanent_invalidation_confirmed_at;

  IF out_session_id IS NULL THEN
    RAISE EXCEPTION 'Session ID conflict with another user';
  END IF;

  RETURN NEXT;
END;
$$;

-- 6F. Atomic Session Cutoff & Fresh Admin Auth Enforcement (Monotonic)
CREATE OR REPLACE FUNCTION public.wsd_set_session_cutoff(
  p_user_id                  UUID,
  p_revoke_all_sessions      BOOLEAN DEFAULT FALSE,
  p_require_fresh_admin_auth BOOLEAN DEFAULT FALSE,
  p_cutoff_at                TIMESTAMPTZ DEFAULT pg_catalog.now()
)
RETURNS TABLE (
  out_session_valid_after    TIMESTAMPTZ,
  out_admin_fresh_auth_after TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_now    CONSTANT TIMESTAMPTZ := pg_catalog.now();
  v_cutoff CONSTANT TIMESTAMPTZ := COALESCE(p_cutoff_at, v_now);
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;
  IF NOT COALESCE(p_revoke_all_sessions, FALSE)
     AND NOT COALESCE(p_require_fresh_admin_auth, FALSE) THEN
    RAISE EXCEPTION 'At least one cutoff flag must be TRUE';
  END IF;

  INSERT INTO public.user_security_state AS uss (
    user_id,
    session_valid_after,
    admin_fresh_auth_after,
    created_at,
    updated_at
  )
  VALUES (
    p_user_id,
    CASE WHEN p_revoke_all_sessions      THEN v_cutoff ELSE NULL END,
    CASE WHEN p_require_fresh_admin_auth THEN v_cutoff ELSE NULL END,
    v_now,
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE
  SET session_valid_after = CASE
        WHEN p_revoke_all_sessions THEN
          GREATEST(COALESCE(uss.session_valid_after, v_cutoff), v_cutoff)
        ELSE uss.session_valid_after
      END,
      admin_fresh_auth_after = CASE
        WHEN p_require_fresh_admin_auth THEN
          GREATEST(COALESCE(uss.admin_fresh_auth_after, v_cutoff), v_cutoff)
        ELSE uss.admin_fresh_auth_after
      END,
      updated_at = v_now
  RETURNING uss.session_valid_after, uss.admin_fresh_auth_after
  INTO out_session_valid_after, out_admin_fresh_auth_after;

  RETURN NEXT;
END;
$$;

-- 6G. Single-Round-Trip Session & Security Status Read RPC (NEVER returns pin_hash or pin_salt)
CREATE OR REPLACE FUNCTION public.wsd_check_session_security(
  p_user_id    UUID,
  p_session_id TEXT DEFAULT NULL
)
RETURNS TABLE (
  out_is_session_revoked          BOOLEAN,
  out_session_valid_after         TIMESTAMPTZ,
  out_admin_fresh_auth_after      TIMESTAMPTZ,
  out_has_pin                     BOOLEAN,
  out_pin_version                 SMALLINT,
  out_pin_auth_generation         INTEGER,
  out_pin_locked_until            TIMESTAMPTZ,
  out_email_ownership_verified_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_clean_sid   TEXT := NULLIF(pg_catalog.btrim(COALESCE(p_session_id, '')), '');
  v_revoked     BOOLEAN := FALSE;
  v_row         public.user_security_state%ROWTYPE;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;

  IF v_clean_sid IS NOT NULL THEN
    -- Permanent fail-closed check: never expires after a fixed retention period.
    SELECT EXISTS (
      SELECT 1
      FROM public.revoked_user_sessions AS rus
      WHERE rus.session_id = v_clean_sid
        AND rus.user_id = p_user_id
    )
    INTO v_revoked;
  END IF;

  SELECT uss.*
  INTO v_row
  FROM public.user_security_state AS uss
  WHERE uss.user_id = p_user_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      v_revoked,
      NULL::TIMESTAMPTZ,
      NULL::TIMESTAMPTZ,
      FALSE,
      0::SMALLINT,
      0,
      NULL::TIMESTAMPTZ,
      NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  RETURN QUERY SELECT
    v_revoked,
    v_row.session_valid_after,
    v_row.admin_fresh_auth_after,
    (v_row.pin_hash IS NOT NULL),
    v_row.pin_version,
    v_row.pin_auth_generation,
    v_row.pin_locked_until,
    v_row.email_ownership_verified_at;
END;
$$;

-- 6H. Validated Append-Only Audit Log Writer (Strict Non-Sensitive Metadata Key Allowlist)
CREATE OR REPLACE FUNCTION public.wsd_write_security_audit_log(
  p_event_type     TEXT,
  p_outcome        TEXT,
  p_actor_user_id  UUID DEFAULT NULL,
  p_target_user_id UUID DEFAULT NULL,
  p_session_id     TEXT DEFAULT NULL,
  p_runtime        TEXT DEFAULT 'unknown',
  p_reason_code    TEXT DEFAULT NULL,
  p_metadata       JSONB DEFAULT '{}'::jsonb
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict error
DECLARE
  v_allowed_keys CONSTANT TEXT[] := ARRAY[
    'scope',
    'attempts',
    'remaining_attempts',
    'retry_after_seconds',
    'pin_version',
    'pin_auth_generation',
    'pin_iterations',
    'pin_hash_algorithm',
    'revocation_reason',
    'cutoff_type',
    'http_status',
    'env',
    'method',
    'endpoint'
  ];
  v_meta         JSONB := COALESCE(p_metadata, '{}'::jsonb);
  v_entry        RECORD;
  v_id           BIGINT;
BEGIN
  IF pg_catalog.jsonb_typeof(v_meta) <> 'object' THEN
    RAISE EXCEPTION 'p_metadata must be a JSON object';
  END IF;

  -- Enforce strict allowlist and scalar-only non-sensitive values
  FOR v_entry IN
    SELECT key, value
    FROM pg_catalog.jsonb_each(v_meta)
  LOOP
    IF NOT (v_entry.key = ANY(v_allowed_keys)) THEN
      RAISE EXCEPTION 'Unapproved audit metadata key: "%"', v_entry.key;
    END IF;
    IF pg_catalog.jsonb_typeof(v_entry.value) NOT IN ('string', 'number', 'boolean', 'null') THEN
      RAISE EXCEPTION 'Audit metadata key "%" must be a scalar value', v_entry.key;
    END IF;
    IF pg_catalog.jsonb_typeof(v_entry.value) = 'string'
       AND pg_catalog.length(v_entry.value #>> '{}') > 128 THEN
      RAISE EXCEPTION 'Audit metadata key "%" exceeds 128 characters', v_entry.key;
    END IF;
  END LOOP;

  INSERT INTO public.security_audit_logs (
    event_type,
    outcome,
    actor_user_id,
    target_user_id,
    session_id,
    runtime,
    reason_code,
    metadata
  )
  VALUES (
    pg_catalog.btrim(p_event_type),
    p_outcome,
    p_actor_user_id,
    p_target_user_id,
    NULLIF(pg_catalog.btrim(COALESCE(p_session_id, '')), ''),
    COALESCE(p_runtime, 'unknown'),
    NULLIF(pg_catalog.btrim(COALESCE(p_reason_code, '')), ''),
    v_meta
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. LEAST-PRIVILEGE GRANTS (RPC-ONLY WRITES; ZERO CLIENT ACCESS)
-- ----------------------------------------------------------------------------
REVOKE ALL PRIVILEGES ON TABLE
  public.user_security_state,
  public.revoked_user_sessions,
  public.security_rate_limits,
  public.security_audit_logs
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public.security_audit_logs_id_seq
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL PRIVILEGES ON FUNCTION
  public.wsd_consume_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER),
  public.wsd_begin_pin_attempt(UUID, INTEGER, INTEGER, INTEGER),
  public.wsd_complete_pin_success(UUID, UUID, SMALLINT),
  public.wsd_set_user_pin(UUID, TEXT, TEXT, INTEGER, TEXT),
  public.wsd_revoke_user_session(UUID, TEXT, TEXT, BOOLEAN, TEXT),
  public.wsd_set_session_cutoff(UUID, BOOLEAN, BOOLEAN, TIMESTAMPTZ),
  public.wsd_check_session_security(UUID, TEXT),
  public.wsd_write_security_audit_log(TEXT, TEXT, UUID, UUID, TEXT, TEXT, TEXT, JSONB),
  public.wsd_prevent_security_audit_log_mutation()
FROM PUBLIC, anon, authenticated, service_role;

-- Minimize service_role direct table privileges:
--   * ZERO direct table privileges on `user_security_state`,
--     `revoked_user_sessions`, and `security_rate_limits` (RPC-only access;
--     prevents direct reads of `pin_hash`/`pin_salt`, bypassing atomic locks,
--     or deleting/pruning revoked sessions).
--   * `SELECT`-only on `security_audit_logs` for read-only audit queries
--     (writes MUST go through `wsd_write_security_audit_log`).
GRANT SELECT ON TABLE public.security_audit_logs TO service_role;

-- Grant EXECUTE ONLY on the 8 approved security RPCs to `service_role`
-- (automatic pruning is disabled; trigger function is NOT executable by service_role)
GRANT EXECUTE ON FUNCTION
  public.wsd_consume_rate_limit(TEXT, TEXT, INTEGER, INTEGER, INTEGER),
  public.wsd_begin_pin_attempt(UUID, INTEGER, INTEGER, INTEGER),
  public.wsd_complete_pin_success(UUID, UUID, SMALLINT),
  public.wsd_set_user_pin(UUID, TEXT, TEXT, INTEGER, TEXT),
  public.wsd_revoke_user_session(UUID, TEXT, TEXT, BOOLEAN, TEXT),
  public.wsd_set_session_cutoff(UUID, BOOLEAN, BOOLEAN, TIMESTAMPTZ),
  public.wsd_check_session_security(UUID, TEXT),
  public.wsd_write_security_audit_log(TEXT, TEXT, UUID, UUID, TEXT, TEXT, TEXT, JSONB)
TO service_role;

-- ----------------------------------------------------------------------------
-- 8. PRE-COMMIT SELF-VERIFICATION ASSERTIONS (FAIL-CLOSED)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl       text;
  v_role      text;
  v_priv      text;
  v_col       record;
  v_fn_sig    text;
  v_rls_ok    boolean;
  v_force_ok  boolean;
  v_secdef    boolean;
  v_owner     text;
  v_config    text[];
  v_acl_hit   integer;
BEGIN
  -- 8A. Verify RLS enabled+forced and ZERO table/column privileges for PUBLIC, anon, authenticated
  FOREACH v_tbl IN ARRAY ARRAY[
    'user_security_state',
    'revoked_user_sessions',
    'security_rate_limits',
    'security_audit_logs'
  ]
  LOOP
    SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rls_ok, v_force_ok
    FROM pg_catalog.pg_class AS c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname = v_tbl
      AND c.relkind = 'r';

    IF NOT COALESCE(v_rls_ok, FALSE) OR NOT COALESCE(v_force_ok, FALSE) THEN
      RAISE EXCEPTION 'ASSERTION FAILED: RLS not enabled+forced on public.%', v_tbl;
    END IF;

    SELECT pg_catalog.count(*)
    INTO v_acl_hit
    FROM pg_catalog.pg_class AS c,
         LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, ARRAY[]::aclitem[])) AS a
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relname = v_tbl
      AND a.grantee = 0;

    IF v_acl_hit > 0 THEN
      RAISE EXCEPTION 'ASSERTION FAILED: PUBLIC has ACL grants on public.%', v_tbl;
    END IF;

    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
        IF pg_catalog.has_table_privilege(v_role, 'public.' || v_tbl, v_priv) THEN
          RAISE EXCEPTION 'ASSERTION FAILED: Role "%" has % on public.%', v_role, v_priv, v_tbl;
        END IF;
      END LOOP;

      FOR v_col IN
        SELECT attname
        FROM pg_catalog.pg_attribute
        WHERE attrelid = ('public.' || v_tbl)::regclass
          AND attnum > 0
          AND NOT attisdropped
      LOOP
        IF pg_catalog.has_column_privilege(v_role, 'public.' || v_tbl, v_col.attname, 'SELECT')
           OR pg_catalog.has_column_privilege(v_role, 'public.' || v_tbl, v_col.attname, 'INSERT')
           OR pg_catalog.has_column_privilege(v_role, 'public.' || v_tbl, v_col.attname, 'UPDATE') THEN
          RAISE EXCEPTION 'ASSERTION FAILED: Role "%" has column privilege on public.%.%', v_role, v_tbl, v_col.attname;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;

  -- 8B. Verify RPC-only minimal `service_role` privileges (zero direct table or column
  --     privileges on user_security_state, revoked_user_sessions, security_rate_limits;
  --     SELECT-only on security_audit_logs)
  FOREACH v_tbl IN ARRAY ARRAY['user_security_state', 'revoked_user_sessions', 'security_rate_limits'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
      IF pg_catalog.has_table_privilege('service_role', 'public.' || v_tbl, v_priv) THEN
        RAISE EXCEPTION 'ASSERTION FAILED: service_role must use RPC-only access on public.% (found %)', v_tbl, v_priv;
      END IF;
    END LOOP;

    FOR v_col IN
      SELECT attname
      FROM pg_catalog.pg_attribute
      WHERE attrelid = ('public.' || v_tbl)::regclass
        AND attnum > 0
        AND NOT attisdropped
    LOOP
      IF pg_catalog.has_column_privilege('service_role', 'public.' || v_tbl, v_col.attname, 'SELECT')
         OR pg_catalog.has_column_privilege('service_role', 'public.' || v_tbl, v_col.attname, 'INSERT')
         OR pg_catalog.has_column_privilege('service_role', 'public.' || v_tbl, v_col.attname, 'UPDATE') THEN
        RAISE EXCEPTION 'ASSERTION FAILED: service_role has direct column privilege on public.%.%', v_tbl, v_col.attname;
      END IF;
    END LOOP;
  END LOOP;

  FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
    IF pg_catalog.has_table_privilege('service_role', 'public.security_audit_logs', v_priv) THEN
      RAISE EXCEPTION 'ASSERTION FAILED: service_role must not have direct % on public.security_audit_logs', v_priv;
    END IF;
  END LOOP;

  FOR v_col IN
    SELECT attname
    FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.security_audit_logs'::regclass
      AND attnum > 0
      AND NOT attisdropped
  LOOP
    IF pg_catalog.has_column_privilege('service_role', 'public.security_audit_logs', v_col.attname, 'INSERT')
       OR pg_catalog.has_column_privilege('service_role', 'public.security_audit_logs', v_col.attname, 'UPDATE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED: service_role has direct write column privilege on public.security_audit_logs.%', v_col.attname;
    END IF;
  END LOOP;

  IF NOT pg_catalog.has_table_privilege('service_role', 'public.security_audit_logs', 'SELECT') THEN
    RAISE EXCEPTION 'ASSERTION FAILED: service_role missing read-only SELECT on public.security_audit_logs';
  END IF;

  -- Sequence must NOT be directly accessible to PUBLIC/anon/authenticated/service_role
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF pg_catalog.has_sequence_privilege(v_role, 'public.security_audit_logs_id_seq', 'USAGE')
       OR pg_catalog.has_sequence_privilege(v_role, 'public.security_audit_logs_id_seq', 'UPDATE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED: Role "%" has direct sequence privilege on security_audit_logs_id_seq', v_role;
    END IF;
  END LOOP;

  -- 8C. Verify permanent revocation guarantees (no `expires_at` column; automatic pruning disabled)
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'revoked_user_sessions'
      AND column_name = 'expires_at'
  ) THEN
    RAISE EXCEPTION 'ASSERTION FAILED: public.revoked_user_sessions must not have fixed-expiry column expires_at';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname = 'wsd_prune_expired_revoked_sessions'
  ) THEN
    RAISE EXCEPTION 'ASSERTION FAILED: automatic pruning RPC wsd_prune_expired_revoked_sessions must be disabled/absent';
  END IF;

  -- 8D. Verify ownership (`postgres`), SECURITY DEFINER, empty search_path, non-NULL proacl,
  --     and EXECUTE grants on all 9 security functions
  FOREACH v_fn_sig IN ARRAY ARRAY[
    'public.wsd_consume_rate_limit(text,text,integer,integer,integer)',
    'public.wsd_begin_pin_attempt(uuid,integer,integer,integer)',
    'public.wsd_complete_pin_success(uuid,uuid,smallint)',
    'public.wsd_set_user_pin(uuid,text,text,integer,text)',
    'public.wsd_revoke_user_session(uuid,text,text,boolean,text)',
    'public.wsd_set_session_cutoff(uuid,boolean,boolean,timestamp with time zone)',
    'public.wsd_check_session_security(uuid,text)',
    'public.wsd_write_security_audit_log(text,text,uuid,uuid,text,text,text,jsonb)',
    'public.wsd_prevent_security_audit_log_mutation()'
  ]
  LOOP
    SELECT p.prosecdef, pg_catalog.pg_get_userbyid(p.proowner), p.proconfig
    INTO v_secdef, v_owner, v_config
    FROM pg_catalog.pg_proc AS p
    WHERE p.oid = v_fn_sig::regprocedure;

    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % owner is "%" (expected "postgres")', v_fn_sig, v_owner;
    END IF;
    IF NOT COALESCE(v_secdef, FALSE) THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % is not SECURITY DEFINER', v_fn_sig;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(COALESCE(v_config, ARRAY[]::text[])) AS cfg
      WHERE cfg IN ('search_path=', 'search_path=""')
    ) THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % missing empty search_path (proconfig=%)', v_fn_sig, v_config;
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc AS p
      WHERE p.oid = v_fn_sig::regprocedure AND p.proacl IS NULL
    ) THEN
      RAISE EXCEPTION 'ASSERTION FAILED: % has NULL proacl (default PUBLIC EXECUTE)', v_fn_sig;
    END IF;
    IF pg_catalog.has_function_privilege('public', v_fn_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('anon', v_fn_sig, 'EXECUTE')
       OR pg_catalog.has_function_privilege('authenticated', v_fn_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED: PUBLIC or client role has EXECUTE on %', v_fn_sig;
    END IF;
    IF v_fn_sig <> 'public.wsd_prevent_security_audit_log_mutation()'
       AND NOT pg_catalog.has_function_privilege('service_role', v_fn_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED: service_role missing EXECUTE on %', v_fn_sig;
    END IF;
    IF v_fn_sig = 'public.wsd_prevent_security_audit_log_mutation()'
       AND pg_catalog.has_function_privilege('service_role', v_fn_sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'ASSERTION FAILED: trigger function % must not grant EXECUTE to service_role', v_fn_sig;
    END IF;
  END LOOP;

  RAISE NOTICE 'ALL PHASE 03.2.4E.2A.1 PRE-COMMIT ASSERTIONS PASSED.';
END
$$;

-- ============================================================================
-- DEFAULT DRY-RUN SAFETY: ROLLBACK!
--   * Execute FIRST as-is to validate DDL, constraints, RPCs, privileges, and
--     all fail-closed assertions with ZERO side effects.
--   * ONLY after owner approval & clean dry-run, change `ROLLBACK;` below to
--     `COMMIT;` and run ONCE in DEV project `nsneeisugsqdymbadkeh`.
-- ============================================================================
ROLLBACK;
-- COMMIT;
