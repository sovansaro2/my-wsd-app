# Phase 04D · Gallery and performance

16 December 2026 · Baseline `9a86f11` · Local mock acceptance only

## Operating the mock

Use the tested Node 26 environment. Run `npm run dev:gallery` with the existing isolated DEV configuration. This selects `WSD_GALLERY_STORAGE=mock` for that session. The Express integration requires a valid DEV diagnostic for `nsneeisugsqdymbadkeh` and retains the application's existing authentication middleware. No new credentials are needed. Without the mock, the bundled gallery is read-only. Worker storage is disabled.

The local SQLite file lives under the server user's home directory at `.wsd-dev/nsneeisugsqdymbadkeh/gallery-mock.sqlite`, outside Vite and Git. Only use synthetic content. The mock retains staged and archived bytes on disk and relies on local filesystem permissions. No retention job runs. The schema initializes in this local file only. No Supabase or R2 migration is needed for the mock.

- The [storage interface](../server/galleryStore.ts) separates the provider from [Express authorization and processing](../server/routers/gallery.ts). Public reads return published albums. Verified admins can manage albums and access drafts. Uncommitted media is owner-specific. The server derives media URLs from verified membership and ignores client source URLs.
- The mock accepts JPEG, PNG and WebP up to 10 MiB and 32 million pixels, with at most 100 photos per album. Sharp was already locked at 0.35.5 and is now a declared dependency. It checks formats, rotates, strips metadata and produces WebP display and thumbnail variants with maximum edges of 2560 and 560 pixels.
- Retry uses an album-scoped content digest to recognize the same bytes. Save checks the current version, photo ownership, uniqueness and cover membership in one SQLite transaction. A repeated identical save can retrieve the previous receipt. Removing an album archives it. Removed and unpublished photos lose public access.
- Reopen the corresponding editor and select **Review pending photos** to restore staged uploads after a restart. Files interrupted before receipt need reselection if the editor is closed. Retry works on whole files. Unsaved title, date, cover and order changes stay in the editor until saved. Pending photos never publish automatically.
- The installed app precaches only bundled gallery thumbnails. Full bundled slides can use the existing static asset cache. API responses use network-only access, and in-memory object URLs are revoked when previews unmount. Offline fallback contains the bundled public examples. New shared photos require the mock server.

## Performance measurement

The [benchmark](../scripts/gallery-benchmark.mjs) used five fresh Chrome contexts per build at 390 × 850 on loopback with synthetic responses, no service worker, and blocked external traffic. Use the same script with the exported baseline build. Dashboard timing ends when the visible gallery shortcut enters the layout. Gallery timing runs from activation to first bundled cover decode. An initial Playwright visibility poll rounded both gallery timings to about 803 ms. The final comparisons use in-page observers for both builds. They exclude physical mobile, cloud transfer, actual authentication and service worker installation time.

| Measure | Baseline | Phase 04D |
| --- | ---: | ---: |
| Web output bytes | 13,153,588 | 12,988,336 |
| JavaScript asset bytes | 5,582,058 | 4,858,540 |
| Largest JavaScript asset bytes | 1,551,687 | 940,009 |
| JS requests through 1.5 seconds after dashboard | 25 | 6 |
| Decoded startup JS bytes | 4,880,003 | 1,017,120 |
| Dashboard median ms | 168 | 117 |
| First gallery cover median ms | 477 | 338 |
| Workbox precache estimate KiB | 9,607.23 | 9,446.19 |

Route code now loads on demand. The gallery viewer and editor have individual chunks. The dashboard no longer imports every feature while idle. The duplicate embedded PNG now uses the identical bundled icon. Shared font bytes, narrower font subsets and removal of redundant image preloads offset the addition of 18 offline WebP thumbnails. ExcelJS remains the largest lazy chunk. Vite still reports mixed static and dynamic imports and dependency annotation warnings.

## Acceptance

An isolated source export without local credentials passed `npm run verify`. The 295 Node cases include 37 new gallery checks. Chrome passed 23 security, 20 offline and data, 15 daily and 12 gallery interactions. Total 365. Tests used synthetic principals and images with the real Express router and disposable mock provider. Cases include lost acknowledgements, provider restart, account boundaries, publication, stale edits, removal, cover order, swipe and pinch. They do not prove live storage or real session acceptance.

The offline shell check found 94 cached assets and zero sensitive entries. A bundled thumbnail remained available offline and the gallery API did not. Capacitor sync matched all 115 web artifacts, and the unsigned generic iOS Simulator Debug build succeeded using cached Swift packages. See [open device and shared-storage checks](PRE_RELEASE_CHECKLIST.md) before release.
