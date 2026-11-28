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

// Register PWA service worker on web only (not supported inside native iOS WKWebView)
if (!Capacitor.isNativePlatform()) {
  registerSW({
    immediate: true,
    onNeedRefresh() {
      console.info('[PWA] New content available. Auto-updating...');
    },
    onOfflineReady() {
      console.info('[PWA] Wat Snay Douch is ready for offline usage.');
    },
  });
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
