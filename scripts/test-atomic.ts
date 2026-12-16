import { BLOCKED_PRODUCTION_PROJECT_REF, DEV_SUPABASE_PROJECT_REF } from '../shared/supabaseIsolation';
import assert from 'node:assert/strict';
import { atomic } from '../server/atomic';
import { makeBackup } from '../shared/backup';

let passed = 0;
const ticket = 'a'.repeat(64);
const user = { id: crypto.randomUUID(), role: 'admin', admin_session_verified: true };
const diagnostics = { ok: true, environment: 'dev', supabaseProjectRef: 'nsneeisugsqdymbadkeh' };
const sheet = {
  targetType: 'category',
  mode: 'create_new',
  sheetTitle: 'test',
  newFolderName: 'ថ្មី',
  rows: [{ name: 'ផ្កា', amount: 1500 }],
};
const batch = (fields = {}) => ({ batch: { sheets: [{ ...sheet, ...fields }] } });
const backup = await makeBackup({
  profiles: [],
  seil_periods: [],
  name_list_categories: [
    { id: crypto.randomUUID(), created_at: new Date().toISOString(), name: 'test', description: null },
  ],
  financial_records: [],
  name_list_records: [],
});
async function reject(body: unknown, status: number, options = {}) {
  let called = false;
  const reply = await atomic(body, {
    user,
    diagnostics,
    mode: 'enabled',
    client: () => {
      called = true;
      throw Error();
    },
    ...options,
  });
  assert.equal(reply.status, status);
  assert.equal(called, false);
  passed++;
}
await reject(batch(), 503, { mode: undefined });
await reject(batch(), 503, { diagnostics: { ...diagnostics, supabaseProjectRef: 'other' } });
await reject(batch(), 503, { diagnostics: { ...diagnostics, ok: false } });
await reject(batch(), 403, { user: { ...user, admin_session_verified: false } });
await reject(batch(), 403, { user: { ...user, role: 'user' } });
await reject({ ...batch(), confirm: ticket }, 400, { mode: 'preview' });
await reject({ ...batch(), confirm: 'yes' }, 400);
await reject({ ...batch(), backup }, 400);
await reject({ backup: { ...backup, sha256: ticket } }, 400);
await reject(batch({ mode: 'append_new' }), 400);
await reject(batch({ mode: 'replace_existing' }), 400);
await reject(batch({ targetId: crypto.randomUUID() }), 400);
await reject(batch({ currency: 'USD' }), 400);
await reject(batch({ targetType: 'seil' }), 400);
await reject(batch({ newFolderName: '=cmd' }), 400);
await reject(batch({ rows: [...sheet.rows, { ...sheet.rows[0], name: ' ផ្កា\u200b' }] }), 400);
const reply = await atomic(
  { backup },
  {
    user,
    diagnostics,
    mode: 'preview',
    client: () =>
      ({
        rpc: async (name: string, args: any) => {
          assert.equal(name, 'wsd05_atomic');
          assert.equal(args.p_actor, user.id);
          assert.equal('profiles' in args.p_plan.data, false);
          return {
            data: { action: 'restore', applied: false, insertedCount: 1, oldCount: 0, label: null, ticket },
          };
        },
      }) as any,
  },
);
assert.equal(reply.status, 200);
assert.equal(reply.body.canApply, false);
passed++;
const production = { ...diagnostics, environment: 'production', supabaseProjectRef: BLOCKED_PRODUCTION_PROJECT_REF };
await reject(batch(), 503, { diagnostics: production });
await reject(batch(), 503, { diagnostics: production, approvedProductionRef: DEV_SUPABASE_PROJECT_REF });
await reject({ ...batch(), confirm: ticket }, 400, {
  diagnostics: production, approvedProductionRef: BLOCKED_PRODUCTION_PROJECT_REF, mode: 'preview',
});
const productionPreview = await atomic(batch(), {
  user, diagnostics: production, approvedProductionRef: BLOCKED_PRODUCTION_PROJECT_REF, mode: 'preview',
  client: () => ({
    rpc: async () => ({ data: { action: 'create_new', applied: false, insertedCount: 1, oldCount: 0, label: 'test', ticket } }),
  }) as any,
});
assert.equal(productionPreview.status, 200);
assert.equal(productionPreview.body.canApply, false);
passed++;
console.log('Summary: ' + passed + ' passed');
