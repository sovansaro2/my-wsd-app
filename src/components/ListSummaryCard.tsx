import React from 'react';
import { BookOpen, Layers, BookmarkCheck, FileCheck2, ChevronRight } from 'lucide-react';
import { IOSFolder } from './ui/IOSFolder';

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
      icon: <BookOpen className="w-7 h-7 sm:w-8 sm:h-8 text-[#0A7355] dark:text-[#34D399] stroke-[1.7] shrink-0" />,
      total: financeTotal,
      open: financeActiveCount,
      closed: financeClosedCount,
    },
    {
      key: 'categories',
      title: isKm ? 'បញ្ជីផ្សេងៗ' : 'Other Lists',
      subtitle: isKm ? 'គម្រោងកសាង និងកម្មវិធីបុណ្យ' : 'Construction & event lists',
      icon: <IOSFolder className="w-8 h-7 sm:w-9 sm:h-7.5 shrink-0" variant="amber" />,
      total: otherTotal,
      open: otherActiveCount,
      closed: otherClosedCount,
    },
  ];

  return (
    <div className="space-y-5 font-battambang">
      {/* Section 3: Emerald Gradient Summary Banner */}
      <section aria-label={isKm ? 'ព័ត៌មានសរុបនៃបញ្ជី' : 'Lists Overview'} className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-2">
            <span className="w-1 h-4.5 rounded-full bg-[#0A7355] dark:bg-[#34D399]" aria-hidden="true" />
            <h3 className="font-title text-[14.5px] sm:text-[15.5px] text-[#0F1F1B] dark:text-white">
              {isKm ? 'ព័ត៌មានសរុបនៃបញ្ជី' : 'Lists Overview'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('records')}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-[#0A7355] dark:text-[#34D399] hover:opacity-80 transition-opacity cursor-pointer leading-[1.6]"
          >
            <span>
              {isKm ? 'សរុប ' : 'Total '}
              <strong className="font-rajdhani font-bold tabular-nums">{formatNum(totalAll)}</strong>
              {isKm ? ' បញ្ជី' : ' lists'}
            </span>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>

        <div className="bg-gradient-to-r from-[#066349] via-[#0A7D5C] to-[#109870] dark:from-[#064A37] dark:via-[#085E46] dark:to-[#0B7356] rounded-[20px] py-4 px-3 sm:py-5 sm:px-5 text-white shadow-[0_8px_24px_rgba(6,95,70,0.2)] relative overflow-hidden">
          {/* Subtle temple spire watermark on bottom-right */}
          <svg
            viewBox="0 0 120 80"
            fill="none"
            aria-hidden="true"
            className="absolute bottom-0 right-1 w-28 h-auto opacity-12 pointer-events-none select-none"
          >
            <path d="M60 6L66 24H78L70 36H84L75 50H94V80H26V50H45L36 36H50L42 24H54L60 6Z" fill="white" />
          </svg>

          <div className="relative z-10 grid grid-cols-3 divide-x divide-white/20">
            <div className="flex items-center justify-center gap-2 sm:gap-3 px-1.5">
              <Layers className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-100/90 stroke-[1.7] shrink-0" />
              <div className="min-w-0 text-left">
                <div className="text-lg sm:text-2xl font-bold text-white font-rajdhani tabular-nums leading-tight">
                  {formatNum(totalAll)}
                </div>
                <div className="text-[10.5px] sm:text-xs text-emerald-50/85 leading-[1.55] truncate">
                  {isKm ? 'សរុបទាំងអស់' : 'Total'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 sm:gap-3 px-1.5">
              <BookmarkCheck className="w-5 h-5 sm:w-6 sm:h-6 text-[#FDE047] stroke-[1.7] shrink-0" />
              <div className="min-w-0 text-left">
                <div className="text-lg sm:text-2xl font-bold text-white font-rajdhani tabular-nums leading-tight">
                  {formatNum(totalOpen)}
                </div>
                <div className="text-[10.5px] sm:text-xs text-emerald-50/85 leading-[1.55] truncate">
                  {isKm ? 'កំពុងបើក' : 'Active'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 sm:gap-3 px-1.5">
              <FileCheck2 className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-100/90 stroke-[1.7] shrink-0" />
              <div className="min-w-0 text-left">
                <div className="text-lg sm:text-2xl font-bold text-white font-rajdhani tabular-nums leading-tight">
                  {formatNum(totalClosed)}
                </div>
                <div className="text-[10.5px] sm:text-xs text-emerald-50/85 leading-[1.55] truncate">
                  {isKm ? 'បានបិទ' : 'Closed'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Separate Crisp White Floating List Cards */}
      <section aria-label={isKm ? 'បញ្ជីទិន្នន័យសំខាន់ៗ' : 'Main Lists'} className="space-y-2.5">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-2">
            <span className="w-1 h-4.5 rounded-full bg-[#0A7355] dark:bg-[#34D399]" aria-hidden="true" />
            <h3 className="font-title text-[14.5px] sm:text-[15.5px] text-[#0F1F1B] dark:text-white">
              {isKm ? 'បញ្ជីទិន្នន័យសំខាន់ៗ' : 'Main Records'}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab?.('categories')}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-[#0A7355] dark:text-[#34D399] hover:opacity-80 transition-opacity cursor-pointer leading-[1.6]"
          >
            <span>{isKm ? 'មើលទាំងអស់' : 'View all'}</span>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>

        <div className="space-y-2.5">
          {breakdownItems.map((item) => {
            const rowContent = (
              <div className="flex items-center justify-between gap-3 w-full">
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  {item.icon}
                  <div className="min-w-0 flex-1">
                    <h4 className="font-semibold text-[14px] sm:text-[15px] text-[#0F1F1B] dark:text-white truncate">
                      {item.title}
                    </h4>
                    <p className="text-[11.5px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <div className="text-[16px] sm:text-[17px] font-bold text-[#0A7355] dark:text-[#34D399] font-rajdhani tabular-nums leading-tight">
                      {formatNum(item.total)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-[1.6] whitespace-nowrap">
                      <span className="text-[#0A7355] dark:text-[#34D399] font-medium">
                        {isKm ? `បើក ${formatNum(item.open)}` : `${formatNum(item.open)} open`}
                      </span>
                      <span className="mx-1 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                      <span>
                        {isKm ? `បិទ ${formatNum(item.closed)}` : `${formatNum(item.closed)} closed`}
                      </span>
                    </div>
                  </div>
                  {onNavigateTab && (
                    <ChevronRight className="w-4 h-4 text-slate-400 dark:text-slate-500 group-hover:text-[#0A7355] dark:group-hover:text-[#34D399] group-hover:translate-x-0.5 transition-all shrink-0" />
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
                  className="group w-full app-card rounded-[18px] min-h-[70px] text-left px-4 sm:px-5 py-3.5 hover:border-[#0A7355]/25 dark:hover:border-[#34D399]/30 active:scale-[0.985] transition-all cursor-pointer focus-visible:outline-none"
                >
                  {rowContent}
                </button>
              );
            }

            return (
              <div key={item.key} className="app-card rounded-[18px] min-h-[70px] px-4 sm:px-5 py-3.5 flex items-center">
                {rowContent}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
