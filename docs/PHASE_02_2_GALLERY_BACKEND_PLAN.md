# WSD APP — Phase 02.2: Photo Gallery Backend Integration Plan (Supabase + Cloudflare R2)

> **Status:** Planning Document Only.
> No Cloudflare R2 integration, server endpoints, or database migrations have been executed in Phase 02.1.2. Gallery UI remains strictly in isolated preview mode until Phase 02.2 is authorized.

---

## 1. Hybrid Architecture Overview

Phase 02.2 separates relational metadata & access control from high-volume media storage so WSD APP stays fast, cost-efficient, and backward compatible:

| Responsibility | Platform | Scope |
| --- | --- | --- |
| **Authentication & Authorization** | **Supabase Auth + RBAC/RLS** | Existing user sessions, `admin` vs `user` role verification, and database Row Level Security |
| **Album & Photo Metadata** | **Supabase PostgreSQL** | `gallery_albums`, `gallery_photos`, ordering, event dates, captions, publication status, and byte-level storage accounting |
| **Gallery Media Objects** | **Cloudflare R2 (S3-Compatible)** | Gallery display images, album covers, and thumbnails (`WebP`) |
| **Existing App Storage (Preserved)** | **Existing Supabase Storage** | **Untouched** — all existing unrelated features (user avatars, monk portraits, certificates, reports, backups, etc.) continue using existing Supabase Storage without modification |

---

## 2. Database Schema (Supabase PostgreSQL)

### Table: `public.gallery_albums`
Stores album metadata, visibility state, event date (used for dynamic year filters), and cover reference.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key, `default gen_random_uuid()` |
| `title_km` | `text` | `not null` |
| `title_en` | `text` | Nullable, fallback to `title_km` |
| `description_km` | `text` | Nullable |
| `description_en` | `text` | Nullable |
| `event_date` | `date` | `not null` (drives chronological sorting and dynamic year filter chips) |
| `status` | `text` | `not null default 'draft' check (status in ('draft', 'published'))` |
| `cover_photo_id` | `uuid` | Nullable FK referencing `gallery_photos(id) on delete set null` |
| `cover_object_key` | `text` | Nullable denormalized R2 key for fast library cover delivery |
| `created_by` | `uuid` | References authenticated admin profile |
| `created_at` | `timestamptz` | `default now()` |
| `updated_at` | `timestamptz` | `default now()` (maintained by trigger) |

Indexes:
- `idx_gallery_albums_status_event_date` on `(status, event_date desc)`
- `idx_gallery_albums_event_year` on `(extract(year from event_date))`

### Table: `public.gallery_photos`
Stores ordered photographs for each album, Cloudflare R2 object keys, dimensions, and total stored bytes for quota enforcement.

| Column | Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key, `default gen_random_uuid()` |
| `album_id` | `uuid` | `not null references public.gallery_albums(id) on delete cascade` |
| `visibility` | `text` | `not null default 'draft' check (visibility in ('draft', 'published'))` (kept in sync with parent album status) |
| `display_key` | `text` | `not null` — R2 object key for display-optimized WebP |
| `thumb_key` | `text` | `not null` — R2 object key for 480px WebP thumbnail |
| `cover_key` | `text` | Nullable — optional 800px WebP cover derivative when selected as album cover |
| `caption_km` | `text` | Nullable |
| `caption_en` | `text` | Nullable |
| `width` | `integer` | Nullable (prevents cumulative layout shift) |
| `height` | `integer` | Nullable |
| `display_bytes` | `bigint` | `not null default 0` |
| `thumb_bytes` | `bigint` | `not null default 0` |
| `total_bytes` | `bigint` | Generated/stored sum (`display_bytes + thumb_bytes + coalesce(cover_bytes, 0)`) used for 8 GB / 9 GB quota tracking |
| `sort_order` | `integer` | `not null default 0` |
| `created_at` | `timestamptz` | `default now()` |

Indexes:
- `idx_gallery_photos_album_order` on `(album_id, sort_order asc, created_at asc)`
- `idx_gallery_photos_visibility` on `(visibility)`

---

## 3. Cloudflare R2 Media Storage & Private Draft Access

### Bucket & Key Structure
Use a dedicated Cloudflare R2 bucket (e.g., `wsd-gallery-media`) strictly for Photo Gallery assets. Never expose bucket listing publicly.

- **Published objects (served via Cloudflare CDN / custom domain with immutable cache headers):**
  - Display WebP: `published/albums/{album_id}/display/{photo_id}.webp`
  - Thumbnail WebP: `published/albums/{album_id}/thumbs/{photo_id}.webp`
  - Album cover WebP: `published/albums/{album_id}/covers/{photo_id}.webp`
- **Private draft objects (never exposed via public CDN URL):**
  - Display WebP: `drafts/albums/{album_id}/display/{photo_id}.webp`
  - Thumbnail WebP: `drafts/albums/{album_id}/thumbs/{photo_id}.webp`
  - Album cover WebP: `drafts/albums/{album_id}/covers/{photo_id}.webp`

### Private Draft Authorization Model
Draft albums and their images MUST remain inaccessible to unauthenticated users and normal (`role = 'user'`) accounts, even if an object key is guessed:
1. Keep the R2 bucket **private by default** (no direct public access to `drafts/*`).
2. For **published** albums: serve `published/*` through a Cloudflare Worker / public route bound only to the `published/` prefix (or signed CDN URL) with `Cache-Control: public, max-age=31536000, immutable`.
3. For **draft** albums: require server-authorized access — backend verifies the caller's Supabase JWT and confirms `role = 'admin'`, then either:
   - Issues short-lived **R2 presigned GET URLs** (TTL `5–10 minutes`, `Cache-Control: private, no-store`), OR
   - Streams bytes via an authenticated backend proxy route (`GET /api/gallery/private-media/:photoId`).
4. **Publish / Unpublish transitions:**
   - When an admin switches an album between `draft` and `published`, the backend copies/moves objects between `drafts/` and `published/` (or updates route authorization) and updates `gallery_photos.visibility` inside a single audited operation so private drafts never leak through public URLs.
5. **Deletion cleanup:**
   - Deleting a photo or album removes all associated R2 objects (`display_key`, `thumb_key`, `cover_key`) via the backend R2 client and updates storage totals cleanly.

---

## 4. Optimized WebP Pipeline & Lazy Loading

To keep mobile browsing fast on Cambodian cellular networks and maximize storage efficiency:
1. **Client-side pre-optimization (before upload):**
   - Decode EXIF orientation cleanly via `createImageBitmap`.
   - Convert photos into optimized **WebP** derivatives:
     - **Display image:** max long edge `1600px`, quality `0.82` (~140–320 KB).
     - **Album cover derivative (when selected):** max long edge `800px`, quality `0.80` (~60–120 KB).
     - **Grid thumbnail:** max long edge `480px`, quality `0.75` (~20–50 KB).
   - Wire upload progress directly into `AlbumEditorSheet`'s existing progress bar UI.
2. **Client-side rendering & lazy loading:**
   - Album library covers and Album Detail grids load `thumb_key` / `cover_key` with native `loading="lazy"` and `decoding="async"` plus explicit aspect-ratio containers (`aspect-[4/3]`) to prevent layout shift.
   - Full-screen `PhotoLightbox` loads `display_key` on demand and prefetches only the immediate adjacent (`index - 1`, `index + 1`) display images.

---

## 5. Storage Quota Safeguards (8 GB Warning / 9 GB Hard Limit)

To stay safely within Cloudflare R2's 10 GB free-tier allowance with predictable operational headroom:

| Threshold | Exact Limit | Enforcement Behavior |
| --- | --- | --- |
| **Warning Level** | **8 GB** (`8 * 1024^3` bytes = `8,589,934,592` bytes) | Admin Gallery UI displays a calm amber storage notice showing used space (`X.XX GB / 9.00 GB`) and recommending cleanup or archiving. Uploads remain allowed. |
| **Hard Upload Limit** | **9 GB** (`9 * 1024^3` bytes = `9,663,676,416` bytes) | **Server-side upload endpoints reject new uploads with HTTP `413` / `507` (`STORAGE_LIMIT_REACHED`)** whenever `current_used_bytes + incoming_upload_bytes > 9 GB`. Admin UI disables new photo uploads and prompts removing unused drafts/albums. |

Implementation notes:
- Maintain fast authoritative usage via `SELECT COALESCE(SUM(total_bytes), 0) FROM public.gallery_photos` backed by a periodic R2 bucket reconciliation check so orphaned objects are detected and counted.
- Never rely solely on client-side checks — the **9 GB upload cap MUST be enforced server-side** before issuing presigned PUT URLs or accepting multipart uploads.

---

## 6. Security, Server-Side Credentials & Upload Validation

1. **Strict Server-Side Credentials:**
   - Store `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, and `R2_PUBLIC_BASE_URL` strictly in server-side environment variables (e.g., `.env` / deployment secrets).
   - **Never** prefix R2 credentials with `VITE_` or expose them to the browser bundle.
2. **Server-Side Upload Validation:**
   - Authenticate every write request via the existing Supabase JWT middleware and verify `role === 'admin'`.
   - Enforce allowed MIME types (`image/webp`, `image/jpeg`, `image/png`, `image/avif`) and verify file magic bytes on server-handled uploads (or enforce `Content-Type` & `Content-Length` constraints on presigned PUT URLs).
   - Enforce per-file size caps (e.g., max `2 MB` per optimized display WebP, max `250 KB` per thumbnail WebP, max `30` photos per batch).
   - Enforce the **9 GB** global gallery storage limit prior to every upload.
   - Generate server-controlled UUID object keys (`albums/{albumId}/.../{photoId}.webp`) — never trust user-supplied filenames or path segments.
3. **Supabase RLS Protection:**
   - `gallery_albums`: `SELECT` restricted to `status = 'published'` for non-admins; full CRUD for verified admins only.
   - `gallery_photos`: `SELECT` restricted to rows whose parent album has `status = 'published'` for non-admins; full CRUD for verified admins only.

---

## 7. Planned API Endpoints & Rollout Scope (Phase 02.2)

When Phase 02.2 is approved, wire `src/lib/apiClient.ts` to replace `createInitialPreviewAlbums()`:
- `GET /api/gallery/albums` — published albums for normal users; all albums (with short-lived signed cover URLs for drafts) + storage usage summary for verified admins.
- `GET /api/gallery/albums/:id` — album detail + ordered photos (403/404 if non-admin requests a draft).
- `GET /api/gallery/storage-status` — admin-only usage telemetry (`usedBytes`, `warningBytes: 8 GB`, `limitBytes: 9 GB`, `status: 'ok' | 'warning' | 'limit_reached'`).
- `POST /api/gallery/albums` — admin-only album creation.
- `PATCH /api/gallery/albums/:id` — admin-only metadata, cover selection, photo ordering, and draft/published status transition (including R2 prefix transition).
- `POST /api/gallery/albums/:id/photos/upload-url` (or multipart upload) — admin-only quota + MIME + size validation before issuing constrained R2 upload URLs.
- `POST /api/gallery/albums/:id/photos/commit` — admin-only metadata commit after verifying uploaded R2 objects & exact byte sizes.
- `DELETE /api/gallery/albums/:id` & `DELETE /api/gallery/photos/:photoId` — admin-only DB + R2 object cleanup.

### Preserved Systems Guarantee
- Existing Supabase Storage buckets, URLs, and upload flows for non-gallery features remain completely unchanged.
- Existing authentication, financial records, benefactors, name lists, calendar, certificates, offline sync, PWA, and Capacitor flows remain unaffected.
