import { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';
import {
  CalendarDays,
  Landmark,
  Users,
  BarChart3,
  Network,
} from 'lucide-react';
import { BiDonateHeart } from 'react-icons/bi';
import ImageSlider from './ImageSlider';
import { ListSummaryCard } from './ListSummaryCard';
import { LoadingScreen } from './ui/LoadingScreen';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';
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

export default function Dashboard({
  onNavigateTab,
  onOpenCalendar,
  isActive = true,
}: {
  onNavigateTab?: (tab: 'records' | 'categories' | 'donations' | 'benefactors' | 'structure' | 'account' | 'history' | 'reports') => void;
  onOpenCalendar?: () => void;
  userRole?: 'admin' | 'user' | null;
  isActive?: boolean;
}) {
  const { language } = useLanguage();
  const isKm = language === 'km';
  const [seils, setSeils] = useState<SeilPeriod[]>(() => {
    try {
      const cached = localStorage.getItem('cached_seils');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [categories, setCategories] = useState<ListCategory[]>(() => {
    try {
      const cached = localStorage.getItem('cached_name_list_categories');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(() => seils.length === 0 && categories.length === 0);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchData();

    const onDataRefreshed = () => {
      fetchData(true);
    };

    window.addEventListener('wsd-data-refreshed', onDataRefreshed);
    return () => {
      window.removeEventListener('wsd-data-refreshed', onDataRefreshed);
    };
  }, []);

  const fetchData = async (silent = false) => {
    try {
      if (!silent && seils.length === 0 && categories.length === 0) {
        setLoading(true);
      }
      const [seilData, categoriesData] = await Promise.all([
        api.getSeilPeriods().catch(() => []),
        api.getNameListCategories().catch(() => []),
      ]);
      const nextSeils = seilData || [];
      const nextCategories = categoriesData || [];
      setSeils(nextSeils);
      setCategories(nextCategories);
      try {
        localStorage.setItem('cached_seils', JSON.stringify(nextSeils));
        localStorage.setItem('cached_name_list_categories', JSON.stringify(nextCategories));
      } catch {}
    } catch (err: any) {
      setError(err.message || 'Error loading dashboard');
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <LoadingScreen />;

  const quickCards = [
    {
      id: 'calendar',
      title: isKm ? 'ប្រតិទិន' : 'Calendar',
      icon: CalendarDays,
      onClick: () => onOpenCalendar?.(),
    },
    {
      id: 'history',
      title: isKm ? 'ប្រវត្តិវត្ត' : 'Monastery',
      icon: Landmark,
      onClick: () => onNavigateTab?.('history'),
    },
    {
      id: 'benefactors',
      title: isKm ? 'សប្បុរសជន' : 'Benefactors',
      icon: Users,
      onClick: () => onNavigateTab?.('benefactors'),
    },
    {
      id: 'donations',
      title: isKm ? 'បរិច្ចាគ' : 'Donations',
      icon: BiDonateHeart,
      onClick: () => onNavigateTab?.('donations'),
    },
    {
      id: 'reports',
      title: isKm ? 'របាយការណ៍' : 'Reports',
      icon: BarChart3,
      onClick: () => onNavigateTab?.('reports'),
    },
    {
      id: 'structure',
      title: isKm ? 'រចនាសម្ព័ន្ធ' : 'Structure',
      icon: Network,
      onClick: () => onNavigateTab?.('structure'),
    },
  ];

  return (
    <div className="flex flex-col pb-6 md:pb-4 font-battambang transition-colors duration-200">
      {/* Curved Emerald Header Backdrop (Mobile) + Single Shared Hero Slider */}
      <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2.5 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-0 md:pb-0 md:mb-5">
        <EmeraldHeaderBackdrop heightClassName="h-[calc(66%+18rem)]" />
        <div className="relative z-10">
          <ImageSlider active={isActive} />
        </div>
      </div>

      <div className="w-full space-y-5 mt-3.5 md:mt-0 relative z-10">
        {error && (
          <div className="bg-red-50 dark:bg-red-950/30 text-[#C23B3B] dark:text-red-300 px-4 py-3 rounded-2xl text-sm border border-red-200 dark:border-red-900/40">
            {error}
          </div>
        )}

        {/* Section 2: 3-Column Unified Quick Access Cards (Left-aligned rows for easy expansion) */}
        <section aria-label={isKm ? 'មុខងារសំខាន់ៗ' : 'Quick Access'}>
          <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
            {quickCards.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className="group bg-white/95 dark:bg-[#0F2020]/92 border border-[#0E7466]/22 dark:border-teal-300/22 rounded-[18px] sm:rounded-[20px] px-2 py-3.5 sm:px-3 sm:py-4 flex flex-col items-center justify-center text-center shadow-[0_3px_12px_rgba(14,116,102,0.06)] hover:border-[#0E7466]/42 dark:hover:border-teal-300/42 hover:shadow-md active:scale-[0.95] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0E7466]/30"
                >
                  <Icon
                    className={`w-[23px] h-[23px] sm:w-6 sm:h-6 text-[#0A7355] dark:text-[#34D399] ${
                      item.id === 'donations' ? 'stroke-none stroke-0' : 'stroke-[1.85]'
                    } group-hover:scale-105 transition-transform shrink-0 mb-1.5`}
                  />
                  <span className="text-[12.5px] sm:text-[13.5px] font-semibold text-[#0F1F1B] dark:text-white leading-[1.6] whitespace-nowrap">
                    {item.title}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Section 3 & 4: Emerald Gradient Summary Banner + Floating List Cards */}
        <div className="w-full">
          <ListSummaryCard
            seils={seils}
            categories={categories}
            language={language}
            onNavigateTab={(tab) => onNavigateTab?.(tab)}
          />
        </div>
      </div>
    </div>
  );
}
