import { sanitizeFinancialSummaryItem } from './dataPrivacy';

export function validDay(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

export function localDay(timestamp: string) {
  const t = Date.parse(timestamp);
  if (!Number.isFinite(t)) throw Error('Missing ledger date');
  return new Date(t + 7 * 3600000).toISOString().slice(0, 10);
}

export function riel(value: unknown, signed = false): number {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^-?\d+(\.0+)?$/.test(value)))
    throw Error('Invalid KHR');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || (!signed && n < 0)) throw Error('Invalid KHR');
  return n;
}

const months = [
  'មករា',
  'កុម្ភៈ',
  'មីនា',
  'មេសា',
  'ឧសភា',
  'មិថុនា',
  'កក្កដា',
  'សីហា',
  'កញ្ញា',
  'តុលា',
  'វិច្ឆិកា',
  'ធ្នូ',
];
export function totals(records: any[]) {
  let income = 0,
    expense = 0;
  for (const f of records) {
    if (f.type === 'income') income = riel(income + riel(f.amount));
    else if (f.type === 'expense') expense = riel(expense + riel(f.amount));
    else throw Error('Invalid transaction type');
  }
  return { income, expense, net: income - expense };
}

// Periods arrive oldest first. Each explicit opening replaces the prior carry
// once, on the first ledger day of that period. Never add two opening balances.
export function reconcile(seils: any[], rows: any[], year?: string, quarter = 'all') {
  const current = Number(localDay(new Date().toISOString()).slice(0, 4));
  let selected = Number(year || current);
  const byId = new Map(seils.map((s) => [s.id, s]));
  const seen = new Set();
  const ledger = rows.map((f) => {
    checkTransaction(f);
    if (!f.id || seen.has(f.id)) throw Error('Duplicate transaction');
    seen.add(f.id);
    const s = byId.get(f.seil_id);
    const day = f.record_date || localDay(f.created_at || s?.created_at);
    if (!validDay(day)) throw Error('Invalid ledger date');
    return { ...f, amount: riel(f.amount), seil_name: s?.name || 'មិនស្គាល់', resolved_date: day };
  });
  const start = quarter === 'all' ? 0 : (Number(quarter) - 1) * 3;
  const end = quarter === 'all' ? 12 : start + 3;
  const years = new Set<number>([current]);
  const events = new Map<string, any[]>();
  function add(day: string, entry: any) {
    years.add(Number(day.slice(0, 4)));
    if (!events.has(day)) events.set(day, []);
    events.get(day)!.push(entry);
  }
  const first = new Map<string, string>();
  for (const f of ledger) {
    const day = f.resolved_date;
    if (!first.has(f.seil_id) || day < first.get(f.seil_id)!) first.set(f.seil_id, day);
  }
  for (const s of seils) {
    const day = first.get(s.id) || localDay(s.created_at);
    add(day, { opening: riel(s.previous_balance ?? 0, true), id: s.id });
  }
  for (const f of ledger) add(f.resolved_date, { row: f, id: f.seil_id });
  const order = new Map(seils.map((s, i) => [s.id, i]));
  const dates = [...events.keys()].sort();
  const filtered: any[] = [];
  const breakdown = new Map<string, any>();
  if (year === 'latest') selected = Number(dates.at(-1)?.slice(0, 4) || current);
  years.add(selected);
  const firstEvent = events.get(dates[0])?.[0];
  let cash = dates[0]?.startsWith(selected + '-') ? (firstEvent?.opening ?? 0) : 0;
  const monthly_data = months.map((month_name, i) => ({
    month: i + 1,
    month_name,
    opening_balance: 0,
    income: 0,
    expense: 0,
    net: 0,
    cumulative_balance: 0,
  }));
  let cursor = 0;
  function consume(until: string, include: boolean) {
    while (cursor < dates.length && dates[cursor] < until) {
      const day = dates[cursor++];
      const entries = events.get(day)!.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
      for (const { row, id, opening } of entries) {
        if (!row) {
          cash = opening;
          continue;
        }
        const amount = riel(row.amount);
        const delta = row.type === 'income' ? amount : -amount;
        if (include) {
          filtered.push(row);
          const s = byId.get(id);
          if (!breakdown.has(id))
            breakdown.set(id, {
              id,
              name: row.seil_name,
              range: s?.date_range_text || '',
              previous_balance: cash,
              income: 0,
              expense: 0,
              net: 0,
            });
          const b = breakdown.get(id);
          b[row.type] = riel(b[row.type] + amount);
          b.net = b.income - b.expense;
          b.ending_balance = riel(b.previous_balance + b.net, true);
        }
        cash = riel(cash + delta, true);
      }
    }
  }
  consume(selected + '-01-01', false);
  const initial = cash;
  for (let m = 0; m < 12; m++) {
    const month = monthly_data[m];
    const before = filtered.length;
    month.opening_balance = cash;
    consume(selected + '-' + String(m + 2).padStart(2, '0') + '-01', m >= start && m < end);
    Object.assign(month, totals(filtered.slice(before)));
    month.cumulative_balance = cash;
  }
  const opening = monthly_data[start].opening_balance;
  const closing = monthly_data[end - 1].cumulative_balance;
  const { income, expense, net } = totals(filtered);
  const top = (type: string) =>
    filtered
      .filter((f) => f.type === type)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
      .map((f) => sanitizeFinancialSummaryItem(f));
  const details = [...breakdown.values()];
  return {
    selected_year: selected,
    selected_quarter: quarter,
    available_years: [...years].sort((a, b) => b - a),
    initial_starting_balance: initial,
    beginning_balance: opening,
    total_income: income,
    total_expense: expense,
    period_net: net,
    carried_adjustment: riel(closing - opening - net, true),
    net_balance: closing,
    ending_balance: closing,
    income_count: filtered.filter((f) => f.type === 'income').length,
    expense_count: filtered.filter((f) => f.type === 'expense').length,
    top_expenses: top('expense'),
    top_incomes: top('income'),
    monthly_data: monthly_data.slice(start, end),
    seil_breakdown: details,
    seil_periods_detailed: details,
    total_records_count: filtered.length,
  };
}

export function checkTransaction(row: any) {
  if (!['income', 'expense'].includes(row.type) || (row.record_date != null && !validDay(row.record_date)))
    throw Error('Invalid ledger record');
  riel(row.amount);
  return row;
}

export function validWrite(body: any) {
  try {
    if (body?.currency !== undefined && body.currency !== 'KHR') return false;
    if (body?.amount !== undefined) riel(body.amount);
    if (body?.previous_balance !== undefined) riel(body.previous_balance, true);
    if (body?.record_date != null && !validDay(body.record_date)) return false;
    return true;
  } catch {
    return false;
  }
}
