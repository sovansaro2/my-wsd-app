import { Hono } from 'hono';
import { CloudGallery } from '../../server/cloudGallery';
import { GalleryError } from '../../server/galleryModel';
import { galleryLimit, galleryMime, validAlbumId } from '../../shared/gallery';
import { phase05Allowed } from '../../shared/phase05Release';
import type { HonoBindings, WorkerEnv } from '../types';
import { getSupabaseAdmin, getWorkerSupabaseDiagnostics } from '../lib/supabase';
import { requireAdmin, requireAuth, resolveOptionalAuth } from '../middleware/auth';
import { encodeGalleryImage, galleryBucketObjects } from '../lib/galleryBindings';
import { boundedBody } from '../lib/boundedBody';

export function createWorkerGalleryRoutes(
  dependencies = { requireAdmin, requireAuth, resolveOptionalAuth, getSupabaseAdmin, getWorkerSupabaseDiagnostics },
) {
  const routes = new Hono<HonoBindings>();
  routes.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const env: WorkerEnv = c.env;
    if (env.WSD_GALLERY_STORAGE !== 'r2' ||
        !phase05Allowed(dependencies.getWorkerSupabaseDiagnostics(env), env.WSD_PHASE05_RELEASE_REF)) {
      return c.req.method === 'GET' && c.req.path.endsWith('/library')
        ? c.json({ enabled: false })
        : c.json({ code: 'GALLERY_DISABLED' }, 503);
    }
    if (!env.GALLERY_BUCKET || !env.GALLERY_IMAGES) return c.json({ code: 'GALLERY_UNAVAILABLE' }, 503);
    c.set('gallery', new CloudGallery(dependencies.getSupabaseAdmin(env), galleryBucketObjects(env.GALLERY_BUCKET)));
    await next();
  });

  routes.get('/library', async (c) => {
    const auth = await dependencies.resolveOptionalAuth(c);
    if (auth.ok === false) return c.json({ code: auth.code }, auth.status);
    const owner = auth.user?.role === 'admin' && auth.user.admin_session_verified === true ? auth.user.id : undefined;
    return c.json({ enabled: true, provider: 'r2', manage: !!owner, ...await c.get('gallery')!.list(owner) });
  });
  routes.get('/media/:album/:id/:variant?', async (c) => {
    const auth = await dependencies.resolveOptionalAuth(c);
    if (auth.ok === false) return c.json({ code: auth.code }, auth.status);
    const { album, id, variant } = c.req.param();
    if (variant && variant !== 'thumb') return c.json({ code: 'NOT_FOUND' }, 404);
    const owner = auth.user?.role === 'admin' && auth.user.admin_session_verified === true ? auth.user.id : undefined;
    const bytes = await c.get('gallery')!.image(owner, album, id, variant === 'thumb');
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'image/webp', 'X-Content-Type-Options': 'nosniff' });
  });
  routes.on(['POST', 'PUT', 'DELETE'], '*', dependencies.requireAuth, dependencies.requireAdmin, async (c, next) => {
    const user = c.get('user');
    if (user?.role !== 'admin' || user.admin_session_verified !== true)
      return c.json({ code: 'ADMIN_REQUIRED' }, 403);
    await next();
  });
  routes.post('/stage/:album', async (c) => {
    const album = c.req.param('album');
    if (!validAlbumId(album)) return c.json({ code: 'INVALID_ALBUM' }, 400);
    const mime = c.req.header('Content-Type') || '';
    if (!galleryMime.includes(mime) || !['', 'identity'].includes(c.req.header('Content-Encoding') || ''))
      return c.json({ code: 'INVALID_IMAGE' }, 415);
    const bytes = await boundedBody(c.req.raw, galleryLimit);
    if (!bytes.length) return c.json({ code: 'INVALID_IMAGE' }, 415);
    const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))),
      (b) => b.toString(16).padStart(2, '0')).join('');
    const photo = await c.get('gallery')!.stageWithImages(c.get('user')!.id, album, id,
      () => encodeGalleryImage(c.env.GALLERY_IMAGES!, bytes, mime));
    return c.json(photo);
  });
  routes.put('/albums', async (c) => {
    const json = await boundedBody(c.req.raw, 256 * 1024);
    let album;
    try { album = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)); }
    catch { return c.json({ code: 'INVALID_ALBUM' }, 400); }
    return c.json(await c.get('gallery')!.save(c.get('user')!.id, album));
  });
  routes.delete('/albums/:id', async (c) => {
    await c.get('gallery')!.archive(c.get('user')!.id, c.req.param('id'), Number(c.req.query('version')));
    return c.json({ archived: true });
  });
  routes.onError((error, c) => {
    const status = error instanceof GalleryError ? error.status : error instanceof RangeError ? 413 : 503;
    return c.json({ code: error instanceof GalleryError ? error.message : 'GALLERY_UNAVAILABLE' },
      status as 400 | 403 | 404 | 409 | 413 | 415 | 503);
  });
  return routes;
}
