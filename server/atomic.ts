import { phase05Allowed } from '../shared/phase05Release';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ExcelImportBatchSchema, isHighTierIndividualDonor } from './excelImportEngine';
import { importKey, validLabel } from '../shared/importIdentity';
import { inspectBackup } from '../shared/backup';
import { isVerifiedAdminSession } from '../shared/authSecurity';
import { ticket, receipt } from '../shared/atomic';

const request = z
  .object({
    backup: z.record(z.string(), z.any()).optional(),
    batch: ExcelImportBatchSchema.strict().optional(),
    destination: z.string().optional(),
    confirm: ticket.optional(),
  })
  .strict();
async function plan(input: z.infer<typeof request>) {
  if (input.backup && !input.batch) {
    await inspectBackup(input.backup);
    const { profiles, ...data } = input.backup.data;
    if (!Object.values(data).some((rows) => Array.isArray(rows) && rows.length)) throw Error();
    return { action: 'restore', data };
  }
  if (!input.batch || input.backup) throw Error();
  const s = input.batch.sheets[0];
  const create = s.mode === 'create_new';
  const label = create ? s.newFolderName?.trim() : input.destination;
  const columns = s.customSchema || [];
  const financial = s.targetType === 'seil';
  if (
    s.mode === 'append_new' ||
    create === !!s.targetId ||
    !label ||
    !validLabel(label) ||
    !Number.isSafeInteger(s.previousBalance ?? 0) ||
    columns.some((c) => c.currencyUnit === 'USD') ||
    new Set(columns.map((c) => c.key)).size !== columns.length
  )
    throw Error();
  const keys = new Set<string>();
  const data = s.rows.map((row) => {
    const identity = importKey(financial, row);
    if (keys.has(identity) || (financial && (!row.type || !row.amount))) throw Error();
    keys.add(identity);
    return { ...row, identity, high: row.amount >= 100000 && isHighTierIndividualDonor(row.name, label) };
  });
  return {
    action: s.mode,
    kind: s.targetType,
    target: s.targetId,
    label,
    columns,
    data,
    description: s.newFolderDescription,
    range: s.dateRangeText,
    balance: s.previousBalance,
  };
}
type Context = {
  user?: { id: string; role?: string; admin_session_verified?: boolean };
  mode?: string;
  approvedProductionRef?: string;
  diagnostics: { ok: boolean; environment?: string; supabaseProjectRef?: string | null };
  client: () => SupabaseClient;
};
export async function atomic(body: unknown, { user, mode, approvedProductionRef, diagnostics: d, client }: Context) {
  if (
    !phase05Allowed(d, approvedProductionRef) ||
    (mode !== 'enabled' && mode !== 'preview')
  )
    return { status: 503 as const, body: { detail: 'មុខងារនេះមិនទាន់បើកទេ' } };
  if (
    !user?.id ||
    user.role !== 'admin' ||
    !isVerifiedAdminSession({ role: user.role, admin_session_verified: user.admin_session_verified === true })
  )
    return { status: 403 as const, body: { detail: 'គ្មានសិទ្ធិ' } };
  let input, prepared;
  try {
    input = request.parse(body);
    if (input.confirm && mode !== 'enabled') throw Error();
    prepared = await plan(input);
  } catch {
    return { status: 400 as const, body: { detail: 'សូមពិនិត្យឯកសារ បញ្ជីគោលដៅ និងទិន្នន័យស្ទួន' } };
  }
  try {
    const { data, error } = await client().rpc('wsd05_atomic', {
      p_actor: user.id,
      p_plan: prepared,
      p_confirm: input.confirm ?? null,
    });
    if (error) throw Error();
    const result = receipt.parse(data);
    if (
      result.action !== prepared.action ||
      result.applied !== !!input.confirm ||
      (input.confirm &&
        (input.confirm !== result.ticket || (prepared.action !== 'restore' && !result.folderId)))
    )
      throw Error();
    return { status: 200 as const, body: { result, canApply: mode === 'enabled' } };
  } catch {
    return {
      status: 409 as const,
      body: { detail: 'មិនអាចផ្ទៀងផ្ទាត់បាន។ ពិនិត្យទិន្នន័យម្ដងទៀតមុនសាកឡើងវិញ' },
    };
  }
}
