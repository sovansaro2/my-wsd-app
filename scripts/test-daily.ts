import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { calculateKhmerLunar, lunarDocumentDate } from '../src/lib/khmerCalendar';
import { khmerNumberToWords } from '../src/lib/khmerNumberToWords';
import {
  getCambodiaDateOffset,
  buildUpcomingReminderPayloads,
  scheduledEvents,
} from '../shared/calendarReminders';
import { compareDonors, matchesDonor } from '../shared/donorSearch';
import { findCrossListedFinancialRecordIds } from '../shared/donorFilter';
import { inbox, noticeKey } from '../src/lib/inbox';

let passed = 0;
function check(label: string, ok: boolean) {
  assert.ok(ok, label);
  passed++;
}
process.env.TZ = 'America/New_York';
const day = (date: string) => getCambodiaDateOffset(0, new Date(date)).dateKey;
check('prior evening', day('2025-12-31T16:59:59Z') === '2025-12-31');
check('Khmer new civil day', day('2025-12-31T17:00Z') === '2026-01-01');
check('host DST spring gap', day('2026-03-08T16:30Z') === '2026-03-08');
check('host DST autumn fold', day('2026-11-01T17:30Z') === '2026-11-02');
const lunar = (month: number, d: number) => calculateKhmerLunar(new Date(2026, month - 1, d));
check(
  'document stamp',
  lunarDocumentDate(new Date(2026, 0, 1)) === 'ថ្ងៃព្រហស្បតិ៍ ១៣ កើត ខែបុស្ស ឆ្នាំម្សាញ់ ព.ស. ២៥៦៩',
);
check('Visak Bochea', lunar(5, 1).holidayName === 'បុណ្យពិសាខបូជា' && lunar(5, 1).isSeil);
check('BE transition', lunar(5, 1).buddhistEra === 2569 && lunar(5, 2).buddhistEra === 2570);
check('Pchum Ben', lunar(10, 11).holidayName === 'បុណ្យភ្ជុំបិណ្ឌធំ');
const days = Array.from({ length: 365 }, (_, i) => lunar(1, i + 1));
check(
  'short month last day',
  days.some((d) => !d.isWaxing && d.lunarDay === 14 && d.isSeil),
);
check(
  'Seil all 365 days',
  days.every(
    (d, i) =>
      d.isSeil === (d.lunarDay === 8 || d.lunarDay === 15 || (!d.isWaxing && lunar(1, i + 2).isWaxing)),
  ),
);
const event = { id: 'a', title: 'ពិធី', event_time: '12:30', event_date: '2026-01-01' };
const next = { ...event, id: 'b', event_date: '2026-01-02' };
check(
  'invalid dates and order',
  scheduledEvents([
    event,
    { ...event, id: 'c', event_date: '2026-02-30' },
    { ...event, id: 'd', event_time: '9:00' },
  ])
    .map((e) => e.id)
    .join() === 'd,a',
);
const reminders = buildUpcomingReminderPayloads(
  [
    next,
    event,
    event,
    { ...event, id: 'x', is_completed: true },
    { ...event, id: 'z', event_date: '2025-12-31' },
  ],
  { now: new Date('2025-12-31T17:30Z'), includeSeil: false },
);
check(
  'today and tomorrow unique',
  reminders.length === 2 &&
    reminders[0].title.startsWith('ថ្ងៃនេះ') &&
    reminders[1].title.startsWith('ស្អែក'),
);
check(
  'preference',
  buildUpcomingReminderPayloads([event], { includeSeil: false, includeEvents: false }).length === 0,
);
const first = { id: 'a', created_at: '2026-01-01T07:00Z' };
const second = { ...first, id: 'b' };
check(
  'duplicate id and simultaneous arrival',
  inbox([first, second, first], null, JSON.stringify([noticeKey(first)]), null).unread === 1,
);
check('cleared', inbox([first], first.created_at, null, null).items.length === 0);
check('legacy read', inbox([first], null, null, first.created_at).unread === 0);
check('Khmer name', matchesDonor('សុខ ដារ៉ា', 'សុខ\u200bដារ៉ា'));
check('Khmer amount', matchesDonor('១០០,០០០', 100000));
check('case insensitive source', matchesDonor('school', 'School Project'));
check('Khmer numeric sort', compareDonors({ name: 'ក២' }, { name: 'ក១០' }) < 0);
const donors = [{ id: 'n', name: 'សុខ', category_id: 'c', amount: 100000 }];
const f = { id: 'f', description: 'ដារ៉ា', seil_id: 's', amount: 100000 };
const matched = (rows: (typeof f)[]) =>
  findCrossListedFinancialRecordIds(donors, rows, { c: 'កម្មវិធីធំ' }, { s: 'កម្មវិធីធំ' }).matchedFinIds;
check('same amount distinct donors', matched([f]).size === 0);
check(
  'only one mirrored gift',
  matched([
    { ...f, description: 'សុខ' },
    { ...f, id: 'f2', description: 'សុខ' },
  ]).size === 1,
);
check('large riel amount', khmerNumberToWords(1e12) === 'មួយលានលានរៀលគត់');
check('signed riel amount', khmerNumberToWords(-1250) === 'ដក មួយពាន់ពីររយហាសិបរៀលគត់');

const listeners: Record<string, Function> = {};
let shown = 0;
const cache = new Map();
runInNewContext(readFileSync('public/push-sw.js', 'utf8'), {
  self: {
    addEventListener: (key: string, fn: Function) => (listeners[key] = fn),
    registration: {
      showNotification: async () => {
        shown++;
      },
    },
  },
  Response,
  caches: {
    open: async () => ({
      match: (k: string) => cache.get(k),
      keys: () => [],
      put: (k: string, v: any) => cache.set(k, v),
    }),
  },
});
const pending: Promise<void>[] = [];
const waitUntil = (p: Promise<void>) => pending.push(p);
listeners.message({ waitUntil, data: { type: 'WSD_REMINDER', payload: reminders[0] } });
for (const payload of reminders) listeners.push({ waitUntil, data: { json: () => payload } });
await Promise.all(pending);
check('scheduled push and local share a receipt', shown === 2 && cache.size === 2);
console.log('Summary: ' + passed + ' passed');
