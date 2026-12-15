import assert from 'node:assert/strict';

export async function checkDataFlows(page, phone, origin, pass) {
  const sent = [];
  const target = crypto.randomUUID();
  let submission;
  await page.route('**/api/name-lists/categories', (route) =>
    route.fulfill({ json: [{ name: 'synthetic', id: target }] }),
  );
  await page.route('**/api/backup/**', (route) => {
    sent.push(route.request().method());
    if (route.request().method() === 'POST') {
      submission = route.request().postDataJSON();
      return route.fulfill({
        json: {
          success: true,
          summary: { succeededSheets: 1, failedSheets: 1, totalInserted: 1, totalSkippedDuplicates: 0 },
          results: [{ status: 'success' }],
        },
      });
    }
    return route.fulfill({ json: { data: {} } });
  });
  assert.equal(
    await phone.evaluate(async () => {
      sign('alice');
      try {
        await api.importExcelBatch({ sheets: [] });
        return false;
      } catch (error) {
        return error.message.includes('ជួររង់ចាំ');
      } finally {
        sign('dara');
      }
    }),
    true,
  );
  pass('Pending offline work blocks imports before transport');
  const valid = await phone.evaluate(async () => {
    const { makeBackup } = await import('/shared/backup.ts');
    localStorage.active_tab = 'account';
    return makeBackup({
      profiles: [],
      financial_records: [],
      name_list_categories: [],
      name_list_records: [],
      seil_periods: [],
    });
  });
  await page.goto(origin);
  const open = page.getByText('បម្រុងទុកទិន្នន័យ', { exact: true }).first();
  await open.click();
  const input = page.getByLabel('ពិនិត្យ JSON');
  const upload = (value) =>
    input.setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(value) });
  await upload('{');
  await page.getByText(/ឯកសារខូច/).waitFor();
  assert.equal(sent.length, 0);
  pass('Corrupt JSON rejected locally');
  await upload(JSON.stringify(valid));
  await page.getByText(/ខ្ញុំបានពិនិត្យចំនួន/).click();
  await page.getByText(/គ្មានការសរសេរ/).waitFor();
  assert.equal(sent.length, 0);
  pass('Valid preview confirmation performs no restore');
  await page.keyboard.press('Escape');
  await input.waitFor({ state: 'detached' });
  await open.click();
  assert.equal(await page.getByText(/គ្មានការសរសេរ/).count(), 0);
  assert.equal(sent.length, 0);
  pass('Interrupted preview reopens without confirmation or writes');
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.getByText('ទាញយក Excel', { exact: true }).click();
  await page.getByText(/ឯកសារ Excel មិនពេញលេញ/).waitFor();
  assert.equal(downloads, 0);
  pass('Incomplete Excel response never downloads');
  await page.getByText('នាំចូល', { exact: true }).last().click();
  const csv = page.locator('input[type=file][accept*=".csv"]').first();
  await csv.setInputFiles({
    name: 'test.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('ឈ្មោះ,ចំនួនប្រាក់,កាលបរិច្ឆេទ\nសុខ,១២០០,2026-01-01\nសៅ,$50,2026-01-01\nសរុប,1250,'),
  });
  const issue = page.getByText(/ជួរទី 3 · សូមប្រើចំនួនរៀលគត់/);
  await issue.waitFor();
  await issue.getByRole('button').click();
  await issue.waitFor({ state: 'detached' });
  assert.deepEqual(sent, ['GET']);
  pass('Rejected row requires review and explicit exclusion');
  const select = page
    .locator('select')
    .filter({ has: page.locator('option', { hasText: 'synthetic' }) })
    .first();
  await select.selectOption(target);
  await page.getByRole('button', { name: /បន្ថែម \(1 ជួរ/ }).click();
  await page.getByText(/មិនអាចផ្ទៀងផ្ទាត់ការនាំចូលបាន/).waitFor();
  assert.equal(submission.sheets[0].rows.length, 1);
  assert.equal(submission.sheets[0].rows[0].amount, 1200);
  assert.equal(submission.sheets[0].mode, 'append_new');
  assert.deepEqual(sent, ['GET', 'POST']);
  pass('Valid row preserved and mixed success receipt rejected');
}
