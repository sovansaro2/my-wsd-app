import { uniqueRows } from '../lib/listRows';
import { useCambodiaToday } from '../lib/useCambodiaToday';
import { calculateKhmerLunar } from '../lib/khmerCalendar';
import { scopedStorage } from '../lib/offlineScope';
import { scrubLegacySeilStorageKey } from '../lib/offlineStore';
import { stripPrivateSeilPeriodFieldsList } from '../../shared/dataPrivacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/apiClient';
import {
  CalendarDays,
  Landmark,
  Users,
  HeartHandshake,
  BarChart3,
  Network,
  Images,
  ChevronRight,
} from 'lucide-react';
import FinancialOverviewCard from './FinancialOverviewCard';
import { ListSummaryCard } from './ListSummaryCard';
import { LoadingScreen } from './ui/LoadingScreen';
import { useLanguage } from '../contexts/LanguageContext';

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

const KHMER_MONTHS = [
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

const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export default function Dashboard({
  onNavigateTab,
  onOpenCalendar,
  isActive = true,
  userRole,
}: {
  onNavigateTab?: (
    tab:
      | 'records'
      | 'categories'
      | 'donations'
      | 'benefactors'
      | 'structure'
      | 'account'
      | 'history'
      | 'reports'
      | 'gallery'
  ) => void;
  onOpenCalendar?: () => void;
  userRole?: 'admin' | 'user' | null;
  isActive?: boolean;
}) {
  const { language } = useLanguage();
  const mirror = scopedStorage();
  const isKm = language === 'km';
  const [seils, setSeils] = useState<SeilPeriod[]>(() => {
    try {
      const cleaned = scrubLegacySeilStorageKey(mirror, 'cached_seils');
      return cleaned ? uniqueRows<any>(cleaned) : [];
    } catch {
      return [];
    }
  });
  const [categories, setCategories] = useState<ListCategory[]>(() => {
    try {
      const cached = mirror.getItem('cached_name_list_categories');
      return cached ? uniqueRows<any>(JSON.parse(cached)) : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(() => seils.length === 0 && categories.length === 0);
  const { date: today } = useCambodiaToday();
  const request = useRef(0);
  const [gifts, setGifts] = useState<Array<{ id: string; source_type: string; name: string; amount: number }>>([]);
  const [giftError, setGiftError] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isActive !== false) fetchData();

    const onDataRefreshed = () => {
      fetchData(true);
    };

    window.addEventListener('wsd-data-refreshed', onDataRefreshed);
    return () => {
      request.current++;
      window.removeEventListener('wsd-data-refreshed', onDataRefreshed);
    };
  }, [isActive]);

  const fetchData = async (silent = false) => {
    const id = ++request.current;
    if (!silent && !seils.length && !categories.length) setLoading(true);
    // The public donor endpoint already applies consent and cross-list reconciliation.
    void api.get100kDonors().then(rows => {
      if (request.current !== id) return;
      if (!Array.isArray(rows)) throw Error('Invalid donor response');
      setGifts(rows);
      setGiftError(false);
    }).catch(() => {
      if (request.current === id) {
        setGifts([]);
        setGiftError(true);
      }
    });
    const results = await Promise.allSettled([
      api.getSeilPeriods().then(rows => uniqueRows<SeilPeriod>(rows)),
      api.getNameListCategories().then(rows => uniqueRows<ListCategory>(rows)),
    ]);
    if (request.current !== id) return;
    let failed = false;
    const [periods, lists] = results;
    if (periods.status === 'fulfilled') setSeils(periods.value);
    if (lists.status === 'fulfilled') setCategories(lists.value);
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        failed = true;
        return;
      }
      const rows = index === 0 ? stripPrivateSeilPeriodFieldsList(result.value as any[]) : result.value;
      try {
        mirror.setItem(index === 0 ? 'cached_seils' : 'cached_name_list_categories', JSON.stringify(rows));
      } catch {}
    });
    setError(failed ? (isKm ? 'ទិន្នន័យមិនទាន់ពេញលេញ។ សាកល្បងម្ដងទៀត' : 'Incomplete data. Retry') : '');
    setLoading(false);
  };

  const lunarInfo = useMemo(() => {
    try {
      return calculateKhmerLunar(today);
    } catch {
      return null;
    }
  }, [today]);

  if (loading) return <LoadingScreen />;

  const dayNumber = String(today.getDate()).padStart(2, '0');
  const monthLabel = isKm ? KHMER_MONTHS[today.getMonth()] : EN_MONTHS[today.getMonth()];
  const lunarText = lunarInfo
    ? `${lunarInfo.lunarDayStr} ${lunarInfo.lunarMonthStr}`
    : isKm
      ? 'ប្រតិទិនពុទ្ធសាសនា'
      : 'Buddhist Calendar';
  const holyDayAccent = lunarInfo?.shortHoliday
    ? lunarInfo.shortHoliday
    : lunarInfo?.isSeil
      ? isKm
        ? 'ថ្ងៃសីល'
        : 'Seil Day'
      : null;

  const quickActions = [
    {
      id: 'history',
      title: isKm ? 'ប្រវត្តិវត្ត' : 'History',
      icon: Landmark,
      iconColor: 'text-orange-600 dark:text-orange-400',
      onClick: () => onNavigateTab?.('history'),
    },
    {
      id: 'structure',
      title: isKm ? 'រចនាសម្ព័ន្ធ' : 'Structure',
      icon: Network,
      iconColor: 'text-indigo-600 dark:text-indigo-400',
      onClick: () => onNavigateTab?.('structure'),
    },
    {
      id: 'donations',
      title: isKm ? 'បរិច្ចាគ' : 'Donations',
      icon: HeartHandshake,
      iconColor: 'text-rose-600 dark:text-rose-400',
      onClick: () => onNavigateTab?.('donations'),
    },
    {
      id: 'benefactors',
      title: isKm ? 'សប្បុរសជន' : 'Benefactors',
      icon: Users,
      iconColor: 'text-amber-600 dark:text-amber-400',
      onClick: () => onNavigateTab?.('benefactors'),
    },
    {
      id: 'gallery',
      title: isKm ? 'កម្រងរូបភាព' : 'Gallery',
      icon: Images,
      iconColor: 'text-sky-600 dark:text-sky-400',
      onClick: () => onNavigateTab?.('gallery'),
    },
    {
      id: 'reports',
      title: isKm ? 'របាយការណ៍' : 'Reports',
      icon: BarChart3,
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      onClick: () => onNavigateTab?.('reports'),
    },
  ].filter((item) => item.id !== 'reports' || userRole === 'admin');

  return (
    <div className="flex flex-col space-y-3.5 pb-2">
      {error && (
        <div className="wsd-matte-card text-[var(--wsd-danger)] px-4 py-3 rounded-[14px] text-sm">
          <button type="button" onClick={() => fetchData()} className="cursor-pointer">
            {error}
          </button>
        </div>
      )}

      {/* V2 Native Editorial Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 lg:gap-5 items-stretch">
        {/* Monastery Balance Hero Card (Moved from Account — PIN Protected for Admin) */}
        {userRole === 'admin' && (
          <div className="lg:col-span-6 flex flex-col">
            <FinancialOverviewCard userRole={userRole} variant="hero" />
          </div>
        )}

        {/* Integrated Single-Row Date Ribbon + Separated 3x2 Matte Action Cards */}
        <div className={`${userRole === 'admin' ? 'lg:col-span-6' : 'lg:col-span-12'} flex flex-col gap-3.5`}>
          <button
            type="button"
            onClick={() => onOpenCalendar?.()}
            className="group w-full wsd-matte-card rounded-[14px] px-3.5 py-2.5 min-h-[46px] flex items-center justify-between gap-2 text-left hover:border-[var(--wsd-accent)]/40 transition-colors cursor-pointer wsd-pressable"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <CalendarDays className="w-[18px] h-[18px] text-amber-600 dark:text-amber-400 stroke-[1.85] shrink-0" />
              <div className="flex items-baseline gap-1.5 min-w-0 truncate">
                <span className="text-[20px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text)] leading-none shrink-0">
                  {dayNumber}
                </span>
                <span className="text-[13px] font-bold text-emerald-700 dark:text-emerald-400 leading-none shrink-0">
                  {monthLabel}
                </span>
                <span className="text-[12px] text-[var(--wsd-text-muted)] shrink-0" aria-hidden="true">
                  ·
                </span>
                <span className="text-[12.5px] text-[var(--wsd-text-secondary)] truncate">
                  {lunarText}
                </span>
                {holyDayAccent && (
                  <>
                    <span className="text-[12px] text-[var(--wsd-text-muted)] shrink-0" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[12px] font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap shrink-0">
                      {holyDayAccent}
                    </span>
                  </>
                )}
              </div>
            </div>
            <span className="inline-flex items-center gap-0.5 text-[12px] text-emerald-700 dark:text-emerald-400 font-medium group-hover:opacity-80 transition-opacity whitespace-nowrap shrink-0">
              <span>{isKm ? 'ប្រតិទិន' : 'Calendar'}</span>
              <ChevronRight className="w-3.5 h-3.5 stroke-[1.8]" />
            </span>
          </button>

          <section aria-label={isKm ? 'មុខងារសំខាន់ៗ' : 'Quick Access'}>
            <div className="grid grid-cols-6 gap-2.5">
              {quickActions.map((item, idx) => {
                const Icon = item.icon;
                const isFiveItemSecondRow = quickActions.length === 5 && idx >= 3;
                const colSpanClass = isFiveItemSecondRow ? 'col-span-3' : 'col-span-2';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className={`${colSpanClass} group wsd-matte-card rounded-[14px] min-h-[70px] px-2 py-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-[var(--wsd-accent)]/40 active:opacity-90 transition-colors cursor-pointer wsd-pressable`}
                  >
                    <Icon className={`w-[21px] h-[21px] ${item.iconColor} stroke-[1.85] group-hover:scale-105 transition-transform duration-150 shrink-0`} />
                    <span className="text-[11.5px] min-[375px]:text-[12px] text-[var(--wsd-text)] leading-[1.35] truncate max-w-full">
                      {item.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Compact 2-Column Lists Overview */}
        <div className="lg:col-span-12">
          {!error && (
            <ListSummaryCard
              seils={seils}
              categories={categories}
              language={language}
              onNavigateTab={(tab) => onNavigateTab?.(tab)}
            />
          )}
        </div>
      </div>

      {giftError && (
        <button
          type="button"
          onClick={() => fetchData(true)}
          className="wsd-matte-card rounded-[14px] px-4 py-3 text-left text-xs text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] cursor-pointer"
        >
          {isKm ? 'មិនអាចផ្ទុកបញ្ជីសប្បុរសជន។ សាកល្បងម្ដងទៀត' : 'Cannot load donors. Retry'}
        </button>
      )}

      {/* Public High-Tier Donors (Directly Visible Amounts — AGENTS.md Compliant) */}
      {gifts.length > 0 && (
        <section className="flex flex-col space-y-2">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <h2 className="font-title text-[15px] text-[var(--wsd-heading)] leading-[1.35] truncate">
              {isKm ? 'សប្បុរសជនចាប់ពី 100,000 ៛' : 'Donations of 100,000 KHR+'}
            </h2>
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('benefactors')}
                className="inline-flex items-center gap-0.5 text-[12px] text-emerald-700 dark:text-emerald-400 font-medium hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{isKm ? 'មើលទាំងអស់' : 'View all'}</span>
                <ChevronRight className="w-3.5 h-3.5 stroke-[1.8]" />
              </button>
            )}
          </div>
          <div className="wsd-matte-card rounded-[16px] px-3.5 py-1">
            <ul className="divide-y divide-[var(--wsd-hairline)]">
              {gifts.map((gift, index) => (
                <li
                  key={gift.source_type + ':' + gift.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]"
                >
                  <div className="flex items-baseline gap-2.5 min-w-0">
                    <span
                      className={`text-[12.5px] font-rajdhani font-bold tabular-nums w-[18px] shrink-0 ${
                        index < 3
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[var(--wsd-text-muted)]'
                      }`}
                    >
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="text-[var(--wsd-text)] leading-[1.4] wrap-anywhere">
                      {gift.name}
                    </span>
                  </div>
                  <span className="font-rajdhani font-bold text-[15px] tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0">
                    {gift.amount.toLocaleString('en-US')} ៛
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </div>
  );
}
