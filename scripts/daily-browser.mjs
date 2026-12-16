import ExcelJS from 'exceljs';
import { readFile } from 'node:fs/promises';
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
  const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => console.error(e.message.slice(0, 120)));
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('503')) errors.push(m.text().slice(0, 110));
  });
  const name = 'លោក សុខ ដារ៉ា និងលោកស្រី សុភា ព្រមទាំងក្រុមគ្រួសារ 2026';
  const donation = {
    id: 'a',
    source_type: 'category',
    source_id: 'c',
    name,
    amount: 125000,
    date: '2026-01-01',
    source_name: 'Test',
  };
  const period = { id: 's', name: 'Test period', date_range_text: '1/1', previous_balance: 0 };
  const event = {
    event_date: '2026-01-01',
    event_time: '09:15',
    id: 'e',
    title: 'ពិធីសាកល្បង',
    event_type: 'ceremony',
  };
  let fail = false;
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    if (url.endsWith('/fixture'))
      return route.fulfill({ contentType: 'text/html', body: '<meta charset="UTF-8"><main></main>' });
    if (!url.startsWith(origin + 'api/')) return route.continue();
    const path = new URL(url).pathname;
    if (fail && path === '/api/name-lists/categories')
      return route.fulfill({ status: 503, json: { detail: 'test' } });
    const json =
      {
        '/api/auth/me': { id: 'alice', role: 'admin', has_balance_pin: true },
        '/api/health': { environment: 'dev', supabase_project_ref: ref },
        '/api/name-lists/categories': [{ id: 'c', name: 'Test' }],
        '/api/name-lists/donors-100k': [donation],
        '/api/seil-periods': [period, period],
        '/api/events': [event, event],
        '/api/financial-records': [
          {
            id: 'f',
            seil_id: 's',
            type: 'income',
            description: name,
            amount: 125000,
            record_date: '2026-01-01',
          },
        ],
        '/api/name-lists/search-donors': {
          donors: [
            { name, records: [donation, donation, { ...donation, id: 'b', amount: 300, name: 'Other' }] },
          ],
        },
      }[path] || [];
    return route.fulfill({ json });
  });
  await page.clock.setFixedTime(new Date('2025-12-31T17:01:00Z'));
  await page.goto(origin + 'fixture');
  await page.evaluate(async (ref) => {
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
    sign('alice');
    window.mount = (await import('/scripts/daily-fixture.mjs')).mount;
  }, ref);
  const render = (name, props = {}) => page.evaluate(([name, props]) => mount(name, props), [name, props]);
  const text = (s) => page.getByText(s, { exact: true }).first();
  const download = async (button) => {
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 25000 }), button.click()]);
    return readFile(await file.path());
  };
  await render('Dashboard', { userRole: 'user' });
  await text('ព័ត៌មានបញ្ជី').waitFor();
  assert.equal(await text('របាយការណ៍').count(), 0);
  assert.match(await page.locator('section[aria-label="ព័ត៌មានបញ្ជី"]').innerText(), /សរុប\s*២/);
  pass('Unique dashboard counts and restricted reports');
  await text('125,000 ៛').waitFor();
  pass('Public high-tier gift amount visible');
  await text('សប្បុរសជន').click();
  assert.equal(await page.evaluate(() => window.navigationTarget), 'benefactors');
  pass('Dashboard navigation');
  fail = true;
  await render('Dashboard', { userRole: 'admin' });
  const retry = page.getByText(/ទិន្នន័យមិនទាន់ពេញលេញ/);
  await retry.waitFor();
  fail = false;
  await retry.click();
  await text('របាយការណ៍').waitFor();
  await text('ព័ត៌មានបញ្ជី').waitFor();
  pass('Failed list request and retry');
  await page.setViewportSize({ width: 390, height: 844 });
  await render('BuddhistCalendar', { userRole: 'user' });
  await text(event.title).waitFor();
  assert.equal(await page.getByText(event.title, { exact: true }).count(), 1);
  assert.equal(
    await page.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith('cached_monastery_events'))),
    false,
  );
  pass('Cambodian upcoming event and no raw contact mirror');
  await render('BenefactorsPage', { userRole: 'user' });
  await text('Other').waitFor();
  await page.locator('input').first().fill('១២៥,០០០');
  await text('Other').waitFor({ state: 'hidden' });
  assert.equal(await page.getByText(name, { exact: true }).count(), 1);
  pass('Mobile Khmer amount search and unique donor rows');
  await render('CeremonyExpenseReportModal', {
    isOpen: true,
    categoryName: 'សាកល្បង',
    records: Array.from({ length: 60 }, (_, i) => ({
      id: String(i),
      name: name + ' ' + i,
      amount: i + 1,
      referrer: 'សុភា',
    })),
  });
  await page.locator('#ceremony-expense-a5-sheet').waitFor();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await download(text('Excel')));
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.getCell('A2').value, 'របាយការណ៍បច្ច័យ');
  assert.equal(sheet.getCell('B6').value, name + ' 0');
  assert.equal(sheet.getCell('D66').value, 1830);
  assert.equal(sheet.getCell('D6').font.name, 'Rajdhani');
  assert.equal(sheet.getCell('B6').font.name, 'Battambang');
  pass('Read back XLSX title, Khmer row, numeric total and fonts');
  const pdf = await download(text('PDF (A5)'));
  const pages = (bytes) => bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length;
  assert.ok(pages(pdf) > 1);
  pass('Long A5 PDF paginates');
  await page.setViewportSize({ width: 1380, height: 920 });
  await page.evaluate(() => {
    window.print = () =>
      (window.printed = document.querySelectorAll('body > .wsd-print [data-expense]').length);
  });
  await page.locator('[title="បោះពុម្ពស្លឹក A5"]').click();
  await page.waitForFunction(() => window.printed === 60);
  assert.equal(await page.locator('.wsd-print').count(), 0);
  pass('Print projection contains all records and unmounts');
  await render('OfficialReportPrintModal', {
    isOpen: true,
    selectedYear: 2026,
    selectedQuarter: '1',
    data: {
      total_income: 500,
      total_expense: 200,
      net_balance: 300,
      income_count: 1,
      expense_count: 1,
      monthly_data: [],
    },
  });
  const official = page.locator('#official-print-document');
  await official.waitFor();
  assert.match(await official.innerText(), /១៣ កើត ខែបុស្ស/);
  await page.emulateMedia({ media: 'print' });
  // Keep a copy after the print handler returns so Chrome can render the print medium to PDF.
  await page.evaluate(async () => {
    let copy, css;
    window.print = () => {
      copy = document.querySelector('body > .wsd-print').cloneNode(true);
      css = document.head.lastElementChild.cloneNode(true);
    };
    const { printDocument } = await import('/src/lib/documentOutput.ts');
    await printDocument(document.querySelector('#official-print-document'), 'A4');
    document.body.append(copy);
    document.head.append(css);
    window.finishPrint = () => {
      copy.remove();
      css.remove();
    };
  });
  const printed = await page.pdf({ preferCSSPageSize: true });
  assert.equal(pages(printed), 1);
  assert.match(printed.toString('latin1'), /\/MediaBox \[0 0 59[45]\.\d+ 84[12]\.\d+\]/);
  await page.evaluate(() => window.finishPrint());
  await page.emulateMedia({ media: 'screen' });
  pass('Official report prints on A4 in Chrome');
  await render('InvitationLetter');
  await page
    .locator('.print-section')
    .getByText(/១៣ កើត ខែបុស្ស/)
    .first()
    .waitFor();
  const invitation = await download(page.locator('[title="ទាញយក PDF A5"]').first());
  assert.equal(pages(invitation), 1);
  assert.match(invitation.toString('latin1'), /\/MediaBox \[0 0 419\.5\d* 595\.2\d*\]/);
  pass('Desktop lunar invitation and PDF download');
  await render('Records', { userRole: 'admin' });
  await text(period.name).click();
  await page.locator('[title="ប័ណ្ណអនុមោទនា"]').first().click();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const title = page.locator('h3').filter({ hasText: name }).first();
  await title.waitFor();
  assert.ok(
    await title.evaluate(
      (n) => n.scrollWidth <= n.clientWidth && getComputedStyle(n).fontFamily.includes('Moul'),
    ),
  );
  const png = await download(text('ទាញយក'));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 794 * 2);
  pass('Certificate from synthetic income record');
  assert.deepEqual(
    await page.evaluate(async () => {
      const { getReports } = await import('/src/lib/reportUtils.ts');
      const { getCertificates } = await import('/src/lib/certificateUtils.ts');
      const { getSavedInvitationLetters } = await import('/src/lib/invitationLetterUtils.ts');
      const counts = async () => [
        (await getReports()).length,
        (await getCertificates()).length,
        (await getSavedInvitationLetters()).length,
      ];
      const mine = await counts();
      sign('bob');
      return [mine, await counts()];
    }),
    [
      [2, 1, 1],
      [0, 0, 0],
    ],
  );
  pass('Saved documents partitioned across accounts');
  assert.equal(
    await page.evaluate(async () => {
      const { shareOrDownloadFile } = await import('/src/lib/reportUtils.ts');
      const { shareOrDownloadCertificate } = await import('/src/lib/certificateUtils.ts');
      const { shareOrDownloadPdf } = await import('/src/lib/invitationLetterUtils.ts');
      let clicks = 0;
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
      navigator.canShare = () => true;
      navigator.share = async () => {
        throw new DOMException('cancelled', 'AbortError');
      };
      HTMLAnchorElement.prototype.click = () => clicks++;
      for (const share of [shareOrDownloadFile, shareOrDownloadCertificate, shareOrDownloadPdf])
        await share(new Blob(['test']), 'test.pdf');
      return clicks;
    }),
    0,
  );
  pass('Cancelled mobile shares do not download');
  assert.deepEqual(
    await page.evaluate(async (event) => {
      const { checkAndNotifyUpcomingLocally: notify } = await import('/src/lib/pushNotifications.ts');
      let count = 0;
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { getRegistration: async () => ({ active: { postMessage: () => count++ } }) },
      });
      window.Notification = { permission: 'denied' };
      localStorage.wsd_calendar_push_enabled = '1';
      await notify([event]);
      const denied = count;
      Notification.permission = 'granted';
      await notify([event, event]);
      return [denied, count];
    }, event),
    [0, 1],
  );
  pass('Denied and granted notification permissions');
  assert.deepEqual(errors, []);
  console.log('Daily browser cases', passed);
} finally {
  await browser?.close();
  await server.close();
}
