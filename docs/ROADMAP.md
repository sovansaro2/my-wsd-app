# WSD APP development roadmap

**15 December 2026 · Phase 03 core complete · Phase 04A local implementation · Phase 04B next**

The owner accepted `b69eb35` as the Phase 03 core milestone. The local tag `phase-03-core-complete` preserves that commit. Release readiness is tracked separately in the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

## Closeout evidence

The tagged source was exported into an isolated directory without live environment files. A first run with symlinked dependencies triggered Vite font allowlist warnings. Repeating with dependencies inside the export removed those warnings. The final `npm run verify` exited 0.

| Check | Result |
| --- | --- |
| TypeScript, web, Workbox and Express build | Passed. Vite still warns about a chunk over 1,200 kB |
| Regression suites | 187 passed |
| Chrome mock interactions | 23 passed across desktop and mobile |
| Compiled Express smoke test | Missing credentials blocked API access, payments disabled, native preflight accepted |
| Offline shell and client scan | 92 cached entries, zero API or server bundle paths, 113 web files scanned |

These counts describe the clean Git export. The earlier [live report](PHASE_03_LIVE_DEV_ACCEPTANCE.md) used a local workspace that also contained an ignored AI Studio image. No fresh live, Worker deployment or device acceptance is claimed.

## Feature audit and delivery order

Group 1 has synthetic acceptance evidence. Groups 2–4 are source review findings to reproduce with synthetic data. Live acceptance remains separate.

### 1 · Phase 04A · Offline writes and device privacy

[Implementation and test evidence](PHASE_04A.md) covers account and project isolation, legacy quarantine, ordered replay, financial deduplication and Khmer conflict feedback. Preserve unresolved entries. The remaining device checks belong to the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

### 2 · Phase 04B · P0 · Backup, Excel import and financial reconciliation

- [Express](../server/routers/backup.ts) and [Worker](../worker/routes/backup.ts) JSON exports select five datasets. Both use empty arrays when query data is absent without checking each query error. The [backup dialog](../src/components/DataBackupModal.tsx) describes a complete database snapshot. Verify row limits and the advertised scope before relying on these files for recovery.
- The [Excel engine](../server/excelImportEngine.ts) writes in chunks and reports individual sheet outcomes. A mixed result can return HTTP 200. Test partial failures, retries, duplicate detection and replacement recovery. Restrict reset and restore exercises to disposable fixtures.
- Reconcile the same synthetic ledger across [records](../src/components/Records.tsx), [name lists](../src/components/NameLists.tsx), [financial summary](../src/components/FinancialSummaryReport.tsx), donor totals and exported files. Include carry-over, overlapping entries, date boundaries and public versus private amounts.

**Exit tests** — A failing or truncated export cannot be labeled complete. Round-trip a multi-page fixture and compare row counts and totals. A retry cannot duplicate records or hide a failed sheet. Express and Worker return consistent results. High-tier donor amounts remain publicly visible without a PIN. Admin balance protection stays intact.

### 3 · P1 · Daily workflows and Khmer documents

Existing surfaces include the [dashboard](../src/components/Dashboard.tsx), benefactors, monastery history and structure, calendar events, certificates, invitation letters and printable reports. The [calendar](../src/components/BuddhistCalendar.tsx) reads cached events and supports edits. [Worker scheduling](../worker/index.ts) and [push helpers](../src/lib/pushNotifications.ts) need end-to-end coverage beyond the security suite.

Group Khmer and English search, donor sorting, event and portrait updates, calendar dates, notification preferences, document previews, print and sharing. Use fake clocks and push transports. Include both denied and granted permission states. Preserve the existing Liquid Glass layout and the Rajdhani, Battambang, Koulen and Moul font rules.

**Exit tests** — A representative Khmer donor and event flow works on desktop and mobile. No duplicate reminders occur at Phnom Penh date boundaries. Long names and Khmer marks remain legible in exported documents. Cancelling a share or denying permission leaves the app usable.

### 4 · P1 · Gallery persistence and delivery performance

[Photo Gallery](../src/components/PhotoGallery.tsx) and [album editing](../src/components/gallery/AlbumEditorSheet.tsx) use local preview data. [The earlier Supabase and R2 proposal](PHASE_02_2_GALLERY_BACKEND_PLAN.md) is a design document. The reviewed route sets contain no gallery persistence API. Existing portrait support is separate. The current build also flags a large embedded-assets chunk.

Group a mock storage adapter, draft and published visibility, cover selection, failed upload recovery, image sizing and lazy loading. Measure bundle and offline cache cost before and after. Keep the preview isolated until a backend, retention policy and storage budget are approved. Any schema or external storage changes require separate authorization.

**Exit tests** — Drafts stay private, published albums keep their order, reload and interrupted upload recover against a disposable adapter, and gallery loading does not delay the dashboard. Record before and after measurements and distinguish simulated persistence from a live backend.

## Execution boundaries

Start group 2 with disposable fixtures. Verify import idempotency separately from individual financial writes. Group 3 can use the reconciled fixtures. Group 4 can begin with local prototypes while storage decisions remain open. Each group follows the [development guide](DEVELOPMENT.md). The [pre-release checklist](PRE_RELEASE_CHECKLIST.md) runs alongside this work. Defer real payments, new authentication features, live database changes and deployment.
