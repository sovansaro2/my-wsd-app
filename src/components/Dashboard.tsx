import { uniqueRows } from '../lib/listRows';
import { useCambodiaToday } from '../lib/useCambodiaToday';
import { scopedStorage } from '../lib/offlineScope';
import { useEffect, useRef, useState } from 'react';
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
  ArrowUpRight,
} from 'lucide-react';
import ImageSlider from './ImageSlider';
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
      const cached = mirror.getItem('cached_seils');
      return cached ? uniqueRows<any>(JSON.parse(cached)) : [];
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
      const rows = result.value;
      try {
        mirror.setItem(index === 0 ? 'cached_seils' : 'cached_name_list_categories', JSON.stringify(rows));
      } catch {}
    });
    setError(failed ? (isKm ? 'ទិន្នន័យមិនទាន់ពេញលេញ។ សាកល្បងម្ដងទៀត' : 'Incomplete data. Retry') : '');
    setLoading(false);
  };

  if (loading) return <LoadingScreen />;

  const dayNumber = String(today.getDate()).padStart(2, '0');
  const monthLabel = isKm ? KHMER_MONTHS[today.getMonth()] : EN_MONTHS[today.getMonth()];

  const horizontalBentoItems = [
    {
      id: 'benefactors',
      title: isKm ? 'សប្បុរសជន' : 'Benefactors',
      meta: isKm ? 'បញ្ជីសប្បុរសជន' : 'Contributors',
      icon: Users,
      onClick: () => onNavigateTab?.('benefactors'),
    },
    {
      id: 'reports',
      title: isKm ? 'របាយការណ៍' : 'Reports',
      meta: isKm ? 'សង្ខេបហិរញ្ញវត្ថុ' : 'Financial brief',
      icon: BarChart3,
      onClick: () => onNavigateTab?.('reports'),
    },
  ];

  const lightweightShortcuts = [
    {
      id: 'history',
      title: isKm ? 'ប្រវត្តិវត្ត' : 'History',
      icon: Landmark,
      onClick: () => onNavigateTab?.('history'),
    },
    {
      id: 'donations',
      title: isKm ? 'បរិច្ចាគ' : 'Donations',
      icon: HeartHandshake,
      onClick: () => onNavigateTab?.('donations'),
    },
    {
      id: 'structure',
      title: isKm ? 'រចនាសម្ព័ន្ធ' : 'Structure',
      icon: Network,
      onClick: () => onNavigateTab?.('structure'),
    },
    {
      id: 'gallery',
      title: isKm ? 'កម្រងរូបភាព' : 'Photo Gallery',
      icon: Images,
      onClick: () => onNavigateTab?.('gallery'),
    },
  ];

  return (
    <div className="flex flex-col space-y-3.5 pb-2">
      {error && (
        <div className="wsd-surface-solid text-[var(--wsd-danger)] px-4 py-3 rounded-[16px] text-sm">
          <button onClick={() => fetchData()}>{error}</button>
        </div>
      )}

      {/* Editorial Bento & Liquid Glass Home Composition */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 lg:gap-5 items-stretch">
        {/* Hero Authentic Monastery Media Showcase */}
        <div className="lg:col-span-7 lg:order-1 flex flex-col">
          <ImageSlider active={isActive} />
        </div>

        {/* Asymmetric Editorial Bento + Lightweight Icon Shortcuts */}
        <section
          aria-label={isKm ? 'មុខងារសំខាន់ៗ' : 'Quick Access'}
          className="lg:col-span-12 lg:order-3 space-y-2.5"
        >
          <div className="grid grid-cols-12 gap-2.5 items-stretch">
            {/* Larger Feature Tile: Buddhist Calendar */}
            <button
              type="button"
              onClick={() => onOpenCalendar?.()}
              className="group col-span-5 lg:col-span-4 wsd-bento-feature rounded-[20px] min-h-[116px] p-3.5 flex flex-col justify-between text-left cursor-pointer wsd-pressable"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <CalendarDays className="w-[20px] h-[20px] text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
                <ArrowUpRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:text-[var(--wsd-accent)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>

              <div className="mt-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[26px] font-bold font-rajdhani tabular-nums text-[var(--wsd-text)] leading-none">
                    {dayNumber}
                  </span>
                  <span className="text-[11.5px] text-[var(--wsd-accent)] leading-[1.45] truncate">
                    {monthLabel}
                  </span>
                </div>
                <div className="text-[13.5px] font-medium text-[var(--wsd-text)] leading-[1.5] mt-1 truncate">
                  {isKm ? 'ប្រតិទិន' : 'Calendar'}
                </div>
              </div>
            </button>

            {/* Compact Horizontal Tiles: Benefactors & Reports */}
            <div className="col-span-7 lg:col-span-4 flex flex-col gap-2.5">
              {horizontalBentoItems.filter(item => item.id !== 'reports' || userRole === 'admin').map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className="group flex-1 wsd-bento-tile rounded-[18px] min-h-[53px] px-3.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer wsd-pressable"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <Icon className="w-[19px] h-[19px] text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] text-[var(--wsd-text)] leading-[1.45] truncate">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-[var(--wsd-text-muted)] leading-[1.4] truncate">
                          {item.meta}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] group-hover:text-[var(--wsd-accent)] group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>
                );
              })}
            </div>

            {/* Lightweight Borderless Icon Shortcuts: History, Donations, Structure, Photo Gallery */}
            <div className="col-span-12 lg:col-span-4 flex items-center">
              <div className="w-full grid grid-cols-4 gap-0.5 sm:gap-1 pt-0.5 lg:pt-0">
                {lightweightShortcuts.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.onClick}
                      className="group min-h-[54px] px-1 py-1.5 rounded-[14px] flex flex-col items-center justify-center text-center gap-1 hover:bg-[var(--wsd-accent-soft)] active:bg-[var(--wsd-accent-soft-hover)] transition-colors cursor-pointer wsd-pressable"
                    >
                      <Icon className="w-[19px] h-[19px] text-[var(--wsd-accent)] stroke-[1.7] group-hover:scale-105 transition-transform duration-150 shrink-0" />
                      <span className="text-[11px] min-[375px]:text-[11.5px] sm:text-[12px] text-[var(--wsd-text-secondary)] group-hover:text-[var(--wsd-text)] leading-[1.45] text-center transition-colors">
                        {item.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Compact Editorial Statistics Strip + Two Integrated List Rows */}
        <div className="lg:col-span-5 lg:order-2 flex flex-col">
          {!error && <ListSummaryCard
            seils={seils}
            categories={categories}
            language={language}
            onNavigateTab={(tab) => onNavigateTab?.(tab)}
          />}
        </div>
      </div>
      {giftError && (
        <button onClick={() => fetchData(true)}>
          {isKm ? 'មិនអាចផ្ទុកបញ្ជីសប្បុរសជន។ សាកល្បងម្ដងទៀត' : 'Cannot load donors. Retry'}
        </button>
      )}
      {gifts.length > 0 && (
        <section>
          <h2 className="font-title">{isKm ? 'សប្បុរសជនចាប់ពី ១០០,០០០ រៀល' : 'Donations of 100,000 KHR and above'}</h2>
          <ul className="divide-y divide-[var(--wsd-hairline)]">
            {gifts.map(gift => (
              <li key={gift.source_type + ':' + gift.id} className="flex justify-between gap-3 py-2 text-sm">
                <span className="wrap-anywhere">{gift.name}</span>
                <span className="font-semibold tabular-nums whitespace-nowrap">{gift.amount.toLocaleString('en-US')} ៛</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
