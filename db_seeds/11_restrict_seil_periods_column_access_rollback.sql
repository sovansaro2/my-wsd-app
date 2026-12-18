-- ============================================================================
-- WSD APP v1.2.0 — Phase 04.4.7 Rollback
-- Rollback for: 11_restrict_seil_periods_column_access.sql
--
-- Choose the appropriate rollback block for the target environment:
--   - Block A (DEV `nsneeisugsqdymbadkeh`): restores pre-migration DEV state
--     (`relacl = {postgres=arwdDxtm/postgres,service_role=arwd/postgres}`).
--   - Block B (Production `vstwhhuqgeimssqxfmij` emergency rollback): restores
--     table-level SELECT for `anon, authenticated` if rolling back live traffic
--     to legacy static Worker #39 (`d5e87081-3235-4426-8ef1-d3069a7971f0`).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Block A: DEV Rollback (restores exact pre-Phase 04.4.7 DEV grants)
-- ----------------------------------------------------------------------------
BEGIN;

REVOKE ALL PRIVILEGES ON TABLE public.seil_periods FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.seil_periods TO service_role;

COMMIT;

-- ----------------------------------------------------------------------------
-- Block B: Production Emergency Rollback (uncomment ONLY if rolling back
--          Production to legacy static Worker #39 that reads seil_periods
--          directly via anon/authenticated PostgREST)
-- ----------------------------------------------------------------------------
-- BEGIN;
--
-- REVOKE ALL PRIVILEGES ON TABLE public.seil_periods FROM PUBLIC, anon, authenticated;
-- GRANT SELECT ON TABLE public.seil_periods TO anon, authenticated;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.seil_periods TO service_role;
--
-- COMMIT;
