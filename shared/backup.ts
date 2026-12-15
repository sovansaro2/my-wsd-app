import { z } from 'zod';
import { validDay } from './ledger';

const id = z.string().uuid();
const stamp = z.string().datetime({ offset: true });
const text = z.string().nullable();
const money = z.number().int().safe();
const base = { id, created_at: stamp, updated_at: stamp.optional() };
const name = z.string().refine((v) => !!v.trim());
const dataSchema = z
  .object({
    seil_periods: z.array(
      z.object({ ...base, name, date_range_text: text, previous_balance: money }).strict(),
    ),
    financial_records: z.array(
      z
        .object({
          ...base,
          seil_id: id,
          type: z.enum(['income', 'expense']),
          description: name,
          amount: money.nonnegative(),
          record_date: z.string().refine(validDay).nullable(),
          note: text,
          notify_public: z.boolean(),
          is_high_level: z.boolean(),
        })
        .strict(),
    ),
    name_list_categories: z.array(z.object({ ...base, name, description: text }).strict()),
    name_list_records: z.array(
      z
        .object({
          ...base,
          category_id: id,
          name,
          amount: money.nonnegative(),
          note: text,
          referrer: text,
          is_100k_donor: z.boolean(),
          metadata: z.record(z.string(), z.unknown()).nullable().optional(),
        })
        .strict(),
    ),
    profiles: z.array(
      z
        .object({
          id,
          created_at: stamp,
          user_code: text,
          full_name: text,
          latin_name: text,
          email: text,
          role: z.enum(['admin', 'user']),
          phone_number: text,
          address: text,
        })
        .strict(),
    ),
  })
  .strict();
type Snapshot = z.infer<typeof dataSchema>;
export const tables = Object.keys(dataSchema.shape) as (keyof Snapshot)[];
export async function sha256(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function digest(value: unknown) {
  return sha256(new TextEncoder().encode(JSON.stringify(value)).buffer as ArrayBuffer);
}
function validate(raw: unknown) {
  const data = dataSchema.parse(raw);
  const keys = new Map<string, Set<string>>();
  for (const table of tables) {
    const ids = new Set(data[table].map((row) => row.id.toLowerCase()));
    if (ids.size !== data[table].length) throw Error('Duplicate ID');
    keys.set(table, ids);
  }
  for (const f of data.financial_records)
    if (!keys.get('seil_periods')!.has(f.seil_id.toLowerCase())) throw Error('Missing period');
  for (const r of data.name_list_records)
    if (!keys.get('name_list_categories')!.has(r.category_id.toLowerCase())) throw Error('Missing category');
  return data;
}
const header = { format: 'wsd-data', version: 2, currency: 'KHR' } as const;
const counts = (data: Snapshot) => Object.fromEntries(tables.map((k) => [k, data[k].length]));
export async function makeBackup(raw: unknown) {
  const data = validate(raw);
  const payload = { ...header, exported_at: new Date().toISOString(), counts: counts(data), data };
  return { ...payload, sha256: await digest(payload) };
}
export async function inspectBackup(raw: unknown) {
  const manifest = z
    .object({
      format: z.literal(header.format),
      version: z.literal(header.version),
      currency: z.literal('KHR'),
      exported_at: stamp,
      counts: z.record(z.string(), z.number().int().nonnegative()),
      data: z.unknown(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict()
    .parse(raw);
  const { sha256: checksum, ...payload } = manifest;
  const data = validate(payload.data);
  if (JSON.stringify(counts(data)) !== JSON.stringify(payload.counts) || (await digest(payload)) !== checksum)
    throw Error('Integrity mismatch');
  return { counts: payload.counts, exported_at: payload.exported_at, checksum };
}
