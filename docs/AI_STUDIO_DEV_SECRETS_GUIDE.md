# WSD APP — Google AI Studio DEV Secrets Guide (Placeholder-Only)

> **Security Notice**: This guide contains **placeholders only**. Never commit real credentials to Git, never paste secret keys into chat, and **never** assign privileged keys (`sb_secret_*` or `service_role` JWT) to any `VITE_*` variable.

## Isolated DEV Target

- **Environment**: `dev`
- **DEV Project Ref**: `nsneeisugsqdymbadkeh`
- **DEV Supabase URL**: `https://nsneeisugsqdymbadkeh.supabase.co`

---

## Required Variables in Google AI Studio Secrets

Open **Settings → Secrets** in Google AI Studio and add the following variables:

### 1. Environment & Fail-Closed Target Isolation

| Variable Name | Scope | Placeholder / Value |
| --- | --- | --- |
| `WSD_APP_ENV` | Server-only | `dev` |
| `WSD_EXPECTED_SUPABASE_REF` | Server-only | `nsneeisugsqdymbadkeh` |
| `SUPABASE_URL` | Server-only | `https://nsneeisugsqdymbadkeh.supabase.co` |
| `VITE_APP_ENV` | Public Client | `dev` |
| `VITE_EXPECTED_SUPABASE_REF` | Public Client | `nsneeisugsqdymbadkeh` |
| `VITE_SUPABASE_URL` | Public Client | `https://nsneeisugsqdymbadkeh.supabase.co` |

### 2. Public Supabase Key (Choose Modern OR Legacy)

- **Recommended (Modern Supabase API Keys)**:
  - `SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_<your-dev-publishable-key>`
  - `VITE_SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_<your-dev-publishable-key>`
- **Legacy JWT Fallback (only if your DEV project still uses legacy JWT keys)**:
  - `SUPABASE_ANON_KEY` = `<your-dev-anon-jwt>`
  - `VITE_SUPABASE_ANON_KEY` = `<your-dev-anon-jwt>`

### 3. Privileged Server-Side Supabase Key (STRICTLY SERVER-ONLY)

> **NEVER prefix these with `VITE_`.** Placing a privileged key in `VITE_SUPABASE_SECRET_KEY` or `VITE_SUPABASE_SERVICE_ROLE_KEY` will trigger a fail-closed isolation block.

- **Recommended (Modern Supabase Secret Key)**:
  - `SUPABASE_SECRET_KEY` = `sb_secret_<your-dev-secret-key>`
- **Legacy JWT Fallback (only if needed)**:
  - `SUPABASE_SERVICE_ROLE_KEY` = `<your-dev-service-role-jwt>`

### 4. Optional Variables

| Variable Name | Scope | Notes |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Public Client | Leave **empty** on AI Studio Web Preview (uses same-origin `/api/*`). Required explicitly for Capacitor native builds; Production hosts are blocked in `dev`. |
| `JWT_SECRET_KEY` | Server-only | Optional; if omitted, Express generates an in-memory ephemeral secret. |

---

## Verification After Adding Secrets

1. Restart the AI Studio dev server so new Secrets are loaded into `process.env`.
2. Open `/api/health` in the preview. It returns **non-secret** metadata only:
   - `"environment": "dev"`
   - `"supabaseConfigured": true`
   - `"supabaseProjectRef": "nsneeisugsqdymbadkeh"`
   - `"isolationStatus": "isolated"`
3. If any Production URL, Production JWT, missing key, or `VITE_`-leaked secret is detected, all `/api/*` endpoints fail closed with HTTP `503` and zero requests reach Production.
