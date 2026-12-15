// Existing financial_records.id is a UUID primary key. Only opt-in creates
// carry a replay key. Updates never accept a client-supplied primary key.
export function financialReplayId(value: unknown): string | null {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
    ? value
    : null;
}

export async function reconcileFinancialInsert(client: any, payload: Record<string, any>, columns: string) {
  const { data, error } = await client
    .from('financial_records')
    .select(columns)
    .eq('id', payload.id)
    .maybeSingle();
  if (error) throw error;
  if (!data || data.id !== payload.id) return null;
  for (const key of [
    'seil_id',
    'type',
    'description',
    'record_date',
    'note',
    'is_high_level',
    'notify_public',
  ]) {
    const fallback = key === 'is_high_level' || key === 'notify_public' ? false : null;
    if ((data[key] ?? fallback) !== (payload[key] ?? fallback)) return null;
  }
  if (
    payload.amount == null ||
    data.amount == null ||
    !Number.isFinite(Number(payload.amount)) ||
    Number(payload.amount) !== Number(data.amount)
  )
    return null;
  return data;
}
