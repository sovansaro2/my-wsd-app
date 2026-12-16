import express from 'express';
import { once } from 'node:events';
import { LocalGallery } from '../server/galleryStore';
import { galleryRouter } from '../server/routers/gallery';

// Synthetic principals only. Never mounted in the application.
export async function serveGallery(path = ':memory:') {
  const store = new LocalGallery(path);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.get('Authorization')?.split(' ')[1];
    if (id && ['admin', 'second', 'member', 'unverified'].includes(id))
      req.user = {
        id,
        role: id === 'member' ? 'user' : 'admin',
        admin_session_verified: ['admin', 'second'].includes(id),
      };
    next();
  });
  app.use(
    '/api/gallery',
    galleryRouter(store, {
      resolveOptionalAuth: async (req) => ({ ok: true, user: req.user || null }),
      requireAuth: (req, res, next) => (req.user ? next() : res.sendStatus(401)),
      requireAdmin: (req, res, next) => (req.user?.role === 'admin' ? next() : res.sendStatus(403)),
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error();
  return {
    url: 'http://127.0.0.1:' + address.port,
    close: async () => {
      server.close();
      await once(server, 'close');
      store.close();
    },
  };
}
