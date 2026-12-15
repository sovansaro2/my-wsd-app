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
try {
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--disable-background-networking',
      '--disable-component-update',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  for (const width of [1366, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      serviceWorkers: 'block',
      hasTouch: width < 500,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const profile = {
      id: 'mock-admin',
      role: 'admin',
      full_name: 'Test Admin',
      has_balance_pin: width > 500,
      has_password_identity: true,
      is_google_only: false,
    };
    const jwt = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const token =
      jwt({ alg: 'HS256', typ: 'JWT' }) +
      '.' +
      jwt({
        iss: 'https://' + ref + '.supabase.co/auth/v1',
        ref,
        session_id: 'mock',
        sub: profile.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
        amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }],
      }) +
      '.synthetic_sig';
    await page.addInitScript(
      ({ profile, token }) => {
        if (location.pathname === '/' && !location.hash)
          Object.assign(localStorage, {
            active_tab: 'account',
            access_token: token,
            refresh_token: 'mock',
            cached_user_profile: JSON.stringify(profile),
          });
      },
      { profile, token },
    );
    let count = 0,
      me = 0,
      setup = 0,
      amounts = 0,
      refresh = 0,
      mode = '',
      release,
      header;
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.name));
    await context.route('**/*', async (route) => {
      const u = new URL(route.request().url()),
        p = u.pathname;
      if (u.origin !== new URL(origin).origin) return route.abort();
      if (!p.startsWith('/api/')) return route.continue();
      const send = (json, status = 200) => route.fulfill({ json, status }).catch(() => {});
      if (p === '/api/auth/me') {
        me++;
        if (mode === 'offline') return route.abort();
        if (mode === 'demoted') return send({ ...profile, role: 'user' });
        if (mode === 'malformed') return send({ ...profile, has_balance_pin: null });
        if (mode === 'slow')
          await new Promise((resolve) => {
            release = resolve;
          });
        if (mode === 'refresh' && !refresh) return send({ code: 'AUTH_TOKEN_EXPIRED' }, 401);
        return send(profile);
      }
      if (p === '/api/auth/refresh') {
        refresh++;
        await new Promise((resolve) => setTimeout(resolve, 180));
        return send({ access_token: token, refresh_token: 'rotated', user: profile });
      }
      if (p.endsWith('/verify-pin')) {
        count++;
        if (mode === 'wrong') return send({ code: 'PIN_INCORRECT' }, 401);
        if (mode === 'locked') return send({ code: 'PIN_LOCKED_OUT', retry_after_seconds: 60 }, 429);
        if (mode === 'pepper') return send({ code: 'PIN_PEPPER_UNAVAILABLE' }, 503);
        if (mode === 'verify-late')
          await new Promise((resolve) => {
            release = resolve;
          });
        return send({ valid: true, pin_auth_token: 'mock-only', expires_in: mode === 'short' ? 1 : 60 });
      }
      if (p.endsWith('/balance-pin')) {
        setup++;
        profile.has_balance_pin = true;
        return send({ success: true });
      }
      if (p === '/api/financial-balance') {
        amounts++;
        header = route.request().headers()['x-wsd-pin-auth'] === 'mock-only';
        if (mode === 'late')
          await new Promise((resolve) => {
            release = resolve;
          });
        return send({
          access_scope: 'privileged',
          pin_auth_expires_at: new Date(Date.now() + 60000).toISOString(),
          balance: 987654,
          total_income: 987654,
          total_expense: 0,
        });
      }
      if (p === '/api/health')
        return send({ environment: 'dev', supabaseProjectRef: ref, isolationStatus: 'isolated' });
      return send([]);
    });
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    const show = page.locator(
      'button[title="បង្ហាញទឹកប្រាក់"]:visible,button[title="Show balance"]:visible',
    );
    const dialog = page.locator('[role=dialog]:visible').last();
    const digits = async () => {
      await page.keyboard.type('2476', { delay: 30 });
      await page.waitForTimeout(330);
    };
    try {
      await show.waitFor({ timeout: 25000 });
      await page.waitForTimeout(800);
      const before = me;
      await show.click();
      await dialog.waitFor();
      assert(me > before);
      pass(width + ' Show portal ' + (profile.has_balance_pin ? 'verify' : 'setup'));
      if (!profile.has_balance_pin) {
        await dialog.locator('input[type=password]').fill('synthetic-only');
        await dialog.locator('button[type=submit]').click();
        await page.waitForTimeout(400);
        await digits();
        await digits();
        assert.equal(setup, 1);
        pass('setup once');
      }
      if (width < 500) {
        await page.waitForTimeout(500);
        for (const n of '2476') await dialog.getByRole('button', { name: n, exact: true }).tap();
      } else await page.keyboard.type('24762476');

      await page
        .getByText(/987,654/)
        .first()
        .waitFor();
      assert.equal(count, 1);
      assert.equal(amounts, 1);
      assert(header);
      pass(width + ' single verification and balance');
      const hidden = async () => {
        await page
          .getByText(/987,654/)
          .first()
          .waitFor({ state: 'hidden' });
        await show.waitFor();
      };
      const closed = async () => dialog.waitFor({ state: 'hidden' });
      const open = async () => {
        await show.click();
        await dialog.waitFor();
        await page.waitForTimeout(350);
      };
      const invalidate = async () => page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      const storage = async (key) => {
        const tab = await context.newPage();
        await tab.goto(origin + 'api/health');
        await tab.evaluate(
          (k) =>
            k === 'access_token' ? localStorage.removeItem(k) : localStorage.setItem(k, 'changed'),
          key,
        );
        await tab.close();
      };
      await closed();
      await storage('wsd-pin-changed');
      await hidden();
      pass(width + ' cross-tab PIN replacement clears balance');
      if (width > 500) {
        for (mode of ['malformed', 'offline', 'slow', 'demoted']) {
          await show.click();
          await page.locator('[role=alert]:visible').first().waitFor({ timeout: 12000 });
          assert(await show.isEnabled());
          assert.equal(await dialog.count(), 0);
          if (mode === 'slow') release();
          pass(mode + ' status stops loading');
        }
        mode = 'refresh';
        const concurrent = page.evaluate(async () => {
          const { api } = await import('/src/lib/apiClient.ts');
          const results = await Promise.all([api.getMe(), api.getMe()]);
          return results.every((r) => r?.role === 'admin');
        });
        await open();
        assert(await concurrent);
        assert.equal(refresh, 1);
        pass('401 refresh and retry');
        for (const [scenario, pattern] of [
          ['wrong', /មិនត្រឹមត្រូវ/],
          ['locked', /ផ្អាក/],
          ['pepper', /មិនអាច/],
        ]) {
          mode = scenario;
          await digits();
          await dialog.getByRole('alert').filter({ hasText: pattern }).waitFor();
          assert.equal(amounts, 1);
          pass(scenario + ' denied');
        }
        mode = 'short';
        await digits();
        await page
          .getByText(/987,654/)
          .first()
          .waitFor();
        await hidden();
        pass('expiry clears amount');
        mode = 'verify-late';
        await open();
        await digits();
        await invalidate();
        release();
        await closed();
        await page.waitForTimeout(300);
        assert.equal(amounts, 2);
        await hidden();
        pass('late verification ignored');
        mode = 'slow';
        const previous = release;
        await show.click();
        await page.waitForTimeout(220);
        assert.notEqual(previous, release);
        await invalidate();
        release();
        await page.waitForTimeout(400);
        assert.equal(await dialog.count(), 0);
        assert(await show.isEnabled());
        pass('pagehide cancels status and rejects late response');
      }
      mode = 'late';
      await open();
      await digits();
      assert.equal(amounts, width > 500 ? 3 : 2);
      const amountRequests = amounts;
      await storage('access_token');
      release();
      await page.waitForTimeout(650);
      assert.equal(await page.getByText(/987,654/).count(), 0);
      assert.equal(await show.count(), 0);
      assert.equal(amounts, amountRequests);
      pass(width + ' cross-tab logout during retrieval');
    } catch (e) {
      console.log({ width, me, count, setup, amounts, dialogs: await dialog.count(), mode });
      throw e;
    }
    profile.role = 'user';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    assert.equal(await show.count(), 0);
    assert.equal(await page.getByText(/987,654/).count(), 0);
    pass(width + ' ordinary member has no Show');
    if (width < 500) {
      await page.evaluate(() => localStorage.removeItem('access_token'));
      await page.goto(origin + '#type=magiclink&access_token=mock-only');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !location.hash.includes('access_token'));
      assert(await page.evaluate(() => !localStorage.getItem('access_token')));
      assert.equal(await show.count(), 0);
      pass('magic link fragment scrubbed, no admin grant');
    }
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
