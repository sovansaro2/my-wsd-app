import { phase05Allowed } from '../../shared/phase05Release';
import { receipt } from '../../shared/atomic';
import { api } from './apiClient';
import { FRONTEND_API_ISOLATION as env } from './envIsolation';
import { requireOwner } from './offlineScope';
export const atomicEnabled =
  import.meta.env.VITE_WSD_ATOMIC === '1' &&
  phase05Allowed(
    { ...env, supabaseProjectRef: env.supabaseProjectRef || env.expectedProjectRef },
    import.meta.env.VITE_WSD_PHASE05_RELEASE_REF,
  );

export async function reviewAtomic(payload: object, owner: string, action: string) {
  if (!atomicEnabled) throw Error('មុខងារនេះមិនទាន់បើកទេ');
  const preview = await api.atomic(payload, requireOwner(owner));
  requireOwner(owner);
  const p = receipt.parse(preview?.result);
  if (p.applied || p.action !== action) throw Error('មិនអាចផ្ទៀងផ្ទាត់បាន');
  const scope =
    action === 'restore'
      ? 'ជំនួសតារាងអាជីវកម្ម ៤ ដោយរក្សាគណនីដដែល'
      : (action === 'create_new' ? 'បង្កើតបញ្ជីថ្មី · ' : 'ជំនួសបញ្ជី · ') + p.label;
  const detail = scope + '\nកំណត់ត្រាដែលនឹងជំនួស ' + p.oldCount + ' · កំណត់ត្រាថ្មី ' + p.insertedCount;
  if (preview.canApply !== true) {
    window.alert(detail + '\nពិនិត្យតែប៉ុណ្ណោះ');
    return null;
  }
  if (!window.confirm(detail + (env.environment === 'dev' ? '\nបញ្ជាក់ការសរសេរចូល DEV?' : '\nបញ្ជាក់ការសរសេរចូល Production?'))) return null;
  const reply = await api.atomic({ ...payload, confirm: p.ticket }, requireOwner(owner));
  requireOwner(owner);
  const r = receipt.parse(reply?.result);
  if (
    !r.applied ||
    r.ticket !== p.ticket ||
    r.action !== action ||
    r.insertedCount !== p.insertedCount ||
    r.oldCount !== p.oldCount ||
    (action !== 'restore' && !r.folderId)
  )
    throw Error('សូមពិនិត្យទិន្នន័យម្ដងទៀត');
  return r;
}
