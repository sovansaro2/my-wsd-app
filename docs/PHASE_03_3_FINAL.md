# WSD APP 1.2.0 · Phase 03.3 local verification

> Historical evidence. Phase 03 core development is complete at `b69eb35`. See the [roadmap](ROADMAP.md) for current priorities and the [pre-release checklist](PRE_RELEASE_CHECKLIST.md) for pending live validation.

15 December 2026 · Local branch `dev/phase-033` · Imported baseline `ff55ee7`

## Recovery and scope

The source export matched 354/354 ZIP entries by CRC. The unchanged export and the private backup at `../WSD-Backup-033/original.zip` matched by byte comparison, ZIP integrity check and SHA-256.

```text
99ef112150c167a9b1f8ab379d753b76decd91b48dd25c3b4d1a8c3e446ff7c6
```

The baseline excludes AI Studio artifacts, account-specific provisioning SQL, local credentials and generated web/native files. The backup contains the complete original export and must stay private. No Git remote, push, deployment, migration, provisioning or live account changes were used.

## Reproduce locally

Node 26.13.0 and installed Google Chrome were used. The lockfile selects React 19.3.1, TypeScript 5.8.3, Vite 6.4.6, Playwright 1.66.0 and Capacitor 8.7.1. Use a clean checkout for dependency restoration.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
npm run verify:ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/wsd033-xcode CODE_SIGNING_ALLOWED=NO build
```

The verification command runs no-emit type checks, a web and server build, all regression suites, Chrome interactions, an isolated Express and service-worker smoke test, and a client asset scan. The iOS step syncs the current web build and compares hashes. The browser suite uses Vite mock mode without an env directory, synthetic tokens and financial values, and intercepts API calls. Regression subprocesses use a restricted environment and allow only loopback socket connections. The runtime test starts the compiled Express server on loopback with DEV selected, no credentials, and dotenv disabled. It verifies the production-format build locally without a production backend.

## Findings and resolution

- In the original React StrictMode app a single mobile confirmation sent two setup requests. A single desktop entry sent two verifications and two protected reads. The updater scheduled callbacks as a side effect. The keypad now accumulates digits synchronously outside the state updater, gates submission, cancels the pending timer and ignores exiting dialogs and repeated key events.
- Both original sheets opened when the synthetic admin profile was valid. The reported persistent failure on the owner's environment could not be reproduced under that condition. The native preflight did fail independently. The client sends Cache-Control on /api/auth/me and Express originally omitted it from the allowed headers. The compiled server now accepts the Capacitor preflight, matching Worker. This defect affects cross-origin clients. No evidence links it to a specific same-origin incident.
- AccountProfile mounts one responsive card. Leaving the tab unmounts it. Status requires an admin and an explicit boolean. Invalid security RPC rows fail before a profile is returned. Unknown settings state disables setup. A missing password identity cannot enable password reauthentication.
- A per-session cancellation signal covers PIN operations and protected reads. Navigation, page hiding, logout, session replacement, sibling PIN change and expiry clear access. A successful setup still requires verification. The card accepts privileged, unexpired balances only. The summary bypasses offline caching and rejects unverified amounts. The authorization token stays in memory. The 30-second display limit remains.
- Express and Worker Supabase clients share an abortable 10-second transport deadline through body consumption. The Show status request remains bounded at 8 seconds with an 8.5-second watchdog. Refreshes share one in-flight operation per epoch.
- Server and Worker default to DEV. A production build flag alone cannot enable payments. Missing server credentials block API access. Explicit production support is preserved. Admin promotion and unsafe reset controls stay disabled. Magic Link and implicit credentials are rejected and scrubbed from root callbacks. Google continues to use PKCE and admin authentication requires password AMR.
- Server JS and source maps formerly went into the public dist directory. They now go to build. Service worker scripts revalidate. Sensitive API paths stay network-only. The asset scan checks for server artifacts, credential patterns and server-only cryptographic and RPC markers. This is a scoped scan, not a proof that a future arbitrary build contains no secrets.
- Local Battambang 400/700 replaces unresolved Kantumruy imports. Rajdhani remains first for Latin characters and numbers. Khmer headings use Koulen and formal headings retain Moul. Liquid Glass layout and public donor visibility are preserved.

## Verification boundaries

DEV project `nsneeisugsqdymbadkeh` only. The owner previously verified the E.2A migration, RLS, RPCs, admin provisioning and live login tests. Those results were not rerun. The historical seven browser cases were unavailable as a standalone suite. The Playwright scenarios here are independent checks.

For live acceptance, populate the ignored local environment securely with the existing DEV publishable key, server secret and original server-only BALANCE_PIN_PEPPER. Never replace the pepper to make a test pass. For Google, use matching DEV OAuth flags and an allowlisted DEV callback. For iOS supply a verified DEV API origin via VITE_API_BASE_URL and rebuild. Without this origin native API access is deliberately blocked. Use owner-controlled login and PIN entry for any live smoke test. Do not create, replace or reset a live PIN as part of verification.

The owner-visible release gate is a live DEV Show check on the affected client. No production readiness or device signing decision is implied.

## Build evidence

Implementation checkpoint `b775276` includes the npm and Swift dependency locks. TypeScript no-emit, Vite, Workbox and esbuild completed. The built service worker listed 105 precache entries. Vite flagged the existing heavy embedded assets chunk at about 1.55 MB minified. Earlier unresolved Kantumruy asset warnings disappeared after the font correction. Xcode 26.4 reported BUILD SUCCEEDED for the unsigned generic simulator build. The AppIntents metadata step was skipped because the app has no AppIntents dependency. No simulator launch or physical device login was performed.

The asset checker scanned 114 web files and 116 synced native files. All 114 web files matched the synced iOS copies by SHA-256 and the built App.app/public files byte-for-byte. No banned markers were found.

## Automated coverage

| Regression suite | Passed |
|---|---:|
| Account recovery | 12 |
| Admin OAuth restrictions | 9 |
| Auth security | 18 |
| Backend privacy | 13 |
| Balance PIN | 13 |
| DEV isolation | 18 |
| Email and password | 11 |
| Google OAuth | 16 |
| Legacy account linking | 12 |
| OAuth callback | 14 |
| OAuth fallback | 7 |
| Payment safety | 9 |
| Session logout | 12 |
| Additional Phase 03.3 tests | 23 |
| Total | 187 |

The original 13 suites retain their assertions. Synthetic session rows now specify PIN state and loopback servers await listening before reading their ports. The new suite includes malformed security rows in both runtime adapters, explicit true/false, stalled headers and bodies, cancellation, environment and payment defaults, mixed and root callback handling, same-user session replacement and native Worker preflight. Existing endpoint tests cover wrong PIN and lockout, missing, expired and revoked authorization, replay, PIN replacement and audit sanitization.

## Browser and runtime evidence

The final `npm run verify` exited 0. Chrome ran the React app in StrictMode with synthetic APIs at 1366 × 850 and 390 × 850. The 23 checkpoints below belong to two viewport flows. The suite checks the protected header without logging it, single submission counts, keyboard and touch interaction, and a shared refresh for concurrent profile requests.

```text
1 1366 Show portal verify
2 1366 single verification and balance
3 1366 cross-tab PIN replacement clears balance
4 malformed status stops loading
5 offline status stops loading
6 slow status stops loading
7 demoted status stops loading
8 401 refresh and retry
9 wrong denied
10 locked denied
11 pepper denied
12 expiry clears amount
13 late verification ignored
14 pagehide cancels status and rejects late response
15 1366 cross-tab logout during retrieval
16 1366 ordinary member has no Show
17 390 Show portal setup
18 setup once
19 390 single verification and balance
20 390 cross-tab PIN replacement clears balance
21 390 cross-tab logout during retrieval
22 390 ordinary member has no Show
23 magic link fragment scrubbed, no admin grant
```

The separate compiled Express smoke test confirmed HTTP 503 for unconfigured /api/auth/me, DEV payment blocking, native preflight acceptance and service-worker revalidation. Chrome reloaded the app shell offline. At inspection time 93 cache entries were present and zero matched API or server bundle paths. Offline /api/auth/me failed as expected. These smoke checks are separate from the 23 interaction checkpoints.
