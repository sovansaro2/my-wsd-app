# WSD APP development roadmap

**16 December 2026 · Phase 03 core complete · Phase 04C local validation · Phase 04D next**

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

Groups 1–3 have synthetic acceptance evidence. Reproduce group 4 findings with synthetic media. Live acceptance remains separate.

### 1 · Phase 04A · Offline writes and device privacy

[Implementation and test evidence](PHASE_04A.md) covers account and project isolation, legacy quarantine, ordered replay, financial deduplication and Khmer conflict feedback. Preserve unresolved entries. The remaining device checks belong to the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

### 2 · Phase 04B · P0 · Backup, Excel import and financial reconciliation

[Implementation and verification](PHASE_04B.md) cover versioned JSON, read-only restore review, one-sheet append to an existing destination and shared KHR reporting. Database restore, combined folder creation and replacement remain blocked until a transaction can validate and apply the entire operation. Keep the [release checks](PRE_RELEASE_CHECKLIST.md) open.

### 3 · Phase 04C · Daily workflows and Khmer documents

[Local evidence](PHASE_04C.md) covers dashboard permissions and recovery, Phnom Penh date changes, Seil and event reminders, donor reconciliation and document exports. Keep device notification delivery, native sharing, printer proofing and unresolved list status data on the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

### 4 · Phase 04D · P1 · Gallery persistence and delivery performance

[Photo Gallery](../src/components/PhotoGallery.tsx) and [album editing](../src/components/gallery/AlbumEditorSheet.tsx) use local preview data. [The earlier Supabase and R2 proposal](PHASE_02_2_GALLERY_BACKEND_PLAN.md) is a design document. The reviewed route sets contain no gallery persistence API. Existing portrait support is separate. The current build also flags a large embedded-assets chunk.

Group a mock storage adapter, draft and published visibility, cover selection, failed upload recovery, image sizing and lazy loading. Measure bundle and offline cache cost before and after. Keep the preview isolated until a backend, retention policy and storage budget are approved. Any schema or external storage changes require separate authorization.

**Exit tests** — Drafts stay private, published albums keep their order, reload and interrupted upload recover against a disposable adapter, and gallery loading does not delay the dashboard. Record before and after measurements and distinguish simulated persistence from a live backend.

## Execution boundaries

Start Phase 04D with a disposable gallery adapter and synthetic images. Keep live restore work separate. Each group follows the [development guide](DEVELOPMENT.md). The [pre-release checklist](PRE_RELEASE_CHECKLIST.md) runs alongside this work. Defer real payments, new authentication features, live database changes and deployment.
