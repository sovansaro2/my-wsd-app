import { validWrite } from '../../shared/ledger';
import localforage from 'localforage';
import { offlineScope, requireOwner } from './offlineScope';
import {
  acknowledgeItem,
  getCache,
  getOutboxItems,
  isBrowserOnline,
  persistItem,
  prepareMutation,
  setCache,
  type OutboxItem,
  type OutboxMethod,
} from './offlineStore';

const mappings = localforage.createInstance({ name: 'wsd_offline_db', storeName: 'confirmed_ids' });
type Send = (url: string, options: RequestInit) => Promise<any>;
const reviewMessage = 'រក្សាទុករួច សូមផ្ទៀងផ្ទាត់ជាមួយទិន្នន័យលើម៉ាស៊ីនមេ';
const waiting = 'រក្សាទុករួច រង់ចាំផ្ញើម្ដងទៀត';
const financial = '/api/financial-records';
const inFlight = new Map<string, Promise<any>>();

export async function exclusive<T>(owner: string, task: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error('កម្មវិធីរុករកនេះមិនគាំទ្រការផ្ញើដោយសុវត្ថិភាព');
  return navigator.locks.request('outbox:' + owner, async () => {
    requireOwner(owner);
    return task();
  });
}

function fingerprint(url: string, method: string, body: any) {
  return JSON.stringify([
    url,
    method,
    body &&
      Object.keys(body)
        .sort()
        .map((key) => [key, body[key]]),
  ]);
}

// Reject a concurrent double click in a different tab even when the first
// response arrives before the second tab acquires the outbox lock.
async function singleSubmission(key: string, task: () => Promise<any>) {
  if (!navigator.locks) throw new Error('មិនអាចផ្ញើដោយសុវត្ថិភាពលើឧបករណ៍នេះ');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const name = 'submit:' + Array.from(new Uint8Array(hash)).join('-');
  return navigator.locks.request(name, { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error('កំពុងផ្ញើកំណត់ត្រានេះរួចហើយ');
    return task();
  });
}

export function submitMutation(url: string, method: OutboxMethod, body: any, send: Send) {
  if (!url.startsWith('/api/events') && !validWrite(body)) {
    throw new Error('សូមពិនិត្យកាលបរិច្ឆេទ និងបញ្ចូលចំនួនរៀលគត់');
  }
  const owner = requireOwner();
  const signature = fingerprint(url, method, body);
  const key = owner + signature;
  const active = inFlight.get(key);
  if (active) return active;
  const operation = singleSubmission(key, () =>
    exclusive(owner, async () => {
      const pending = await getOutboxItems();
      requireOwner(owner);
      if (pending.some((item) => fingerprint(item.url, item.method, item.body) === signature)) {
        throw new Error('កំណត់ត្រានេះមានក្នុងជួររួចហើយ សូមពិនិត្យការផ្ញើ');
      }
      const item: OutboxItem = {
        id: crypto.randomUUID(),
        ownerScope: owner,
        url,
        method,
        body,
        createdAt: Math.max(Date.now(), (pending.at(-1)?.createdAt || 0) + 1),
        retryCount: 0,
        status: 'pending',
        category: 'other',
        description: '',
      };
      const queued = !isBrowserOnline() || dependsOn(item, pending);
      const local = await prepareMutation(item, queued);
      requireOwner(owner);
      if (queued) return local;
      return deliver(item, send);
    }),
  ).finally(() => inFlight.delete(key));
  inFlight.set(key, operation);
  return operation;
}

function references(item: OutboxItem) {
  return [item.url.split('/').pop(), item.body?.category_id, item.body?.seil_id];
}

export function dependsOn(item: OutboxItem, earlier: OutboxItem[]) {
  return earlier.some(
    (prev) =>
      (prev.tempId && references(item).includes(prev.tempId)) ||
      (prev.url === item.url && item.method !== 'POST') ||
      (prev.method === 'DELETE' && references(item).includes(prev.url.split('/').pop())),
  );
}

async function finish(item: OutboxItem) {
  const owner = requireOwner(item.ownerScope);
  if (item.tempId && item.confirmedId) {
    await mappings.setItem(owner + item.tempId, item.confirmedId);
    // Replace local IDs without persisting a privileged server response.
    const keys = [item.url];
    if (item.category === 'financial_record')
      keys.push(financial + '?seil_id=', financial + '?seil_id=' + item.body?.seil_id);
    if (item.body?.category_id) keys.push(item.url + '?category_id=' + item.body.category_id);
    for (const key of keys) {
      requireOwner(owner);
      const list = await getCache<any[]>(key);
      if (!Array.isArray(list) || !list.some((row) => row.id === item.tempId)) continue;
      requireOwner(owner);
      const exists = list.some((row) => row.id === item.confirmedId);
      await setCache(
        key,
        list.flatMap((row) =>
          row.id !== item.tempId
            ? [row]
            : exists
              ? []
              : [{ ...row, id: item.confirmedId, _isOffline: false }],
        ),
      );
    }
  }
  await acknowledgeItem(item);
}

export async function deliver(item: OutboxItem, send: Send) {
  const owner = requireOwner(item.ownerScope);
  if (item.status === 'completed') return finish(item);
  const create = item.method === 'POST';
  const keyed = create && item.url === financial;
  let ambiguous = item.status === 'syncing' && create && !keyed;
  let result;
  try {
    if (ambiguous) throw new Error(reviewMessage);
    const body = item.body ? { ...item.body } : undefined;
    if (body) {
      delete body._isOffline;
      delete body._isOfflineQueued;
      delete body.id;
      if (keyed) body.client_mutation_id = item.id;
    }
    let url = item.url;
    for (const id of references(item)) {
      if (typeof id !== 'string' || !id.startsWith('temp_')) continue;
      const real = await mappings.getItem<string>(owner + id);
      if (!real) {
        ambiguous = true;
        throw new Error(reviewMessage);
      }
      if (url.endsWith('/' + id)) url = url.slice(0, -id.length) + real;
      for (const field of ['category_id', 'seil_id']) if (body?.[field] === id) body[field] = real;
    }
    requireOwner(owner);
    await persistItem({ ...item, status: 'syncing', lastError: undefined });
    requireOwner(owner);
    result = await send(url, { method: item.method, body: JSON.stringify(body) });
    requireOwner(owner);
    const valid =
      item.method === 'DELETE'
        ? result?.success === true
        : typeof result?.id === 'string' &&
          /^[a-zA-Z0-9_-]+$/.test(result.id) &&
          (create ? !keyed || result.id === item.id : url.endsWith('/' + result.id));
    if (!valid || result.success === false || result.error || result._isOfflineQueued) {
      ambiguous = true;
      throw new Error(reviewMessage);
    }
  } catch (err: any) {
    if (owner !== offlineScope()) throw new Error('បានប្ដូរគណនី');
    const retryCount = item.retryCount + 1;
    const transient = !err.status || err.status === 429 || err.status >= 500;
    const review = ambiguous || !transient || (create && !keyed && err.status !== 429);
    const lastError = review ? reviewMessage : retryCount >= 3 ? 'សូមសាកផ្ញើម្ដងទៀត' : waiting;
    await persistItem({
      ...item,
      retryCount,
      review,
      lastError,
      status: review || retryCount >= 3 ? 'failed' : 'pending',
      nextAttempt:
        Date.now() + Math.max(2000 * 2 ** Math.min(retryCount, 8), (err.retryAfterSeconds || 0) * 1000),
    });
    throw new Error(lastError);
  }
  // Checkpoint the receipt before local maintenance. Recovery never resends a receipt.
  const receipt: OutboxItem = { ...item, status: 'completed', confirmedId: result.id };
  await persistItem(receipt);
  await finish(receipt);
  requireOwner(owner);
  return result;
}
