# Phase 04B · Backup, Excel import and reconciliation

15 December 2026 · Local DEV · Baseline `6a32ee2`

## Reproduction with synthetic fixtures

- The original JSON handler returned five zero counts when every query failed.
- The original import engine returned HTTP 200 and success for two sheets with one failure. The parser accepted a dollar amount as riel, extracted 400 from malformed text, accepted 31 February and missed a Khmer total row.
- A two-year Worker fixture gave Q1 income of 10 but January income of zero and no period breakdown. The original code grouped whole periods with fixed month guesses.

## Export and restore boundary

[Snapshot collection](../server/backupSnapshot.ts) reads periods, transactions, categories, name-list rows and selected profile fields. Exact counts, stable page ordering, ID uniqueness and two matching reads are required. Concurrent drift can still occur without a transaction. JSON format 2 validates the schema, references, dates, amounts, counts and SHA-256. The checksum detects accidental corruption. It cannot prove file origin. Exports are sensitive and unencrypted. Device queues, files, authentication secrets, other tables and infrastructure are outside the archive.

Excel is a formatted report. The server buffers the workbook and the browser verifies the response digest. A download request does not prove a successful disk write. Backup endpoints bypass offline cache.

[Restore review](../src/components/RestorePreview.tsx) validates JSON locally and displays counts, date and checksum prefix. Confirmation acknowledges review only. Leaving the preview abandons the review with no writes. Old unverified formats are rejected without modifying the file. No transactional restore RPC was found in the repository. No restore write path or SQL migration was added. An interrupted database restore could not be tested. Never use the separate admin reset flow as a replacement for restore.

## Import contract

The parser accepts Khmer digits, whole riel amounts and real calendar dates. No FX conversion or fractional rounding is inferred. Use unambiguous values such as 12000 or 12,000. A missing date uses creation time for reporting. Review column mapping, detected headers, skipped summary rows and original row numbers. Correct invalid rows or explicitly exclude them. Ambiguous duplicate rows require review.

The app takes the Phase 04A account lock and requires an online session and empty active outbox. The [engine](../server/excelImportEngine.ts) permits one append to an existing destination. It checks all existing destination pages. Identity uses destination, normalized name, amount, date, note and transaction type or donor referrer. Identical gifts with the same identifying fields require disambiguation. Custom cell differences alone do not establish a new gift.

One bulk insert uses deterministic IDs for retry safety. Count mismatches or uncertain acknowledgments require reconciliation. No import code deletes old rows. Creating a parent and importing children together, replacing rows and multi-sheet writes are blocked. Simultaneous equivalent manual writes on other devices can still use unrelated IDs. A database-wide uniqueness policy needs separate design and approval.

## Reporting assumptions

Both servers use the [shared ledger](../shared/ledger.ts) after the existing authorization and PIN checks. Public reports use only public transactions. Transaction dates govern year and quarter selection. Timestamp fallback uses UTC+7. The calculation takes each recorded opening as authoritative once on the first transaction date, or creation date for an empty period. A difference from the prior carry appears as an adjustment. Records remain separate from donor listings. The balance card uses the latest ledger close and all-time income and expenses, while the summary filters the chosen period. Cross-list matching and overlapping period rules still need representative acceptance fixtures.

## Validation

A clean export without local secret files passed `npm run verify` after correcting an initial TypeScript failure in the checksum buffer type and obsolete import mode branches. The final run exited 0.

| Check | Result |
| --- | --- |
| Regression | 233 passed, including 40 new data cases |
| Chrome with synthetic APIs | 43 passed, including 7 new data cases |
| Total | 276 passed, 0 failed |
| TypeScript, Vite, Workbox, Express build | Passed |
| Runtime | DEV blocked without credentials, payments off, native preflight passed |
| PWA reload and client artifact scan | 93 cached assets, zero sensitive entries detected, 114 files checked |

Rollup removed unrecognized Zod comment annotations. Vite still reports the 1,551.69 kB heavy-embeds chunk. Browser tests cover interrupted preview, corrupt input, incomplete Excel download, pending work and rejection of a mixed receipt. Synthetic cases include a 1,250-row capped read, one 300-row insert and retry after a lost receipt. Existing privacy and PIN checks still pass. No live database, destructive reset, deployment or native build was used. See the [pre-release checklist](PRE_RELEASE_CHECKLIST.md).
