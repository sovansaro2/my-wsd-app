const names = new Intl.Collator('km', { numeric: true });

export function compareDonors(a: { name: string }, b: { name: string }) {
  return names.compare(a.name, b.name);
}

function searchKey(value: unknown) {
  return String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[០-៩]/g, (digit) => String(digit.charCodeAt(0) - 0x17e0))
    .replace(/[,\s\u200b\ufeff]/g, '');
}

export function matchesDonor(query: string, ...fields: unknown[]) {
  const term = searchKey(query);
  return !term || fields.some((value) => searchKey(value).includes(term));
}
