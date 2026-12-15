# Phase 03 · Live DEV acceptance

> Historical evidence. Phase 03 core development is complete at `b69eb35`. See the [roadmap](ROADMAP.md) for current priorities and the [pre-release checklist](PRE_RELEASE_CHECKLIST.md) for pending live validation.

15 December 2026. Application checkpoint `97e8916`. DEV only. This record updates the live verification boundaries in PHASE_03_3_FINAL.md.

## Direct checks

- The ignored local file had mode 0600. Server and browser configuration matched the intended DEV project. The payment switch remained disabled. The server accepted the supplied pepper format. Its historical value was not independently compared or regenerated.
- DEV Auth settings, REST schema metadata, admin identity and profile, promotion audit and the read-only session security RPC returned HTTP 200. All 16 expected relations and 8 API RPC paths were present. Only the security lookup was directly invoked for inspection. The admin had a confirmed email-only identity and the expected role and cutoffs. RLS and trigger definitions were not revalidated via SQL.
- The running local Express server reported isolated DEV status. Anonymous requests to auth/me, profiles/me and financial-balance returned HTTP 401. Native preflight returned 204. Chrome confirmed Google PKCE S256, the local callback and the DEV provider return URI. The DEV authorization endpoint returned 302 to Google. The test stopped before provider sign-in.
- The owner signed in and entered the initial PIN. The DEV lookup transitioned from unconfigured to configured and unlocked. The Express audit showed an initial rejected current password followed by successful PIN setup and verification. No lockout was attempted on DEV.
- On the authenticated account page, Show opened the verification dialog. All ten number buttons were present and the dialog passed the center hit test. Reload retained the session with amounts masked and the dialog closed. Logout returned the app to sign-in. Another reload showed no protected balance card. The DEV audit confirmed revocation with LOGOUT_CONFIRMED.
- No credentials, session identifiers or amounts are retained here. The password and PIN disclosed during acceptance should be changed by the owner before continued use. Neither was reset by the agent.

## Independent regression and build checks

The repeat verification passed 187 regression cases and 23 synthetic browser checkpoints. TypeScript, Vite, Express, PWA offline reload, Capacitor sync and unsigned Xcode Simulator build passed. The PWA cache check found 93 entries with zero sensitive API or server bundle paths. All 114 web assets matched the synced copies. Exact server secret and pepper scans returned zero matches across web and native assets.

## Scope limits

PIN verification success was independently confirmed by the audit. The live protected amount response and transient display were not captured. The mock suite exercised the post-verification display, expiry, timeout recovery, lockout, token refresh concurrency and revoked-token replay. Reload with an active session is distinct from refresh-token rotation. Full Google consent and return, a forced live token refresh and physical iOS device sign-in remain unverified. No production access, deployment, push, SQL changes or payment operation occurred.
