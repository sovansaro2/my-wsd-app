import { isAuthInfrastructureError } from './authSecurity';

/**
 * Shared Backend Privacy, Response-Field Allowlists, and Fail-Closed Error Helpers
 * --------------------------------------------------------------------------------
 * Used identically by Express (`server/*`), Cloudflare Worker (`worker/*`),
 * and Frontend offline-cache privacy guards (`src/*`).
 *
 * Security invariants:
 * - Public financial endpoints NEVER expose records unless `notify_public === true`.
 * - Every public endpoint returns an explicit allowlisted shape so unexpected columns
 *   (email, phone, internal_note, storage_path, updated_by, metadata, etc.) cannot leak.
 * - Privileged responses carry `X-WSD-Access-Scope: privileged` and `Cache-Control: private, no-store`
 *   so browsers and shared offline caches never persist private financial data.
 * - Database or infrastructure outages fail closed with HTTP 503 (`DB_SERVICE_UNAVAILABLE`)
 *   instead of returning empty arrays, stale caches, MockDB data, or false write success.
 */

export const ACCESS_SCOPE_HEADER = 'X-WSD-Access-Scope';
export const ACCESS_SCOPE_PUBLIC = 'public';
export const ACCESS_SCOPE_PRIVILEGED = 'privileged';

export const DB_SERVICE_UNAVAILABLE_CODE = 'DB_SERVICE_UNAVAILABLE';
export const DB_SERVICE_UNAVAILABLE_DETAIL =
  'Database service is temporarily unavailable. Please try again shortly.';

/**
 * localStorage keys that could hold financial datasets and must never retain
 * privileged/private financial records across sessions or for unauthenticated users.
 */
export const PRIVILEGED_FINANCIAL_STORAGE_KEYS = [
  'cached_financial_records',
  'cached_financials',
] as const;

export interface PublicFinancialRecord {
  id: string;
  seil_id: string | null;
  type: 'income' | 'expense' | string;
  description: string;
  amount: number;
  record_date: string | null;
  note: string | null;
  is_high_level: boolean;
  notify_public: true;
  created_at: string | null;
}

export interface AdminFinancialRecord {
  id: string;
  seil_id: string | null;
  type: 'income' | 'expense' | string;
  description: string;
  amount: number;
  record_date: string | null;
  note: string | null;
  is_high_level: boolean;
  notify_public: boolean;
  created_at: string | null;
}

export interface PublicFinancialSummaryItem {
  id: string;
  seil_id: string | null;
  seil_name: string;
  type: string;
  description: string;
  amount: number;
  record_date: string | null;
  resolved_date: string;
  note: string | null;
  is_high_level: boolean;
  notify_public: boolean;
  created_at: string | null;
}

export interface PublicSeilPeriod {
  id: string;
  name: string;
  date_range_text: string | null;
  created_at: string | null;
}

export interface AdminSeilPeriod extends PublicSeilPeriod {
  previous_balance: number;
}

export interface PublicNameListCategory {
  id: string;
  name: string;
  description: string | null;
  created_at: string | null;
}

export interface PublicNameListRecord {
  id: string;
  category_id: string | null;
  name: string;
  amount: number;
  note: string | null;
  referrer: string | null;
  is_100k_donor: boolean;
  created_at: string | null;
}

export interface PublicMonasteryEvent {
  id: string;
  title: string;
  event_type: string | null;
  host_name: string | null;
  location: string | null;
  event_date: string | null;
  event_time: string | null;
  monks_count: number | null;
  description: string | null;
  is_completed: boolean;
  created_at: string | null;
}

export interface AdminMonasteryEvent extends PublicMonasteryEvent {
  phone: string | null;
  updated_at: string | null;
}

export interface PublicAppNotification {
  id: string;
  title: string;
  message: string;
  type: string | null;
  target_tab: string | null;
  created_at: string | null;
}

export interface PublicStructurePortraitItem {
  member_key: string;
  member_name: string;
  role_title: string;
  photo_url: string;
  updated_at: string | null;
}

export interface AdminStructurePortraitItem extends PublicStructurePortraitItem {
  storage_path: string;
}

/**
 * Strict fail-closed check: only records with explicit boolean `notify_public === true`
 * are eligible for public financial endpoints, summaries, donor rankings, and public offline caches.
 */
export function isPublicFinancialRecord(row: unknown): boolean {
  if (!row || typeof row !== 'object') return false;
  return (row as Record<string, unknown>).notify_public === true;
}

export function filterPublicFinancialRecords<T extends Record<string, any>>(
  rows: readonly T[] | null | undefined
): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => isPublicFinancialRecord(row));
}

export function sanitizePublicFinancialRecord(row: Record<string, any>): PublicFinancialRecord {
  return {
    id: String(row.id ?? ''),
    seil_id: row.seil_id ?? null,
    type: String(row.type ?? 'income'),
    description: String(row.description ?? ''),
    amount: Number(row.amount) || 0,
    record_date: row.record_date ?? null,
    note: row.note ?? null,
    is_high_level: Boolean(row.is_high_level),
    notify_public: true,
    created_at: row.created_at ?? null,
  };
}

export function sanitizeAdminFinancialRecord(row: Record<string, any>): AdminFinancialRecord {
  return {
    id: String(row.id ?? ''),
    seil_id: row.seil_id ?? null,
    type: String(row.type ?? 'income'),
    description: String(row.description ?? ''),
    amount: Number(row.amount) || 0,
    record_date: row.record_date ?? null,
    note: row.note ?? null,
    is_high_level: Boolean(row.is_high_level),
    notify_public: row.notify_public === true,
    created_at: row.created_at ?? null,
  };
}

export function sanitizeFinancialSummaryItem(row: Record<string, any>): PublicFinancialSummaryItem {
  return {
    id: String(row.id ?? ''),
    seil_id: row.seil_id ?? null,
    seil_name: String(row.seil_name ?? 'មិនស្គាល់'),
    type: String(row.type ?? 'income'),
    description: String(row.description ?? ''),
    amount: Number(row.amount) || 0,
    record_date: row.record_date ?? null,
    resolved_date: String(row.resolved_date ?? ''),
    note: row.note ?? null,
    is_high_level: Boolean(row.is_high_level),
    notify_public: row.notify_public === true,
    created_at: row.created_at ?? null,
  };
}

export function sanitizePublicSeilPeriod(row: Record<string, any>): PublicSeilPeriod {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    date_range_text: row.date_range_text ?? null,
    created_at: row.created_at ?? null,
  };
}

export function sanitizeAdminSeilPeriod(row: Record<string, any>): AdminSeilPeriod {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    date_range_text: row.date_range_text ?? null,
    previous_balance: Number(row.previous_balance) || 0,
    created_at: row.created_at ?? null,
  };
}

/**
 * Removes private `previous_balance` from a seil-period object before persisting
 * or reading from shared browser caches (`localStorage` / `IndexedDB`).
 */
export function stripPrivateSeilPeriodFields<T extends Record<string, any>>(
  row: T
): Omit<T, 'previous_balance'> {
  if (!row || typeof row !== 'object') return row;
  if (!('previous_balance' in row)) return row;
  const { previous_balance: _omitted, ...publicRow } = row;
  return publicRow;
}

export function stripPrivateSeilPeriodFieldsList<T extends Record<string, any>>(
  rows: readonly T[] | null | undefined
): Array<Omit<T, 'previous_balance'>> {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => stripPrivateSeilPeriodFields(row));
}

export function sanitizePublicNameListCategory(row: Record<string, any>): PublicNameListCategory {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    description: row.description ?? null,
    created_at: row.created_at ?? null,
  };
}

export function sanitizePublicNameListRecord(row: Record<string, any>): PublicNameListRecord {
  return {
    id: String(row.id ?? ''),
    category_id: row.category_id ?? null,
    name: String(row.name ?? ''),
    amount: Number(row.amount) || 0,
    note: row.note ?? null,
    referrer: row.referrer ?? null,
    is_100k_donor: Boolean(row.is_100k_donor),
    created_at: row.created_at ?? null,
  };
}

/**
 * Public event response allowlist: explicitly excludes host `phone`, `email`, and internal columns.
 */
export function sanitizePublicEvent(row: Record<string, any>): PublicMonasteryEvent {
  return {
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    event_type: row.event_type ?? null,
    host_name: row.host_name ?? null,
    location: row.location ?? null,
    event_date: row.event_date ?? null,
    event_time: row.event_time ?? null,
    monks_count: row.monks_count === null || row.monks_count === undefined ? null : Number(row.monks_count),
    description: row.description ?? null,
    is_completed: Boolean(row.is_completed),
    created_at: row.created_at ?? null,
  };
}

export function sanitizeAdminEvent(row: Record<string, any>): AdminMonasteryEvent {
  return {
    ...sanitizePublicEvent(row),
    phone: row.phone ?? null,
    updated_at: row.updated_at ?? null,
  };
}

export function sanitizePublicNotification(row: Record<string, any>): PublicAppNotification {
  return {
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    message: String(row.message ?? ''),
    type: row.type ?? null,
    target_tab: row.target_tab ?? null,
    created_at: row.created_at ?? null,
  };
}

/**
 * Public structure portrait allowlist: excludes `updated_by` (admin email) and internal `storage_path`.
 */
export function sanitizePublicStructurePortrait(
  row: Record<string, any>
): PublicStructurePortraitItem {
  return {
    member_key: String(row.member_key ?? ''),
    member_name: String(row.member_name ?? ''),
    role_title: String(row.role_title ?? ''),
    photo_url: String(row.photo_url ?? ''),
    updated_at: row.updated_at ?? null,
  };
}

export function sanitizeAdminStructurePortrait(
  row: Record<string, any>
): AdminStructurePortraitItem {
  return {
    ...sanitizePublicStructurePortrait(row),
    storage_path: String(row.storage_path ?? ''),
  };
}

/**
 * Detects whether the caller explicitly requested private/all financial scope
 * (which MUST require verified admin authorization and NEVER be granted via query param alone).
 */
export function isPrivateFinancialScopeRequested(query: {
  scope?: unknown;
  include_private?: unknown;
}): boolean {
  const scope = String(query.scope ?? '').trim().toLowerCase();
  const includePrivate = String(query.include_private ?? '').trim().toLowerCase();
  return scope === 'all' || scope === 'private' || includePrivate === 'true' || includePrivate === '1';
}

/**
 * Classifies whether a Supabase/PostgREST/Storage error represents a database or
 * infrastructure failure that MUST return HTTP 503 rather than falling back to MockDB
 * or masking the failure as an empty array / false write success.
 */
export function isDatabaseInfrastructureError(err: unknown): boolean {
  if (!err) return false;
  if (isAuthInfrastructureError(err)) return true;

  const obj = err as Record<string, any>;
  const code = String(obj.code || '').toUpperCase();
  const message = String(obj.message || obj.detail || err || '').toLowerCase();

  if (
    code === '42P01' || // undefined_table
    code === '42501' || // insufficient_privilege
    code === 'PGRST000' ||
    code === 'PGRST001' ||
    code === 'PGRST002' ||
    code === 'PGRST003' ||
    code === 'PGRST205' || // table not in schema cache
    code === '53300' || // too_many_connections
    code === '57P03' // cannot_connect_now
  ) {
    return true;
  }

  return (
    message.includes('could not find the table') ||
    message.includes('relation') && message.includes('does not exist') ||
    message.includes('permission denied') ||
    message.includes('schema cache') ||
    message.includes('connection terminated') ||
    message.includes('storage unavailable')
  );
}

/**
 * Returns HTTP 503 for infrastructure/DB outages, or HTTP 400 for genuine client validation errors.
 */
export function resolveDatabaseErrorResponse(err: unknown): {
  status: 400 | 503;
  code: string;
  detail: string;
} {
  if (isDatabaseInfrastructureError(err)) {
    return {
      status: 503,
      code: DB_SERVICE_UNAVAILABLE_CODE,
      detail: DB_SERVICE_UNAVAILABLE_DETAIL,
    };
  }
  const msg =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as any).message || 'Database request failed')
      : 'Database request failed';
  return {
    status: 400,
    code: 'DATABASE_REQUEST_ERROR',
    detail: msg,
  };
}

/**
 * Frontend Offline Cache Privacy Guards
 * -------------------------------------
 * Prevents privileged/private financial records or summaries from ever being persisted
 * into shared browser offline storage (`IndexedDB` / `localStorage`).
 */
export function isFinancialApiPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const normalized = path.trim().toLowerCase();
  return (
    normalized.startsWith('/api/financial-balance') ||
    normalized.startsWith('/api/financial-records') ||
    normalized.startsWith('/api/financial-summary')
  );
}

export function isPrivilegedFinancialStorageKey(key: string | null | undefined): boolean {
  if (!key) return false;
  const normalized = key.trim().toLowerCase();
  return (
    normalized === 'cached_financial_records' ||
    normalized === 'cached_financials' ||
    normalized === 'cached_financial_balance' ||
    isFinancialApiPath(normalized)
  );
}

export function isSeilPeriodsApiPath(path: string | null | undefined): boolean {
  if (!path) return false;
  const normalized = path.trim().toLowerCase().split('?')[0];
  return normalized === '/api/seil-periods' || normalized.startsWith('/api/seil-periods/');
}

export function isPrivateSeilPeriodsPath(path: string | null | undefined): boolean {
  if (!path || !isSeilPeriodsApiPath(path)) return false;
  const queryStart = path.indexOf('?');
  if (queryStart === -1) return false;
  const params = new URLSearchParams(path.slice(queryStart + 1));
  return isPrivateFinancialScopeRequested({
    scope: params.get('scope'),
    include_private: params.get('include_private'),
  });
}

/**
 * Inspects a payload intended for offline caching and returns `true` if it contains
 * any private financial record, summary, or seil-period `previous_balance`.
 */
export function payloadContainsPrivateFinancialData(path: string, data: unknown): boolean {
  const normalizedPath = String(path ?? '').trim().toLowerCase();
  if (
    normalizedPath.startsWith('/api/financial-balance') ||
    normalizedPath.startsWith('/api/financial-summary') ||
    normalizedPath === 'cached_financial_balance'
  ) {
    return true;
  }
  if (isSeilPeriodsApiPath(path) || normalizedPath === 'cached_seils' || normalizedPath === 'cached_seil_periods') {
    if (isPrivateSeilPeriodsPath(path)) return true;
    if (Array.isArray(data)) {
      return data.some(
        (item) =>
          Boolean(item && typeof item === 'object' && 'previous_balance' in item && (item as any).previous_balance !== undefined)
      );
    }
    if (data && typeof data === 'object' && 'previous_balance' in data && (data as any).previous_balance !== undefined) {
      return true;
    }
    return false;
  }
  if (!isFinancialApiPath(path) && !isPrivilegedFinancialStorageKey(path)) {
    return false;
  }
  if (Array.isArray(data)) {
    return data.some((item) => !isPublicFinancialRecord(item));
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, any>;
    if (obj.access_scope === ACCESS_SCOPE_PRIVILEGED) return true;
    if (Array.isArray(obj.top_incomes) && obj.top_incomes.some((item) => !isPublicFinancialRecord(item))) {
      return true;
    }
    if (Array.isArray(obj.top_expenses) && obj.top_expenses.some((item) => !isPublicFinancialRecord(item))) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a GET response is permitted to be stored in offline IndexedDB/localStorage caches.
 * Rejects any response marked privileged via `X-WSD-Access-Scope: privileged`, `Cache-Control: no-store`,
 * or any financial payload containing non-public records.
 */
export function shouldAllowOfflineCaching(params: {
  path: string;
  data: unknown;
  accessScopeHeader?: string | null;
  cacheControlHeader?: string | null;
}): boolean {
  const scope = String(params.accessScopeHeader ?? '').trim().toLowerCase();
  const cacheControl = String(params.cacheControlHeader ?? '').trim().toLowerCase();

  if (scope === ACCESS_SCOPE_PRIVILEGED) return false;
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) return false;
  if (payloadContainsPrivateFinancialData(params.path, params.data)) return false;

  return true;
}

/**
 * Clears privileged financial cache mirrors from a Storage-like object (e.g., `localStorage`)
 * on logout or session invalidation without touching non-sensitive public caches.
 */
export function clearPrivilegedFinancialStorageKeys(
  storage: Pick<Storage, 'removeItem'> | null | undefined
): string[] {
  const removed: string[] = [];
  if (!storage) return removed;
  for (const key of PRIVILEGED_FINANCIAL_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
      removed.push(key);
    } catch {
      // Ignore storage access failures
    }
  }
  return removed;
}
