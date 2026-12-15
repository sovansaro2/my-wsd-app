import { sha256 } from '../../shared/backup';
import { assertFrontendApiAllowed, getFrontendApiBaseUrl } from './envIsolation';
import { requireOwner } from './offlineScope';

export async function verifiedWorkbook() {
  assertFrontendApiAllowed();
  const owner = requireOwner();
  const token = localStorage.getItem('access_token');
  const response = await fetch(getFrontendApiBaseUrl() + '/api/backup/excel', {
    headers: { Authorization: 'Bearer ' + token },
    cache: 'no-store',
    redirect: 'error',
  });
  if (response.status !== 200) throw Error('មិនអាចទាញយករបាយការណ៍បាន');
  const blob = await response.blob();
  if (!blob.size || (await sha256(await blob.arrayBuffer())) !== response.headers.get('X-WSD-SHA256'))
    throw Error('ឯកសារ Excel មិនពេញលេញ');
  requireOwner(owner);
  return blob;
}
