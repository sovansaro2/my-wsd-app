# Pre-release checklist

**16 December 2026 · Phase 03 core complete · Live release acceptance pending**

All boxes below are open. This checklist supersedes the release status in earlier reports. [Live evidence](PHASE_03_LIVE_DEV_ACCEPTANCE.md) records what was observed at the accepted checkpoint. The [local results](PHASE_03_3_FINAL.md) include mock coverage. Neither a successful build nor an automated test closes a live check.

## Before live testing

- [ ] **Owner** — Rotate the disclosed DEV password and PIN privately using the existing approved controls. Confirm completion without sharing either value. Keep the original server pepper. No reset is authorized by this document.
- [ ] **Developer** — Reconfirm the intended DEV project, disabled payments and client bundle isolation on the actual candidate. Record the build identifier and device. Never point these checks at Production.

## Offline device checks after Phase 04A

- [ ] Use disposable synthetic records on the intended installed PWA and Capacitor runtime. Verify Web Locks, Web Crypto, storage quota behavior, process termination, restart and a second reconnect. Retain the original device data.
- [ ] Check two authorized DEV accounts on the same device. Confirm hidden tabs, saved files and pending entries follow the active account. Leave unowned entries quarantined until ownership can be established separately.
- [ ] Before any authorized live write, verify the client and server both support keyed creates and the expected UUID primary key. Compare ambiguous outcomes to server records privately before any manual action.

## Phase 04B data controls

- [ ] Verify the five selected datasets, schema, counts, profile field restrictions, row caps, concurrent edits and server resource limits against an approved disposable DEV copy. Check both Express and Worker downloads. Keep exported personal information private.
- [ ] Obtain separate approval for a transactional database operation before enabling restore, replacement or combined folder creation. Validate schema, ownership, authorization, expected target versions, duplicate keys, rollback on interruption and idempotent retry inside that operation. Never restore roles or credentials from the archive. Do not use reset as a restore mechanism.
- [ ] Test representative Khmer workbooks and KHR amounts with the owner’s accounting rules. Confirm treatment of same-day identical gifts, undated transactions, cross-listed donors and overlapping periods. Compare totals in records, reports, exports and the PIN-protected balance. Test competing writers across devices on synthetic fixtures.
- [ ] Test an installed client with pending and quarantined work. Reconcile pending entries before import. Confirm that a failed or interrupted import can be safely retried on the intended DEV stack before enabling real writes.

## Daily workflows after Phase 04C

- [ ] Check actual subscription renewal, disabled permissions, foreground and background delivery on installed DEV clients across midnight in Phnom Penh. Verify one visible alert per event and lead day, tap navigation, and inbox read state on refresh and account change.
- [ ] Compare a full approved monastery schedule with a calendar maintained by the monastery. Confirm authoritative open and closed list status where public rows lack these fields. Review ambiguous cross-listed donor names with synthetic equivalents before changing matching rules.
- [ ] Proof long Khmer names, diacritics, signatures, amounts and page boundaries on actual A4 and A5 printers, iOS sharing and the target spreadsheet viewer with Khmer fonts. Check edits to older saved drafts whose dates are user content.

## Gallery after Phase 04D

- [ ] Confirm a DEV storage provider, private bucket policy, retention and quota before authorizing a migration. Keep mock data separate. Review the [Phase 05A package](PHASE_05A.md) before enabling the adapter.
- [ ] On the approved DEV stack, verify current admin privileges, revocation, pending ownership, publication, removal and cache isolation on both Express and Worker. Include copied media URLs and interrupted uploads from another device.
- [ ] Validate image detail, memory use, network recovery and swipe and pinch gestures on physical devices. Measure startup with the target PWA and real network. Repeat upgrade checks with previously installed assets.

## Phase 05B · Pending DEV acceptance

- [ ] Review and approve the private R2 Standard bucket, scoped credentials, verified DEV recovery point and disposable acceptance dataset. [Approval package](PHASE_05B.md)

- [ ] Review schema drift, access policies, retention, quotas, encrypted recovery point and outstanding work on all devices.
- [ ] Obtain approval before provisioning. Verify private storage, server-only RPCs and client denial. Worker gallery must remain disabled.
- [ ] Confirm preview-only behavior, then separately authorize disposable write and rollback tests. Reconcile row counts, amounts, role isolation and lost responses. Verify the disable procedure.

## Remaining live observations

- [ ] **Balance display** — With the owner entering the PIN privately, confirm one successful verification and one authorized balance response. Observe the temporary reveal, manual hide and automatic hide within 30 seconds. Record only status and timing. The earlier audit proves PIN verification, while the earlier browser observation proves the dialog opened.
- [ ] **Expiry and interrupted reads** — Check that a pending request cannot reveal values after backgrounding, navigation, account change, logout or authorization expiry. Confirm an interrupted status request stops loading and a retry opens the correct sheet. Use local network controls and disposable DEV sessions.
- [ ] **Refresh rotation** — Observe actual access-token expiry and a successful refresh with concurrent reads, a single refresh request and correct account continuity. Check logout during refresh. A page reload alone only shows session persistence.
- [ ] **Revocation enforcement** — Confirm a request from a revoked disposable session is denied and the UI remains signed out. The earlier logout audit confirmed revocation. Direct rejection of a stale request has only been tested with mocks. Use an approved isolated test harness without copying credentials into logs.
- [ ] **Google end to end** — Confirm the DEV callback allowlist and complete consent, PKCE return, verified ordinary-user role, cancellation and recovery. Use an existing authorized non-admin Google account. The earlier check ended at the redirect to Google. Do not link an administrator or enable passwordless admin access.
- [ ] **Physical iOS** — Validate a device-reachable DEV API origin and its preflight, sign-in, Show sheet, keyboard, safe area, background masking and logout on a real device. The simulator loopback URL cannot reach the Mac from an iPhone. Native Google login is outside the current feature set.
- [ ] **Installed web app** — Upgrade a prior DEV PWA on a target device. Confirm current assets, offline public pages and absence of cached protected responses. The automated shell reload covered a fresh browser context.
- [ ] **Runtime and database evidence** — If Worker is a release target, verify equivalent read-only responses on an approved DEV runtime. Attach or review the owner's existing RLS, trigger and grant evidence against the candidate. Earlier inspection discovered 16 relations and eight RPC paths and directly called only the security lookup. Do not rerun migrations or call write RPCs for this review.

## Guardrails and sign-off

Lockout remains **mock-only by owner decision**. Intentionally entering wrong PINs on a live account is excluded. Existing PIN setup already succeeded. Do not recreate or reset it for testing. Real payments, production access and deployment are outside this checklist.

For each check, record date, candidate commit, environment, device, expected and observed behavior, sanitized evidence and reviewer. Keep failed or blocked items open. Mark an inapplicable item with the reason and owner decision. Never retain emails, amounts, PINs, session IDs, credentials or raw API bodies.

- [ ] **Release reviewer** — Review the evidence and unresolved risks, including the Phase 04 data-integrity findings. Record an explicit release decision separately from the Phase 03 development milestone.
