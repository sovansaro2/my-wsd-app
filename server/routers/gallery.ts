import express, { type RequestHandler } from 'express';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { isVerifiedAdminSession } from '../../shared/authSecurity';
import { galleryLimit, galleryMime, validAlbumId } from '../../shared/gallery';
import { GalleryError, type GalleryStore } from '../galleryStore';
import type { resolveOptionalAuth } from '../auth/dependencies';

type Guards = {
  resolveOptionalAuth: typeof resolveOptionalAuth;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
};

function verified(user: Express.Request['user'] | null) {
  return (
    user?.role === 'admin' &&
    isVerifiedAdminSession({ role: user.role, admin_session_verified: user.admin_session_verified })
  );
}

async function optimize(bytes: Buffer, mime: string) {
  if (!galleryMime.includes(mime) || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > galleryLimit)
    throw new GalleryError(415, 'INVALID_IMAGE');
  try {
    const image = sharp(bytes, { limitInputPixels: 32_000_000, failOn: 'warning' });
    const info = await image.metadata();
    if ('image/' + info.format !== mime || (info.pages || 1) > 1) throw Error();
    const encode = (size: number, quality: number) =>
      image
        .clone()
        .rotate()
        .resize(size, size, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
    return { full: await encode(2560, 90), thumb: await encode(560, 82) };
  } catch {
    throw new GalleryError(415, 'INVALID_IMAGE');
  }
}

export function galleryRouter(store: GalleryStore, guards: Guards) {
  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });
  const read: RequestHandler = async (req, res, next) => {
    const auth = await guards.resolveOptionalAuth(req);
    if (auth.ok === false) {
      res.status(auth.status).json({ code: auth.code });
      return;
    }
    if (verified(auth.user)) res.locals.owner = auth.user!.id;
    next();
  };
  router.get('/library', read, (_req, res) =>
    res.json({ enabled: true, manage: !!res.locals.owner, ...store.list(res.locals.owner) }),
  );
  router.get(['/media/:album/:id', '/media/:album/:id/thumb'], read, (req, res) => {
    const data = store.image(
      res.locals.owner,
      String(req.params.album),
      String(req.params.id),
      req.path.endsWith('/thumb'),
    );
    res.type('image/webp').send(Buffer.from(data));
  });
  router.use(guards.requireAuth, guards.requireAdmin, (req, res, next) => {
    if (!verified(req.user)) {
      res.status(403).json({ code: 'ADMIN_REQUIRED' });
      return;
    }
    res.locals.owner = req.user!.id;
    next();
  });
  router.post(
    '/stage/:album',
    express.raw({ type: galleryMime, limit: galleryLimit, inflate: false }),
    async (req, res) => {
      const album = String(req.params.album);
      if (!validAlbumId(album)) throw new GalleryError(400, 'INVALID_ALBUM');
      const pair = await optimize(req.body, req.get('Content-Type') || '');
      const id = createHash('sha256').update(req.body).digest('hex');
      res.json(store.stage(res.locals.owner, album, id, pair));
    },
  );
  router.put('/albums', (req, res) => res.json(store.save(res.locals.owner, req.body)));
  router.delete('/albums/:id', (req, res) => {
    store.archive(res.locals.owner, req.params.id, Number(req.query.version));
    res.json({ archived: true });
  });
  const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error instanceof GalleryError ? error.status : error.status === 413 ? 413 : 503;
    res.status(status).json({ code: error instanceof GalleryError ? error.message : 'GALLERY_UNAVAILABLE' });
  };
  router.use(errors);
  return router;
}
