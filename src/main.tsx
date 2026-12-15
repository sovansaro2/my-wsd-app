import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/rajdhani/300.css';
import '@fontsource/rajdhani/400.css';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/kantumruy/400.css';
import '@fontsource/kantumruy/700.css';
import '@fontsource/koulen/400.css';
import '@fontsource/moul/400.css';
import App from './App.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import './index.css';
import { LanguageProvider } from './contexts/LanguageContext.tsx';
import { ThemeProvider } from './contexts/ThemeContext.tsx';
import { FontSizeProvider } from './contexts/FontSizeContext.tsx';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import { reconcileFrontendStorageOnBoot } from './lib/envIsolation';
import { clearAllCache } from './lib/offlineStore';

// Reconcile cross-project session & read-only cache before React mounts (never deletes pending offline outbox mutations)
try {
  reconcileFrontendStorageOnBoot(clearAllCache);
} catch (err) {
  console.warn('[Boot] Storage reconciliation skipped:', err);
}

// Register PWA service worker in production web builds only (not in native WKWebView or Vite DEV)
if (!Capacitor.isNativePlatform()) {
  if (import.meta.env.PROD) {
    try {
      registerSW({
        immediate: true,
        onNeedRefresh() {
          console.info('[PWA] New content available. Auto-updating...');
        },
        onOfflineReady() {
          console.info('[PWA] Wat Snay Douch is ready for offline usage.');
        },
      });
    } catch (err) {
      console.warn('[PWA] Service worker registration skipped:', err);
    }
  } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    // Proactively remove any lingering Vite dev-sw.js registration from earlier DEV sessions
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) =>
        Promise.all(
          regs
            .filter((r) => {
              const url = r.active?.scriptURL || r.waiting?.scriptURL || r.installing?.scriptURL || '';
              return url.includes('dev-sw.js');
            })
            .map((r) => r.unregister())
        )
      )
      .catch(() => {});
  }
}

if (typeof window !== 'undefined') {
  (window as any).__WSD_APP_MOUNTED__ = true;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider>
      <ThemeProvider>
        <FontSizeProvider>
          <ErrorBoundary><App /></ErrorBoundary>
        </FontSizeProvider>
      </ThemeProvider>
    </LanguageProvider>
  </StrictMode>,
);
