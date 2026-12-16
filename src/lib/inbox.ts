type Notice = { id: string; created_at: string };
export const noticeKey = (notice: Notice) => notice.id + ':' + notice.created_at;

export function inbox<T extends Notice>(
  data: T[],
  clearedAt: string | null,
  read: string | null,
  legacy: string | null,
) {
  const cutoff = Date.parse(clearedAt || '') || 0;
  const latest = new Map<string, T>();
  for (const n of data) {
    const previous = latest.get(n.id);
    if (
      n.id &&
      Date.parse(n.created_at) > cutoff &&
      (!previous || Date.parse(n.created_at) > Date.parse(previous.created_at))
    ) {
      latest.set(n.id, n);
    }
  }
  const items = [...latest.values()].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || String(a.id).localeCompare(String(b.id)),
  );
  const seen = new Set<string>();
  try {
    const values = JSON.parse(read || '[]');
    if (Array.isArray(values)) values.forEach((value) => seen.add(value));
  } catch {}
  const before = Date.parse(legacy || '') || 0;
  return {
    items,
    unread: items.filter((n) => !seen.has(noticeKey(n)) && Date.parse(n.created_at) > before).length,
  };
}
