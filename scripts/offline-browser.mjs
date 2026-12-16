import { checkDataFlows } from './data-browser.mjs';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
const ref = 'nsneeisugsqdymbadkeh';
Object.assign(process.env, {
  VITE_APP_ENV: 'dev',
  VITE_WSD_ATOMIC: process.argv.includes('--atomic')?'1':'0',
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
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const requests = [];
  const bodies = [];
  let status = 409,
    pause,
    renderUser;

  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    if (url.endsWith('/fixture')) return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
    if (!url.startsWith(origin + 'api/')) return route.continue();
    if (renderUser) {
      const path = new URL(url).pathname;
      const json =
        path === '/api/auth/me'
          ? { id: renderUser, role: 'admin', has_balance_pin: true }
          : path === '/api/health'
            ? { environment: 'dev', supabase_project_ref: ref }
            : [];
      return route.fulfill({ json });
    }
    requests.push(route.request().method() + ' ' + new URL(url).pathname);
    const data = route.request().postDataJSON() || {};
    bodies.push(data);
    if (pause) await pause;
    if (status === 0) return route.abort();
    return route.fulfill({
      status: status === 299 ? 200 : status,
      json:
        status === 299
          ? { success: false }
          : status >= 400
            ? { detail: 'conflict' }
            : { id: data.client_mutation_id || 'server', success: true },
    });
  });
  const boot = async (p = page) => {
    await p.goto(origin + 'fixture');
    await p.evaluate(async (ref) => {
      window.sign = (sub) => {
        if (!sub) return localStorage.clear();
        const jwt = (data) => btoa(JSON.stringify(data)).replace(/=/g, '');
        localStorage.access_token =
          jwt({ alg: 'HS256' }) +
          '.' +
          jwt({
            ref,
            sub,
            iss: 'https://' + ref + '.supabase.co/auth/v1',
            exp: Date.now() / 1000 + 3600,
            session_id: 'mock',
          }) +
          '.synthetic_sig';
        localStorage.cached_user_profile = JSON.stringify({ id: sub, role: 'admin' });
      };
      window.store = await import('/src/lib/offlineStore.ts');
      window.cert = await import('/src/lib/certificateUtils.ts');
      window.letters = await import('/src/lib/invitationLetterUtils.ts');
      window.env = await import('/src/lib/envIsolation.ts');
      window.scopes = await import('/src/lib/offlineScope.ts');
      window.reports = await import('/src/lib/reportUtils.ts');
      window.engine = (await import('/src/lib/syncEngine.ts')).syncEngine;
      window.api = (await import('/src/lib/apiClient.ts')).api;
    }, ref);
  };
  await boot();
  if(process.argv.includes('--atomic')){
    renderUser='dara';
    const {checkAtomic}=await import('./atomic-browser.mjs');
    await checkAtomic(page,origin,pass);
  }else await checkOffline();
  async function checkOffline(){
  const observed = await page.evaluate(async () => {
    sign('alice');
    await store.setCache('/api/events', [{ id: 1 }]);
    await reports.saveReport({ title: 'synthetic', type: 'image/png' });
    await api.updateEvent('server', { title: 'edit' }).catch(() => {});
    sign('bob');
    const visible = [
      (await store.getOutboxItems()).length,
      (await reports.getReports()).length,
      !!(await store.getCache('/api/events')),
    ];
    sign('alice');
    await engine.syncNow();
    return [...visible, (await store.getOutboxItems()).length];
  });
  assert.deepEqual(observed, [0, 0, false, 1]);
  pass('Account isolation and retention on conflict');
  assert.equal(requests.length, 1);
  const visibility = await page.evaluate(async () => {
    await cert.saveCertificate({ title: 'private' });
    await letters.saveInvitationLetter({ title: 'private' });
    scopes.scopedStorage().setItem('cached_seils', 'private');
    const read = async () => [
      (await cert.getCertificates()).length,
      (await letters.getSavedInvitationLetters()).length,
      (await reports.getReports()).length,
      await store.getPendingOutboxCount(),
      scopes.scopedStorage().getItem('cached_seils'),
    ];
    const project = env.getActiveProjectScope();
    env.setActiveProjectScope('dev:syntheticother');
    const other = await read();
    env.setActiveProjectScope(project);
    sign(null);
    const loggedOut = await read();
    sign('bob');
    const switched = await read();
    sign('alice');
    // localStorage.clear above also removed the synthetic mirror.
    return [other, loggedOut, switched, await read()];
  });
  const none = [0, 0, 0, 0, null];
  assert.deepEqual(visibility, [none, none, none, [1, 1, 1, 1, null]]);
  pass('Documents and mirrors hidden after project switch, logout and account switch');
  await page.evaluate(async () => {
    sign('bob');
    window.raw = await new Promise((resolve, reject) => {
      const open = indexedDB.open('wsd_offline_db');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    raw.onversionchange = () => raw.close();
    const tx = raw.transaction('sync_outbox', 'readwrite');
    tx.objectStore('sync_outbox').put(
      { id: 'legacy', method: 'POST', url: '/api/events', status: 'pending' },
      'legacy',
    );
    await new Promise((resolve) => (tx.oncomplete = resolve));
    await engine.syncNow();
  });
  assert.deepEqual(
    await page.evaluate(async () => {
      const list = await store.getOutboxItems();
      const req = raw.transaction('sync_outbox').objectStore('sync_outbox').get('legacy');
      return [list.length, await new Promise((resolve) => (req.onsuccess = () => resolve(req.result.id)))];
    }),
    [0, 'legacy'],
  );
  assert.equal(requests.length, 1);
  pass('Legacy queue preserved in place and never replayed');
  status = 200;
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  assert.equal(
    await page.evaluate(async () => {
      const [parent, again] = await Promise.all([
        api.createSeilPeriod({ name: 'test' }),
        api.createSeilPeriod({ name: 'test' }),
      ]);
      if (parent.id !== again.id) return -1;
      await api.createFinancialRecord({ amount: 25, seil_id: parent.id });
      await api.createFinancialRecord({ amount: 25, seil_id: parent.id }).catch(() => {});
      await engine.syncNow();
      return store.getPendingOutboxCount();
    }),
    2,
  );
  assert.equal(requests.length, 1);
  pass('Offline double-submit and repeated pending submission coalesced');
  await context.setOffline(false);
  await boot();
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await boot(phone);
  await Promise.all([page, phone].map((p) => p.evaluate(() => engine.syncNow())));
  assert.deepEqual(requests.slice(1), ['POST /api/seil-periods', 'POST /api/financial-records']);
  assert.equal(bodies.at(-1).seil_id, 'server');
  assert.equal(await page.evaluate(() => store.getPendingOutboxCount()), 0);
  pass('Restart, reconnect, two tabs, ordered parent and child sent once');
  status = 0;
  await phone.evaluate(() => api.createFinancialRecord({ amount: 30 }).catch(() => {}));
  const mutationId = bodies.at(-1).client_mutation_id;
  assert(mutationId);
  await boot(phone);
  status = 200;
  assert.equal((await phone.evaluate(() => engine.syncNow())).success, 1);
  assert.equal(bodies.at(-1).client_mutation_id, mutationId);
  pass('Lost financial receipt reuses durable UUID on restart');
  let resume;
  pause = new Promise((resolve) => (resume = resolve));
  const seen = page.waitForRequest('**/api/events');
  const operation = page.evaluate(() => api.createEvent({ title: 'in flight' }).catch(() => {}));
  await seen;
  assert.equal(
    await phone.evaluate(() =>
      api.createEvent({ title: 'in flight' }).then(
        () => false,
        () => true,
      ),
    ),
    true,
  );
  pass('Concurrent cross-tab submission blocked');
  await phone.evaluate(() => sign('carol'));
  resume();
  pause = null;
  await operation;
  assert.equal(await page.evaluate(() => store.getPendingOutboxCount()), 0);
  const count = requests.length;
  await page.evaluate(() => sign('bob'));
  await boot();
  assert.equal(
    await page.evaluate(async () => {
      await engine.syncNow();
      await engine.syncNow();
      return (await store.getOutboxItems())[0]?.review;
    }),
    true,
  );
  assert.equal(requests.length, count);
  pass('Account switch mid-request holds interrupted unkeyed POST for review');
  for (const [code, id] of [
    [404, 'missing'],
    [299, 'invalid'],
  ]) {
    status = code;
    await page.evaluate((id) => api.updateEvent(id, { title: id }).catch(() => {}), id);
  }
  assert.equal(
    await page.evaluate(async () => {
      await engine.syncNow();
      return (await store.getOutboxItems()).filter((item) => item.review).length;
    }),
    3,
  );
  assert.equal(requests.length, count + 2);
  pass('Missing PUT and negative acknowledgment stay queued');
  status = 503;
  await page.evaluate(() => api.updateEvent('server', { title: 'retry' }).catch(() => {}));
  await page.evaluate(async () => {
    await engine.syncNow(false);
    await engine.syncNow();
    await engine.syncNow();
    await engine.syncNow(false);
  });
  assert.equal(requests.length, count + 5);
  assert.equal(
    await page.evaluate(async () => (await store.getOutboxItems()).find((x) => !x.review).retryCount),
    3,
  );
  status = 200;
  assert.equal((await page.evaluate(() => engine.syncNow())).success, 1);
  pass('Backoff, bounded retries and manual recovery');
  await context.setOffline(true);
  await phone.waitForFunction(() => !navigator.onLine);
  await phone.evaluate(async () => {
    sign('dara');
    window.addEventListener('wsd-sync-completed', (e) => (window.synced = e.detail.success));
    window.stopBackground = engine.startBackgroundSyncListener();
    await api.createEvent({ title: 'automatic' });
  });
  assert.equal(await phone.evaluate(() => store.getPendingOutboxCount()), 1);
  await context.setOffline(false);
  await phone.waitForFunction(() => window.synced === 1, null, { timeout: 8000 });
  assert.equal(await phone.evaluate(() => store.getPendingOutboxCount()), 0);
  assert.equal(requests.length, count + 7);
  await phone.evaluate(() => stopBackground());
  pass('Online event resumes queue automatically');
  await context.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(async () => {
    sign('restart');
    const parent = await api.createSeilPeriod({ name: 'recovered' });
    await api.createFinancialRecord({ amount: 99, seil_id: parent.id });
  });
  await context.setOffline(false);
  const before = requests.length;
  status = 503;
  // Let the parent commit and return a transient error for its child.
  await context.route('**/api/seil-periods', (route) => route.fulfill({ json: { id: 'confirmed-parent' } }), {
    times: 1,
  });
  assert.equal((await page.evaluate(() => engine.syncNow())).success, 1);
  assert.equal(bodies.at(-1).seil_id, 'confirmed-parent');
  await boot();
  status = 200;
  assert.equal((await page.evaluate(() => engine.syncNow())).success, 1);
  assert.equal(bodies.at(-1).seil_id, 'confirmed-parent');
  assert.equal(requests.length, before + 2);
  pass('Parent receipt survives child failure and restart');
  renderUser = 'alice';
  await phone.evaluate(() => sign('alice'));
  await page.goto(origin);
  page.setDefaultTimeout(8000);
  await page
    .locator('button:visible')
    .filter({ hasText: /រង់ចាំបញ្ជូន|Outbox/ })
    .first()
    .click();
  const privateText = page.getByText('edit', { exact: true });
  await privateText.waitFor();
  await page.getByText('សូមផ្ទៀងផ្ទាត់', { exact: true }).first().waitFor();
  renderUser = 'dara';
  await phone.evaluate(() => sign('dara'));
  await privateText.waitFor({ state: 'detached' });
  assert.equal(
    await page
      .locator('button:visible')
      .filter({ hasText: /រង់ចាំបញ្ជូន|Outbox/ })
      .count(),
    0,
  );
  pass('Khmer review message and open outbox removed on cross-tab account change');
  await checkDataFlows(page,phone,origin,pass);
  }
  console.log('Offline and data browser cases', passed);
} finally {
  await browser?.close();
  await server.close();
}
