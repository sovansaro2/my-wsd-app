import { preValidateSupabaseAccessToken } from '../../shared/authSecurity';
import { FRONTEND_API_ISOLATION as env, getActiveProjectScope } from './envIsolation';

// A storage partition, never an authorization decision. Server auth remains mandatory.
export function accountId(): string | null {
  const project = getActiveProjectScope();
  const ref = env.supabaseProjectRef || env.expectedProjectRef;
  if (!env.ok || !ref || (project !== env.projectScope && project !== env.environment + ':' + ref))
    return null;
  const checked = preValidateSupabaseAccessToken(localStorage.getItem('access_token') || '', ref);
  return checked.ok &&
    typeof checked.claims.sub === 'string' &&
    checked.claims.sub &&
    typeof checked.claims.exp === 'number'
    ? checked.claims.sub
    : null;
}

export function offlineScope() {
  const id = accountId();
  const project = getActiveProjectScope();
  // Normalize the initial origin placeholder before /health resolves.
  const ref = env.supabaseProjectRef || env.expectedProjectRef;
  const namespace = ref && project === env.projectScope ? env.environment + ':' + ref : project;
  return (
    'wsd4:' + encodeURIComponent(namespace) + ':' + (id ? 'u:' + encodeURIComponent(id) : 'public') + ':'
  );
}

export function requireOwner(scope = offlineScope()) {
  if (!accountId() || offlineScope() !== scope) throw new Error('សូមចូលគណនីដើមម្ដងទៀត');
  return scope;
}

export function cachedProfile() {
  try {
    const raw = localStorage.getItem('cached_user_profile');
    const id = accountId();
    return id && raw && JSON.parse(raw)?.id === id ? raw : null;
  } catch {
    return null;
  }
}

// Bind at render time so late callbacks cannot write into a different account.
export function scopedStorage(scope = offlineScope()) {
  return {
    getItem: (key: string) => (scope === offlineScope() ? localStorage.getItem(scope + key) : null),
    setItem: (key: string, value: string) => {
      if (scope === offlineScope()) localStorage.setItem(scope + key, value);
    },
    removeItem: (key: string) => localStorage.removeItem(scope + key),
  };
}

export function scopedFiles<T extends { id: string }>(store: LocalForage) {
  return {
    async save(file: T, scope = requireOwner()) {
      await store.setItem(requireOwner(scope) + file.id, file);
      requireOwner(scope);
    },
    async list() {
      if (!accountId()) return [];
      const scope = requireOwner();
      const files: T[] = [];
      await store.iterate<T, void>((file, key) => {
        if (key === scope + file.id) files.push(file);
      });
      return scope === offlineScope() ? files : [];
    },
    async remove(id: string) {
      await store.removeItem(requireOwner() + id);
    },
  };
}
