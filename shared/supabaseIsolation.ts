/**
 * Shared isomorphic Supabase configuration & fail-closed DEV isolation module.
 * Compatible with Node.js (Express), Cloudflare Workers (Hono), and browser/Vite builds.
 *
 * Security invariants:
 * - Zero hardcoded Supabase URLs or credentials.
 * - Zero automatic Production fallbacks.
 * - Supports modern Supabase keys (`sb_publishable_*`, `sb_secret_*`) and legacy JWT keys (`anon`, `service_role`).
 * - Privileged keys are strictly server-side only (never accepted from `VITE_*` variables).
 * - DEV mode fails closed if target project ref is not `nsneeisugsqdymbadkeh` or targets Production.
 */

export type AppEnvironment = 'dev' | 'production';
export type PublicKeyFormat = 'modern_publishable' | 'legacy_jwt_anon';
export type PrivilegedKeyFormat = 'modern_secret' | 'legacy_jwt_service_role';

export const DEV_SUPABASE_PROJECT_REF = 'nsneeisugsqdymbadkeh';
export const DEV_SUPABASE_URL = `https://${DEV_SUPABASE_PROJECT_REF}.supabase.co`;

// Denylist reference used strictly to block accidental Production targeting from DEV.
export const BLOCKED_PRODUCTION_PROJECT_REF = 'vstwhhuqgeimssqxfmij';

export const PRODUCTION_API_HOST_DENYLIST = [
  'watsnaydouch.site',
  'www.watsnaydouch.site',
  'api.watsnaydouch.site',
  `${BLOCKED_PRODUCTION_PROJECT_REF}.supabase.co`,
] as const;

export interface SupabaseEnvSource {
  NODE_ENV?: string;
  WSD_APP_ENV?: string;
  APP_ENV?: string;
  VITE_APP_ENV?: string;
  WSD_EXPECTED_SUPABASE_REF?: string;
  VITE_EXPECTED_SUPABASE_REF?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_SERVICE_KEY?: string;
  SERVICE_ROLE_KEY?: string;
  // Monitored strictly to fail closed if privileged keys are accidentally placed in VITE_* vars
  VITE_SUPABASE_SERVICE_ROLE_KEY?: string;
  VITE_SUPABASE_SECRET_KEY?: string;
  [key: string]: string | undefined;
}

export interface ResolvedSupabaseConfig {
  environment: AppEnvironment;
  supabaseUrl: string;
  projectRef: string;
  publicKey: string;
  publicKeyFormat: PublicKeyFormat;
  privilegedKey: string;
  privilegedKeyFormat: PrivilegedKeyFormat;
}

export interface SupabaseIsolationDiagnostic {
  ok: boolean;
  environment: AppEnvironment;
  expectedProjectRef: string | null;
  supabaseConfigured: boolean;
  supabaseProjectRef: string | null;
  publicKeyFormat: PublicKeyFormat | null;
  privilegedKeyFormat: PrivilegedKeyFormat | null;
  code: string | null;
  issues: string[];
}

export class SupabaseIsolationError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly issues: string[];
  public readonly environment: AppEnvironment;

  constructor(code: string, message: string, issues: string[], environment: AppEnvironment) {
    super(message);
    this.name = 'SupabaseIsolationError';
    this.code = code;
    this.statusCode = 503;
    this.issues = issues;
    this.environment = environment;
  }
}

export function cleanEnvValue(value?: string | null): string {
  if (!value) return '';
  return value.trim().replace(/^["']|["']$/g, '').trim();
}

export function isPlaceholderValue(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !lower ||
    lower.includes('your-project-id') ||
    lower.includes('your-supabase') ||
    lower.includes('replace-with') ||
    lower.includes('<your') ||
    lower === 'changeme' ||
    lower === 'placeholder'
  );
}

export function decodeBase64UrlToUtf8(input: string): string {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);

  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  // Fallback for older Node runtimes
  const buf = (globalThis as any).Buffer?.from(padded, 'base64');
  return buf ? buf.toString('utf-8') : '';
}

export function encodeUtf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  const buf = (globalThis as any).Buffer?.from(bytes);
  return buf ? buf.toString('base64') : '';
}

export interface DecodedJwtClaims {
  role: string | null;
  ref: string | null;
  iss: string | null;
}

export function decodeJwtClaims(token?: string | null): DecodedJwtClaims | null {
  const clean = cleanEnvValue(token);
  if (!clean) return null;
  const parts = clean.split('.');
  if (parts.length !== 3) return null;

  try {
    const payload = JSON.parse(decodeBase64UrlToUtf8(parts[1]));
    if (!payload || typeof payload !== 'object') return null;

    let ref: string | null = typeof payload.ref === 'string' ? payload.ref.trim() : null;
    const iss: string | null = typeof payload.iss === 'string' ? payload.iss.trim() : null;

    if (!ref && iss) {
      const issRef = extractSupabaseProjectRef(iss);
      if (issRef) ref = issRef;
    }

    return {
      role: typeof payload.role === 'string' ? payload.role.trim() : null,
      ref,
      iss,
    };
  } catch {
    return null;
  }
}

export function getJwtRole(token?: string | null): string | null {
  return decodeJwtClaims(token)?.role ?? null;
}

export function normalizeSupabaseUrl(rawUrl?: string | null): string {
  const clean = cleanEnvValue(rawUrl);
  if (!clean) return '';
  return clean.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

export function extractSupabaseProjectRef(rawUrl?: string | null): string | null {
  const normalized = normalizeSupabaseUrl(rawUrl);
  if (!normalized) return null;

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:') return null;
    const match = parsed.hostname.toLowerCase().match(/^([a-z0-9]{10,40})\.supabase\.co$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function isProductionApiHost(rawUrl?: string | null): boolean {
  const clean = cleanEnvValue(rawUrl);
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    return PRODUCTION_API_HOST_DENYLIST.some(
      (blocked) => host === blocked || host.endsWith(`.${blocked}`)
    );
  } catch {
    return false;
  }
}

export function isModernPublishableKey(key: string): boolean {
  return key.startsWith('sb_publishable_') && key.length >= 24;
}

export function isModernSecretKey(key: string): boolean {
  return key.startsWith('sb_secret_') && key.length >= 24;
}

export function resolveAppEnvironment(
  env: SupabaseEnvSource,
  defaultEnv: AppEnvironment = 'dev'
): AppEnvironment {
  const explicit = cleanEnvValue(env.WSD_APP_ENV || env.APP_ENV || env.VITE_APP_ENV).toLowerCase();
  if (explicit === 'production' || explicit === 'prod') {
    return 'production';
  }
  if (explicit === 'dev' || explicit === 'development' || explicit === 'staging') {
    return 'dev';
  }

  // If an explicit DEV project ref expectation is set, treat as dev
  const expectedRef = cleanEnvValue(
    env.WSD_EXPECTED_SUPABASE_REF || env.VITE_EXPECTED_SUPABASE_REF
  ).toLowerCase();
  if (expectedRef === DEV_SUPABASE_PROJECT_REF) {
    return 'dev';
  }

  return defaultEnv;
}

export interface ResolveSupabaseOptions {
  defaultEnv?: AppEnvironment;
}

/**
 * Evaluates Supabase configuration and enforces strict fail-closed DEV isolation.
 * Never throws; returns structured diagnostics plus resolved config when valid.
 */
export function evaluateSupabaseConfig(
  env: SupabaseEnvSource,
  options: ResolveSupabaseOptions = {}
): { config: ResolvedSupabaseConfig | null; diagnostic: SupabaseIsolationDiagnostic } {
  const environment = resolveAppEnvironment(env, options.defaultEnv ?? 'dev');
  const explicitExpectedRef = cleanEnvValue(
    env.WSD_EXPECTED_SUPABASE_REF || env.VITE_EXPECTED_SUPABASE_REF
  ).toLowerCase();
  const expectedProjectRef =
    explicitExpectedRef || (environment === 'dev' ? DEV_SUPABASE_PROJECT_REF : null);

  const issues: string[] = [];
  let primaryCode: string | null = null;
  const recordIssue = (code: string, message: string) => {
    if (!primaryCode) primaryCode = code;
    issues.push(message);
  };

  // 1. Block privileged keys accidentally placed in client-exposed VITE_* env vars
  const leakedViteServiceRole = cleanEnvValue(env.VITE_SUPABASE_SERVICE_ROLE_KEY);
  const leakedViteSecret = cleanEnvValue(env.VITE_SUPABASE_SECRET_KEY);
  if (
    (leakedViteServiceRole && !isPlaceholderValue(leakedViteServiceRole)) ||
    (leakedViteSecret && !isPlaceholderValue(leakedViteSecret))
  ) {
    recordIssue(
      'PRIVILEGED_KEY_EXPOSED_IN_VITE_VAR',
      'Privileged Supabase keys must never be stored in VITE_* variables. Move them to SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  // 2. Validate explicit Supabase URL (no hardcoded fallback) & reject conflicting URLs/refs
  const serverExpectedRef = cleanEnvValue(env.WSD_EXPECTED_SUPABASE_REF).toLowerCase();
  const viteExpectedRef = cleanEnvValue(env.VITE_EXPECTED_SUPABASE_REF).toLowerCase();
  if (serverExpectedRef && viteExpectedRef && serverExpectedRef !== viteExpectedRef) {
    recordIssue(
      'CONFLICTING_EXPECTED_SUPABASE_REF',
      `Conflicting expected Supabase project refs: WSD_EXPECTED_SUPABASE_REF ("${serverExpectedRef}") != VITE_EXPECTED_SUPABASE_REF ("${viteExpectedRef}").`
    );
  }

  const modes = [env.WSD_APP_ENV, env.APP_ENV, env.VITE_APP_ENV].filter(Boolean);
  if (modes.some(value => !(environment === 'dev' ? /^(dev|development|staging)$/i : /^(prod|production)$/i).test(value!.trim())) ||
      (environment === 'dev' && [env.WSD_EXPECTED_SUPABASE_REF, env.VITE_EXPECTED_SUPABASE_REF].some(ref => ref && ref !== DEV_SUPABASE_PROJECT_REF)) ||
      (environment === 'production' && (env.NODE_ENV === 'development' || expectedProjectRef === DEV_SUPABASE_PROJECT_REF))) {
    recordIssue('ENVIRONMENT_CONFLICT', 'Ambiguous environment or invalid project scope');
  }
  const serverRawUrl = normalizeSupabaseUrl(env.SUPABASE_URL);
  const viteRawUrl = normalizeSupabaseUrl(env.VITE_SUPABASE_URL);
  const serverUrlRef = serverRawUrl && !isPlaceholderValue(serverRawUrl)
    ? extractSupabaseProjectRef(serverRawUrl)
    : null;
  const viteUrlRef = viteRawUrl && !isPlaceholderValue(viteRawUrl)
    ? extractSupabaseProjectRef(viteRawUrl)
    : null;

  if (serverUrlRef && viteUrlRef && serverUrlRef !== viteUrlRef) {
    recordIssue(
      'CONFLICTING_SUPABASE_URLS',
      `Conflicting Supabase URLs: SUPABASE_URL ("${serverUrlRef}") != VITE_SUPABASE_URL ("${viteUrlRef}").`
    );
  }

  const rawUrl = serverRawUrl || viteRawUrl;
  const projectRef = extractSupabaseProjectRef(rawUrl);

  if (!rawUrl || isPlaceholderValue(rawUrl)) {
    recordIssue(
      'MISSING_SUPABASE_URL',
      'Missing SUPABASE_URL (or VITE_SUPABASE_URL). Explicit Supabase project URL is required.'
    );
  } else if (!projectRef) {
    recordIssue(
      'INVALID_SUPABASE_URL',
      'Invalid SUPABASE_URL format. Expected https://<project-ref>.supabase.co.'
    );
  } else {
    // Hard DEV isolation gates
    if (environment === 'dev' && projectRef === BLOCKED_PRODUCTION_PROJECT_REF) {
      recordIssue(
        'PRODUCTION_TARGET_BLOCKED_IN_DEV',
        'Blocked: DEV workspace cannot connect to the Production Supabase project.'
      );
    } else if (expectedProjectRef && projectRef !== expectedProjectRef) {
      recordIssue(
        'UNEXPECTED_SUPABASE_PROJECT_REF',
        `Supabase project ref "${projectRef}" does not match expected ref "${expectedProjectRef}".`
      );
    }
  }

  // 3. Validate Public Keys (modern sb_publishable_* ALWAYS takes precedence over legacy JWT anon,
  //    AND every configured public key variable is audited to reject conflicting/cross-project keys)
  const publicEntries: Array<{ name: string; value: string }> = [
    { name: 'SUPABASE_PUBLISHABLE_KEY', value: cleanEnvValue(env.SUPABASE_PUBLISHABLE_KEY) },
    { name: 'VITE_SUPABASE_PUBLISHABLE_KEY', value: cleanEnvValue(env.VITE_SUPABASE_PUBLISHABLE_KEY) },
    { name: 'SUPABASE_ANON_KEY', value: cleanEnvValue(env.SUPABASE_ANON_KEY) },
    { name: 'VITE_SUPABASE_ANON_KEY', value: cleanEnvValue(env.VITE_SUPABASE_ANON_KEY) },
  ].filter((entry) => entry.value.length > 0 && !isPlaceholderValue(entry.value));

  let resolvedModernPublicKey: string | null = null;
  let resolvedLegacyPublicKey: string | null = null;

  if (publicEntries.length === 0) {
    recordIssue(
      'MISSING_PUBLIC_KEY',
      'Missing SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY / VITE_SUPABASE_PUBLISHABLE_KEY / VITE_SUPABASE_ANON_KEY).'
    );
  } else {
    for (const { name, value } of publicEntries) {
      if (isModernSecretKey(value)) {
        recordIssue(
          'PRIVILEGED_KEY_IN_PUBLIC_VAR',
          `A Supabase secret key (sb_secret_*) cannot be placed in ${name}.`
        );
        continue;
      }

      if (isModernPublishableKey(value)) {
        if (!resolvedModernPublicKey) {
          resolvedModernPublicKey = value;
        }
        continue;
      }

      const claims = decodeJwtClaims(value);
      if (claims?.role === 'service_role') {
        recordIssue(
          'PRIVILEGED_KEY_IN_PUBLIC_VAR',
          `A service_role JWT cannot be placed in ${name}.`
        );
        continue;
      }
      if (claims?.role === 'anon') {
        const targetRef = projectRef || expectedProjectRef;
        if (environment === 'dev' && claims.ref === BLOCKED_PRODUCTION_PROJECT_REF) {
          recordIssue(
            'KEY_PROJECT_REF_MISMATCH',
            `Conflicting Production anon JWT detected in ${name} (ref "${claims.ref}" is blocked in DEV). Remove stale Production credentials.`
          );
          continue;
        }
        if (targetRef && claims.ref && claims.ref !== targetRef) {
          recordIssue(
            'KEY_PROJECT_REF_MISMATCH',
            `Public JWT in ${name} has ref "${claims.ref}" which does not match configured Supabase project ref "${targetRef}".`
          );
          continue;
        }
        if (!resolvedLegacyPublicKey) {
          resolvedLegacyPublicKey = value;
        }
        continue;
      }

      recordIssue(
        'INVALID_PUBLIC_KEY',
        `Configured key in ${name} is neither a valid sb_publishable_* key nor a legacy Supabase anon JWT.`
      );
    }
  }

  const resolvedPublicKey = resolvedModernPublicKey || resolvedLegacyPublicKey;
  const publicKeyFormat: PublicKeyFormat | null = resolvedModernPublicKey
    ? 'modern_publishable'
    : resolvedLegacyPublicKey
      ? 'legacy_jwt_anon'
      : null;

  // 4. Validate Server-Side Privileged Keys (modern sb_secret_* ALWAYS takes precedence over legacy
  //    service_role JWT, AND every configured privileged variable is audited for conflicts)
  // Strictly server-side variables ONLY (never VITE_*)
  const privilegedEntries: Array<{ name: string; value: string }> = [
    { name: 'SUPABASE_SECRET_KEY', value: cleanEnvValue(env.SUPABASE_SECRET_KEY) },
    { name: 'SUPABASE_SERVICE_ROLE_KEY', value: cleanEnvValue(env.SUPABASE_SERVICE_ROLE_KEY) },
    { name: 'SUPABASE_SERVICE_KEY', value: cleanEnvValue(env.SUPABASE_SERVICE_KEY) },
    { name: 'SERVICE_ROLE_KEY', value: cleanEnvValue(env.SERVICE_ROLE_KEY) },
  ].filter((entry) => entry.value.length > 0 && !isPlaceholderValue(entry.value));

  let resolvedModernPrivilegedKey: string | null = null;
  let resolvedLegacyPrivilegedKey: string | null = null;

  if (privilegedEntries.length === 0) {
    recordIssue(
      'MISSING_PRIVILEGED_KEY',
      'Missing server-side SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).'
    );
  } else {
    for (const { name, value } of privilegedEntries) {
      if (isModernPublishableKey(value)) {
        recordIssue(
          'PUBLIC_KEY_IN_PRIVILEGED_VAR',
          `A publishable key (sb_publishable_*) cannot be used in ${name}.`
        );
        continue;
      }

      if (isModernSecretKey(value)) {
        if (!resolvedModernPrivilegedKey) {
          resolvedModernPrivilegedKey = value;
        }
        continue;
      }

      const claims = decodeJwtClaims(value);
      if (claims?.role === 'anon') {
        recordIssue(
          'PUBLIC_KEY_IN_PRIVILEGED_VAR',
          `An anon JWT cannot be used in ${name}.`
        );
        continue;
      }
      if (claims?.role === 'service_role') {
        const targetRef = projectRef || expectedProjectRef;
        if (environment === 'dev' && claims.ref === BLOCKED_PRODUCTION_PROJECT_REF) {
          recordIssue(
            'KEY_PROJECT_REF_MISMATCH',
            `Conflicting Production service_role JWT detected in ${name} (ref "${claims.ref}" is blocked in DEV). Remove stale Production credentials.`
          );
          continue;
        }
        if (targetRef && claims.ref && claims.ref !== targetRef) {
          recordIssue(
            'KEY_PROJECT_REF_MISMATCH',
            `Privileged JWT in ${name} has ref "${claims.ref}" which does not match configured Supabase project ref "${targetRef}".`
          );
          continue;
        }
        if (!resolvedLegacyPrivilegedKey) {
          resolvedLegacyPrivilegedKey = value;
        }
        continue;
      }

      recordIssue(
        'INVALID_PRIVILEGED_KEY',
        `Configured key in ${name} is neither a valid sb_secret_* key nor a legacy Supabase service_role JWT.`
      );
    }
  }

  const resolvedPrivilegedKey = resolvedModernPrivilegedKey || resolvedLegacyPrivilegedKey;
  const privilegedKeyFormat: PrivilegedKeyFormat | null = resolvedModernPrivilegedKey
    ? 'modern_secret'
    : resolvedLegacyPrivilegedKey
      ? 'legacy_jwt_service_role'
      : null;

  const ok =
    issues.length === 0 &&
    Boolean(rawUrl) &&
    Boolean(projectRef) &&
    Boolean(resolvedPublicKey) &&
    Boolean(publicKeyFormat) &&
    Boolean(resolvedPrivilegedKey) &&
    Boolean(privilegedKeyFormat);

  const diagnostic: SupabaseIsolationDiagnostic = {
    ok,
    environment,
    expectedProjectRef,
    supabaseConfigured: ok,
    supabaseProjectRef: projectRef,
    publicKeyFormat,
    privilegedKeyFormat,
    code: ok ? null : primaryCode || 'SUPABASE_CONFIG_INVALID',
    issues,
  };

  if (!ok) {
    return { config: null, diagnostic };
  }

  return {
    config: {
      environment,
      supabaseUrl: rawUrl,
      projectRef: projectRef!,
      publicKey: resolvedPublicKey!,
      publicKeyFormat: publicKeyFormat!,
      privilegedKey: resolvedPrivilegedKey!,
      privilegedKeyFormat: privilegedKeyFormat!,
    },
    diagnostic,
  };
}

export interface ViteClientEnvSanitizationResult {
  environment: AppEnvironment;
  expectedProjectRef: string | null;
  supabaseProjectRef: string | null;
  hasModernPublishableKey: boolean;
  strippedKeys: string[];
  staleCrossProjectKeys: Array<{ key: string; jwtRef: string }>;
}

/**
 * Node-side Vite env sanitizer used by vite.config.ts (never prints credential values).
 * - Hard-fails if privileged keys are present in any VITE_* variable.
 * - Hard-fails if VITE_SUPABASE_URL targets Production in DEV or mismatches expected ref.
 * - Hard-fails if a cross-project legacy VITE_SUPABASE_ANON_KEY is set without a valid modern VITE_SUPABASE_PUBLISHABLE_KEY.
 * - Strips VITE_SUPABASE_ANON_KEY (plus privileged VITE_* keys) from Vite's client env object
 *   whenever modern VITE_SUPABASE_PUBLISHABLE_KEY takes precedence or VITE_SUPABASE_ANON_KEY is stale/cross-project,
 *   ensuring zero Production or privileged tokens are ever serialized into frontend bundles.
 */
export function sanitizeViteClientEnv(
  clientEnv: Record<string, string | undefined>,
  options: ResolveSupabaseOptions = {}
): ViteClientEnvSanitizationResult {
  const environment = resolveAppEnvironment(clientEnv as SupabaseEnvSource, options.defaultEnv ?? 'dev');
  const explicitExpectedRef = cleanEnvValue(clientEnv.VITE_EXPECTED_SUPABASE_REF).toLowerCase();
  const expectedProjectRef =
    explicitExpectedRef || (environment === 'dev' ? DEV_SUPABASE_PROJECT_REF : null);

  const rawUrl = normalizeSupabaseUrl(clientEnv.VITE_SUPABASE_URL);
  const supabaseProjectRef =
    rawUrl && !isPlaceholderValue(rawUrl) ? extractSupabaseProjectRef(rawUrl) : null;

  // 1. Fail closed if privileged credentials exist in any client-exposed VITE_* variable
  const viteSecret = cleanEnvValue(clientEnv.VITE_SUPABASE_SECRET_KEY);
  const viteServiceRole = cleanEnvValue(clientEnv.VITE_SUPABASE_SERVICE_ROLE_KEY);
  const vitePub = cleanEnvValue(clientEnv.VITE_SUPABASE_PUBLISHABLE_KEY);
  const viteAnon = cleanEnvValue(clientEnv.VITE_SUPABASE_ANON_KEY);

  if (
    (viteSecret && !isPlaceholderValue(viteSecret)) ||
    (viteServiceRole && !isPlaceholderValue(viteServiceRole)) ||
    isModernSecretKey(vitePub) ||
    isModernSecretKey(viteAnon) ||
    decodeJwtClaims(vitePub)?.role === 'service_role' ||
    decodeJwtClaims(viteAnon)?.role === 'service_role'
  ) {
    throw new SupabaseIsolationError(
      'PRIVILEGED_KEY_EXPOSED_IN_VITE_VAR',
      'Blocked Vite build/serve: privileged Supabase credentials must never be placed in VITE_* variables.',
      ['Privileged Supabase credentials detected in VITE_* environment variables.'],
      environment
    );
  }

  // 2. Fail closed if VITE_SUPABASE_URL targets Production in DEV or mismatches expected ref
  if (rawUrl && !isPlaceholderValue(rawUrl)) {
    if (!supabaseProjectRef) {
      throw new SupabaseIsolationError(
        'INVALID_SUPABASE_URL',
        'Blocked Vite build/serve: invalid VITE_SUPABASE_URL format.',
        ['Invalid VITE_SUPABASE_URL format.'],
        environment
      );
    }
    if (environment === 'dev' && supabaseProjectRef === BLOCKED_PRODUCTION_PROJECT_REF) {
      throw new SupabaseIsolationError(
        'PRODUCTION_TARGET_BLOCKED_IN_DEV',
        'Blocked Vite build/serve: DEV frontend cannot target Production Supabase.',
        ['VITE_SUPABASE_URL points to blocked Production project ref in DEV mode.'],
        environment
      );
    }
    if (expectedProjectRef && supabaseProjectRef !== expectedProjectRef) {
      throw new SupabaseIsolationError(
        'UNEXPECTED_SUPABASE_PROJECT_REF',
        `Blocked Vite build/serve: VITE_SUPABASE_URL ref "${supabaseProjectRef}" does not match expected ref "${expectedProjectRef}".`,
        [`VITE_SUPABASE_URL ref "${supabaseProjectRef}" does not match expected ref "${expectedProjectRef}".`],
        environment
      );
    }
  }

  const targetRef = supabaseProjectRef || expectedProjectRef;
  const hasModernPublishableKey = isModernPublishableKey(vitePub);

  // Validate VITE_SUPABASE_PUBLISHABLE_KEY if it holds a legacy JWT
  if (vitePub && !isPlaceholderValue(vitePub) && !hasModernPublishableKey) {
    const pubClaims = decodeJwtClaims(vitePub);
    if (
      pubClaims?.ref &&
      ((environment === 'dev' && pubClaims.ref === BLOCKED_PRODUCTION_PROJECT_REF) ||
        (targetRef && pubClaims.ref !== targetRef))
    ) {
      throw new SupabaseIsolationError(
        'KEY_PROJECT_REF_MISMATCH',
        `Blocked Vite build/serve: VITE_SUPABASE_PUBLISHABLE_KEY JWT ref "${pubClaims.ref}" conflicts with expected project "${targetRef}".`,
        [`Cross-project JWT detected in VITE_SUPABASE_PUBLISHABLE_KEY (ref "${pubClaims.ref}").`],
        environment
      );
    }
  }

  const strippedKeys: string[] = [];
  const staleCrossProjectKeys: Array<{ key: string; jwtRef: string }> = [];

  // Always strip privileged VITE_* placeholders/empties from client env object
  for (const key of ['VITE_SUPABASE_SECRET_KEY', 'VITE_SUPABASE_SERVICE_ROLE_KEY']) {
    if (key in clientEnv) {
      delete clientEnv[key];
      strippedKeys.push(key);
    }
  }

  // Inspect legacy VITE_SUPABASE_ANON_KEY
  if (viteAnon && !isPlaceholderValue(viteAnon)) {
    const anonClaims = decodeJwtClaims(viteAnon);
    const isCrossProject = Boolean(
      anonClaims?.ref &&
        ((environment === 'dev' && anonClaims.ref === BLOCKED_PRODUCTION_PROJECT_REF) ||
          (targetRef && anonClaims.ref !== targetRef))
    );

    if (isCrossProject) {
      staleCrossProjectKeys.push({ key: 'VITE_SUPABASE_ANON_KEY', jwtRef: anonClaims!.ref! });
      // Never allow cross-project legacy anon key to be serialized into client bundle
      delete clientEnv.VITE_SUPABASE_ANON_KEY;
      strippedKeys.push('VITE_SUPABASE_ANON_KEY');

      if (!hasModernPublishableKey) {
        throw new SupabaseIsolationError(
          'KEY_PROJECT_REF_MISMATCH',
          `Blocked Vite build/serve: stale cross-project VITE_SUPABASE_ANON_KEY (ref "${anonClaims!.ref!}") without a valid modern DEV VITE_SUPABASE_PUBLISHABLE_KEY.`,
          [`Cross-project VITE_SUPABASE_ANON_KEY (ref "${anonClaims!.ref!}") cannot be used in DEV.`],
          environment
        );
      }
    } else if (hasModernPublishableKey) {
      // Modern publishable key takes strict precedence; omit redundant legacy anon key from bundle
      delete clientEnv.VITE_SUPABASE_ANON_KEY;
      strippedKeys.push('VITE_SUPABASE_ANON_KEY');
    }
  } else if ('VITE_SUPABASE_ANON_KEY' in clientEnv && hasModernPublishableKey) {
    delete clientEnv.VITE_SUPABASE_ANON_KEY;
    strippedKeys.push('VITE_SUPABASE_ANON_KEY');
  }

  return {
    environment,
    expectedProjectRef,
    supabaseProjectRef,
    hasModernPublishableKey,
    strippedKeys,
    staleCrossProjectKeys,
  };
}

/**
 * Resolves and validates Supabase config, throwing SupabaseIsolationError (fail closed) on any defect.
 */
export function resolveSupabaseConfigOrThrow(
  env: SupabaseEnvSource,
  options: ResolveSupabaseOptions = {}
): ResolvedSupabaseConfig {
  const { config, diagnostic } = evaluateSupabaseConfig(env, options);
  if (!config) {
    throw new SupabaseIsolationError(
      diagnostic.code || 'SUPABASE_CONFIG_INVALID',
      diagnostic.issues[0] || 'Supabase configuration failed isolation validation.',
      diagnostic.issues,
      diagnostic.environment
    );
  }
  return config;
}

/**
 * Builds safe headers for Supabase admin client creation:
 * - Modern `sb_secret_*` keys are NOT JWTs and must ONLY be sent in `apikey` (never `Authorization: Bearer`).
 * - Legacy `service_role` JWT keys keep both `Authorization: Bearer` and `apikey`.
 */
export function buildSupabaseAdminHeaders(
  privilegedKey: string,
  format: PrivilegedKeyFormat
): Record<string, string> {
  if (format === 'modern_secret' || isModernSecretKey(privilegedKey)) {
    return {
      apikey: privilegedKey,
    };
  }
  return {
    Authorization: `Bearer ${privilegedKey}`,
    apikey: privilegedKey,
  };
}
