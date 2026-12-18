import React from 'react';
import { BookOpen, FolderOpen, ChevronRight } from 'lucide-react';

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

function statusCounts(rows: Array<{ is_closed?: boolean; status?: string }>) {
  let open = 0;
  let closed = 0;
  for (const row of rows) {
    if (typeof row.is_closed === 'boolean') row.is_closed ? closed++ : open++;
    else if (row.status === 'closed' || row.status === 'completed') closed++;
    else if (row.status === 'open' || row.status === 'active') open++;
    else return { open: null, closed: null };
  }
  return { open, closed };
}

export const ListSummaryCard: React.FC<ListSummaryCardProps> = ({
  seils,
  categories,
  language = 'km',
  onNavigateTab,
}) => {
  const isKm = language === 'km';
  const formatNum = (n: number | null) => (n === null ? '—' : n.toString());

  const otherTotal = categories.length;
  const financeTotal = seils.length;
  const { open: otherActiveCount, closed: otherClosedCount } = statusCounts(categories);
  const { open: financeActiveCount, closed: financeClosedCount } = statusCounts(seils);
  const totalOpen =
    otherActiveCount === null || financeActiveCount === null
      ? null
      : otherActiveCount + financeActiveCount;
  const totalClosed = totalOpen === null ? null : otherTotal + financeTotal - totalOpen;
  const totalAll = otherTotal + financeTotal;

  const breakdownItems: Array<{
    key: 'records' | 'categories';
    title: string;
    unitLabel: string;
    icon: React.ReactNode;
    total: number;
    open: number | null;
    closed: number | null;
  }> = [
    {
      key: 'records',
      title: isKm ? 'បញ្ជីហិរញ្ញវត្ថុ' : 'Finance Lists',
      unitLabel: isKm ? 'វេនសីល' : 'periods',
      icon: <BookOpen className="w-[17px] h-[17px] stroke-[1.85] text-emerald-600 dark:text-emerald-400" />,
      total: financeTotal,
      open: financeActiveCount,
      closed: financeClosedCount,
    },
    {
      key: 'categories',
      title: isKm ? 'បញ្ជីផ្សេងៗ' : 'Other Lists',
      unitLabel: isKm ? 'បញ្ជី' : 'lists',
      icon: <FolderOpen className="w-[17px] h-[17px] stroke-[1.85] text-amber-600 dark:text-amber-400" />,
      total: otherTotal,
      open: otherActiveCount,
      closed: otherClosedCount,
    },
  ];

  const hasTotalStatus = totalOpen !== null && totalClosed !== null;

  return (
    <section
      aria-label={isKm ? 'ព័ត៌មានបញ្ជី' : 'Lists Overview'}
      className="flex flex-col space-y-2"
    >
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <h2 className="font-title text-[15px] text-[var(--wsd-heading)] leading-[1.35] truncate">
          {isKm ? 'ព័ត៌មានបញ្ជី' : 'Lists Overview'}
        </h2>
        <span className="text-[12px] font-rajdhani tabular-nums text-[var(--wsd-text-secondary)] whitespace-nowrap">
          {hasTotalStatus
            ? isKm
              ? `សរុប ${formatNum(totalAll)} · បើក ${formatNum(totalOpen)} · បិទ ${formatNum(totalClosed)}`
              : `Total ${formatNum(totalAll)} · Open ${formatNum(totalOpen)} · Closed ${formatNum(totalClosed)}`
            : isKm
              ? `សរុប ${formatNum(totalAll)}`
              : `Total ${formatNum(totalAll)}`}
        </span>
      </div>

      {/* Compact 2-Column Matte Summary Tiles */}
      <div className="grid grid-cols-2 gap-2.5">
        {breakdownItems.map((item) => {
          const hasItemStatus = item.open !== null && item.closed !== null;
          return (
            <button
              key={item.key}
              type="button"
              onClick={onNavigateTab ? () => onNavigateTab(item.key) : undefined}
              className="group wsd-matte-card rounded-[14px] px-3 py-3 flex flex-col justify-between gap-2.5 text-left hover:border-[var(--wsd-accent)]/40 active:opacity-90 transition-colors cursor-pointer wsd-pressable min-w-0"
            >
              <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="shrink-0 flex items-center justify-center">
                    {item.icon}
                  </span>
                  <span className="text-[12.5px] min-[375px]:text-[13px] font-semibold text-[var(--wsd-text)] leading-[1.35] truncate">
                    {item.title}
                  </span>
                </div>
                {onNavigateTab && (
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--wsd-text-muted)] group-hover:text-[var(--wsd-accent)] transition-colors shrink-0" />
                )}
              </div>

              <div className="flex items-baseline justify-between gap-1.5 w-full">
                <span className="text-[24px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text)] leading-none">
                  {formatNum(item.total)}
                </span>
                <span className="text-[11px] min-[375px]:text-[11.5px] font-rajdhani tabular-nums text-[var(--wsd-text-secondary)] whitespace-nowrap">
                  {hasItemStatus ? (
                    isKm ? (
                      <>
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">បើក {formatNum(item.open)}</span>
                        {' · '}
                        <span>បិទ {formatNum(item.closed)}</span>
                      </>
                    ) : (
                      <>
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{formatNum(item.open)}</span>
                        {' · '}
                        <span>{formatNum(item.closed)}</span>
                      </>
                    )
                  ) : (
                    item.unitLabel
                  )}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
