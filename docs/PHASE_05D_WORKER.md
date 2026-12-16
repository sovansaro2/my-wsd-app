# Phase 05D · Worker release acceptance

Selected scope includes the existing application, R2 Gallery and atomic operations. Start with the release sequence in [Phase 05D](PHASE_05D.md) and use this runtime configuration.

## Isolated staging

Use `wrangler.staging.json` with `wrangler dev --local --config wrangler.staging.json` in a clean export. Keep the runtime bound to loopback, the Images and R2 bindings local, and `WSD_ATOMIC_MODE=preview`. The local R2 namespace starts empty. Use synthetic fixtures. A real DEV Supabase connection can validate read-only metadata and previews, but its existing Gallery objects live in the real DEV bucket. Exercise fixture writes against a disposable database and a local bucket so staging cannot add metadata referring to objects outside the live bucket. A hosted canary needs separate authorization.

The Worker validates the original MIME and dimensions, creates still WebP full and thumbnail variants with Images, and stores private objects with conditional R2 writes. Supabase metadata authorizes every media read. Move any interrupted uploads to completion on their originating runtime before switching. The two encoders may produce different bytes and conditional writes reject overwriting an existing half of an upload. Confirm Images Free is available and within its free transformation limit before hosted acceptance. [Cloudflare Images binding](https://developers.cloudflare.com/images/optimization/binding/) · [Free allowance](https://developers.cloudflare.com/images/pricing/)

## Configuration after separate Production approval

1. Verify project identity and the recovery point using the runbook. Generate both reviewed files with `node scripts/prepare-phase05-production-sql.mjs migrate` and `node scripts/prepare-phase05-production-sql.mjs disable`. The generator operates on local source. In the independently verified owner session, set `wsd.approved_production_ref` to the verified project reference and run the reviewed transactional SQL. Check the rollback procedure on an isolated database first. The fresh verification asserts service-only RPC execution, table lockdown and empty Phase 05 state before commit.
2. Bind `GALLERY_BUCKET` to a dedicated private Standard Production bucket, keeping public URLs and custom domains off. Confirm the existing account allowance and avoid paid activation. Bind `GALLERY_IMAGES` to Images Free. Use `WSD_GALLERY_STORAGE=r2`; leave the DEV and Academy buckets untouched. The Worker uses binding permissions, so it requires no S3 key pair.
3. Set the verified Production project as both the expected reference and explicit `WSD_PHASE05_RELEASE_REF`. Use the same explicit reference in the approved frontend build under `VITE_WSD_PHASE05_RELEASE_REF`, and set `VITE_WSD_ATOMIC=1`. Start the API in `WSD_ATOMIC_MODE=preview`. Switch to `enabled` only after preview checks, confirmed recovery and explicit approval for Production writes. Roll back by switching to preview or removing the opt-in and restoring the recorded Worker version. Keep the R2 objects and receipts.
4. Rotate the previously disclosed DEV password and PIN privately using the existing screens, preserve the Balance PIN pepper and check revoked sessions. The Worker does not consume the Notes-sourced R2 keys. Revoke the old S3 token when no approved Express DEV consumer requires it, and remove plaintext copies after replacement. Keep any required Supabase service credential in host secrets. Remove temporary database credentials when DEV SQL access is no longer required.

## iPhone and installed PWA acceptance

- [ ] On a physical iPhone, use the approved device-reachable DEV origin. Verify password login, PIN reveal and background masking, logout and denial of a revoked session. Complete Google consent, callback and cancellation as an ordinary user in the supported browser flow.
- [ ] Upgrade the installed PWA. Switch accounts, go offline, queue synthetic work and reconnect. Confirm no private data crosses accounts or persists in the service-worker cache.
- [ ] Upload a synthetic image, interrupt and retry, then verify thumbnail, full view and swipe. Confirm a draft or archived media link is denied. Open an atomic preview, verify totals and cancel without a write.
