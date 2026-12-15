export function normalizeName(text: string) {
  return text
    .normalize('NFC')
    .replace(/[\u200B\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}
export function importKey(financial: boolean, row: any) {
  return JSON.stringify([
    normalizeName(row.description ?? row.name),
    Number(row.amount),
    financial ? row.type : normalizeName(row.referrer || ''),
    row.record_date || row.metadata?._record_date || null,
    normalizeName(row.note || ''),
  ]);
}
export function validLabel(value: string) {
  return (
    !!normalizeName(value) &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(value) &&
    !/^[=+@-]/.test(normalizeName(value))
  );
}
