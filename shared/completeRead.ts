// Exact counts detect response caps. Always order by a unique tie-breaker.
export async function completeRead(query: any): Promise<any[]> {
  const rows: any[] = [];
  const ids = new Set<string>();
  let total: number | undefined;
  query.order('id');
  do {
    const { data, error, count } = await query.range(rows.length, rows.length + 499);
    if (error) throw error;
    if (
      !Array.isArray(data) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      (total !== undefined && total !== count) ||
      (!data.length && rows.length < count) ||
      rows.length + data.length > count
    )
      throw new Error('Incomplete result');
    total = count;
    for (const row of data) {
      if (!row?.id || ids.has(row.id)) throw new Error('Duplicate or missing id');
      ids.add(row.id);
      rows.push(row);
    }
  } while (rows.length < total!);
  return rows;
}
