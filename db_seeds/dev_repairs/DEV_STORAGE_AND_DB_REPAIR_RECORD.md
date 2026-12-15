# WSD APP — DEV Database & Storage Repair Record (Phase 03.2.4B.3B.4)

- **Target Environment**: Supabase DEV ONLY (`nsneeisugsqdymbadkeh`)
- **Database Engine**: PostgreSQL `17.12` (`170012`)
- **Blocked Production Project**: `vstwhhuqgeimssqxfmij` (NEVER connect)
- **Status**: Script 02 Dry Run + COMMIT = **PASS**; Script 03 Dry Run + COMMIT = **PASS** (Zero-Policy Storage Design)

## 1. Confirmed Live DEV Database Security State (Post-Script 02)
- **Public Tables RLS**: All `12` public tables have `relrowsecurity = TRUE`.
- **Public RLS Policies**: All `41` existing policies remain intact.
- **Least-Privilege Matrix**: All `39` table/view role rows match expected least-privilege configuration (`service_role` has exact required CRUD only; `posts` and `public_profiles` have `0` grants).
- **Client Roles (`PUBLIC`, `anon`, `authenticated`)**:
  - Table/view effective privileges: `0` (verified live: direct PostgREST `GET` denied with `HTTP 401` / PostgreSQL `42501` across all `13/13` relations).
  - Column-level effective privileges: `0` (legacy `profiles` column grants revoked).
  - Dangerous privileges (`MAINTAIN`, `TRUNCATE`, `TRIGGER`, `REFERENCES`): `0` for `PUBLIC`, `anon`, `authenticated`, and `service_role`.
- **Profile Trigger & Function**:
  - `public.handle_new_user()`: `SECURITY DEFINER`, `search_path = ''`, client `EXECUTE` revoked.
  - `on_auth_user_created`: enabled (`O`), `AFTER INSERT FOR EACH ROW` on `auth.users`.

## 2. Final Live DEV Storage Configuration (Post-Script 03 — Zero-Policy Design)

| Bucket ID | Public | File Size Limit | Allowed MIME Types |
| :--- | :---: | :---: | :--- |
| `avatars` | `TRUE` | `5 MiB` (`5242880` bytes) | `image/jpeg`, `image/png`, `image/webp` |
| `post_images` | `TRUE` | `5 MiB` (`5242880` bytes) | `image/jpeg`, `image/png`, `image/webp` |
| `payment_qr` | `TRUE` | `2 MiB` (`2097152` bytes) | `image/jpeg`, `image/png`, `image/webp` |
| `structure_portraits` | `TRUE` | `2 MiB` (`2097152` bytes) | `image/jpeg`, `image/png`, `image/webp`, `application/json` |

- **`storage.objects` RLS**: Enabled (`relrowsecurity = TRUE`).
- **`storage.objects` Policies**: **ZERO (`0`)** — all six legacy policies (including the three unsafe inequality `bucket_id <> ...` `FOR ALL` policies) were removed without creating any new `FOR SELECT` policies.
- **Operational & Security Behavior**:
  - Direct public object URLs (`/storage/v1/object/public/<bucket>/<path>`) are served via `storage.buckets.public = TRUE` without requiring `storage.objects` `SELECT` policies.
  - Direct client bucket listing (`POST /storage/v1/object/list/<bucket>`) returns `[]` (`0` accessible objects) across all `4/4` buckets under RLS default-DENY.
  - Direct client `INSERT`/`UPDATE`/`DELETE` operations are strictly default-DENY under RLS.
  - Authorized uploads, manifest operations, and deletions execute exclusively via backend `service_role`.
- **Script Alignment**:
  - `03_dev_storage_policies_repair.sql` aligned to drop all `storage.objects` policies, create zero new policies, and assert `relrowsecurity = TRUE` + `COUNT(*) = 0`.
  - `04_dev_post_repair_verification_and_rollback.sql` aligned so Check 9 verifies `storage.objects` RLS enabled and Check 10 expects `0` rows in `pg_policies`.
