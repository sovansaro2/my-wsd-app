# WSD APP development roadmap

**16 December 2026 · Phase 03 core complete · Phase 05A prepared · Live DEV acceptance pending**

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

Groups 1–4 have synthetic acceptance evidence. Live acceptance remains separate.

### 1 · Phase 04A · Offline writes and device privacy

[Implementation and test evidence](PHASE_04A.md) covers account and project isolation, legacy quarantine, ordered replay, financial deduplication and Khmer conflict feedback. Preserve unresolved entries. The remaining device checks belong to the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

### 2 · Phase 04B · P0 · Backup, Excel import and financial reconciliation

[Implementation and verification](PHASE_04B.md) cover versioned JSON, read-only restore review, one-sheet append to an existing destination and shared KHR reporting. Database restore, combined folder creation and replacement remain blocked until a transaction can validate and apply the entire operation. Keep the [release checks](PRE_RELEASE_CHECKLIST.md) open.

### 3 · Phase 04C · Daily workflows and Khmer documents

[Local evidence](PHASE_04C.md) covers dashboard permissions and recovery, Phnom Penh date changes, Seil and event reminders, donor reconciliation and document exports. Keep device notification delivery, native sharing, printer proofing and unresolved list status data on the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).

### 4 · Phase 04D · Gallery persistence and delivery performance

[Local mock implementation and performance evidence](PHASE_04D.md) cover the Express gallery provider, access checks, image processing, staged uploads, viewer gestures and app loading. Storage is local to the DEV machine. The Worker serves the read-only bundled gallery until a cloud adapter is approved.

### Phase 05A · Backend integration prepared

The [DEV review package](PHASE_05A.md) covers private Supabase Gallery persistence on Express and atomic business restore, replacement and list creation on Express and Worker. The adapter and RPCs have isolated evidence only.

### Next · Owner-approved DEV acceptance

Review the consolidated SQL and private bucket configuration. Verify the isolated DEV grants, recovery point, preview-only workflow and disposable media before approving write tests. Retain the device acceptance checklist.

## Execution boundaries

Keep [release checks](PRE_RELEASE_CHECKLIST.md) separate from mock acceptance. Preserve the Phase 03 tag and all Phase 04A–C protections. Live atomic writes remain disabled. Multi-sheet writes remain blocked. Cloud storage, schema changes, deployments and paid services need separate approval.
