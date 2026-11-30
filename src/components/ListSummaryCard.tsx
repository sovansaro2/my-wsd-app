import React from 'react';
import { FolderOpen, BookOpen, ChevronRight } from 'lucide-react';

interface SeilPeriod {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  previous_balance?: number;
  is_closed?: boolean;
  status?: string;
}

interface ListCategory {
  id: string;
  name: string;
  description?: string;
  is_closed?: boolean;
  status?: string;
}

interface ListSummaryCardProps {
  seils: SeilPeriod[];
  categories: ListCategory[];
  language?: 'km' | 'en';
  onNavigateTab?: (tab: 'records' | 'categories') => void;
}

const CLOSED_CATEGORY_NAMES = new Set([
  'បញ្ជីឈ្មោះបុណ្យផ្កា',
  'ទិញកណ្ដឹងដាក់ដំបូលព្រះវិហារ',
  'ឈ្មោះអ្នកទិញកណ្ដឹងដាក់ព្រះវិហារ',
  'ទិញកម្រាលព្រំ (វគ្គ១)',
  'ឈ្មោះអ្នកទិញកម្រាលព្រំ វគ្គ១',
]);

const isCategoryClosed = (cat: ListCategory): boolean => {
  if (typeof cat.is_closed === 'boolean') return cat.is_closed;
  if (cat.status === 'closed' || cat.status === 'completed') return true;
  if (cat.status === 'open' || cat.status === 'active') return false;
  return CLOSED_CATEGORY_NAMES.has((cat.name || '').trim());
};

const toKhmerNum = (num: number | string): string => {
  const khmerNumbers = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
  return num
    .toString()
    .split('')
    .map((digit) => (khmerNumbers[parseInt(digit, 10)] !== undefined ? khmerNumbers[parseInt(digit, 10)] : digit))
    .join('');
};

export const ListSummaryCard: React.FC<ListSummaryCardProps> = ({
  seils,
  categories,
  language = 'km',
  onNavigateTab,
}) => {
  const isKm = language === 'km';
  const formatNum = (n: number) => (isKm ? toKhmerNum(n) : n.toString());

  const otherTotal = categories.length;
  const otherClosedCount = categories.filter(isCategoryClosed).length;
  const otherActiveCount = Math.max(0, otherTotal - otherClosedCount);

  const financeTotal = seils.length;
  const hasExplicitSeilStatus = seils.some((s) => typeof s.is_closed === 'boolean' || !!s.status);
  const financeActiveCount = hasExplicitSeilStatus
    ? seils.filter((s) => s.is_closed === false || s.status === 'open' || s.status === 'active').length
    : financeTotal > 0
      ? 1
      : 0;
  const financeClosedCount = Math.max(0, financeTotal - financeActiveCount);

  const totalAll = otherTotal + financeTotal;
  const totalOpen = otherActiveCount + financeActiveCount;
  const totalClosed = otherClosedCount + financeClosedCount;
  const openPercent = totalAll > 0 ? Math.round((totalOpen / totalAll) * 100) : 0;

  const breakdownItems: Array<{
    key: 'categories' | 'records';
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    total: number;
    open: number;
    closed: number;
  }> = [
    {
      key: 'records',
      title: isKm ? 'បញ្ជីចំណូល-ចំណាយ' : 'Finance Lists',
      subtitle: isKm ? 'កំណត់ត្រាតាមវេនសីលនីមួយៗ' : 'Records by Seil periods',
      icon: <BookOpen className="w-[21px] h-[21px] text-[#163F48] dark:text-[#E2BD42] stroke-[1.75] shrink-0" />,
      total: financeTotal,
      open: financeActiveCount,
      closed: financeClosedCount,
    },
    {
      key: 'categories',
      title: isKm ? 'បញ្ជីផ្សេងៗ' : 'Other Lists',
      subtitle: isKm ? 'គម្រោងកសាង និងកម្មវិធីបុណ្យ' : 'Construction & event lists',
      icon: <FolderOpen className="w-[21px] h-[21px] text-[#163F48] dark:text-[#E2BD42] stroke-[1.75] shrink-0" />,
      total: otherTotal,
      open: otherActiveCount,
      closed: otherClosedCount,
    },
  ];

  return (
    <section aria-label={isKm ? 'ទិដ្ឋភាពទូទៅនៃបញ្ជី' : 'Lists Overview'} className="space-y-3 font-battambang">
      <div className="flex items-center justify-between px-1">
        <h3 className="font-title text-[14.5px] sm:text-base text-[#12323A] dark:text-white">
          {isKm ? 'ទិដ្ឋភាពទូទៅនៃបញ្ជី' : 'Lists Overview'}
        </h3>
        <span className="text-xs text-[#6B7477] dark:text-slate-400">
          {isKm ? 'សរុប ' : 'Total '}
          <strong className="font-rajdhani font-bold tabular-nums text-[#12323A] dark:text-[#E2BD42]">
            {formatNum(totalAll)}
          </strong>
          {isKm ? ' បញ្ជី' : ' lists'}
        </span>
      </div>

      {/* Primary Sanctuary Deep Teal Summary Card */}
      <div className="bg-gradient-to-br from-[#184650] via-[#143942] to-[#0F2C34] dark:from-[#12323A] dark:via-[#0F2A31] dark:to-[#0A1D22] rounded-[20px] p-5 sm:p-6 text-white shadow-[0_8px_24px_rgba(14,44,52,0.16)] border border-white/[0.08]">
        <div className="grid grid-cols-3 divide-x divide-white/15 text-center">
          <div className="px-2">
            <div className="text-xl sm:text-2xl font-bold text-white font-rajdhani tabular-nums leading-tight">
              {formatNum(totalAll)}
            </div>
            <div className="text-[11px] sm:text-xs text-teal-100/75 mt-1">
              {isKm ? 'សរុបទាំងអស់' : 'Total Lists'}
            </div>
          </div>

          <div className="px-2">
            <div className="text-xl sm:text-2xl font-bold text-[#E2BD42] font-rajdhani tabular-nums leading-tight">
              {formatNum(totalOpen)}
            </div>
            <div className="text-[11px] sm:text-xs text-[#E2BD42]/90 mt-1">
              {isKm ? 'កំពុងបើក' : 'Active'}
            </div>
          </div>

          <div className="px-2">
            <div className="text-xl sm:text-2xl font-bold text-teal-100/85 font-rajdhani tabular-nums leading-tight">
              {formatNum(totalClosed)}
            </div>
            <div className="text-[11px] sm:text-xs text-teal-100/70 mt-1">
              {isKm ? 'បានបិទ' : 'Closed'}
            </div>
          </div>
        </div>

        <div className="mt-4 pt-3.5 border-t border-white/12">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-teal-100/75 mb-2">
            <span>{isKm ? 'អត្រាបញ្ជីកំពុងដំណើរការ' : 'Active lists ratio'}</span>
            <span className="font-rajdhani font-semibold tabular-nums text-[#E2BD42]">
              {isKm ? `${toKhmerNum(openPercent)}%` : `${openPercent}%`}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#E2BD42] transition-all duration-500"
              style={{ width: `${openPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Native iOS / Fintech Grouped Ledger Rows */}
      <div className="app-card rounded-[20px] overflow-hidden divide-y divide-[#EFECE4] dark:divide-white/[0.06]">
        {breakdownItems.map((item) => {
          const rowContent = (
            <div className="flex items-center justify-between gap-3 w-full">
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                {item.icon}
                <div className="min-w-0 flex-1">
                  <h4 className="font-semibold text-[14.5px] sm:text-[15px] text-[#12323A] dark:text-white leading-snug truncate">
                    {item.title}
                  </h4>
                  <p className="text-xs text-[#6B7477] dark:text-slate-400 mt-0.5 truncate">
                    {item.subtitle}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  <div className="text-[15px] sm:text-base font-bold text-[#12323A] dark:text-white font-rajdhani tabular-nums leading-tight">
                    {formatNum(item.total)}
                  </div>
                  <div className="text-[11px] text-[#6B7477] dark:text-slate-400 mt-0.5 whitespace-nowrap">
                    <span className="text-[#163F48] dark:text-[#E2BD42] font-medium">
                      {isKm ? `បើក ${formatNum(item.open)}` : `${formatNum(item.open)} open`}
                    </span>
                    <span className="mx-1" aria-hidden="true">·</span>
                    <span>
                      {isKm ? `បិទ ${formatNum(item.closed)}` : `${formatNum(item.closed)} closed`}
                    </span>
                  </div>
                </div>
                {onNavigateTab && (
                  <ChevronRight className="w-4 h-4 text-[#9AA3A6] dark:text-slate-500 group-hover:translate-x-0.5 transition-transform shrink-0" />
                )}
              </div>
            </div>
          );

          if (onNavigateTab) {
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigateTab(item.key)}
                className="group w-full min-h-[68px] text-left px-4 sm:px-5 py-3.5 hover:bg-[#FAF8F4] dark:hover:bg-white/[0.03] active:bg-[#F2EFE8] dark:active:bg-white/[0.05] transition-colors cursor-pointer focus-visible:outline-none"
              >
                {rowContent}
              </button>
            );
          }

          return (
            <div key={item.key} className="min-h-[68px] px-4 sm:px-5 py-3.5 flex items-center">
              {rowContent}
            </div>
          );
        })}
      </div>
    </section>
  );
};
