import { FRONTEND_API_ISOLATION } from '../lib/envIsolation';
import { atomicEnabled, reviewAtomic } from '../lib/atomic';
import { useRef, useState } from 'react';
import { inspectBackup, tables } from '../../shared/backup';
import { requireOwner } from '../lib/offlineScope';

const labels = ['បញ្ជីសីល', 'កំណត់ត្រាហិរញ្ញវត្ថុ', 'ក្រុមបញ្ជីឈ្មោះ', 'កំណត់ត្រាឈ្មោះ', 'ប្រវត្តិរូប'];
export default function RestorePreview() {
  const [busy, setBusy] = useState(false);
  const fileData = useRef<{ backup: unknown; owner: string } | null>(null);
  const version = useRef(0);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof inspectBackup>> | null>(null);
  const [message, setMessage] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  return (
    <section className="p-4 rounded-xl border border-[#EAE6DC] dark:border-teal-900/40 text-sm font-battambang space-y-2">
      <h4 className="font-title">ពិនិត្យមុនស្ដារទិន្នន័យ JSON</h4>
      {atomicEnabled ? (
        <p>ស្ដារតែតារាងអាជីវកម្ម ៤។ គណនី និងសិទ្ធិនៅដដែល។</p>
      ) : (
        <p>
          ពិនិត្យលើឧបករណ៍នេះប៉ុណ្ណោះ។ ការស្ដារត្រូវបានបិទរហូតដល់អាចស្ដារគ្រប់តារាងក្នុងប្រតិបត្តិការតែមួយ។
        </p>
      )}
      <input
        type="file"
        disabled={busy}
        accept=".json,application/json"
        aria-label="ពិនិត្យ JSON"
        className="max-w-full"
        onChange={async (e) => {
          const seq = ++version.current;
          const file = e.currentTarget.files?.[0];
          fileData.current = null;
          setPreview(null);
          setConfirmed(false);
          setMessage('');
          if (!file) return;
          try {
            const owner = requireOwner();
            const backup = JSON.parse(await file.text());
            const result = await inspectBackup(backup);
            requireOwner(owner);
            if (seq === version.current) {
              if (atomicEnabled) fileData.current = { owner, backup };
              setPreview(result);
            }
          } catch {
            if (seq === version.current) setMessage('ឯកសារខូច មិនពេញលេញ ឬកំណែមិនត្រូវគ្នា');
          }
        }}
      />
      <p role="status">{message}</p>
      {preview && (
        <div className="space-y-2">
          <p>កំណែ 2 · {preview.exported_at} · KHR</p>
          <ul>
            {tables.map((key, i) => (
              <li key={key}>
                {labels[i]} · {preview.counts[key]}
              </li>
            ))}
          </ul>
          <p>SHA-256 · {preview.checksum.slice(0, 16)}…</p>
          <label>
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{' '}
            ខ្ញុំបានពិនិត្យចំនួនកំណត់ត្រា
          </label>
          {confirmed && atomicEnabled && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!fileData.current || busy) return;
                setBusy(true);
                setMessage('');
                try {
                  const { backup, owner } = fileData.current;
                  if (await reviewAtomic({ backup }, owner, 'restore')) {
                    fileData.current = null;
                    setPreview(null);
                    setMessage('បានស្ដារទិន្នន័យអាជីវកម្ម');
                    window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
                  }
                } catch {
                  setMessage('មិនអាចផ្ទៀងផ្ទាត់បាន។ សូមពិនិត្យទិន្នន័យមុនសាកម្ដងទៀត');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {FRONTEND_API_ISOLATION.environment === 'dev' ? 'ពិនិត្យជាមួយម៉ាស៊ីនមេ DEV' : 'ពិនិត្យជាមួយម៉ាស៊ីនមេ Production'}
            </button>
          )}
          {confirmed && !atomicEnabled && (
            <p role="status">បានបញ្ជាក់ការពិនិត្យ។ គ្មានការសរសេរចូលប្រព័ន្ធទេ។</p>
          )}
        </div>
      )}
    </section>
  );
}
