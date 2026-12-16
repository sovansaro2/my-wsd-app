import { completeRead } from '../shared/completeRead';
import { validDay } from '../shared/ledger';
import { digest } from '../shared/backup';
import { importKey, validLabel } from '../shared/importIdentity';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';

const MAX_SHEETS_PER_BATCH = 1;
const MAX_ROWS_PER_SHEET = 3000;
const MAX_AMOUNT = 100_000_000_000;
const DELETE_CHUNK_SIZE = 200;

const KNOWN_VILLAGES_OR_AREAS = new Set([
  'ទ្រាលើ',
  'ត្បាច',
  'តាខូយ',
  'ស្វាយពពារ',
  'ក្បាលសំរោង',
  'ត្រពាំងវិហារ',
  'ភូមិស្វាយចេក',
  'ភូមិថ្មី',
  'ភូមិស្មន់មុន្នី',
  'ភូមិក្រាំងឡង',
  'ភូមិព្រៃរបង',
]);

export function isHighTierIndividualDonor(name: string, categoryName?: string): boolean {
  if (!name) return false;
  const n = name.trim();
  if (n === 'ខ្ចី' || n === 'មិនស្គាល់ឈ្មោះ') return false;
  if (categoryName === 'លុយជាងដក') return false;
  if (categoryName?.includes('ចំណាយ') || categoryName?.includes('បញ្ជីថវិការចំណាយ')) return false;
  if (n.startsWith('ជាងអ៊ុំ')) return false;
  if (
    n.startsWith('បច្ច័យប្រចាំសីល') ||
    n.startsWith('បច្ច័យថ្ងៃសីល') ||
    n.startsWith('បច្ច័យសល់') ||
    n.includes('ចេតិយរួម')
  ) {
    return false;
  }
  if (n === 'ញាតិញោមមកពីភ្នំជីសូរ' || n === 'គេចូលតាមរយៈមេភូមិ') return false;
  if (n === 'បុណ្យ១០០ថ្ងៃ') return false;
  if (n.startsWith('វត្ត ') || n.startsWith('វត្ត')) return false;
  if (KNOWN_VILLAGES_OR_AREAS.has(n)) return false;
  if (n.startsWith('បរិស័ទភូមិ') || n.startsWith('ពុទ្ធបរិស័ទ ភូមិ') || n.startsWith('ពុទ្ធបរិស័ទ')) {
    return false;
  }
  return true;
}

const CustomTableColumnSchema = z.object({
  key: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .max(40),
  label: z.string().min(1).max(120),
  type: z.enum(['index', 'text', 'currency', 'number', 'date', 'note']),
  role: z.enum([
    'ignore',
    'name',
    'amount',
    'income',
    'expense',
    'type',
    'date',
    'note',
    'referrer',
    'custom',
  ]),
  align: z.enum(['left', 'center', 'right']),
  currencyUnit: z.enum(['KHR', 'USD']).optional(),
});

const ImportRowSchema = z
  .object({
    name: z.string().trim().min(1).max(400).refine(validLabel),
    currency: z.literal('KHR').optional(),
    amount: z.number().int().min(0).max(MAX_AMOUNT),
    note: z.string().max(600).nullable().optional(),
    referrer: z.string().max(250).nullable().optional(),
    type: z.enum(['income', 'expense']).optional(),
    record_date: z.string().refine(validDay).nullable().optional(),
    cells: z.record(z.string().max(40), z.union([z.string().max(500), z.number().finite()])).optional(),
  })
  .strict();

const ImportSheetSchema = z
  .object({
    sheetTitle: z.string().min(1).max(220),
    sourceFileName: z.string().max(260).optional(),
    targetType: z.enum(['category', 'seil']),
    mode: z.enum(['create_new', 'append_new', 'replace_existing']),
    targetId: z.string().uuid().optional(),
    newFolderName: z.string().max(220).optional(),
    newFolderDescription: z.string().max(500).optional(),
    dateRangeText: z.string().max(160).optional(),
    previousBalance: z.number().finite().min(-MAX_AMOUNT).max(MAX_AMOUNT).optional(),
    customSchema: z.array(CustomTableColumnSchema).max(25).optional(),
    currency: z.literal('KHR').optional(),
    rows: z.array(ImportRowSchema).min(1).max(MAX_ROWS_PER_SHEET),
  })
  .strict();

export const ExcelImportBatchSchema = z.object({
  confirmReplace: z.boolean().optional(),
  sheets: z.array(ImportSheetSchema).min(1).max(MAX_SHEETS_PER_BATCH),
});

export type ExcelImportBatchPayload = z.infer<typeof ExcelImportBatchSchema>;

export interface ExcelImportSheetResult {
  sheetTitle: string;
  targetType: 'category' | 'seil';
  mode: 'create_new' | 'append_new' | 'replace_existing';
  folderId: string;
  folderName: string;
  insertedCount: number;
  skippedDuplicates: number;
  replacedOldCount: number;
  totalAmount: number;
  status: 'success' | 'error';
  error?: string;
}

export async function executeExcelImportBatch(
  supabaseAdmin: SupabaseClient,
  directAdminClient: SupabaseClient,
  rawPayload: unknown,
): Promise<{
  status: number;
  body: {
    success?: boolean;
    detail?: string;
    summary?: {
      totalSheets: number;
      succeededSheets: number;
      failedSheets: number;
      totalInserted: number;
      totalSkippedDuplicates: number;
      totalReplacedOld: number;
    };
    results?: ExcelImportSheetResult[];
  };
}> {
  const parsed = ExcelImportBatchSchema.safeParse(rawPayload);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      status: 400,
      body: {
        detail: `ទិន្នន័យនាំចូលមិនត្រឹមត្រូវ (${firstIssue?.path.join('.') || 'payload'}: ${firstIssue?.message || 'invalid'})`,
      },
    };
  }

  const sheet = parsed.data.sheets[0];
  const fail = (status: number, detail: string) => ({ status, body: { success: false, detail } });
  if (sheet.mode !== 'append_new' || !sheet.targetId) {
    return fail(409, 'អាចបន្ថែមបានតែក្នុងបញ្ជីដែលមានស្រាប់');
  }
  const financial = sheet.targetType === 'seil';
  const schema = sheet.customSchema || [];
  if (
    schema.some((c) => c.currencyUnit === 'USD') ||
    new Set(schema.map((c) => c.key)).size !== schema.length
  )
    return fail(400, 'សូមផ្ទៀងផ្ទាត់ជួរឈរ និងប្រើប្រាក់រៀល');
  const invalid = sheet.rows.findIndex((r) => financial && (!r.type || r.amount === 0));
  if (invalid >= 0) return fail(400, 'ប្រភេទ ឬចំនួនប្រាក់មិនត្រឹមត្រូវ ជួរទី ' + (invalid + 1));
  const table = financial ? 'financial_records' : 'name_list_records';
  const foreign = financial ? 'seil_id' : 'category_id';
  const target = sheet.targetId.toLowerCase();
  const folder = await supabaseAdmin
    .from(financial ? 'seil_periods' : 'name_list_categories')
    .select('id,name')
    .eq('id', target)
    .single();
  if (folder.error || !folder.data || folder.data.id !== target) return fail(409, 'រកមិនឃើញបញ្ជីគោលដៅ');
  const existing = await completeRead(
    supabaseAdmin
      .from(table)
      .select(
        financial ? 'id,type,description,amount,record_date,note' : 'id,name,amount,note,referrer,metadata',
        { count: 'exact' },
      )
      .eq(foreign, target),
  );
  const known = new Set(existing.map((r) => importKey(financial, r)));
  const unique = new Set<string>();
  const candidates = [];
  const time = Date.now();
  for (const [index, row] of sheet.rows.entries()) {
    const key = importKey(financial, row);
    if (unique.has(key)) return fail(409, 'មានជួរស្ទួន សូមផ្ទៀងផ្ទាត់ជួរទី ' + (index + 1));
    unique.add(key);
    if (known.has(key)) continue;
    // Deterministic UUIDv8, scoped to table and destination. A concurrent
    // replay conflicts on the primary key and cannot overwrite a ledger row.
    const h = await digest([table, target, key]);
    const id = [
      h.slice(0, 8),
      h.slice(8, 12),
      '8' + h.slice(13, 16),
      'a' + h.slice(17, 20),
      h.slice(20, 32),
    ].join('-');
    const common = {
      id,
      [foreign]: target,
      amount: row.amount,
      note: row.note || null,
      created_at: new Date(time - index).toISOString(),
    };
    candidates.push(
      financial
        ? {
            ...common,
            type: row.type,
            description: row.name,
            record_date: row.record_date || null,
            notify_public: false,
            is_high_level: row.type === 'income' && row.amount >= 100000,
          }
        : {
            ...common,
            name: row.name,
            referrer: row.referrer || null,
            is_100k_donor: row.amount >= 100000 && isHighTierIndividualDonor(row.name, folder.data.name),
            metadata: {
              _record_date: row.record_date || null,
              _table_schema: schema,
              _cells: row.cells || {},
            },
          },
    );
  }
  if (candidates.length) {
    // One PostgREST INSERT statement. No chunk commits, delete or upsert.
    const result = await supabaseAdmin.from(table).insert(candidates, { count: 'exact' });
    if (result.error || result.count !== candidates.length)
      return fail(
        result.error?.code === '23505' ? 409 : 503,
        'មិនអាចបញ្ជាក់ការនាំចូលបាន សូមផ្ទៀងផ្ទាត់មុនសាកម្ដងទៀត',
      );
  }
  const skipped = sheet.rows.length - candidates.length;
  const result: ExcelImportSheetResult = {
    sheetTitle: sheet.sheetTitle,
    targetType: sheet.targetType,
    mode: sheet.mode,
    folderId: target,
    folderName: folder.data.name,
    insertedCount: candidates.length,
    skippedDuplicates: skipped,
    replacedOldCount: 0,
    totalAmount: candidates.reduce((sum, r) => sum + r.amount, 0),
    status: 'success',
  };
  return {
    status: 200,
    body: {
      success: true,
      summary: {
        totalSheets: 1,
        succeededSheets: 1,
        failedSheets: 0,
        totalInserted: candidates.length,
        totalSkippedDuplicates: skipped,
        totalReplacedOld: 0,
      },
      results: [result],
    },
  };
}

// ============================================================
// Clean Slate Reset (Admin-only, preserves profiles & events)
// ============================================================

const resetFinancialDataSchema = z.object({
  scope: z.enum(['all', 'name_lists', 'financial_records']),
  confirmText: z.string().trim().min(1),
  confirmUnderstood: z.literal(true),
});

async function deleteRecordsByIds(
  client: SupabaseClient,
  directClient: SupabaseClient,
  table: 'name_list_records' | 'name_list_categories' | 'financial_records' | 'seil_periods',
  ids: string[],
): Promise<{ error?: string }> {
  for (let i = 0; i < ids.length; i += DELETE_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + DELETE_CHUNK_SIZE);
    let res = await client.from(table).delete().in('id', chunk);
    if (res.error && (res.error.code === '42501' || res.error.message?.includes('row-level security'))) {
      res = await directClient.from(table).delete().in('id', chunk);
    }
    if (res.error) {
      return { error: res.error.message };
    }
  }
  return {};
}

async function deleteAllRowsFromTable(
  supabaseAdmin: SupabaseClient,
  directAdminClient: SupabaseClient,
  table: 'name_list_records' | 'name_list_categories' | 'financial_records' | 'seil_periods',
): Promise<{ deletedCount: number; error: string | null }> {
  let deletedCount = 0;

  for (let page = 0; page < 50; page++) {
    let sel = await supabaseAdmin.from(table).select('id').limit(1000);
    if (sel.error) {
      sel = await directAdminClient.from(table).select('id').limit(1000);
    }
    if (sel.error) {
      return { deletedCount, error: sel.error.message };
    }

    const ids = (sel.data || []).map((r: any) => String(r.id)).filter(Boolean);
    if (ids.length === 0) break;

    const del = await deleteRecordsByIds(supabaseAdmin, directAdminClient, table, ids);
    if (del.error) {
      return { deletedCount, error: del.error };
    }
    deletedCount += ids.length;

    if (ids.length < 1000) break;
  }

  return { deletedCount, error: null };
}

export async function executeResetFinancialData(
  supabaseAdmin: SupabaseClient,
  directAdminClient: SupabaseClient,
  rawBody: unknown,
): Promise<{ status: number; body: any }> {
  const parsed = resetFinancialDataSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        detail: 'សូមបញ្ជាក់ពាក្យ "លុបទាំងអស់" ឬ "DELETE ALL" និងគ្រីសយល់ព្រមជាមុនសិន។',
      },
    };
  }

  const { scope, confirmText } = parsed.data;
  const normalizedConfirm = confirmText.trim().toLowerCase();
  if (normalizedConfirm !== 'delete all' && normalizedConfirm !== 'លុបទាំងអស់') {
    return {
      status: 400,
      body: {
        detail: 'ពាក្យបញ្ជាក់មិនត្រឹមត្រូវទេ — សូមវាយ "លុបទាំងអស់" ឬ "DELETE ALL" ឱ្យបានត្រឹមត្រូវ។',
      },
    };
  }

  const deleted = {
    name_list_records: 0,
    name_list_categories: 0,
    financial_records: 0,
    seil_periods: 0,
  };

  if (scope === 'all' || scope === 'name_lists') {
    const recRes = await deleteAllRowsFromTable(supabaseAdmin, directAdminClient, 'name_list_records');
    if (recRes.error) {
      return { status: 500, body: { detail: `បរាជ័យក្នុងការលុបកំណត់ត្រាបញ្ជីឈ្មោះ: ${recRes.error}` } };
    }
    deleted.name_list_records = recRes.deletedCount;

    const catRes = await deleteAllRowsFromTable(supabaseAdmin, directAdminClient, 'name_list_categories');
    if (catRes.error) {
      return { status: 500, body: { detail: `បរាជ័យក្នុងការលុប Folder បញ្ជីឈ្មោះ: ${catRes.error}` } };
    }
    deleted.name_list_categories = catRes.deletedCount;
  }

  if (scope === 'all' || scope === 'financial_records') {
    const finRes = await deleteAllRowsFromTable(supabaseAdmin, directAdminClient, 'financial_records');
    if (finRes.error) {
      return { status: 500, body: { detail: `បរាជ័យក្នុងការលុបកំណត់ត្រាចំណូល-ចំណាយ: ${finRes.error}` } };
    }
    deleted.financial_records = finRes.deletedCount;

    const seilRes = await deleteAllRowsFromTable(supabaseAdmin, directAdminClient, 'seil_periods');
    if (seilRes.error) {
      return { status: 500, body: { detail: `បរាជ័យក្នុងការលុប Folder ចំណូល-ចំណាយ: ${seilRes.error}` } };
    }
    deleted.seil_periods = seilRes.deletedCount;
  }

  return {
    status: 200,
    body: {
      success: true,
      scope,
      deleted,
    },
  };
}
