import {readBackup} from '../../server/backupSnapshot';
import {sha256} from '../../shared/backup';
import {localDay} from '../../shared/ledger';
import { Hono } from 'hono';
import ExcelJS from 'exceljs';
import type { HonoBindings } from '../types';
import { getDirectAdminClient, getSupabaseAdmin } from '../lib/supabase';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { executeExcelImportBatch, executeResetFinancialData } from '../../server/excelImportEngine';

import { boundedBody } from '../lib/boundedBody';
import {atomic} from '../../server/atomic';
import {getWorkerSupabaseDiagnostics} from '../lib/supabase';

const backupRoutes = new Hono<HonoBindings>();
backupRoutes.post('/atomic',requireAuth,requireAdmin,async c=>{
  c.header('Cache-Control','private, no-store');
  let body: unknown;
  try {
    const bytes = await boundedBody(c.req.raw, 10 * 1024 * 1024);
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    return c.json({ detail: 'ឯកសារនាំចូលមិនត្រឹមត្រូវ ឬធំពេក' }, error instanceof RangeError ? 413 : 400);
  }
  const diagnostics = getWorkerSupabaseDiagnostics(c.env);
  const reply = await atomic(body, {
    user: c.get('user'),
    mode: diagnostics.environment === 'dev' ? c.env.WSD_ATOMIC_MODE ?? c.env.WSD_DEV_ATOMIC : c.env.WSD_ATOMIC_MODE,
    approvedProductionRef: c.env.WSD_PHASE05_RELEASE_REF,
    diagnostics,
    client: () => getSupabaseAdmin(c.env),
  });
  return c.json(reply.body,reply.status);
});

backupRoutes.get('/data', requireAuth, requireAdmin, async (c) => {
  try {
    const supabaseAdmin = getSupabaseAdmin(c.env);
    const user = c.get('user');
    c.header('Cache-Control','private, no-store');
    return c.json(await readBackup(supabaseAdmin));
  } catch (error: any) {
    return c.json({ detail: 'មិនអាចផ្ទៀងផ្ទាត់ទិន្នន័យបាន សូមសាកម្ដងទៀត' }, 500);
  }
});

backupRoutes.get('/excel', requireAuth, requireAdmin, async (c) => {
  try {
    const supabaseAdmin = getSupabaseAdmin(c.env);
    const user = c.get('user');
    const {data:{seil_periods:seils,financial_records:financials,name_list_categories:categories,
      name_list_records:nameLists,profiles}} = await readBackup(supabaseAdmin);

    const seilMap: Record<string, string> = {};
    seils.forEach((s) => {
      seilMap[s.id] = s.date_range_text ? `${s.name} (${s.date_range_text})` : s.name;
    });

    const catMap: Record<string, string> = {};
    categories.forEach((cat) => {
      catMap[cat.id] = cat.name;
    });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Wat Snay Duoc App';
    workbook.created = new Date();

    const wsOverview = workbook.addWorksheet('ព័ត៌មានទូទៅ');
    wsOverview.columns = [
      { header: 'មុខទំនិញ / Information', key: 'key', width: 35 },
      { header: 'ព័ត៌មានលម្អិត / Details', key: 'value', width: 45 },
    ];
    wsOverview.addRows([
      { key: 'ឈ្មោះប្រព័ន្ធ', value: 'កម្មវិធីគ្រប់គ្រងទិន្នន័យ វត្តស្នាយដួច (WSD Data Management)' },
      { key: 'កាលបរិច្ឆេទបម្រុងទុក', value: new Date().toLocaleString() },
      { key: 'អ្នកទាញយក', value: user?.email || 'Admin' },
      { key: 'ចំនួនបញ្ជីសីលសរុប', value: seils.length },
      { key: 'ចំនួនកំណត់ត្រាហិរញ្ញវត្ថុ', value: financials.length },
      { key: 'ចំនួនប្រភេទបញ្ជីផ្សេងៗ', value: categories.length },
      { key: 'ចំនួនកំណត់ត្រាសប្បុរសជន', value: nameLists.length },
      { key: 'ចំនួនគណនីក្នុងប្រព័ន្ធ', value: profiles.length },
    ]);

    const wsFin = workbook.addWorksheet('ចំណូល-ចំណាយ');
    wsFin.columns = [
      { header: 'ល.រ', key: 'index', width: 8 },
      { header: 'កាលបរិច្ឆេទ', key: 'date', width: 15 },
      { header: 'បញ្ជីសីល', key: 'seil', width: 28 },
      { header: 'ប្រភេទ', key: 'type', width: 12 },
      { header: 'បរិយាយ / ឈ្មោះ', key: 'desc', width: 35 },
      { header: 'ចំនួនទឹកប្រាក់ (រៀល)', key: 'amount', width: 22 },
      { header: 'ទីកន្លែង / កំណត់សម្គាល់', key: 'note', width: 25 },
    ];
    financials.forEach((f, i) => {
      wsFin.addRow({
        index: i + 1,
        date: f.record_date || (f.created_at ? localDay(f.created_at) : ''),
        seil: seilMap[f.seil_id] || 'មិនស្គាល់',
        type: f.type === 'income' ? 'ចំណូល' : 'ចំណាយ',
        desc: f.description,
        amount: Number(f.amount) || 0,
        note: f.note || '',
      });
    });

    const wsDonors = workbook.addWorksheet('បញ្ជីសប្បុរសជន');
    wsDonors.columns = [
      { header: 'ល.រ', key: 'index', width: 8 },
      { header: 'ប្រភេទបញ្ជី', key: 'category', width: 28 },
      { header: 'ឈ្មោះសប្បុរសជន', key: 'name', width: 30 },
      { header: 'ចំនួនបច្ច័យ (រៀល)', key: 'amount', width: 22 },
      { header: 'ទីកន្លែង / កំណត់សម្គាល់', key: 'note', width: 25 },
      { header: 'អ្នកទំនាក់ទំនង', key: 'referrer', width: 20 },
      { header: 'កាលបរិច្ឆេទ', key: 'date', width: 15 },
    ];
    nameLists.forEach((r, i) => {
      wsDonors.addRow({
        index: i + 1,
        category: catMap[r.category_id] || 'បញ្ជីផ្សេងៗ',
        name: r.name,
        amount: Number(r.amount) || 0,
        note: r.note || '',
        referrer: r.referrer || '',
        date: r.created_at ? localDay(r.created_at) : '',
      });
    });

    const wsSeils = workbook.addWorksheet('បញ្ជីសីល');
    wsSeils.columns = [
      { header: 'ល.រ', key: 'index', width: 8 },
      { header: 'ឈ្មោះបញ្ជីសីល', key: 'name', width: 25 },
      { header: 'ចន្លោះកាលបរិច្ឆេទ', key: 'date_range', width: 25 },
      { header: 'សមតុល្យលើកមុន (រៀល)', key: 'prev_balance', width: 25 },
      { header: 'កាលបរិច្ឆេទបង្កើត', key: 'created_at', width: 15 },
    ];
    seils.forEach((s, i) => {
      wsSeils.addRow({
        index: i + 1,
        name: s.name,
        date_range: s.date_range_text || '',
        prev_balance: Number(s.previous_balance) || 0,
        created_at: s.created_at ? localDay(s.created_at) : '',
      });
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const nowStr = new Date().toISOString().split('T')[0];
    const filename = `WSD_Report_${nowStr}.xlsx`;

    return new Response(buffer as ArrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Cache-Control':'private, no-store',
        'X-WSD-SHA256':await sha256(buffer as ArrayBuffer),
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error: any) {
    return c.json({ detail: 'មិនអាចផ្ទៀងផ្ទាត់ទិន្នន័យបាន សូមសាកម្ដងទៀត' }, 500);
  }
});

backupRoutes.post('/import-excel', requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const result = await executeExcelImportBatch(
      getSupabaseAdmin(c.env),
      getDirectAdminClient(c.env),
      body
    );
    return c.json(result.body, result.status as any);
  } catch (error: any) {
    return c.json({ detail: 'មិនអាចបញ្ជាក់ការនាំចូលបាន សូមផ្ទៀងផ្ទាត់មុនសាកម្ដងទៀត' }, 500);
  }
});

backupRoutes.post('/reset-all', requireAuth, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const result = await executeResetFinancialData(
      getSupabaseAdmin(c.env),
      getDirectAdminClient(c.env),
      body
    );
    return c.json(result.body, result.status as any);
  } catch (error: any) {
    return c.json({ detail: error.message || 'Reset failed' }, 500);
  }
});

export default backupRoutes;
