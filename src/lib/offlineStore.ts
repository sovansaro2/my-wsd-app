import localforage from 'localforage';
import {
  assertFrontendApiAllowed,
  getActiveProjectScope,
  getFrontendApiBaseUrl,
  isOutboxItemCompatibleWithScope,
  purgeStalePaymentStorageKeys,
} from './envIsolation';
import { isPaymentApiPath, isPaymentStorageKey } from '../../shared/paymentSafety';
import { isAuthApiPath } from '../../shared/authSecurity';
import {
  ACCESS_SCOPE_HEADER,
  clearPrivilegedFinancialStorageKeys,
  filterPublicFinancialRecords,
  isFinancialApiPath,
  payloadContainsPrivateFinancialData,
  shouldAllowOfflineCaching,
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
  projectScope?: string;
}

/**
 * Save data to IndexedDB cache
 */
export async function setCache<T = any>(key: string, data: T): Promise<void> {
  // Never persist payment/donation configs, authentication responses, or private financial records in offline caches
  if (
    isPaymentApiPath(key) ||
    isPaymentStorageKey(key) ||
    isAuthApiPath(key) ||
    payloadContainsPrivateFinancialData(key, data)
  ) {
    try {
      await cacheStore.removeItem(key);
    } catch {}
    return;
  }

  let dataToStore: any = data;
  if (key.startsWith('/api/events') && Array.isArray(data)) {
    dataToStore = data.map((ev: any) => {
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
    await cacheStore.setItem(key, envelope);
  } catch (error) {
    console.warn(`[OfflineStore] Failed to cache key "${key}":`, error);
  }
}

/**
 * Retrieve cached data from IndexedDB with intelligent cross-query fallback
 */
export async function getCache<T = any>(key: string): Promise<T | null> {
  // Never serve stale cached payment/donation configs or authentication/profile authorization responses
  if (isPaymentApiPath(key) || isPaymentStorageKey(key) || isAuthApiPath(key)) {
    try {
      await cacheStore.removeItem(key);
    } catch {}
    return null;
  }
  try {
    const envelope = await cacheStore.getItem<CacheEnvelope<T>>(key);
    if (envelope && envelope.data !== null && envelope.data !== undefined) {
      if (payloadContainsPrivateFinancialData(key, envelope.data)) {
        try {
          await cacheStore.removeItem(key);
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
          await cacheStore.getItem<CacheEnvelope<any[]>>('/api/financial-records?seil_id=') ||
          await cacheStore.getItem<CacheEnvelope<any[]>>('/api/financial-records');
        if (masterEnvelope?.data && Array.isArray(masterEnvelope.data)) {
          const filtered = masterEnvelope.data.filter((r: any) => r.seil_id === seilId);
          // Auto-cache this specific query for next time
          setCache(key, filtered).catch(() => {});
          return filtered as unknown as T;
        }
      } else {
        // Master list was requested, but only individual seils may be cached.
        // Reconstruct unified list from all cached financial records!
        const merged: any[] = [];
        const seenIds = new Set<string>();
        await cacheStore.iterate<CacheEnvelope<any>, void>((val, k) => {
          if (k.startsWith('/api/financial-records?seil_id=') && val?.data && Array.isArray(val.data)) {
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
          if (k.startsWith('/api/name-lists/records?category_id=') && val?.data && Array.isArray(val.data)) {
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
      try {
        const saved = localStorage.getItem('cached_seil_periods');
        if (saved) return JSON.parse(saved);
      } catch {}
    }
    if (key === '/api/financial-records?seil_id=' || key === '/api/financial-records') {
      try {
        const saved = localStorage.getItem('cached_financial_records');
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
  try {
    await cacheStore.removeItem(key);
  } catch (error) {
    console.warn(`[OfflineStore] Failed to remove key "${key}":`, error);
  }
}

/**
 * Clear all cached data
 */
export async function clearAllCache(): Promise<void> {
  try {
    await cacheStore.clear();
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
    await cacheStore.iterate<any, void>((_val, k) => {
      if (isAuthApiPath(k) || isFinancialApiPath(k)) {
        keysToDelete.push(k);
      }
    });
    for (const k of keysToDelete) {
      await cacheStore.removeItem(k);
      removedKeys.push(k);
    }
  } catch (error) {
    console.warn('[OfflineStore] Failed to purge auth caches:', error);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    for (const k of clearPrivilegedFinancialStorageKeys(window.localStorage)) {
      removedKeys.push(k);
    }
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

function notifyOutboxChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('wsd-outbox-changed'));
  }
}

/**
 * Add a new mutation item to the outbox queue
 */
export async function addOutboxItem(
  item: Omit<OutboxItem, 'id' | 'createdAt' | 'status' | 'retryCount'>
): Promise<OutboxItem> {
  const fullItem: OutboxItem = {
    ...item,
    id: `outbox_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    createdAt: Date.now(),
    status: 'pending',
    retryCount: 0,
    projectScope: item.projectScope || getActiveProjectScope(),
  };

  try {
    await outboxStore.setItem(fullItem.id, fullItem);
    notifyOutboxChanged();
  } catch (err) {
    console.error('[OfflineStore] Failed to store outbox item:', err);
  }

  return fullItem;
}

/**
 * Get all outbox items ordered by creation time
 */
export async function getOutboxItems(): Promise<OutboxItem[]> {
  try {
    const items: OutboxItem[] = [];
    await outboxStore.iterate<OutboxItem, void>((value) => {
      if (value) items.push(value);
    });
    return items.sort((a, b) => a.createdAt - b.createdAt);
  } catch (err) {
    console.error('[OfflineStore] Failed to read outbox items:', err);
    return [];
  }
}

/**
 * Get pending outbox items that need to be synchronized
 */
export async function getPendingOutboxItems(): Promise<OutboxItem[]> {
  const all = await getOutboxItems();
  return all.filter((item) => item.status === 'pending' || item.status === 'failed');
}

/**
 * Get pending outbox items scoped strictly to the active environment/project.
 * Items queued for another project remain safely preserved in IndexedDB and are never synced cross-project.
 */
export async function getPendingOutboxItemsForActiveScope(): Promise<OutboxItem[]> {
  const activeScope = getActiveProjectScope();
  const pending = await getPendingOutboxItems();
  return pending.filter((item) => isOutboxItemCompatibleWithScope(item.projectScope, activeScope));
}

/**
 * Count how many outbox items are currently pending sync
 */
export async function getPendingOutboxCount(): Promise<number> {
  const pending = await getPendingOutboxItems();
  return pending.length;
}

/**
 * Update a specific outbox item (status, retryCount, lastError, etc.)
 */
export async function updateOutboxItem(id: string, updates: Partial<OutboxItem>): Promise<void> {
  try {
    const item = await outboxStore.getItem<OutboxItem>(id);
    if (!item) return;
    const merged: OutboxItem = { ...item, ...updates };
    await outboxStore.setItem(id, merged);
    notifyOutboxChanged();
  } catch (err) {
    console.error(`[OfflineStore] Failed to update outbox item "${id}":`, err);
  }
}

/**
 * Remove an item from the outbox
 */
export async function removeOutboxItem(id: string): Promise<void> {
  try {
    await outboxStore.removeItem(id);
    notifyOutboxChanged();
  } catch (err) {
    console.error(`[OfflineStore] Failed to remove outbox item "${id}":`, err);
  }
}

/**
 * Clear all completed items from outbox
 */
export async function clearCompletedOutboxItems(): Promise<void> {
  try {
    const items = await getOutboxItems();
    for (const item of items) {
      if (item.status === 'completed') {
        await outboxStore.removeItem(item.id);
      }
    }
    notifyOutboxChanged();
  } catch (err) {
    console.error('[OfflineStore] Failed to clear completed outbox items:', err);
  }
}

/**
 * Clear all outbox items (for reset/admin purposes)
 */
export async function clearAllOutbox(): Promise<void> {
  try {
    await outboxStore.clear();
    notifyOutboxChanged();
  } catch (err) {
    console.error('[OfflineStore] Failed to clear outbox:', err);
  }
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
export async function queueOfflineMutation(
  url: string,
  method: OutboxMethod,
  body?: any
): Promise<any> {
  const timestamp = Date.now();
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
        id: tempId,
        ...body,
        created_at: body?.record_date || new Date().toISOString(),
        _isOffline: true
      };

      // Optimistically update seil specific cache
      if (seilId) {
        const cached = await getCache<any[]>(cacheKey);
        const list = Array.isArray(cached) ? [...cached] : [];
        list.push(newRecord);
        await setCache(cacheKey, list);
      }

      // Also update generic financial records list if cached
      const allCached = await getCache<any[]>('/api/financial-records?seil_id=');
      if (Array.isArray(allCached)) {
        await setCache('/api/financial-records?seil_id=', [newRecord, ...allCached]);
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
          await setCache(cacheKey, updated);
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
          await setCache(cacheKey, cached.filter((item) => item.id !== recordId));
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
        id: tempId,
        ...body,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      const cached = await getCache<any[]>(cacheKey);
      const list = Array.isArray(cached) ? [newPeriod, ...cached] : [newPeriod];
      await setCache(cacheKey, list);

      synthesizedResponse = newPeriod;
    } else if (method === 'PUT') {
      const periodId = url.split('/').pop() || '';
      description = `កែប្រែកាលបរិច្ឆេទសីល៖ ${body?.name || periodId}`;

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        const updated = cached.map((p) =>
          p.id === periodId ? { ...p, ...body, _isOffline: true } : p
        );
        await setCache(cacheKey, updated);
      }
      synthesizedResponse = { id: periodId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const periodId = url.split('/').pop() || '';
      description = 'លុបបញ្ជីហិរញ្ញវត្ថុ';

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        await setCache(cacheKey, cached.filter((p) => p.id !== periodId));
      }
      await setCache(`/api/financial-records?seil_id=${periodId}`, []);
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
        id: tempId,
        ...body,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      if (categoryId) {
        const cached = await getCache<any[]>(cacheKey);
        const list = Array.isArray(cached) ? [...cached, newRecord] : [newRecord];
        await setCache(cacheKey, list);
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
          await setCache(cacheKey, updated);
        }
      }
      synthesizedResponse = { id: recordId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const recordId = url.split('/').pop() || '';
      description = 'លុបឈ្មោះសប្បុរសជន';

      if (categoryId) {
        const cached = await getCache<any[]>(cacheKey);
        if (Array.isArray(cached)) {
          await setCache(cacheKey, cached.filter((item) => item.id !== recordId));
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
        id: tempId,
        ...body,
        created_at: new Date().toISOString(),
        _isOffline: true
      };

      const cached = await getCache<any[]>(cacheKey);
      const list = Array.isArray(cached) ? [...cached, newEvent] : [newEvent];
      await setCache(cacheKey, list);

      synthesizedResponse = newEvent;
    } else if (method === 'PUT') {
      const eventId = url.split('/').pop() || '';
      description = `កែប្រែកម្មវិធីបុណ្យ៖ ${body?.title || eventId}`;

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        const updated = cached.map((e) =>
          e.id === eventId ? { ...e, ...body, _isOffline: true } : e
        );
        await setCache(cacheKey, updated);
      }
      synthesizedResponse = { id: eventId, ...body, _isOffline: true };
    } else if (method === 'DELETE') {
      const eventId = url.split('/').pop() || '';
      description = 'លុបកម្មវិធីបុណ្យ';

      const cached = await getCache<any[]>(cacheKey);
      if (Array.isArray(cached)) {
        await setCache(cacheKey, cached.filter((e) => e.id !== eventId));
      }
      synthesizedResponse = { id: eventId, deleted: true, _isOffline: true };
    }
  }

  // Add the item to outbox store
  await addOutboxItem({
    url,
    method,
    body,
    description,
    category,
    tempId
  });

  return synthesizedResponse;
}

/**
 * Proactively fetches and caches all temple data from the server into IndexedDB
 * so the entire application is 100% available offline, including all individual
 * seil periods, donor lists, categories, and calendar events.
 */
let isPrewarming = false;
export async function prewarmOfflineDatabase(): Promise<void> {
  if (isPrewarming || !isBrowserOnline()) return;

  // Avoid hammering network and IndexedDB on every page load (run at most once per 30 min)
  const PREWARM_COOLDOWN_MS = 30 * 60 * 1000;
  try {
    const lastRun = Number(localStorage.getItem('wsd_last_prewarm_at') || '0');
    if (lastRun > 0 && Date.now() - lastRun < PREWARM_COOLDOWN_MS) {
      return;
    }
    localStorage.setItem('wsd_last_prewarm_at', String(Date.now()));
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

    // 1. Fetch & cache Seil periods
    const seilsRes = await fetch(`${API_BASE_URL}/api/seil-periods`, { headers: publicHeaders });
    if (seilsRes.ok) {
      const seils = await seilsRes.json();
      await setCache('/api/seil-periods', seils);
      try { localStorage.setItem('cached_seil_periods', JSON.stringify(seils)); } catch {}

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
          await setCache('/api/financial-records?seil_id=', publicRecords);
          await setCache('/api/financial-records', publicRecords);
          try {
            localStorage.setItem('cached_financial_records', JSON.stringify(publicRecords));
          } catch {}

          if (Array.isArray(seils)) {
            for (const s of seils) {
              const periodRecords = publicRecords.filter((r: any) => r.seil_id === s.id);
              await setCache(`/api/financial-records?seil_id=${s.id}`, periodRecords);
            }
          }
        }
      }
    }

    // 3. Fetch & cache Name List categories and their records
    const catRes = await fetch(`${API_BASE_URL}/api/name-lists/categories`, { headers: publicHeaders });
    if (catRes.ok) {
      const categories = await catRes.json();
      await setCache('/api/name-lists/categories', categories);

      if (Array.isArray(categories)) {
        for (const cat of categories) {
          const catRecRes = await fetch(`${API_BASE_URL}/api/name-lists/records?category_id=${cat.id}`, { headers: publicHeaders });
          if (catRecRes.ok) {
            const catRecords = await catRecRes.json();
            await setCache(`/api/name-lists/records?category_id=${cat.id}`, catRecords);
          }
        }
      }
    }

    // 4. Fetch 100k Donors
    const d100Res = await fetch(`${API_BASE_URL}/api/name-lists/donors-100k`, { headers: publicHeaders });
    if (d100Res.ok) {
      const d100 = await d100Res.json();
      await setCache('/api/name-lists/donors-100k', d100);
    }

    // 5. Fetch Top Benefactors
    const benefactorsRes = await fetch(`${API_BASE_URL}/api/name-lists/top-benefactors`, { headers: publicHeaders });
    if (benefactorsRes.ok) {
      const benefactors = await benefactorsRes.json();
      await setCache('/api/name-lists/top-benefactors', benefactors);
    }

    // 6. Fetch Buddhist Events (public-only, no admin phone numbers)
    const eventsRes = await fetch(`${API_BASE_URL}/api/events`, { headers: publicHeaders });
    if (eventsRes.ok) {
      const events = await eventsRes.json();
      await setCache('/api/events', events);
    }
  } catch (err) {
    console.warn('[OfflineStore] Pre-warm notice:', err);
  } finally {
    isPrewarming = false;
  }
}
