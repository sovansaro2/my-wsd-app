import { useEffect, useState } from 'react';
import { api } from '../lib/apiClient';
import {
  CalendarDays,
  CircleDollarSign,
  List,
  Heart,
  Landmark,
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
  onNavigateTab?: (tab: 'records' | 'categories' | 'donations' | 'account' | 'history') => void;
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

  const quickActions = [
    {
      id: 'calendar',
      label: isKm ? 'ប្រតិទិន' : 'Calendar',
      icon: CalendarDays,
      onClick: () => onOpenCalendar?.(),
    },
    {
      id: 'records',
      label: isKm ? 'ហិរញ្ញវត្ថុ' : 'Finance',
      icon: CircleDollarSign,
      onClick: () => onNavigateTab?.('records'),
    },
    {
      id: 'categories',
      label: isKm ? 'បញ្ជី' : 'Lists',
      icon: List,
      onClick: () => onNavigateTab?.('categories'),
    },
    {
      id: 'donations',
      label: isKm ? 'បរិច្ចាគ' : 'Donate',
      icon: Heart,
      onClick: () => onNavigateTab?.('donations'),
    },
    {
      id: 'history',
      label: isKm ? 'អំពីវត្ត' : 'About',
      icon: Landmark,
      onClick: () => onNavigateTab?.('history'),
    },
  ];

  return (
    <div className="flex flex-col pb-6 md:pb-4 font-battambang transition-colors duration-200">
      <div className="w-full space-y-5 sm:space-y-6">
        {error && (
          <div className="bg-red-50 dark:bg-red-950/30 text-[#982B2B] dark:text-red-300 px-4 py-3 rounded-2xl text-sm border border-red-200 dark:border-red-900/40">
            {error}
          </div>
        )}

        {/* Section 1: Sanctuary Showcase Slider */}
        <div className="w-full">
          <ImageSlider />
        </div>

        {/* Section 2: Native App Quick Services Dock */}
        <section aria-label={isKm ? 'មុខងារសំខាន់ៗ' : 'Key Features'} className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="font-title text-[14.5px] sm:text-base text-[#12323A] dark:text-white">
              {isKm ? 'មុខងារសំខាន់ៗ' : 'Quick Access'}
            </h3>
          </div>

          <div className="app-card rounded-[20px] p-2 sm:p-3">
            <div className="grid grid-cols-5 gap-1 sm:gap-2">
              {quickActions.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    type="button"
                    onClick={action.onClick}
                    className="group min-h-[68px] sm:min-h-[76px] rounded-[14px] px-1 py-2.5 flex flex-col items-center justify-center gap-1.5 hover:bg-[#F4F2EC]/80 dark:hover:bg-white/[0.04] active:scale-[0.94] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#163F48]/30"
                  >
                    <Icon className="w-[22px] h-[22px] sm:w-6 sm:h-6 text-[#163F48] dark:text-[#E2BD42] stroke-[1.75] group-hover:scale-105 transition-transform shrink-0" />
                    <span className="text-[11px] sm:text-[12.5px] font-medium text-[#12323A] dark:text-slate-100 whitespace-nowrap leading-tight">
                      {action.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 3: Native Lists Overview */}
        <div className="w-full">
          <ListSummaryCard
            seils={seils}
            categories={categories}
            language={language}
            onNavigateTab={onNavigateTab}
          />
        </div>
      </div>
    </div>
  );
}
