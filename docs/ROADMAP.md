# WSD APP development roadmap

**15 December 2026 · Phase 03 core complete · Phase 04 proposed**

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

This is a source review. The observed code paths below identify risks to reproduce with synthetic data. No live data loss or cross-account disclosure was demonstrated. Each group includes diagnosis, implementation, regression coverage, browser verification and a single documented handoff.

### 1 · P0 · Offline writes and device privacy

**Start here.** Offline work can outlive a session. A wrong-account replay or a discarded edit would compromise later financial reports.

- [Offline storage](../src/lib/offlineStore.ts) records project scope on outbox items without a creator account. [Sync](../src/lib/syncEngine.ts) uses the current session and removes items on success. Its conflict branch treats recognized 409s and certain missing update targets as resolved. Temporary ID mappings live in a single sync run.
- [Saved reports](../src/lib/reportUtils.ts) and [certificates](../src/lib/certificateUtils.ts) use shared browser stores. Their record types contain no owner or project field. Check retention and authorized visibility on shared devices before changing storage.
- Group owner and project checks, replay after interruption, conflict review, duplicate prevention and saved-file isolation. Preserve legacy entries with unknown ownership for safe review. Do not silently delete, publish or assign them.

**Exit tests** — Queue a parent and child offline, interrupt sync, switch accounts, reconnect twice and restart. Only the rightful account can resume. Each intended record appears once. Unresolved changes remain visible. Another account cannot open private files. Test two tabs and both viewport sizes.

### 2 · P0 · Backup, Excel import and financial reconciliation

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

Start group 1 first, then use its replay guarantees in group 2. Group 3 can use the reconciled fixtures. Group 4 can begin with local prototypes while storage decisions remain open. Each group follows the [development guide](DEVELOPMENT.md). The [pre-release checklist](PRE_RELEASE_CHECKLIST.md) runs alongside this work. Defer real payments, new authentication features, live database changes and deployment.
