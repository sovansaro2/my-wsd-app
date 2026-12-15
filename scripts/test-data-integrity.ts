import assert from 'node:assert/strict';
import { digest, inspectBackup, makeBackup } from '../shared/backup';
import { readBackup } from '../server/backupSnapshot';
import { completeRead } from '../shared/completeRead';
import { localDay, reconcile, riel, validWrite } from '../shared/ledger';
import { executeExcelImportBatch } from '../server/excelImportEngine';
import {
  parseSmartAmount,
  parseSmartDate,
  parseExcelFilesToDrafts,
  extractRowsFromSheet,
} from '../src/lib/excelImportParser';
import * as XLSX from 'xlsx';

const target = crypto.randomUUID(),
  now = '2026-01-01T00:00:00Z';
const period = {
  id: target,
  name: 'បញ្ជីសីល',
  created_at: now,
  previous_balance: 100,
  date_range_text: null,
};
const record = {
  id: crypto.randomUUID(),
  description: 'សុខ',
  amount: 250,
  type: 'income',
  seil_id: target,
  record_date: '2026-02-28',
  note: null,
  created_at: now,
  notify_public: false,
  is_high_level: false,
};
const data = {
  seil_periods: [period],
  financial_records: [record],
  name_list_records: [],
  name_list_categories: [],
  profiles: [],
};
let passed = 0;
async function test(name: string, fn: () => unknown) {
  await fn();
  passed++;
  console.log(name);
}
function reader(list: any[], limit = 1) {
  return {
    order() {
      return this;
    },
    range(start: number, end: number) {
      return { data: list.slice(start, Math.min(start + limit, end + 1)), count: list.length };
    },
  };
}
async function main() {
  const valid = await makeBackup(data);
  await test('Manifest survives JSON round trip', async () =>
    assert.equal((await inspectBackup(JSON.parse(JSON.stringify(valid)))).counts.financial_records, 1));
  for (const [label, change] of Object.entries({
    version: (x: any) => (x.version = 1),
    missing: (x: any) => delete x.data.profiles,
    count: (x: any) => x.counts.seil_periods++,
    orphan: (x: any) => (x.data.financial_records[0].seil_id = crypto.randomUUID()),
    duplicate: (x: any) => {
      x.data.seil_periods.push(period);
      x.counts.seil_periods++;
    },
    date: (x: any) => (x.data.financial_records[0].record_date = '2026-02-30'),
    currency: (x: any) => (x.currency = 'USD'),
    unknown: (x: any) => (x.data.seil_periods[0].other = true),
  })) {
    await test('Reject ' + label, async () => {
      const { sha256, ...payload } = structuredClone(valid);
      change(payload);
      await assert.rejects(inspectBackup({ ...payload, sha256: await digest(payload) }));
    });
  }
  await test('Checksum rejects valid-looking edit', () =>
    assert.rejects(inspectBackup({ ...valid, exported_at: '2026-01-01T00:00:00Z' })));
  await test('Read beyond provider cap', async () => {
    const list = Array.from({ length: 1250 }, (_, id) => ({ id: String(id) }));
    assert.deepEqual(await completeRead(reader(list, 101)), list);
  });
  await test('Truncated page fails', () => assert.rejects(completeRead(reader([record], 0))));
  await test('Repeated page fails', () => assert.rejects(completeRead(reader([record, record]))));
  await test('Query failure blocks export', () =>
    assert.rejects(
      readBackup({
        from: () => ({ select: () => ({ order() {}, range: () => ({ error: Error('synthetic') }) }) }),
      }),
    ));
  await test('Snapshot drift fails', async () => {
    let turn = 0;
    await assert.rejects(
      readBackup({
        from: (key: keyof typeof data) => ({
          select: () => reader(key === 'seil_periods' ? [{ ...period, name: String(++turn) }] : data[key]),
        }),
      }),
      /changed/,
    );
  });
  await test('Stable five-table export', async () => {
    const result = await readBackup({
      from: (key: keyof typeof data) => ({ select: () => reader(data[key]) }),
    });
    assert.deepEqual(result.data, data);
  });
  await test('Khmer and KHR', () => assert.equal(parseSmartAmount('១២,០០០៛'), 12000));
  await test('Foreign currency and invalid amounts', () => {
    for (const bad of ['USD 10', '$5', '-10', '12,00', '4foo', '០.៥', '100.99'])
      assert.equal(parseSmartAmount(bad), 0);
  });
  await test('Calendar validity', () => {
    assert.equal(parseSmartDate('២៩/០២/២០២៤'), '2024-02-29');
    assert.equal(parseSmartDate('2026-02-31'), null);
  });
  await test('Corrupted workbook', async () => {
    const r = await parseExcelFilesToDrafts([new File(['broken'], 'bad.xlsx')], 'seil', [], []);
    assert(!r.drafts.length && r.warnings.length);
  });
  const book = XLSX.utils.book_new();
  const grid = [
    ['ឈ្មោះ', 'ចំនួនប្រាក់', 'កាលបរិច្ឆេទ', 'ប្រភេទ'],
    ['សុខ', '១២០០', '2026-01-01', 'ចំណូល'],
    ['សៅ', '$50', '2026-01-01', 'ចំណូល'],
    ['សរុប', 1250, '', ''],
    ['សុខ', '១២០០', '2026-01-01', 'ចំណូល'],
    ['សុខ', 20, '2026-02-30', 'ចំណាយ'],
  ];
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(grid), 'បញ្ជីសីល');
  const {
    drafts: [draft],
  } = await parseExcelFilesToDrafts(
    [new File([XLSX.write(book, { bookType: 'xlsx', type: 'array' })], 'test.xlsx')],
    'seil',
    [],
    [],
  );
  await test('Real workbook row numbers and Khmer totals', () => {
    const result = extractRowsFromSheet(draft);
    assert.equal(result.totalIncome, 1200);
    assert.equal(result.skippedSummaryRows, 1);
    assert.deepEqual(result.issues.map((x) => x.row).sort(), [3, 5, 6]);
  });
  await test('Excluded name cannot become amount', () =>
    assert(
      extractRowsFromSheet({ ...draft, columns: draft.columns.filter((c) => c.role !== 'name') }).columnError,
    ));
  const saved: any[] = [record];
  let writes = 0,
    drop = false;
  const client: any = {
    from: () => ({
      select: () => ({ eq: () => ({ ...reader(saved), single: () => ({ data: period }) }) }),
      insert: (batch: any[]) => {
        writes++;
        if (batch.some((row) => saved.some((x) => x.id === row.id))) return { error: { code: '23505' } };
        saved.push(...batch);
        if (drop) throw Error('lost receipt');
        return { count: batch.length };
      },
    }),
  };
  const row = { name: record.description, type: 'income', amount: 250, record_date: record.record_date };
  const sheet = { targetType: 'seil', sheetTitle: 'data', mode: 'append_new', targetId: target, rows: [row] };
  const submit = (...sheets: any[]) => executeExcelImportBatch(client, client, { sheets });
  for (const [title, bad] of Object.entries({
    replace: { ...sheet, mode: 'replace_existing' },
    create: { ...sheet, mode: 'create_new' },
    duplicate: { ...sheet, rows: [row, row] },
    badDate: { ...sheet, rows: [{ ...row, record_date: '2026-02-31' }] },
    mixed: { ...sheet, rows: [row, { ...row, amount: 1.5 }] },
    usd: { ...sheet, currency: 'USD' },
    type: { ...sheet, rows: [{ ...row, type: undefined }] },
  })) {
    await test('Block ' + title, async () => {
      assert((await submit(bad)).status >= 400);
      assert.equal(writes, 0);
    });
  }
  await test('No mixed sheet commits', async () => {
    assert.equal((await submit(sheet, sheet)).status, 400);
    assert.equal(writes, 0);
  });
  const next = { ...sheet, rows: [row, { ...row, record_date: '2026-03-01' }] };
  await test('Match existing entry but preserve different date', async () => {
    const r = await submit(next);
    assert.equal(r.body.summary?.totalSkippedDuplicates, 1);
    assert.equal(r.body.summary.totalInserted, 1);
    assert.equal(writes, 1);
  });
  await test('Repeated sheet is a no-op', async () => {
    assert.equal((await submit(next)).body.summary?.totalInserted, 0);
    assert.equal(writes, 1);
  });
  await test('Interrupted import reconciles on retry', async () => {
    drop = true;
    const other = { ...sheet, rows: [{ ...row, name: 'ថ្មី' }] };
    await assert.rejects(submit(other), /lost receipt/);
    drop = false;
    assert.equal((await submit(other)).body.summary?.totalInserted, 0);
    assert.equal(saved.length, 3);
  });
  const ledger = [
    { ...record, record_date: '2025-12-31' },
    { ...record, id: 'q1', type: 'expense', amount: 20, record_date: '2026-03-31' },
    { ...record, id: 'q2', amount: 55, record_date: '2026-04-01' },
  ];
  await test('Q1 carry and breakdown agree', () => {
    const q = reconcile([period], ledger, '2026', '1');
    assert.deepEqual(
      [
        q.beginning_balance,
        q.total_income,
        q.total_expense,
        q.ending_balance,
        q.monthly_data.length,
        q.monthly_data[2].expense,
        q.seil_breakdown[0].expense,
      ],
      [350, 0, 20, 330, 3, 20, 20],
    );
  });
  await test('Q2 opens at Q1 close', () => {
    const q = reconcile([period], ledger, '2026', '2');
    assert.deepEqual([q.beginning_balance, q.ending_balance, q.monthly_data[0].income], [330, 385, 55]);
  });
  await test('Starting cash and separate period carry are counted once', () => {
    const second = { ...period, id: 'second', previous_balance: 350 };
    const q = reconcile(
      [period, second],
      [record, { ...record, id: 'second-row', seil_id: 'second', record_date: '2026-03-12', amount: 12 }],
      '2026',
    );
    assert.deepEqual(
      [q.beginning_balance, q.total_income, q.ending_balance, q.carried_adjustment],
      [100, 262, 362, 0],
    );
  });
  await test('Large sheet makes one write and no chunk commits', async () => {
    const before = writes;
    const r = await submit({
      ...sheet,
      rows: Array.from({ length: 300 }, (_, n) => ({ ...row, name: 'ឈ្មោះ ' + n })),
    });
    assert.equal(r.body.summary?.totalInserted, 300);
    assert.equal(writes, before + 1);
  });
  await test('No duplicate ledger IDs', () => assert.throws(() => reconcile([period], [record, record])));
  await test('Cambodia midnight', () => assert.equal(localDay('2025-12-31T17:00:00Z'), '2026-01-01'));
  await test('No silent rounding or overflow', () => {
    assert.throws(() => riel(0.99));
    assert.throws(() => riel(Number.MAX_SAFE_INTEGER + 1));
    assert(!validWrite({ currency: 'USD', amount: 5 }));
  });
  console.log('Summary: ' + passed + ' passed');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
