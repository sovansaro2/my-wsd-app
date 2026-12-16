import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
const ref = 'nsneeisugsqdymbadkeh';
Object.assign(process.env, {
  VITE_APP_ENV: 'dev',
  VITE_EXPECTED_SUPABASE_REF: ref,
  VITE_API_BASE_URL: '',
  VITE_SUPABASE_URL: '',
  VITE_GOOGLE_OAUTH_ENABLED: 'false',
});
const server = await createServer({
  envDir: false,
  mode: 'mock',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  logLevel: 'error',
});
await server.listen();
const origin = server.resolvedUrls.local[0];
let browser,
  passed = 0;
function pass(label) {
  console.log(++passed, label);
}
import sharp from 'sharp';
import { serveGallery } from './gallery-test-server.ts';
const backend = await serveGallery();
try {
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const context = await browser.newContext({
    serviceWorkers: 'block',
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 100)));
  page.setDefaultTimeout(7000);
  let actor = 'admin',
    interrupt = false,
    lastSave;
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== new URL(origin).origin) return route.abort();
    if (url.pathname === '/fixture')
      return route.fulfill({ contentType: 'text/html', body: '<meta charset="UTF-8"><main></main>' });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (!url.pathname.startsWith('/api/gallery/')) return route.fulfill({ json: [] });
    const response = await route.fetch({
      url: backend.url + url.pathname + url.search,
      headers: { ...request.headers(), authorization: 'Bearer ' + actor },
    });
    if (interrupt && url.pathname.includes('/stage/')) {
      interrupt = false;
      return route.abort();
    }
    if (request.method() === 'PUT' && response.ok()) lastSave = await response.json();
    return route.fulfill({ response });
  });
  const boot = async (user, role) => {
    actor = user;
    await page.goto(origin + 'fixture');
    await page.evaluate(
      async ({ role, user, ref }) => {
        const jwt = (obj) => btoa(JSON.stringify(obj)).replace(/=/g, '');
        localStorage.access_token =
          jwt({ alg: 'HS256' }) +
          '.' +
          jwt({
            ref,
            iss: 'https://' + ref + '.supabase.co/auth/v1',
            sub: user,
            session_id: 'synthetic',
            exp: Date.now() / 1000 + 3600,
          }) +
          '.mock';
        localStorage.app_language = 'en';
        const { mount } = await import('/scripts/daily-fixture.mjs');
        await mount('PhotoGallery', { userRole: role });
      },
      { role, user, ref },
    );
    await page.locator('article').first().waitFor();
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const form = page.locator('#wsd-album-editor-form');
  const add = async () => {
    await button('New Album').click();
    await form.waitFor();
  };
  const file = async (color) => ({
    name: color + '.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 900, height: 600, channels: 3, background: color } })
      .png()
      .toBuffer(),
  });
  const upload = (f) => form.locator('input[type=file]').setInputFiles(f);
  const count = (n) => form.getByText('Photos (' + n + ')', { exact: true }).waitFor();
  const save = async () => {
    await button('Save').click();
    await form.waitFor({ state: 'detached' });
    await page.locator('article').first().waitFor();
  };
  await boot('member', 'admin');
  assert.equal(await button('New Album').count(), 0);
  assert.equal(await page.locator('article').count(), 5);
  pass('Server denies management despite cached admin role');
  await boot('admin', 'admin');
  await add();
  await upload({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('spoof') });
  await form.getByText('Invalid image.').waitFor();
  pass('Disguised image rejected');
  interrupt = true;
  await upload(await file('red'));
  await button('Retry').waitFor();
  assert.ok(await button('Save').isDisabled());
  await button('Retry').click();
  await count(1);
  pass('Lost upload acknowledgement, retry before commit');
  await upload(await file('red'));
  await form.getByText('Photo already added.').waitFor();
  await count(1);
  pass('Duplicate file suppressed');
  await boot('admin', 'admin');
  await add();
  await form.getByText(/Review pending/).click();
  await count(1);
  pass('Pending upload recovered after reload');
  await form.locator('input[type=text]').first().fill('Mock Album');
  await upload(await file('blue'));
  await count(2);
  await button('Cover').last().click();
  await button('Move earlier').last().click();
  await save();
  assert.equal(lastSave.photos.length, 2);
  assert.equal(lastSave.photos[0].id, lastSave.coverPhotoId);
  assert.equal(lastSave.status, 'draft');
  pass('Cover, order and draft saved');
  await boot('member', 'user');
  assert.equal(await page.getByText('Mock Album', { exact: true }).count(), 0);
  pass('Private draft hidden after account change');
  await page.setViewportSize({ width: 1280, height: 840 });
  await boot('admin', 'admin');
  const card = page.locator('article').filter({ hasText: 'Mock Album' });
  await card.getByRole('button', { name: 'Album actions' }).click();
  await page.getByText('Edit', { exact: true }).click();
  await form.getByText('Published', { exact: true }).click();
  await save();
  assert.equal(lastSave.status, 'published');
  pass('Desktop publication');
  await page.setViewportSize({ width: 390, height: 844 });
  await boot('member', 'user');
  await card.locator('img').evaluate((el) => el.decode());
  await card.getByText('Mock Album', { exact: true }).click();
  const detail = page.locator('section[aria-label="Mock Album"]');
  await detail.locator('img').first().click();
  const stage = page.getByTestId('lightbox-stage');
  await stage.waitFor();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="lightbox-stage"] img[style]')?.naturalWidth === 900,
  );
  pass('Mobile thumbnail opens full-size image');
  const cdp = await context.newCDPSession(page);
  const touch = (type, ...xs) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: xs.map((x, id) => ({ id, x, y: 410 })) });
  await touch('touchStart', 315);
  await touch('touchMove', 210);
  await touch('touchMove', 65);
  await touch('touchEnd');
  await page
    .getByTestId('lightbox-counter')
    .filter({ hasText: /2\s*\/\s*2/ })
    .waitFor();
  pass('Touch swipe advances photo');
  await page.waitForTimeout(300);
  await touch('touchStart', 150, 240);
  await touch('touchMove', 125, 265);
  await touch('touchMove', 65, 325);
  await touch('touchEnd');
  await page.waitForFunction(
    () =>
      Number(
        document
          .querySelector('[data-testid="lightbox-stage"] img[style]')
          ?.style.transform.match(/scale\(([\d.]+)/)?.[1],
      ) > 1.3,
  );
  pass('Two-touch pinch zooms');
  await page.keyboard.press('Escape');
  await stage.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  pass('Viewer closes without browser errors');
  console.log('Gallery browser cases', passed);
} finally {
  await browser?.close();
  await server.close();
  await backend.close();
}
