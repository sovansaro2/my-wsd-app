# Phase 04C · Daily workflows and Khmer documents

16 December 2026 · Local DEV · Baseline `e0f9f59`

## Findings and corrections

- A list request failure previously became an empty list. Dashboard refresh now preserves successful responses, rejects stale results and offers a retry. Only admins see the reports shortcut. Public high-tier gifts show amounts directly from the existing public endpoint. Unknown open or closed counts display a dash because the public API does not consistently supply status.
- The calendar follows Phnom Penh civil dates even on hosts observing daylight saving time. The 2026 tests check all 365 Seil classifications against the lunar phase rules, plus the Buddhist year boundary and the [published holiday calendar](https://eccc.gov.kh/sites/default/files/Official%20Holiday%20for%202026.pdf) for Visak Bochea and Pchum Ben. This is a consistency check with two external reference dates. The rest of the year still uses the existing lunar library.
- Calendar reads use exact-count pagination and the existing phone-filtered offline cache. Two input rows for one event previously produced two reminders. Foreground and push handlers now share successful delivery receipts in the service worker. Scheduled queries select the two relevant days. Inbox reads use account-scoped identifiers and timestamps, including simultaneous arrivals.
- Two unrelated donors in mirrored lists previously matched by amount alone. Reconciliation retains earlier name-based matching and removes the amount-only pass. Public gifts retain source and ID. Khmer search accepts spaces, invisible word separators, Khmer numerals and formatted amounts. Equal amounts or timestamps use Khmer name ordering.
- Document dates formerly used fixed lunar text and a constant year offset. New templates use the actual lunar date. Existing drafts retain their text. Certificate downloads also save to the current account archive when available. Cancelled shares no longer trigger fallback downloads.
- A synthetic workbook showed three headings in one row. The export now uses separate merged rows, wrapped Khmer text and numeric KHR cells. Long two-column reports paginate. Visual review found an invitation with a 666-point media box height. Invitations now fit proportionally on standard A5. Printing isolates the selected sheet from modal layout.

## Verification

The isolated source export contained no local credentials. The full verification command passed 258 regression and 57 browser cases. After correcting the invitation paper size and adding an A4 case, the affected browser suite passed 15 of 15. TypeScript, web, Express and PWA builds, runtime and asset checks also passed again.

| Final distinct checks | Passed |
| --- | ---: |
| Node regression including 25 daily cases | 258 |
| Chrome security | 23 |
| Chrome offline and data | 20 |
| Chrome daily workflows | 15 |
| Total | 316 |

Chrome used intercepted APIs, disposable storage and synthetic data. The document checks read an actual XLSX, rendered PDF and PNG files, checked page dimensions and reviewed a mixed Khmer and Latin certificate. Web Push, permission changes, share cancellation and printer invocation were simulated. The PWA reload found 94 cached assets and zero sensitive entries. The client scan covered 115 files. The Vite chunk-size warning remains.

See the [pre-release checklist](PRE_RELEASE_CHECKLIST.md) for device checks and outstanding decisions. Phase 04B restore, replacement and combined import restrictions remain in place. Phase 04D can proceed with a local gallery adapter and synthetic media.
