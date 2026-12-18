import { accountId, offlineScope, requireOwner, scopedStorage } from './offlineScope';
import localforage from 'localforage';
import {
  assertFrontendApiAllowed,
  getFrontendApiBaseUrl,
  purgeStalePaymentStorageKeys,
} from './envIsolation';
import { isPaymentApiPath, isPaymentStorageKey } from '../../shared/paymentSafety';
import { isAuthApiPath } from '../../shared/authSecurity';
import {
  ACCESS_SCOPE_HEADER,
  clearPrivilegedFinancialStorageKeys,
  filterPublicFinancialRecords,
  isFinancialApiPath,
  isPrivateSeilPeriodsPath,
  isSeilPeriodsApiPath,
  payloadContainsPrivateFinancialData,
  shouldAllowOfflineCaching,
  stripPrivateSeilPeriodFields,
  stripPrivateSeilPeriodFieldsList,
} from '../../shared/dataPrivacy';

// Dedicated IndexedDB store for caching read-only data for Offline usage
const cacheStore = localforage.createInstance({
  name: 'wsd_offline_db',
  storeName: 'api_cache',
  description: 'Cache for Wat Snay Douch API responses during offline mode'
});

// Dedicated IndexedDB store for queuing write operations during Offline mode
const outboxStore = localforage.createInstance({
  name: 'wsd_offline_db',
  storeName: 'sync_outbox',
  description: 'Queue for offline mutations waiting to sync to server'
});

interface CacheEnvelope<T = any> {
  data: T;
  timestamp: number;
}

export type OutboxMethod = 'POST' | 'PUT' | 'DELETE';
export type OutboxStatus = 'pending' | 'syncing' | 'failed' | 'completed';
export type OutboxCategory = 'financial_record' | 'seil_period' | 'namelist' | 'event' | 'other';

export interface OutboxItem {
  id: string;
  url: string;
  method: OutboxMethod;
  body?: any;
  description: string;
  category: OutboxCategory;
  status: OutboxStatus;
  createdAt: number;
  retryCount: number;
  lastError?: string;
  tempId?: string;
  ownerScope?: string;
  nextAttempt?: number;
  review?: boolean;
  confirmedId?: string;
}

/**
 * Scrubs any legacy `previous_balance` fields from persistent localStorage seil-period
 * caches (`cached_seils`, `cached_seil_periods`) without deleting public period metadata.
 */
export function scrubLegacySeilStorageKey(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
  key: 'cached_seils' | 'cached_seil_periods'
): any[] | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const hadPrivateBalance = parsed.some(
      (item) => Boolean(item && typeof item === 'object' && 'previous_balance' in item)
    );
    const cleaned = stripPrivateSeilPeriodFieldsList(parsed);
    if (hadPrivateBalance) {
      storage.setItem(key, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return null;
  }
}

/**
 * Save data to IndexedDB cache
 */
export async function setCache<T = any>(key: string, data: T): Promise<void> {
  const scope = offlineScope();
  if (!accountId() && localStorage.getItem("access_token")) return;

  let dataToStore: any = data;
  if (isSeilPeriodsApiPath(key) && !isPrivateSeilPeriodsPath(key) && Array.isArray(data)) {
    dataToStore = stripPrivateSeilPeriodFieldsList(data);
  }

  // Never persist payment/donation configs, authentication responses, or private financial records in offline caches
  if (
    key.startsWith('/api/backup/') || isPaymentApiPath(key) ||
    isPaymentStorageKey(key) ||
    isAuthApiPath(key) ||
    isPrivateSeilPeriodsPath(key) ||
    payloadContainsPrivateFinancialData(key, dataToStore)
  ) {
    try {
      await cacheStore.removeItem(scope + key);
    } catch {}
    return;
  }

  if (key.startsWith('/api/events') && Array.isArray(dataToStore)) {
    dataToStore = dataToStore.map((ev: any) => {
      if (!ev || typeof ev !== 'object' || !('phone' in ev)) return ev;
      const { phone: _phone, ...publicEvent } = ev;
      return publicEvent;
    });
  }

  try {
    const envelope: CacheEnvelope<T> = {
      data: dataToStore,
      timestamp: Date.now()
    };
    await cacheStore.setItem(scope + key, envelope);
  } catch (error) {
    console.warn(`[OfflineStore] Failed to cache key "${key}":`, error);
  }
}

/**
 * Retrieve cached data from IndexedDB with intelligent cross-query fallback
 */
export async function getCache<T = any>(key: string): Promise<T | null> {
  const scope = offlineScope();
  const result = await readCache<T>(key, scope);
  return scope === offlineScope() ? result : null;
}

async function readCache<T>(key: string, scope:string): Promise<T | null> {
  // Never serve stale cached payment/donation configs, private seil balances, or authentication/profile authorization responses
  if (
    key.startsWith('/api/backup/') ||
    isPaymentApiPath(key) ||
    isPaymentStorageKey(key) ||
    isAuthApiPath(key) ||
    isPrivateSeilPeriodsPath(key)
  ) {
    try {
      await cacheStore.removeItem(scope + key);
    } catch {}
    return null;
  }
  try {
    const envelope = await cacheStore.getItem<CacheEnvelope<T>>(scope + key);
    if (envelope && envelope.data !== null && envelope.data !== undefined) {
      if (isSeilPeriodsApiPath(key) && Array.isArray(envelope.data)) {
        const hadPrivateBalance = envelope.data.some(
          (item: any) => Boolean(item && typeof item === 'object' && 'previous_balance' in item)
        );
        if (hadPrivateBalance) {
          const cleaned = stripPrivateSeilPeriodFieldsList(envelope.data);
          try {
            await cacheStore.setItem(scope + key, {
              data: cleaned,
              timestamp: envelope.timestamp || Date.now(),
            });
          } catch {}
          return cleaned as unknown as T;
        }
        return envelope.data;
      }
      if (payloadContainsPrivateFinancialData(key, envelope.data)) {
        try {
          await cacheStore.removeItem(scope + key);
        } catch {}
        if (Array.isArray(envelope.data)) {
          return filterPublicFinancialRecords(envelope.data) as unknown as T;
        }
        return null;
      }
      return envelope.data;
    }

    // 1. Intelligent cross-query fallback for financial records by seil_id
    if (key.startsWith('/api/financial-records')) {
      const parts = key.split('seil_id=');
      const seilId = parts.length > 1 ? parts[1].split('&')[0] : '';

      // If specific seil requested but not cached, look in master financial-records list
      if (seilId) {
        const masterEnvelope = 
          await cacheStore.getItem<CacheEnvelope<any[]>>(scope + '/api/financial-records?seil_id=') ||
          await cacheStore.getItem<CacheEnvelope<any[]>>(scope + '/api/financial-records');
        if (masterEnvelope?.data && Array.isArray(masterEnvelope.data)) {
          const filtered = masterEnvelope.data.filter((r: any) => r.seil_id === seilId);
          // Auto-cache this specific query for next time
          if (scope === offlineScope()) setCache(key, filtered).catch(() => {});
          return filtered as unknown as T;
        }
      } else {
        // Master list was requested, but only individual seils may be cached.
        // Reconstruct unified list from all cached financial records!
        const merged: any[] = [];
        const seenIds = new Set<string>();
        await cacheStore.iterate<CacheEnvelope<any>, void>((val, k) => {
          if (k.startsWith(scope + '/api/financial-records?seil_id=') && val?.data && Array.isArray(val.data)) {
            for (const item of val.data) {
              if (item?.id && !seenIds.has(item.id)) {
                seenIds.add(item.id);
                merged.push(item);
              }
            }
          }
        });
        if (merged.length > 0) {
          return merged as unknown as T;
        }
      }
    }

    // 2. Intelligent fallback for Name list records
    if (key.startsWith('/api/name-lists/records')) {
      const parts = key.split('category_id=');
      const catId = parts.length > 1 ? parts[1].split('&')[0] : '';
      if (!catId) {
        const mergedCats: any[] = [];
        const seenIds = new Set<string>();
        await cacheStore.iterate<CacheEnvelope<any>, void>((val, k) => {
          if (k.startsWith(scope + '/api/name-lists/records?category_id=') && val?.data && Array.isArray(val.data)) {
            for (const item of val.data) {
              if (item?.id && !seenIds.has(item.id)) {
                seenIds.add(item.id);
                mergedCats.push(item);
              }
            }
          }
        });
        if (mergedCats.length > 0) return mergedCats as unknown as T;
      }
    }

    // 3. Fallback to localStorage mirrors for critical top-level data
    if (key === '/api/seil-periods') {
      const cleaned = scrubLegacySeilStorageKey(scopedStorage(scope), 'cached_seil_periods');
      if (cleaned) return cleaned as unknown as T;
    }
    if (key === '/api/financial-records?seil_id=' || key === '/api/financial-records') {
      try {
        const saved = scopedStorage(scope).getItem('cached_financial_records');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            return filterPublicFinancialRecords(parsed) as unknown as T;
          }
        }
      } catch {}
    }

    return null;
  } catch (error) {
    console.warn(`[OfflineStore] Failed to read cached key "${key}":`, error);
    return null;
  }
}

/**
 * Remove a specific key from cache
 */
export async function removeCache(key: string): Promise<void> {
  const scope = offlineScope();
  try {
    await cacheStore.removeItem(scope + key);
  } catch (error) {
    console.warn(`[OfflineStore] Failed to remove key "${key}":`, error);
  }
}

/**
 * Clear all cached data
 */
export async function clearAllCache(): Promise<void> {
  try {
    const scope = offlineScope();
    for (const key of await cacheStore.keys()) {
      if (key.startsWith(scope)) await cacheStore.removeItem(key);
    }
  } catch (error) {
    console.warn('[OfflineStore] Failed to clear cache:', error);
  }
}

/**
 * Removes authentication/authorization and privileged financial cache entries
 * from IndexedDB api_cache and localStorage, preserving unrelated public offline
 * data and pending non-payment sync_outbox records.
 */
export async function purgeAuthCaches(): Promise<string[]> {
  const removedKeys: string[] = [];
  try {
    const keysToDelete: string[] = [];
    const seilKeysToScrub: Array<{ key: string; data: any[]; timestamp: number }> = [];
    await cacheStore.iterate<any, void>((val, k) => {
      const apiIdx = k.indexOf('/api/');
      const path = apiIdx >= 0 ? k.slice(apiIdx) : k;
      if (isAuthApiPath(path) || isFinancialApiPath(path) || isPrivateSeilPeriodsPath(path)) {
        keysToDelete.push(k);
      } else if (
        isSeilPeriodsApiPath(path) &&
        val?.data &&
        Array.isArray(val.data) &&
        val.data.some((item: any) => Boolean(item && typeof item === 'object' && 'previous_balance' in item))
      ) {
        seilKeysToScrub.push({
          key: k,
          data: stripPrivateSeilPeriodFieldsList(val.data),
          timestamp: val.timestamp || Date.now(),
        });
      }
    });
    for (const k of keysToDelete) {
      await cacheStore.removeItem(k);
      removedKeys.push(k);
    }
    for (const entry of seilKeysToScrub) {
      await cacheStore.setItem(entry.key, {
        data: entry.data,
        timestamp: entry.timestamp,
      });
    }
  } catch (error) {
    console.warn('[OfflineStore] Failed to purge auth caches:', error);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    for (const k of clearPrivilegedFinancialStorageKeys(window.localStorage)) {
      removedKeys.push(k);
    }
    try {
      for (let i = 0; i < window.localStorage.length; i++) {
        const storageKey = window.localStorage.key(i);
        if (
          storageKey &&
          (storageKey === 'cached_seils' ||
            storageKey === 'cached_seil_periods' ||
            storageKey.endsWith(':cached_seils') ||
            storageKey.endsWith(':cached_seil_periods'))
        ) {
          const raw = window.localStorage.getItem(storageKey);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (
            Array.isArray(parsed) &&
            parsed.some((item) => Boolean(item && typeof item === 'object' && 'previous_balance' in item))
          ) {
            window.localStorage.setItem(storageKey, JSON.stringify(stripPrivateSeilPeriodFieldsList(parsed)));
          }
        }
      }
    } catch {}
  }
  return removedKeys;
}

/**
 * Proactively removes any stale cached donation/KHQR entries from IndexedDB api_cache
 * and localStorage without touching pending non-payment offline mutations in sync_outbox.
 */
export async function purgeStalePaymentCaches(): Promise<string[]> {
  const removedKeys: string[] = [];

  try {
    const keysToDelete: string[] = [];
    await cacheStore.iterate<any, void>((_val, k) => {
      if (isPaymentApiPath(k) || isPaymentStorageKey(k)) {
        keysToDelete.push(k);
      }
    });
    for (const k of keysToDelete) {
      await cacheStore.removeItem(k);
      removedKeys.push(k);
    }
  } catch (error) {
    console.warn('[OfflineStore] Failed to purge stale payment IndexedDB cache:', error);
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    for (const k of purgeStalePaymentStorageKeys(window.localStorage)) {
      removedKeys.push(k);
    }
  }

  return removedKeys;
}

/**
 * Check if the browser currently has network connectivity
 */
export function isBrowserOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

/**
 * Subscribe to online/offline state changes
 */
export function subscribeNetworkStatus(callback: (online: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleOnline = () => callback(true);
  const handleOffline = () => callback(false);

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };
}

/* =========================================================================
   STAGE 2: OFFLINE OUTBOX & MUTATION QUEUE
   ========================================================================= */

// Send invalidation only. Each tab reads its own partition.
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('wsd-outbox-change') : null;
channel?.addEventListener('message', () => window.dispatchEvent(new Event('wsd-outbox-changed')));

function notifyOutboxChanged(): void {
  channel?.postMessage(null);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('wsd-outbox-changed'));
  }
}

// Legacy entries stay in place. No fallback to project-only ownership.
export async function getOutboxItems(): Promise<OutboxItem[]> {
  if (!accountId()) return [];
  const owner = requireOwner();
  const items: OutboxItem[] = [];
  await outboxStore.iterate<OutboxItem,void>((item,key) => {
    if (item?.ownerScope === owner && key === item.id) items.push(item);
  });
  return offlineScope() === owner ? items.sort((a,b) => a.createdAt - b.createdAt) : [];
}

export async function getPendingOutboxCount() {
  return (await getOutboxItems()).length;
}

export async function persistItem(item: OutboxItem) {
  if (!item.ownerScope) throw new Error('គ្មានម្ចាស់កំណត់ត្រា');
  requireOwner(item.ownerScope);
  try {
    await outboxStore.setItem(item.id, item);
  } catch {
    throw new Error('មិនអាចរក្សាទុកបាន សូមពិនិត្យទំហំផ្ទុក');
  }
  requireOwner(item.ownerScope);
  notifyOutboxChanged();
}

export async function acknowledgeItem(item: OutboxItem) {
  const saved = await outboxStore.getItem<OutboxItem>(item.id);
  if (!saved || saved.ownerScope !== requireOwner() || saved.status !== 'completed') return;
  await outboxStore.removeItem(item.id);
  notifyOutboxChanged();
}

/**
 * Subscribe to outbox queue updates
 */
export function subscribeOutbox(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handler = () => callback();
  window.addEventListener('wsd-outbox-changed', handler);

  return () => {
    window.removeEventListener('wsd-outbox-changed', handler);
  };
}

/* =========================================================================
   OPTIMISTIC LOCAL CACHE UPDATER FOR OFFLINE MUTATIONS
   ========================================================================= */

/**
 * Queues a mutation into the Outbox and performs optimistic local cache updates
 * so the UI updates instantaneously even with zero network connectivity.
 */
export async function prepareMutation(item: OutboxItem, optimistic: boolean) {
  const {url, method, body, createdAt:timestamp} = item;
  if (!optimistic) {
    item.description = String(body?.description || body?.name || body?.title || 'កែសម្រួលទិន្នន័យ');
    item.category = url.startsWith('/api/financial-records') ? 'financial_record' :
      url.startsWith('/api/events') ? 'event' : url.startsWith('/api/seil-periods') ? 'seil_period' : 'namelist';
    await persistItem(item);
    return;
  }
  const changes: Array<[string,any]> = [];
  const stage = (key:string, data:any) => changes.push([key,data]);
  let description = 'កែសម្រួលទិន្នន័យ (Offline)';
  let category: OutboxCategory = 'other';
  let tempId: string | undefined;
  let synthesizedResponse: any = { success: true, _isOfflineQueued: true };

  // 1. Financial Records
  if (url.startsWith('/api/financial-records')) {
    category = 'financial_record';
    const seilId = body?.seil_id || '';
    const cacheKey = `/api/financial-records?seil_id=${seilId}`;

    if (method === 'POST') {
      tempId = `temp_fin_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;
      const donor = body?.donor_name || body?.description || 'បច្ច័យ';
      const amountStr = body?.amount ? `${Number(body.amount).toLocaleString()}៛` : '';
      description = `បញ្ចូលកំណត់ត្រា៖ ${donor} ${amountStr}`.trim();

      const newRecord = {
        ...body,
        id: tempId,
        created_at: body?.record_date || new Date().toISOString(),
        _isOffline: true
      };

      // Optimistically update seil specific cache
      if (seilId) {
        const cached = await getCache<any[]>(cacheKey);
        const list = Array.isArray(cached) ? [...cached] : [];
        list.push(newRecord);
        stage(cacheKey, list);
      }

      // Also update generic financial records list if cached
      const allCached = await getCache<any[]>('/api/financial-records?seil_id=');
      if (Array.isArray(allCached)) {
        stage('/api/financial-records?seil_id=', [newRecord, ...allCached]);
      }

      synthesizedResponse = newRecord;
    } else if (method === 'PUT') {
      const recordId = url.split('/').pop() || '';
      description = `កែប្រែកំណត់ត្រា៖ ${body?.description || body?.donor_name || recordId}`;

      // Update in cache if found
      if (seilId) {
        const cached = await getCache<any[]>(cacheKey);
        if (Array.isArray(cached)) {
          const updated = cached.map((item) =>
            item.id === recordId ? { ...item, ...body, _isOffline: true } : item
          );
          stage(cacheKey, updated);
        }
      }
      synthesizedResponse = { id: recordId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const recordId = url.split('/').pop() || '';
      description = 'លុបកំណត់ត្រាហិរញ្ញវត្ថុ';

      // Iterate over potential cached financial records lists and remove
      if (seilId) {
        const cached = await getCache<any[]>(cacheKey);
        if (Array.isArray(cached)) {
          stage(cacheKey, cached.filter((item) => item.id !== recordId));
        }
      }
      synthesizedResponse = { id: recordId, deleted: true, _isOffline: true };
    }
  }

  // 2. Seil Periods
  else if (url.startsWith('/api/seil-periods')) {
    category = 'seil_period';
    const cacheKey = '/api/seil-periods';

    if (method === 'POST') {
      tempId = `temp_seil_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;
      description = `បង្កើតកាលបរិច្ឆេទសីល៖ ${body?.name || ''}`;

      const newPeriod = {
        ...body,
        id: tempId,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      const cached = await getCache<any[]>(cacheKey);
      const list = Array.isArray(cached)
        ? [stripPrivateSeilPeriodFields(newPeriod), ...stripPrivateSeilPeriodFieldsList(cached)]
        : [stripPrivateSeilPeriodFields(newPeriod)];
      stage(cacheKey, list);

      synthesizedResponse = newPeriod;
    } else if (method === 'PUT') {
      const periodId = url.split('/').pop() || '';
      description = `កែប្រែកាលបរិច្ឆេទសីល៖ ${body?.name || periodId}`;

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        const updated = cached.map((p) =>
          p.id === periodId ? stripPrivateSeilPeriodFields({ ...p, ...body, _isOffline: true }) : stripPrivateSeilPeriodFields(p)
        );
        stage(cacheKey, updated);
      }
      synthesizedResponse = { id: periodId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const periodId = url.split('/').pop() || '';
      description = 'លុបបញ្ជីហិរញ្ញវត្ថុ';

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        stage(cacheKey, cached.filter((p) => p.id !== periodId));
      }
      stage(`/api/financial-records?seil_id=${periodId}`, []);
      synthesizedResponse = { id: periodId, deleted: true, _isOffline: true };
    }
  }

  // 3. Name Lists (Donors)
  else if (url.startsWith('/api/name-lists/records')) {
    category = 'namelist';
    const categoryId = body?.category_id || '';
    const cacheKey = `/api/name-lists/records?category_id=${categoryId}`;

    if (method === 'POST') {
      tempId = `temp_nl_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;
      const donor = body?.name || '';
      const amountStr = body?.amount ? `${Number(body.amount).toLocaleString()}៛` : '';
      description = `បញ្ចូលឈ្មោះសប្បុរសជន៖ ${donor} ${amountStr}`.trim();

      const newRecord = {
        ...body,
        id: tempId,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      if (categoryId) {
        const cached = await getCache<any[]>(cacheKey);
        const list = Array.isArray(cached) ? [...cached, newRecord] : [newRecord];
        stage(cacheKey, list);
      }
      synthesizedResponse = newRecord;
    } else if (method === 'PUT') {
      const recordId = url.split('/').pop() || '';
      description = `កែប្រែឈ្មោះសប្បុរសជន៖ ${body?.name || recordId}`;

      if (categoryId) {
        const cached = await getCache<any[]>(cacheKey);
        if (Array.isArray(cached)) {
          const updated = cached.map((item) =>
            item.id === recordId ? { ...item, ...body, _isOffline: true } : item
          );
          stage(cacheKey, updated);
        }
      }
      synthesizedResponse = { id: recordId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const recordId = url.split('/').pop() || '';
      description = 'លុបឈ្មោះសប្បុរសជន';

      if (categoryId) {
        const cached = await getCache<any[]>(cacheKey);
        if (Array.isArray(cached)) {
          stage(cacheKey, cached.filter((item) => item.id !== recordId));
        }
      }
      synthesizedResponse = { id: recordId, deleted: true, _isOffline: true };
    }
  }

  // 4. Buddhist Calendar / Monastery Events
  else if (url.startsWith('/api/events')) {
    category = 'event';
    const cacheKey = '/api/events';

    if (method === 'POST') {
      tempId = `temp_ev_${timestamp}_${Math.random().toString(36).substring(2, 7)}`;
      description = `បន្ថែមកម្មវិធីបុណ្យ៖ ${body?.title || ''}`;

      const newEvent = {
        ...body,
        id: tempId,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      const cached = await getCache<any[]>(cacheKey);
      const list = Array.isArray(cached) ? [...cached, newEvent] : [newEvent];
      stage(cacheKey, list);

      synthesizedResponse = newEvent;
    } else if (method === 'PUT') {
      const eventId = url.split('/').pop() || '';
      description = `កែប្រែកម្មវិធីបុណ្យ៖ ${body?.title || eventId}`;

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        const updated = cached.map((e) =>
          e.id === eventId ? { ...e, ...body, _isOffline: true } : e
        );
        stage(cacheKey, updated);
      }
      synthesizedResponse = { id: eventId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const eventId = url.split('/').pop() || '';
      description = 'លុបកម្មវិធីបុណ្យ';

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        stage(cacheKey, cached.filter((e) => e.id !== eventId));
      }
      synthesizedResponse = { id: eventId, deleted: true, _isOffline: true };
    }
  }

  if (url === '/api/name-lists/categories' && method === 'POST') {
    tempId = 'temp_category_' + item.id;
    description = 'បន្ថែមក្រុមបញ្ជីឈ្មោះ';
    category = 'namelist';
    const cached = await getCache<any[]>(url);
    synthesizedResponse = { ...body, id:tempId, _isOffline:true };
    stage(url, [...(cached || []), synthesizedResponse]);
  }
  Object.assign(item, {description, category, tempId});
  await persistItem(item);
  for (const [key,data] of changes) {
    requireOwner(item.ownerScope);
    await setCache(key,data);
  }
  return {...synthesizedResponse, _isOfflineQueued:true};
}

/**
 * Proactively fetches and caches all temple data from the server into IndexedDB
 * so the entire application is 100% available offline, including all individual
 * seil periods, donor lists, categories, and calendar events.
 */
let isPrewarming = false;
export async function prewarmOfflineDatabase(): Promise<void> {
  const scope = offlineScope();
  const mirror = scopedStorage(scope);
  const warm = async (key:string, value:any) => {
    if (offlineScope() === scope) await setCache(key,value);
  };
  if (isPrewarming || !isBrowserOnline()) return;

  // Avoid hammering network and IndexedDB on every page load (run at most once per 30 min)
  const PREWARM_COOLDOWN_MS = 30 * 60 * 1000;
  try {
    const lastRun = Number(mirror.getItem('wsd_last_prewarm_at') || '0');
    if (lastRun > 0 && Date.now() - lastRun < PREWARM_COOLDOWN_MS) {
      return;
    }
    mirror.setItem('wsd_last_prewarm_at', String(Date.now()));
  } catch {}

  isPrewarming = true;
  try {
    assertFrontendApiAllowed();
    const API_BASE_URL = getFrontendApiBaseUrl();
    // Use unauthenticated public headers for shared offline prewarm so private/admin data
    // is never fetched into shared offline IndexedDB or localStorage caches.
    const publicHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    // 1. Fetch & cache Seil periods (public metadata only; never persist previous_balance)
    scrubLegacySeilStorageKey(mirror, 'cached_seils');
    scrubLegacySeilStorageKey(mirror, 'cached_seil_periods');
    const seilsRes = await fetch(`${API_BASE_URL}/api/seil-periods`, { headers: publicHeaders });
    if (seilsRes.ok) {
      const rawSeils = await seilsRes.json();
      const seils = Array.isArray(rawSeils) ? stripPrivateSeilPeriodFieldsList(rawSeils) : rawSeils;
      await warm('/api/seil-periods', seils);
      try { mirror.setItem('cached_seil_periods', JSON.stringify(seils)); } catch {}

      // 2. Fetch public-only financial records for offline browsing
      const finRes = await fetch(`${API_BASE_URL}/api/financial-records?seil_id=`, {
        headers: publicHeaders,
      });
      if (finRes.ok) {
        const allRecords = await finRes.json();
        const canCache = shouldAllowOfflineCaching({
          path: '/api/financial-records',
          data: allRecords,
          accessScopeHeader: finRes.headers.get(ACCESS_SCOPE_HEADER),
          cacheControlHeader: finRes.headers.get('Cache-Control'),
        });
        if (canCache && Array.isArray(allRecords)) {
          const publicRecords = filterPublicFinancialRecords(allRecords);
          await warm('/api/financial-records?seil_id=', publicRecords);
          await warm('/api/financial-records', publicRecords);
          try {
            mirror.setItem('cached_financial_records', JSON.stringify(publicRecords));
          } catch {}

          if (Array.isArray(seils)) {
            for (const s of seils) {
              const periodRecords = publicRecords.filter((r: any) => r.seil_id === s.id);
              await warm(`/api/financial-records?seil_id=${s.id}`, periodRecords);
            }
          }
        }
      }
    }

    // 3. Fetch & cache Name List categories and their records
    const catRes = await fetch(`${API_BASE_URL}/api/name-lists/categories`, { headers: publicHeaders });
    if (catRes.ok) {
      const categories = await catRes.json();
      await warm('/api/name-lists/categories', categories);

      if (Array.isArray(categories)) {
        for (const cat of categories) {
          const catRecRes = await fetch(`${API_BASE_URL}/api/name-lists/records?category_id=${cat.id}`, { headers: publicHeaders });
          if (catRecRes.ok) {
            const catRecords = await catRecRes.json();
            await warm(`/api/name-lists/records?category_id=${cat.id}`, catRecords);
          }
        }
      }
    }

    // 4. Fetch 100k Donors
    const d100Res = await fetch(`${API_BASE_URL}/api/name-lists/donors-100k`, { headers: publicHeaders });
    if (d100Res.ok) {
      const d100 = await d100Res.json();
      await warm('/api/name-lists/donors-100k', d100);
    }

    // 5. Fetch Top Benefactors
    const benefactorsRes = await fetch(`${API_BASE_URL}/api/name-lists/top-benefactors`, { headers: publicHeaders });
    if (benefactorsRes.ok) {
      const benefactors = await benefactorsRes.json();
      await warm('/api/name-lists/top-benefactors', benefactors);
    }

    // 6. Fetch Buddhist Events (public-only, no admin phone numbers)
    const eventsRes = await fetch(`${API_BASE_URL}/api/events`, { headers: publicHeaders });
    if (eventsRes.ok) {
      const events = await eventsRes.json();
      await warm('/api/events', events);
    }
  } catch (err) {
    console.warn('[OfflineStore] Pre-warm notice:', err);
  } finally {
    isPrewarming = false;
  }
}
