import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import net from 'node:net';
const socket = net.createServer();
socket.listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
socket.close();
const base = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, ['--import', './scripts/mock-only.mjs', 'build/server.cjs'], {
  env: {
    PATH: process.env.PATH,
    NODE_ENV: 'production',
    WSD_MOCK: '1',
    WSD_APP_ENV: 'dev',
    PORT: String(port),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let browser;
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Express startup failed');
    }),
  ]);
  const health = await (await fetch(base + '/api/health')).json();
  assert.equal(health.environment, 'dev');
  assert.equal(health.isolationStatus, 'blocked');
  assert.equal(health.paymentsEnabled, false);
  assert.equal((await fetch(base + '/api/auth/me')).status, 503);
  console.log('Express DEV blocked with missing secrets, payments off');
  const preflight = await fetch(base + '/api/auth/me', {
    method: 'OPTIONS',
    headers: {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,cache-control,content-type',
    },
  });
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /cache-control/i);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  const galleryPreflight = await fetch(base + '/api/gallery/stage/sample', {
    method: 'OPTIONS',
    headers: {
      Origin: 'capacitor://localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type,cache-control',
    },
  });
  assert.equal(galleryPreflight.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  assert.match(galleryPreflight.headers.get('access-control-allow-methods') || '', /POST/);
  console.log('Native preflight accepted including gallery');
  assert.match((await fetch(base + '/sw.js')).headers.get('cache-control'), /no-cache/);
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const context = await browser.newContext();
  await context.route('**/*', (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const page = await context.newPage();
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, {
    timeout: 30000,
  });
  const stats = await page.evaluate(async () => {
    const keys = (
      await Promise.all((await caches.keys()).map(async (key) => (await caches.open(key)).keys()))
    ).flat();
    return [
      keys.length,
      keys.filter((r) => /\/api\/|server\.cjs/.test(r.url)).length,
      keys.find((r) => r.url.includes('/assets/thumb-slide-'))?.url,
    ];
  });
  assert(stats[0] > 10 && stats[1] === 0);
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert(
    await page.evaluate(async () =>
      fetch('/api/auth/me').then(
        () => false,
        () => true,
      ),
    ),
  );
  assert.ok(stats[2]);
  assert.equal(await page.evaluate(async (url) => (await fetch(url)).ok, stats[2]), true);
  assert.equal(
    await page.evaluate(() =>
      fetch('/api/gallery/library').then(
        () => true,
        () => false,
      ),
    ),
    false,
  );
  console.log('Offline gallery thumbnail available, gallery API excluded');
  console.log('Offline PWA reload, cached assets', stats[0], 'sensitive entries', stats[1]);
} finally {
  await browser?.close();
  server.kill();
}
