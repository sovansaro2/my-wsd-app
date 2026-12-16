import express from "express";
import path from "path";
import cors from "cors";
import compression from "compression";
import { createServer as createViteServer } from "vite";

import authRoutes from "./server/auth/routes";
import financialRoutes from "./server/routers/financial";
import nameListsRoutes from "./server/routers/name_lists";
import profilesRoutes from "./server/routers/profiles";
import storageRoutes from "./server/routers/storage";
import notificationsRoutes from "./server/routers/notifications";
import backupRoutes from "./server/routers/backup";
import eventsRoutes from "./server/routers/events";
import pushRoutes from "./server/routers/push";
import donationsRoutes from "./server/routers/donations";
import structureRoutes from "./server/routers/structure";
import { getServerPaymentSafety, getServerSupabaseDiagnostics } from "./server/config";

import "./server/types.d";

async function startServer() {
  const app = express();
  // Support dynamic PORT on Cloud Platforms (Koyeb, Render, Railway) while defaulting to 3000
  const PORT = Number(process.env.PORT) || 3000;

  // Disable Express signature
  app.disable('x-powered-by');

  // Security Headers (CSP, HSTS, X-Frame-Options, X-Content-Type-Options, etc.)
  app.use((req, res, next) => {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.removeHeader('X-Powered-By');
    res.removeHeader('Server');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https: data: blob:; " +
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https:; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https:; " +
      "font-src 'self' data: https://fonts.gstatic.com https:; " +
      "img-src 'self' data: blob: https:; " +
      "connect-src 'self' https: wss: ws: blob: data:; " +
      "media-src 'self' data: blob: https:; " +
      "frame-src 'self' https:; " +
      "frame-ancestors 'self' https: http:;"
    );
    next();
  });

  // Enable compression (gzip/deflate) to drastically reduce transfer size
  app.use(compression());

  // Restrict CORS to explicit allowed origins instead of wildcard '*'
  const allowedOrigins = [
    'https://watsnaydouch.site',
    'https://www.watsnaydouch.site',
    'http://watsnaydouch.site',
    'https://wsd-app.anajak.cloud',
    'https://sg1.anajak.cloud',
    'http://localhost:3000',
    'http://localhost:5173',
    'capacitor://localhost',
    'ionic://localhost',
    'https://localhost',
  ];

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }
      const isAllowed =
        allowedOrigins.includes(origin) ||
        origin.endsWith('.watsnaydouch.site') ||
        origin.endsWith('.anajak.cloud') ||
        origin.endsWith('.run.app') ||
        origin.endsWith('.google.com') ||
        origin.endsWith('.onrender.com') ||
        origin.endsWith('.pages.dev') ||
        origin.endsWith('.cloudflare.com') ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

      if (isAllowed) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Cache-Control', 'X-WSD-Pin-Auth'],
    exposedHeaders: ['X-WSD-Access-Scope', 'Retry-After', 'X-WSD-SHA256'],
    credentials: true,
    maxAge: 86400
  }));
  app.use(express.json({ limit: '10mb' }));

  // Health Check (returns non-secret runtime & Supabase isolation metadata only)
  app.get("/api/health", (req, res) => {
    const diag = getServerSupabaseDiagnostics();
    const paymentSafety = getServerPaymentSafety();
    res.status(200).json({
      status: "ok",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      environment: diag.environment,
      supabaseConfigured: diag.supabaseConfigured,
      supabaseProjectRef: diag.supabaseConfigured ? diag.supabaseProjectRef : null,
      isolationStatus: diag.ok ? "isolated" : "blocked",
      isolationCode: diag.code,
      paymentsEnabled: paymentSafety.paymentsEnabled,
    });
  });

  // Fail-closed isolation guard for all Supabase-backed API routes
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    const diag = getServerSupabaseDiagnostics();
    if (!diag.ok) {
      return res.status(503).json({
        detail:
          diag.code === "PRODUCTION_TARGET_BLOCKED_IN_DEV"
            ? "DEV isolation blocked a Production Supabase target."
            : "Supabase environment is not configured or failed isolation validation.",
        code: diag.code || "SUPABASE_CONFIG_INVALID",
        environment: diag.environment,
        issues: diag.issues,
      });
    }
    return next();
  });

  const provider = process.env.WSD_GALLERY_STORAGE;
  const diagnostics = getServerSupabaseDiagnostics();
  if ((provider === 'mock' || provider === 'supabase' || provider === 'r2') && diagnostics.ok &&
      diagnostics.environment === 'dev' && diagnostics.supabaseProjectRef === 'nsneeisugsqdymbadkeh') {
    const { galleryRouter } = await import('./server/routers/gallery');
    const { openMockGallery } = await import('./server/galleryStore');
    const guards = await import('./server/auth/dependencies');
    const objects = provider === 'r2' ? (await import('./server/r2Gallery')).r2GalleryObjects() : undefined;
    const store = provider === 'mock' ? openMockGallery() :
      new (await import('./server/cloudGallery')).CloudGallery((await import('./server/database')).getValidatedAdminClient(), objects);
    app.use('/api/gallery', galleryRouter(store, guards, provider));
  } else {
    app.get('/api/gallery/library', (_req,res) => res.set('Cache-Control','no-store').json({ enabled:false }));
    app.use('/api/gallery', (_req,res) => res.status(503).json({ code:'GALLERY_DISABLED' }));
  }

  app.use("/api/auth", authRoutes);    
  app.use("/api", financialRoutes);
  app.use("/api/name-lists", nameListsRoutes);
  app.use("/api/profiles", profilesRoutes);
  app.use("/api/upload", storageRoutes);
  app.use("/api/notifications", notificationsRoutes);
  app.use("/api/backup", backupRoutes);
  app.use("/api/events", eventsRoutes);
  app.use("/api/push", pushRoutes);
  app.use("/api/donations", donationsRoutes);
  app.use("/api/structure", structureRoutes);

  if (process.env.NODE_ENV !== "production") {
    // Evict any previously installed VitePWA dev-sw.js in DEV preview browsers so stale
    // precached /index.html never traps users on the splash screen during dev server restarts.
    app.get("/dev-sw.js", (_req, res) => {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      res.setHeader("Service-Worker-Allowed", "/");
      res.status(200).send(
        `self.addEventListener('install', () => { self.skipWaiting(); });\n` +
        `self.addEventListener('activate', (event) => {\n` +
        `  event.waitUntil((\n` +
        `    async () => {\n` +
        `      try {\n` +
        `        const keys = await caches.keys();\n` +
        `        await Promise.all(keys.filter((k) => k.includes('workbox-precache')).map((k) => caches.delete(k)));\n` +
        `      } catch {}\n` +
        `      try { await self.registration.unregister(); } catch {}\n` +
        `      try {\n` +
        `        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });\n` +
        `        for (const client of clients) {\n` +
        `          try { client.navigate(client.url); } catch {}\n` +
        `        }\n` +
        `      } catch {}\n` +
        `    }\n` +
        `  )());\n` +
        `});\n`
      );
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      maxAge: '1y',
      immutable: true,
      setHeaders: (res, filePath) => {
        if (/\.html$|\/(?:push-)?sw\.js$|\.webmanifest$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    }));
    app.get('*all', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, process.env.NODE_ENV === 'development' || process.env.WSD_MOCK === '1' ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(`Express Backend + Vite Frontend is running on port ${PORT}`);
  });
}

startServer();
