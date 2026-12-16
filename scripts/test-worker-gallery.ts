import assert from 'node:assert/strict';
import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { createWorkerGalleryRoutes } from '../worker/routes/gallery';
import type { HonoBindings, WorkerEnv } from '../worker/types';
import type { GalleryAlbum } from '../src/components/gallery/galleryPreviewData';
import { BLOCKED_PRODUCTION_PROJECT_REF, DEV_SUPABASE_PROJECT_REF } from '../shared/supabaseIsolation';
import { boundedBody } from '../worker/lib/boundedBody';

const user = { id: 'test-admin', role: 'admin', admin_session_verified: true };
const auth: MiddlewareHandler<HonoBindings> = async (c, next) => {
  if (!c.req.header('Authorization')) return c.json({}, 401);
  c.set('user', c.req.header('Authorization') === 'admin' ? user : { ...user, admin_session_verified: false });
  await next();
};
const objects = new Map<string, Uint8Array>();
const state = { albums: [] as { album: GalleryAlbum; archived?: boolean }[], pending: [] as { album: string; id: string; owner: string }[] };
let catalogue = { version: 0, state };
let attempt = 0;
let encodeCount = 0;
let failThumb = true;
const image = new Uint8Array([1, 2, 3]);
const env: WorkerEnv = {
  WSD_GALLERY_STORAGE: 'r2', WSD_APP_ENV: 'dev',
  GALLERY_BUCKET: {
    async put(key, bytes, options) {
      assert.equal(options.onlyIf.get('If-None-Match'), '*');
      attempt++;
      if (failThumb && key.endsWith('/thumb.webp')) throw Error('fixture interruption');
      if (objects.has(key)) return null;
      objects.set(key, bytes);
      return {};
    },
    async get(key) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { size: bytes.length, httpMetadata: { contentType: 'image/webp' },
        body: new Blob([new Uint8Array(bytes)]).stream(), arrayBuffer: async () => new Uint8Array(bytes).buffer };
    },
  },
  GALLERY_IMAGES: {
    info: async () => ({ format: 'image/png', width: 20, height: 10 }),
    input: () => ({
      transform: ({width, fit}) => ({
        output: async options => {
          encodeCount++;
          assert([560, 2560].includes(width));
          assert.equal(fit, 'scale-down');
          assert.equal(options.anim, false);
          return { response: () => new Response(image, { headers: { 'Content-Type': options.format } }) };
        },
      }),
    }),
  },
};

const service = {
  async rpc(_name: string, args: any) {
    if (args.p_media) {
      const {album, id} = args.p_media;
      const entry = catalogue.state.albums.find(e => e.album.id === album && !e.archived);
      return {data: !!((entry?.album.status === 'published' && entry.album.photos.some(p => p.id === id)) ||
        (args.p_actor && catalogue.state.pending.some(p=>p.album===album&&p.id===id&&p.owner===args.p_actor)))};
    }
    if (args.p_next) {
      assert.equal(args.p_version,catalogue.version);
      catalogue = {version: catalogue.version + 1, state: structuredClone(args.p_next)};
      return {data: {version: catalogue.version}};
    }
    return {data: structuredClone(catalogue)};
  },
};
const app = new Hono<HonoBindings>().route('/api/gallery', createWorkerGalleryRoutes({
  requireAuth: auth, requireAdmin: (_c,next) => next(),
  resolveOptionalAuth: async (c) => ({ok: true, user: c.req.header('Authorization') === 'admin' ? user : null}),
  getSupabaseAdmin: () => service as any,
  getWorkerSupabaseDiagnostics: (env) => ({
    ok: true, environment: env.WSD_APP_ENV,
    supabaseProjectRef: env.WSD_APP_ENV==='dev' ? DEV_SUPABASE_PROJECT_REF : BLOCKED_PRODUCTION_PROJECT_REF,
  } as ReturnType<typeof import('../worker/lib/supabase').getWorkerSupabaseDiagnostics>),
}));
const req = (path:string,init?:RequestInit,override:Partial<WorkerEnv>={}) =>
  app.request('/api/gallery'+path,init,{...env,...override});
const post = (role?:string, mime='image/png') => ({method:'POST',headers:{'Content-Type':mime,...(role?{Authorization:role}:{})},body:image});
let passed = 0;
async function check(test: () => Promise<unknown>) { await test(); passed++; }
await check(async()=>assert.equal((await (await req('/library',undefined,{WSD_APP_ENV:'production'})).json() as any).enabled,false));
await check(async()=>assert.equal((await (await req('/library',undefined,{WSD_APP_ENV:'production',WSD_PHASE05_RELEASE_REF:BLOCKED_PRODUCTION_PROJECT_REF})).json() as any).enabled,true));
await check(async()=>assert.equal((await req('/library',undefined,{GALLERY_IMAGES:undefined})).status,503));
await check(async()=>{assert.equal((await req('/stage/album',post())).status,401);assert.equal(attempt,0)});
await check(async()=>{assert.equal((await req('/stage/album',post('unverified'))).status,403);assert.equal(attempt,0)});
await check(async()=>{assert.equal((await req('/stage/album',post('admin','image/jpeg'))).status,415);assert.equal(attempt,0)});
await check(async()=>{assert.equal((await req('/stage/album',post('admin'))).status,503);assert.equal(objects.size,1)});
failThumb=false;
const stage=await req('/stage/album',post('admin'));
const photo=await stage.json() as GalleryAlbum['photos'][number];
await check(async()=>{assert.equal(stage.status,200);assert.equal(objects.size,2);assert.equal(catalogue.state.pending.length,1)});
await check(async()=>{const encoded=encodeCount;assert.equal((await req('/stage/album',post('admin'))).status,200);assert.equal(encodeCount,encoded)});
await check(async()=>{assert.equal((await req('/media/album/'+photo.id)).status,404);assert.equal((await req('/media/album/'+photo.id,{headers:{Authorization:'admin'}})).status,200)});
const published=await req('/albums',{method:'PUT',headers:{Authorization:'admin'},body:JSON.stringify({
  id:'album',version:0,titleKm:'សាកល្បង',titleEn:'Test',descriptionKm:'',descriptionEn:'',
  status:'published',eventDate:'2026-12-16',photos:[photo],coverPhotoId:photo.id,
})});
await check(async()=>{
  assert.equal(published.status,200);
  const media=await req('/media/album/'+photo.id+'/thumb');
  assert.equal(media.status,200);assert.equal(media.headers.get('Content-Type'),'image/webp');
  assert.match(media.headers.get('Cache-Control')??'',/no-store/);
});
await check(async()=>{
  assert.equal((await req('/albums/album?version=1',{method:'DELETE',headers:{Authorization:'admin'}})).status,200);
  assert.equal((await req('/media/album/'+photo.id)).status,404);
  assert.equal(objects.size,2);
});
await check(async()=>{
  const body=new ReadableStream({start(c){c.enqueue(new Uint8Array(5));c.close();}});
  await assert.rejects(boundedBody(new Response(body),4),RangeError);
});
console.log('Summary: '+passed+' passed');
