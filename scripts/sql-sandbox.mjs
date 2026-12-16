// Run with an isolated PGlite installation. No DB URL or network client.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.WSD_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const read = (name) => readFileSync('db_seeds/' + name, 'utf8');
const seed = read('00_master_schema_and_rls.sql');
const admin = 'a0000000-0000-4000-8000-000000000001';
await db.exec(
  "create role anon; create role authenticated; create role service_role; create table profiles(id uuid primary key,role text);insert into profiles values('" +
    admin +
    "','admin');" +
    seed.slice(seed.indexOf('CREATE TABLE IF NOT EXISTS public.seil_periods'), seed.indexOf('-- 8. Trigger')),
);
await db.exec(
  'create schema storage; create table storage.buckets(id text, public boolean,file_size_limit bigint,allowed_mime_types text[])',
);
await db.exec(read('dev_repairs/phase05a/00_preflight.sql'));
const ddl = read('dev_repairs/phase05a/01_prepare.sql');
await assert.rejects(db.exec(ddl), /DEV approval/);
await db.exec("rollback; set wsd.approved_dev_ref='nsneeisugsqdymbadkeh';");
await db.exec(ddl);
import { atomic } from '../server/atomic.ts';
import { CloudGallery } from '../server/cloudGallery.ts';
import { makeBackup } from '../shared/backup.ts';
let count = 1;
function check(value, label) {
  assert.ok(value, label);
  console.log(++count, label);
}
const query = async (sql, args = []) => (await db.query(sql, args)).rows;
const scalar = async (sql, args = []) => Object.values((await query(sql, args))[0])[0];
await db.exec('set role authenticated');
await assert.rejects(query('select public.wsd05_gallery()'), /permission denied/);
await assert.rejects(query('select public.wsd05_atomic(null,null,null)'), /permission denied/);
await assert.rejects(query('select * from public.wsd05_receipts'), /permission denied/);
check(true, 'Client roles denied');
await db.exec('reset role');
const objects = new Map();
let interrupt = true;
const verify = await db.exec(read('dev_repairs/phase05a/02_verify.sql'));
check(
  verify[2].rows.length === 2 &&
    verify[2].rows.every((r) => !r.anonymous_access && !r.member_access && r.server_access) &&
    verify[3].rows.length === 6 &&
    verify[3].rows.every((r) => r.relrowsecurity && !r.direct_access),
  'Verification grants and RLS',
);
const verificationBody = read('dev_repairs/phase05a/02_verify.sql')
  .match(/do \$verify\$[\s\S]+?\$verify\$;/)[0];
await db.exec("begin; insert into public.wsd05_receipts(ticket,actor,fingerprint,result,prior) values ('fixture','a0000000-0000-4000-8000-000000000001','fixture','{}','{}')");
await assert.rejects(db.exec(verificationBody), /receipts table is not empty/);
await db.exec('rollback; begin; grant select on public.wsd05_catalog to authenticated');
await assert.rejects(db.exec(verificationBody), /unexpected table grants/);
await db.exec('rollback');
check(true, 'Fresh verifier rejects non-empty receipts and unexpected table grants');
const client = {
  storage: {
    getBucket: async () => ({
      data: { public: false, file_size_limit: 10485760, allowed_mime_types: ['image/webp'] },
    }),
    from(bucket) {
      assert.equal(bucket, 'wsd-gallery-dev');
      return {
        upload: async (path, bytes, opts) => {
          assert.equal(opts.upsert, false);
          if (objects.has(path) || (interrupt && path.endsWith('thumb.webp')))
            return { error: Error('interrupted') };
          objects.set(path, new Blob([bytes]));
          return {};
        },
        download: async (path) => ({ data: objects.get(path) }),
      };
    },
  },
  rpc: async (name, p) => {
    const gallery = name === 'wsd05_gallery';
    const args = gallery
      ? [p.p_actor ?? null, p.p_version ?? null, p.p_next ?? null, p.p_media ?? null]
      : [p.p_actor, p.p_plan, p.p_confirm];
    return {
      data: await scalar(
        gallery ? 'select public.wsd05_gallery($1,$2,$3,$4)' : 'select public.wsd05_atomic($1,$2,$3)',
        args,
      ),
    };
  },
};
const context = {
  mode: 'enabled',
  diagnostics: { ok: true, environment: 'dev', supabaseProjectRef: 'nsneeisugsqdymbadkeh' },
  user: { id: admin, role: 'admin', admin_session_verified: true },
  client: () => client,
};
const call = async (body, status = 200, ctx = context) => {
  const r = await atomic(body, ctx);
  assert.equal(r.status, status, JSON.stringify(r.body));
  return r.body.result;
};
const apply = async (body, preview, status) => call({ ...body, confirm: preview.ticket }, status);
const sheet = {
  mode: 'create_new',
  targetType: 'category',
  newFolderName: 'សុខ',
  sheetTitle: 'Synthetic',
  rows: [
    { name: 'ក', amount: 100000 },
    { name: 'ខ', amount: 700 },
  ],
};
const batch = (s) => ({ batch: { sheets: [s] } });
const create = batch(sheet);
await call(create, 409, { ...context, user: { ...context.user, id: crypto.randomUUID() } });
check(true, 'Missing DB admin denied');
const pv = await call(create);
check(!pv.applied && !(await scalar('select count(*)::int from name_list_categories')), 'Read-only preview');
const r = await apply(create, pv);
check(
  r.applied &&
    r.insertedCount === 2 &&
    (await scalar('select bool_or(is_100k_donor) from name_list_records')),
  'Create and insert',
);
check(
  (await apply(create, pv)).folderId === r.folderId &&
    (await scalar('select count(*)=2 from name_list_records')),
  'Replay after lost acknowledgement',
);
await call(batch({ ...sheet, newFolderName: ' សុខ\u200b ' }), 409);
check(true, 'Duplicate destination denied');
const replace = {
  ...batch({
    ...sheet,
    newFolderName: undefined,
    mode: 'replace_existing',
    targetId: r.folderId,
    rows: [
      { name: 'ល្អ', amount: 80 },
      { name: 'ចុង', amount: 99 },
    ],
  }),
  destination: 'សុខ',
};
const stale = await call(replace);
await db.exec('update name_list_records set amount=701 where amount=700');
await apply(replace, stale, 409);
check(await scalar('select sum(amount)=100701 from name_list_records'), 'Concurrent edit retained');
await db.exec('alter table name_list_records add constraint forced_failure check(amount<>99)');
const before = await call(replace);
await apply(replace, before, 409);
check(
  await scalar('select sum(amount)=100701 from name_list_records'),
  'Late replacement failure rolled back',
);
const failCreate = batch({
  ...replace.batch.sheets[0],
  targetId: undefined,
  mode: 'create_new',
  newFolderName: 'bad',
});
await apply(failCreate, await call(failCreate), 409);
check(await scalar('select count(*)=1 from name_list_categories'), 'Parent rolled back on child failure');
await db.exec('alter table name_list_records drop constraint forced_failure');
const replaced = await apply(replace, before);
check(
  replaced.oldCount === 2 && (await scalar('select sum(amount)=179 from name_list_records')),
  'Replace confirmed',
);
const seil = batch({
  ...sheet,
  newFolderName: 'សីល',
  targetType: 'seil',
  rows: [{ name: 'ក', amount: 900, type: 'expense' }],
});
const period = await apply(seil, await call(seil));
check(
  await scalar('select not notify_public from financial_records'),
  'Financial import suppresses notifications',
);
const renew = {
  ...batch({
    ...seil.batch.sheets[0],
    mode: 'replace_existing',
    targetId: period.folderId,
    newFolderName: undefined,
    rows: [{ name: 'ខ', amount: 300000, type: 'income' }],
  }),
  destination: 'សីល',
};
await apply(renew, await call(renew));
check(await scalar('select is_high_level and amount=300000 from financial_records'), 'Financial replacement');
const data = { profiles: [] };
for (const t of ['seil_periods', 'financial_records', 'name_list_categories', 'name_list_records'])
  data[t] = await scalar('select jsonb_agg(t) from ' + t + ' t');
const backup = await makeBackup(data);
await db.exec(
  'update financial_records set amount=25;update name_list_records set amount=10;alter table name_list_records add constraint forced_failure check(amount<>99)',
);
const restore = { backup };
const rp = await call(restore);
await apply(restore, rp, 409);
check(
  (await scalar('select amount=25 from financial_records')) &&
    (await scalar('select sum(amount)=20 from name_list_records')),
  'Restore rolls back all four tables',
);
await db.exec('alter table name_list_records drop constraint forced_failure');
await apply(restore, rp);
check(
  (await scalar('select amount=300000 from financial_records')) &&
    (await scalar('select sum(amount)=179 from name_list_records')) &&
    (await scalar("select role='admin' from profiles")),
  'Restore business data only',
);
await db.exec('create table dependency(id uuid references financial_records on delete cascade)');
await call(restore, 409);
check(true, 'Unreviewed cascade refused');
const g = new CloudGallery(client);
const id = 'd'.repeat(64),
  pair = { full: Buffer.from('full'), thumb: Buffer.from('thumb') };
const unsafe = new CloudGallery({
  ...client,
  storage: { ...client.storage, getBucket: async () => ({ data: { public: true } }) },
});
await assert.rejects(unsafe.stage(admin, 'a', id, pair), /PRIVATE_BUCKET_REQUIRED/);
check(objects.size === 0, 'Public bucket refused before upload');
await assert.rejects(g.stage(admin, 'a', id, pair));
check(!(await g.list(admin)).pending.length && objects.size === 1, 'Interrupted pair stays invisible');
interrupt = false;
const photo = await g.stage(admin, 'a', id, pair);
await g.stage(admin, 'a', id, pair);
check(
  (await new CloudGallery(client).list(admin)).pending.length === 1 && objects.size === 2,
  'Immutable retry and restart',
);
await assert.rejects(g.image(crypto.randomUUID(), 'a', id, false));
const album = {
  id: 'a',
  version: 0,
  titleKm: 'សុខ',
  titleEn: '',
  descriptionKm: '',
  descriptionEn: '',
  eventDate: '2026-01-01',
  status: 'draft',
  photos: [photo],
  coverPhotoId: id,
};
await assert.rejects(g.save('other', album));
check(!(await g.list()).pending.length, 'Pending ownership');
check((await g.image(admin, 'a', id, false)).toString() === 'full', 'Owner can read staged full image');
const draft = await g.save(admin, album);
await assert.rejects(g.image(undefined, 'a', id, false));
check(
  !(await g.list()).albums.length && (await g.save(admin, album)).version === 1,
  'Draft privacy and replay',
);
const published = await g.save(admin, { ...draft, status: 'published' });
check((await g.image(undefined, 'a', id, true)).toString() === 'thumb', 'Published thumbnail readable');
await assert.rejects(g.save(admin, { ...draft, titleKm: 'changed' }));
check((await g.list()).albums[0].version === 2, 'Stale edit blocked');
await g.archive(admin, 'a', published.version);
await assert.rejects(g.image(undefined, 'a', id, true));
check(!(await g.list()).albums.length && objects.size === 2, 'Archive revokes access without deletion');
// Check metadata and media access stay bound to the configured object store.
let reads = 0;
const r2Objects = {
  provider: 'r2', checkUpload: async () => {},
  putIfAbsent: async () => {},
  get: async () => { reads++; return Buffer.from('r2 bytes'); },
};
const r2Gallery = new CloudGallery(client, r2Objects);
await assert.rejects(r2Gallery.list(), /GALLERY_PROVIDER_MISMATCH/);
await assert.rejects(r2Gallery.image(admin, 'a', id, false));
check(reads === 0, 'Alternate provider cannot read existing catalogue objects');
await db.exec(`update wsd05_catalog set state='{"albums":[],"pending":[]}'`);
const r2Photo = await r2Gallery.stage(admin, 'r2-pilot', id, pair);
const r2Draft = await r2Gallery.save(admin, { ...album, id: 'r2-pilot', photos: [r2Photo] });
await assert.rejects(r2Gallery.image(undefined, 'r2-pilot', id, true));
await assert.rejects(g.list(), /GALLERY_PROVIDER_MISMATCH/);
await r2Gallery.save(admin, { ...r2Draft, status: 'published' });
check((await r2Gallery.image(undefined, 'r2-pilot', id, true)).toString() === 'r2 bytes', 'R2 catalogue publication and private draft');

await db.exec(read('dev_repairs/phase05a/03_disable.sql'));
await db.exec('set role service_role');
await assert.rejects(query('select public.wsd05_gallery()'), /permission denied/);
await assert.rejects(query('select public.wsd05_atomic(null,null,null)'), /permission denied/);
await db.exec('reset role');
check(
  await scalar('select count(*)>0 from wsd05_receipts'),
  'Disable retains before-images and revokes service',
);
await db.close();
console.log('Sandbox cases', count);
