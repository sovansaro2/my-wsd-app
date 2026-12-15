# Phase 04A · Offline integrity and privacy

15 December 2026 · Based on `d23c1cb` · Local synthetic validation

## Reproduction

Before the changes a Chrome fixture signed in as a second synthetic account on the same origin. It could read one queued edit, one report and the first account's event cache. Returning a 409 conflict for the edit left zero queued items. The regression now expects zero visible items or files, no cache hit and one retained edit.

## Storage and replay

- [Offline scope](../src/lib/offlineScope.ts) partitions data by environment, project and the locally checked access token subject. The server still authenticates every write. Public reads have a separate partition. This is application isolation, not encryption against a person with browser storage access.
- Files, drafts, mirrors, API caches and queue reads use scoped keys or an exact owner match. Legacy unowned queue entries and documents remain under their original keys, invisible to normal reads and sync. No ownership inference, bulk delete or migration. Downloads outside the app follow the device's file permissions.
- [Submission and replay](../src/lib/mutationQueue.ts) journal queueable writes before sending or publishing optimistic changes. Web Locks coordinate tabs. Concurrent matching requests share a promise in one tab or are rejected across tabs. An identical pending submission is blocked. A new submission after confirmation is a new operation.
- A matching record response or explicit delete success is required. A durable receipt precedes temporary ID mapping and removal. Dependent entries wait for their parent. Background retries back off and pause after three failed attempts. Manual sync can resume eligible items. A conflict, missing target, ambiguous unkeyed create or invalid acknowledgment stays visible for review. Do not re-enter such a record before comparing with server state. This version has no automated conflict merge or legacy recovery UI.
- [Financial replay](../shared/financialReplay.ts) uses the existing UUID primary key for individual financial creates. Both routers reject malformed keys. On a duplicate key they read the row, check the expected values and return the matching row without repeating the notification. A mismatch returns 409. Keep both endpoints and client on matching versions. This does not give bulk import or separate multi-record workflows a shared transaction.
- An installed app still requires Web Locks, Web Crypto and writable browser storage. Failed local persistence must be treated as an unsaved operation. Keep the original browser profile until unresolved work is reconciled. See [device checks](PRE_RELEASE_CHECKLIST.md).

## Verification

The clean staged export excluded live environment files. Synthetic API responses, in-memory financial clients and ephemeral loopback servers were used. The restart tests reload modules in the same Chrome storage context. They do not simulate an operating system killing a native app.

`npm run verify` exited 0. All 193 regression cases and 36 Chrome cases passed, totaling 229. The prior 210 cases were retained. Added six financial router cases and thirteen offline browser cases covering isolation, a legacy fixture, interrupted replay, retry limits, automatic reconnection, duplicate submissions, two-tab coordination, parent mapping across restart and the Khmer review UI.

TypeScript, Vite, PWA and Express builds passed. The compiled DEV server blocked missing credentials with payments off. Native preflight passed. The PWA reloaded offline with 92 cached assets and zero sensitive entries detected. The asset scanner accepted 113 files. Vite warned about the existing 1,551.69 kB heavy-embeds chunk. No live account writes, migration, native build or deployment were performed. Phase 04B can start on disposable fixtures.
