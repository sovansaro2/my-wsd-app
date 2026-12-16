// Run on a built DEV export. Serve only static files and synthetic API responses.
import express from 'express';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { readdirSync, statSync } from 'node:fs';
const files = readdirSync('dist/assets')
  .filter((f) => f.endsWith('.js'))
  .map((f) => statSync('dist/assets/' + f).size);
const profile = { id: 'bench', role: 'user', full_name: 'Bench' };
const ref = 'nsneeisugsqdymbadkeh';
const jwt = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const token = [
  jwt({ alg: 'HS256' }),
  jwt({
    iss: 'https://' + ref + '.supabase.co/auth/v1',
    ref,
    sub: profile.id,
    session_id: 'mock-test',
    exp: Date.now() / 1000 + 3600,
  }),
  'mock',
].join('.');
const server = express().use(express.static('dist')).listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const trials = [];
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 390, height: 850 },
      hasTouch: true,
    });
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const p = url.pathname;
      if (!p.startsWith('/api/')) return route.continue();
      return route.fulfill({
        json:
          p === '/api/auth/me'
            ? profile
            : p === '/api/health'
              ? { environment: 'dev', supabaseProjectRef: ref }
              : p.startsWith('/api/gallery')
                ? { albums: [], enabled: false }
                : [],
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(
      ({ profile, token }) =>
        Object.assign(localStorage, { access_token: token, cached_user_profile: JSON.stringify(profile) }),
      { profile, token },
    );
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (
          Array.from(document.querySelectorAll('button')).some(
            (el) => el.textContent.includes('កម្រងរូបភាព') && el.offsetWidth,
          )
        ) {
          window.dashReady = Math.round(performance.now());
          observer.disconnect();
        }
      });
      observer.observe(document, { subtree: true, childList: true });
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const gallery = page.getByText('កម្រងរូបភាព', { exact: true }).first();
    await gallery.waitFor();
    const ready = await page.evaluate(() => window.dashReady);
    if (!ready) throw Error('Dashboard missing');
    await page.waitForTimeout(1500);
    const startup = await page.evaluate(() => {
      const resources = performance
        .getEntriesByType('resource')
        .filter((e) => e.name.includes('/assets/') && e.name.endsWith('.js'));
      return { requests: resources.length, bytes: resources.reduce((a, b) => a + b.decodedBodySize, 0) };
    });
    const ms = await gallery.evaluate(
      (el) =>
        new Promise((resolve, reject) => {
          const start = performance.now();
          const observer = new MutationObserver(() => {
            const cover = document.querySelector('article img');
            if (!cover || !cover.offsetWidth) return;
            observer.disconnect();
            cover.decode().then(() => resolve(Math.round(performance.now() - start)), reject);
          });
          observer.observe(document.body, { subtree: true, childList: true, attributes: true });
          setTimeout(() => reject(Error('Cover not ready')), 8000);
          el.click();
        }),
    );
    trials.push({ ready, ms, ...startup });
    await context.close();
  }
  const median = (k) => trials.map((t) => t[k]).sort((a, b) => a - b)[2];
  console.log({
    files: files.length,
    largest: Math.max(...files),
    total: files.reduce((a, b) => a + b, 0),
    ready: median('ready'),
    cover: median('ms'),
    js: median('bytes'),
    requests: median('requests'),
    trials,
  });
} finally {
  await browser?.close();
  server.close();
}
