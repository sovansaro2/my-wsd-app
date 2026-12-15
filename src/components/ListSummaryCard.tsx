import React from 'react';
import { BookOpen, FolderOpen, ChevronRight } from 'lucide-react';
import { SectionHeader } from './ui/LiquidGlass';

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
    .map((digit) =>
      khmerNumbers[parseInt(digit, 10)] !== undefined ? khmerNumbers[parseInt(digit, 10)] : digit
    )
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
    key: 'records' | 'categories';
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    total: number;
    open: number;
    closed: number;
  }> = [
    {
      key: 'records',
      title: isKm ? 'បញ្ជីហិរញ្ញវត្ថុ' : 'Finance Lists',
      subtitle: isKm ? 'កំណត់ត្រាតាមវេនសីល' : 'Seil period records',
      icon: <BookOpen className="w-[18px] h-[18px] stroke-[1.75]" />,
      total: financeTotal,
      open: financeActiveCount,
      closed: financeClosedCount,
    },
    {
      key: 'categories',
      title: isKm ? 'បញ្ជីផ្សេងៗ' : 'Other Lists',
      subtitle: isKm ? 'គម្រោង និងកម្មវិធីបុណ្យ' : 'Projects & events',
      icon: <FolderOpen className="w-[18px] h-[18px] stroke-[1.75]" />,
      total: otherTotal,
      open: otherActiveCount,
      closed: otherClosedCount,
    },
  ];

  return (
    <section
      aria-label={isKm ? 'ព័ត៌មានបញ្ជី' : 'Lists Overview'}
      className="flex flex-col h-full space-y-2"
    >
      <SectionHeader
        title={isKm ? 'ព័ត៌មានបញ្ជី' : 'Lists Overview'}
        action={
          onNavigateTab ? (
            <button
              type="button"
              onClick={() => onNavigateTab('records')}
              className="inline-flex items-center gap-0.5 text-[12px] text-[var(--wsd-accent)] hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap leading-[1.5]"
            >
              <span>{isKm ? 'មើលទាំងអស់' : 'View all'}</span>
              <ChevronRight className="w-3.5 h-3.5 stroke-[1.8] shrink-0" />
            </button>
          ) : undefined
        }
      />

      {/* Crisp Editorial Surface: Compact Statistics Strip + Two Integrated List Rows */}
      <div className="wsd-surface-editorial rounded-[20px] overflow-hidden flex-1 flex flex-col justify-between">
        {/* Compact Horizontal Statistics Strip */}
        <div className="grid grid-cols-3 divide-x divide-[var(--wsd-hairline)] bg-[var(--wsd-surface-elevated)] border-b border-[var(--wsd-hairline)] py-2.5 px-2">
          <div className="px-1.5 flex items-baseline justify-center gap-1.5 min-w-0">
            <span className="text-[11px] text-[var(--wsd-text-muted)] leading-[1.45] truncate">
              {isKm ? 'សរុប' : 'Total'}
            </span>
            <span className="text-[17px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text)] leading-none">
              {formatNum(totalAll)}
            </span>
          </div>

          <div className="px-1.5 flex items-baseline justify-center gap-1.5 min-w-0">
            <span className="text-[11px] text-[var(--wsd-text-muted)] leading-[1.45] truncate">
              {isKm ? 'បើក' : 'Open'}
            </span>
            <span className="text-[17px] font-bold font-rajdhani tabular-nums text-[var(--wsd-accent)] leading-none">
              {formatNum(totalOpen)}
            </span>
          </div>

          <div className="px-1.5 flex items-baseline justify-center gap-1.5 min-w-0">
            <span className="text-[11px] text-[var(--wsd-text-muted)] leading-[1.45] truncate">
              {isKm ? 'បិទ' : 'Closed'}
            </span>
            <span className="text-[17px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text-secondary)] leading-none">
              {formatNum(totalClosed)}
            </span>
          </div>
        </div>

        {/* Two Integrated List Rows */}
        <div className="divide-y divide-[var(--wsd-hairline)]">
          {breakdownItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={onNavigateTab ? () => onNavigateTab(item.key) : undefined}
              className="group w-full min-h-[54px] px-4 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[var(--wsd-accent-soft)]/60 active:bg-[var(--wsd-accent-soft)] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <span className="shrink-0 text-[var(--wsd-accent)] flex items-center justify-center">
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] text-[var(--wsd-text)] leading-[1.5] truncate">
                    {item.title}
                  </div>
                  <div className="text-[11.5px] text-[var(--wsd-text-muted)] leading-[1.45] truncate">
                    {item.subtitle}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right">
                  <div className="text-[15.5px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text)] leading-tight">
                    {formatNum(item.total)}
                  </div>
                  <div className="text-[10.5px] text-[var(--wsd-text-muted)] leading-[1.45] whitespace-nowrap">
                    <span className="text-[var(--wsd-accent)]">
                      {isKm ? `បើក ${formatNum(item.open)}` : `${formatNum(item.open)} open`}
                    </span>
                    <span className="mx-1" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      {isKm ? `បិទ ${formatNum(item.closed)}` : `${formatNum(item.closed)} closed`}
                    </span>
                  </div>
                </div>
                {onNavigateTab && (
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:text-[var(--wsd-accent)] group-hover:translate-x-0.5 transition-all shrink-0" />
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
