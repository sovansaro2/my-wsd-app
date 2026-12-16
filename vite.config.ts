import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { sanitizeViteClientEnv } from './shared/supabaseIsolation';

export default defineConfig({
  base: '/',
  define: {
    // Never allow privileged secrets or stale legacy anon keys to be statically inlined into client JS
    'import.meta.env.VITE_SUPABASE_SECRET_KEY': JSON.stringify(''),
    'import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY': JSON.stringify(''),
    'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(''),
    'import.meta.env.VITE_BALANCE_PIN_PEPPER': JSON.stringify(''),
  },
  server: {
    hmr: false,
    ws: false,
    allowedHosts: ['watsnaydouch.site', 'wsd-app.anajak.cloud', 'sg1.anajak.cloud', 'localhost', '.run.app'],
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'lucide-react',
      'motion/react',
      'clsx',
      'tailwind-merge',
      'localforage',
      'html-to-image',
      'jspdf',
      'exceljs',
      '@thyrith/momentkh',
    ],
  },
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('fontEmbed')) {
            return 'heavy-embeds';
          }
          if (id.includes('node_modules')) {
            if (id.includes('exceljs')) return 'vendor-exceljs';
            if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('html-to-image')) return 'vendor-export';
            if (id.includes('lucide-react')) return 'vendor-lucide';
            if (id.includes('motion')) return 'vendor-motion';
          }
        }
      }
    }
  },
  plugins: [
    {
      name: 'gallery-slide-thumbnails',
      apply: 'build',
      async generateBundle(_, bundle) {
        const { default: sharp } = await import('sharp');
        for (const asset of Object.values(bundle)) {
          if (asset.type !== 'asset' || !/^assets\/slide-[^/]+\.webp$/.test(asset.fileName)) continue;
          const source = await sharp(Buffer.from(asset.source)).resize({width:560,withoutEnlargement:true})
            .webp({quality:82}).toBuffer();
          this.emitFile({type:'asset', fileName:asset.fileName.replace('assets/', 'assets/thumb-'), source});
        }
      },
    },
    {
      name: 'wsd-dev-env-sanitization',
      configResolved(resolvedConfig) {
        // Inspect & sanitize Vite's cloned client env object (does not mutate Node process.env)
        const result = sanitizeViteClientEnv(
          resolvedConfig.env as Record<string, string | undefined>,
          { defaultEnv: 'dev' }
        );
        if (result.staleCrossProjectKeys.length > 0) {
          const summary = result.staleCrossProjectKeys
            .map((item) => `${item.key} (ref: ${item.jwtRef})`)
            .join(', ');
          console.warn(
            `[WSD DEV Isolation] Stripped stale cross-project client env var(s) from Vite bundle: ${summary}. Active DEV ref: ${result.supabaseProjectRef || result.expectedProjectRef}.`
          );
        }
      },
    },
    {
      name: 'disable-vite-hmr-websocket',
      apply: 'serve',
      transform(code, id) {
        if (id.includes('vite/dist/client/client.mjs')) {
          return {
            code: code
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled */'
              )
              .replace(
                'throw new Error("send was called before connect");',
                'return;'
              )
              .replace(
                'throw new Error("invoke was called before connect");',
                'return;'
              )
              .replace(
                'ws.send(JSON.stringify(data));',
                'if (ws) ws.send(JSON.stringify(data));'
              ),
            map: null,
          };
        }
      },
    },
    tailwindcss(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // Ensure manifest.webmanifest sends cookies behind authenticated preview proxies
      useCredentials: true,
      includeAssets: [
        'favicon.ico', 
        'icon.svg', 
        'icon-192.png', 
        'icon-512.png', 
        'pwa-192x192.png', 
        'pwa-512x512.png', 
        'maskable.png', 
        'logo.png', 
        'Sign.png',
        'push-sw.js',
        'fonts/KhmerOS_muollight.ttf',
        'fonts/Tacteing.ttf'
      ],
      workbox: {
        importScripts: ['/push-sw.js'],
        maximumFileSizeToCacheInBytes: 10000000,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,ttf,mp3}', 'assets/thumb-*.webp'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/auth\/callback/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/gallery/') ||
              url.pathname.startsWith('/api/auth/') ||
              url.pathname === '/auth/callback' ||
              url.pathname === '/api/financial-balance' ||
              url.pathname.startsWith('/api/financial-balance/') ||
              url.pathname === '/api/financial-summary' ||
              url.pathname.startsWith('/api/financial-records') ||
              url.pathname.startsWith('/api/profiles/me/') ||
              url.pathname.startsWith('/api/backup/'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'google-fonts-stylesheets-v2',
              expiration: {
                maxEntries: 15,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'gstatic-fonts-v2',
              expiration: {
                maxEntries: 30,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp|ico|ttf|mp3)$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'static-assets-cache-v2',
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },
      devOptions: {
        // Keep PWA Service Worker disabled in Vite DEV mode so dev-sw.js cannot serve stale
        // cached /index.html while the dev server restarts behind preview proxies.
        // Production builds (`npm run build`) still generate the full Workbox Service Worker.
        enabled: false,
        type: 'module',
      },
      manifest: {
        id: '/',
        name: 'វត្តស្នាយដួច',
        short_name: 'វត្តស្នាយដួច',
        description: 'កម្មវិធីគ្រប់គ្រងទិន្នន័យវត្តស្នាយដួច',
        theme_color: '#2B8E81',
        background_color: '#EDF6F5',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      }
    })
  ],
});
