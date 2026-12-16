import assert from 'node:assert/strict';
export async function checkAtomic(page, origin, pass) {
  const target = crypto.randomUUID();
  const calls = [];
  const ticket = 'b'.repeat(64);
  await page.route('**/api/name-lists/categories', (r) =>
    r.fulfill({ json: [{ id: target, name: 'Synthetic' }] }),
  );
  await page.route('**/api/backup/atomic', (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    const sheet = body.batch?.sheets[0];
    const action = sheet?.mode || 'restore';
    const applied = !!body.confirm;
    const result = {
      ticket,
      action,
      applied,
      label: sheet?.newFolderName || body.destination || null,
      oldCount: action === 'create_new' ? 0 : 2,
      insertedCount: 1,
      folderId: sheet ? target : null,
    };
    return route.fulfill({ json: { canApply: true, result } });
  });
  const backup = await page.evaluate(async (id) => {
    sign('dara');
    localStorage.active_tab = 'account';
    const { makeBackup } = await import('/shared/backup.ts');
    return makeBackup({
      profiles: [],
      seil_periods: [],
      financial_records: [],
      name_list_records: [],
      name_list_categories: [{ id, name: 'Test', description: null, created_at: new Date().toISOString() }],
    });
  }, target);
  await page.goto(origin);
  page.setDefaultTimeout(12000);
  await page.getByText('បម្រុងទុកទិន្នន័យ', { exact: true }).first().click();
  await page
    .getByLabel('ពិនិត្យ JSON')
    .setInputFiles({
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  await page.getByText(/ខ្ញុំបានពិនិត្យចំនួន/).click();
  const review = page.getByText('ពិនិត្យជាមួយម៉ាស៊ីនមេ DEV');
  async function dialog(button, accept) {
    const wait = page.waitForEvent('dialog');
    const clicked = button.click();
    const d = await wait;
    assert.equal(d.type(), 'confirm');
    await (accept ? d.accept() : d.dismiss());
    await clicked;
  }
  await dialog(review, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].confirm, undefined);
  pass('Cancel restore sends preview only');
  await dialog(review, true);
  await page.getByText('បានស្ដារទិន្នន័យអាជីវកម្ម').waitFor();
  assert.deepEqual(calls[2], { ...calls[1], confirm: ticket });
  pass('Restore confirmation bound to preview');
  await page.getByText('នាំចូល', { exact: true }).last().click();
  await page
    .locator('input[type=file][accept*=".csv"]')
    .first()
    .setInputFiles({
      name: 'test.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('ឈ្មោះ,ចំនួនប្រាក់,កាលបរិច្ឆេទ\nសុខ,១២០០,2026-01-01\nសរុប,1200,'),
    });
  const mode = page.getByLabel('វិធីនាំចូល');
  await mode.selectOption('replace_existing');
  await page
    .locator('select')
    .filter({ has: page.locator('option', { hasText: 'Synthetic' }) })
    .first()
    .selectOption(target);
  const button = page.getByText('ពិនិត្យមុននាំចូល', { exact: true });
  await dialog(button, false);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].destination, 'Synthetic');
  assert.equal(calls[3].batch.sheets[0].targetId, target);
  pass('Replacement cancellation leaves destination untouched');
  await mode.selectOption('create_new');
  await page.getByLabel('ឈ្មោះបញ្ជីថ្មី').fill('ថ្មី');
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/backup/atomic') && !!r.request().postDataJSON().confirm,
  );
  await dialog(button, true);
  await response;
  assert.deepEqual(calls[5], { ...calls[4], confirm: ticket });
  assert.equal(calls[5].batch.sheets[0].targetId, undefined);
  assert.equal(calls[5].batch.sheets[0].newFolderName, 'ថ្មី');
  pass('New list sends no old destination ID');
}
