import { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';
import {
  CalendarDays,
  Landmark,
  Heart,
  BarChart3,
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

export default function Dashboard({
  onNavigateTab,
  onOpenCalendar,
}: {
  onNavigateTab?: (tab: 'records' | 'categories' | 'donations' | 'account' | 'history' | 'reports') => void;
  onOpenCalendar?: () => void;
  userRole?: 'admin' | 'user' | null;
}) {
  const { language } = useLanguage();
  const isKm = language === 'km';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [seils, setSeils] = useState<SeilPeriod[]>([]);
  const [categories, setCategories] = useState<ListCategory[]>([]);

  useEffect(() => {
    fetchData();

    const onDataRefreshed = () => {
      fetchData();
    };

    window.addEventListener('wsd-data-refreshed', onDataRefreshed);
    return () => {
      window.removeEventListener('wsd-data-refreshed', onDataRefreshed);
    };
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [seilData, categoriesData] = await Promise.all([
        api.getSeilPeriods().catch(() => []),
        api.getNameListCategories().catch(() => []),
      ]);
      setSeils(seilData || []);
      setCategories(categoriesData || []);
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
      subtitle: isKm ? 'ថ្ងៃសីល បុណ្យ' : 'Holy days',
      icon: CalendarDays,
      iconColor: 'text-[#0A7355] dark:text-[#34D399]',
      cardTint: 'bg-[#F2FBF7] dark:bg-[#11241E] border-emerald-500/12 dark:border-emerald-400/15',
      onClick: () => onOpenCalendar?.(),
    },
    {
      id: 'history',
      title: isKm ? 'អំពីវត្ត' : 'Monastery',
      subtitle: isKm ? 'ប្រវត្តិវត្ត' : 'History',
      icon: Landmark,
      iconColor: 'text-[#D98A16] dark:text-[#FBBF24]',
      cardTint: 'bg-[#FEFBF2] dark:bg-[#1E1C14] border-amber-500/12 dark:border-amber-400/15',
      onClick: () => onNavigateTab?.('history'),
    },
    {
      id: 'donations',
      title: isKm ? 'បរិច្ចាគ' : 'Donations',
      subtitle: isKm ? 'សប្បុរសជន' : 'Benefactors',
      icon: Heart,
      iconColor: 'text-[#1D74D8] dark:text-[#60A5FA]',
      cardTint: 'bg-[#F3F8FE] dark:bg-[#121D29] border-blue-500/12 dark:border-blue-400/15',
      onClick: () => onNavigateTab?.('donations'),
    },
    {
      id: 'reports',
      title: isKm ? 'របាយការណ៍' : 'Reports',
      subtitle: isKm ? 'សង្ខេបបញ្ជី' : 'Summary',
      icon: BarChart3,
      iconColor: 'text-[#7C3AED] dark:text-[#A78BFA]',
      cardTint: 'bg-[#F8F5FE] dark:bg-[#1C1628] border-violet-500/12 dark:border-violet-400/15',
      onClick: () => onNavigateTab?.('reports'),
    },
  ];

  return (
    <div className="flex flex-col pb-6 md:pb-4 font-battambang transition-colors duration-200">
      {/* Curved Emerald Header Backdrop Merging Seamlessly Behind Upper Hero Slider on Mobile */}
      <div className="md:hidden relative -mx-3.5 -mt-4 px-3.5 pt-2.5 pb-1">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[66%] bg-gradient-to-b from-[#065F46] via-[#0A7757] to-[#11926C] dark:from-[#063E2F] dark:via-[#074E3B] dark:to-[#0A624B] rounded-b-[32px] overflow-hidden pointer-events-none"
        >
          {/* Subtle decorative leaf arc */}
          <svg
            viewBox="0 0 220 120"
            fill="none"
            className="absolute -top-4 right-0 w-44 h-auto opacity-15 select-none"
          >
            <path d="M180 10C150 35 125 65 110 105" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M165 25C142 18 122 28 118 48C138 50 156 42 165 25Z" fill="white" fillOpacity="0.45" />
            <path d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z" fill="white" fillOpacity="0.35" />
          </svg>
        </div>
        <div className="relative z-10">
          <ImageSlider />
        </div>
      </div>

      {/* Desktop Slider */}
      <div className="hidden md:block w-full mb-5">
        <ImageSlider />
      </div>

      <div className="w-full space-y-5 mt-3.5 md:mt-0 relative z-10">
        {error && (
          <div className="bg-red-50 dark:bg-red-950/30 text-[#C23B3B] dark:text-red-300 px-4 py-3 rounded-2xl text-sm border border-red-200 dark:border-red-900/40">
            {error}
          </div>
        )}

        {/* Section 2: 4-Column Crisp Pastel Feature Cards (Real App Navigation) */}
        <section aria-label={isKm ? 'មុខងារសំខាន់ៗ' : 'Quick Access'}>
          <div className="grid grid-cols-4 gap-2 sm:gap-3.5">
            {quickCards.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`group ${item.cardTint} border rounded-[18px] sm:rounded-[20px] px-1.5 py-3 sm:px-3 sm:py-4 flex flex-col items-center justify-center text-center shadow-[0_2px_10px_rgba(6,95,70,0.04)] hover:shadow-md active:scale-[0.95] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A7355]/30`}
                >
                  <Icon className={`w-[22px] h-[22px] sm:w-6 sm:h-6 ${item.iconColor} stroke-[1.85] group-hover:scale-105 transition-transform shrink-0 mb-1.5`} />
                  <span className="text-[12px] sm:text-[13.5px] font-semibold text-[#0F1F1B] dark:text-white leading-[1.6] whitespace-nowrap">
                    {item.title}
                  </span>
                  <span className="text-[10px] sm:text-[11.5px] text-slate-500 dark:text-slate-400 leading-[1.55] truncate w-full">
                    {item.subtitle}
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
