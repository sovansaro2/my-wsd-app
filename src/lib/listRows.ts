export function uniqueRows<T extends { id: string }>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.some((row) => !row?.id)) throw Error('Invalid list response');
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}
