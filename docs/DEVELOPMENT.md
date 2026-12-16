# Development guide

## Stable starting point

Phase 03 core was accepted on 15 December 2026. The local annotated tag `phase-03-core-complete` points to `b69eb3549d49d831bb51c3c8ad667c8c08fe3266`. The documentation commit follows the tag. Start new work from the current documented branch tip. Keep the tag fixed.

```sh
git status -sb
git rev-parse 'phase-03-core-complete^{}'
git diff --stat phase-03-core-complete..HEAD
```

The original AI Studio ZIP and its private backup are import recovery copies, older than Phase 03. Their SHA-256 is recorded in the [technical report](PHASE_03_3_FINAL.md). Verify with a byte comparison before recovery. Extract into a separate directory and compare against Git. Never overwrite the working tree or add the private export to Git.

## Local workflow

Use the tested Node 26.13.0 environment and Google Chrome. In a fresh checkout without live environment files, install from the npm lockfile and run the full verification command.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify
```

The test scripts use synthetic accounts and local APIs. The build reads Vite environment files. Keep live credentials out of the verification directory. Install dependencies inside it so Vite can serve local fonts. The original tagged source expects 187 regression cases and 23 Chrome checkpoints. Record added tests separately.

| Command | Purpose |
| --- | --- |
| `npm run lint` | TypeScript no-emit checks |
| `npm run build` | Web and PWA in `dist/`, server in `build/` |
| `npm test` | Regression suites with loopback-only test transport |
| `npm run test:browser` | Chrome mobile and desktop flows using synthetic APIs |
| `npm run test:runtime` | Compiled Express and offline PWA smoke checks after build |
| `node scripts/check-assets.mjs` | Scan client artifacts for sensitive markers |
| `npm run verify:ios` | On macOS after the intended web build, sync generated iOS assets and compare hashes |

For authorized DEV sessions, follow the [configuration guide](AI_STUDIO_DEV_SECRETS_GUIDE.md). Keep `.env.local` ignored and owner-readable only. Use the existing server-only pepper. Verify the DEV ref `nsneeisugsqdymbadkeh` and disabled payments before any live interaction. The local web origin is `http://127.0.0.1:3000`. Use `npm run dev` for the loopback server. Stop if scope is ambiguous. No production access, database writes or deployment are part of documentation closeout.

## Offline regression

Run `node scripts/offline-browser.mjs` for the [Phase 04A cases](PHASE_04A.md). The test uses real IndexedDB in disposable Chrome tabs and intercepts API calls. The regular browser command includes this suite. The regression runner also exercises both financial routers with an in-memory client. Use a clean export without environment files for full verification.

Run `node scripts/daily-browser.mjs` for the [Phase 04C cases](PHASE_04C.md). The script intercepts API traffic, blocks external requests and uses a fixed clock in a disposable browser. Use `npm test` for the calendar, reminder, inbox and donor logic. Test paper sizes with actual PDF page dimensions and read exported workbooks back with ExcelJS.

Use Node 26 and `npm run dev:gallery` for the [local gallery mock](PHASE_04D.md) with the existing isolated DEV authentication configuration. Use synthetic images. The mock uses Node SQLite. The command `node --import tsx scripts/gallery-browser.mjs` uses disposable storage and synthetic identities on loopback. Run `node scripts/gallery-benchmark.mjs` after building an isolated DEV export to compare five cold browser contexts. Keep credentials out of test exports.

## Deliver one group at a time

Use the [roadmap](ROADMAP.md). Reproduce the risk on synthetic data, add a failing case, implement within the agreed group, verify Express and Worker behavior, then run Chrome and the full suite. Record sanitized results and one local checkpoint per complete group. Keep public high-tier donor amounts visible, protected balances private and Liquid Glass styling intact. Follow the typography rules in AGENTS.md.

Move unresolved live checks to the [pre-release checklist](PRE_RELEASE_CHECKLIST.md). Escalate only decisions that need owner authority, private input or a change in product scope.

## Phase 05A

Follow the [isolated PostgreSQL and Storage test procedure](PHASE_05A.md#reproduction). The verification command includes atomic browser cases. Keep the optional database suite separate from application dependencies. Never point regression tests at live credentials.
