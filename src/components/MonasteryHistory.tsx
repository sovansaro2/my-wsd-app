import { ArrowLeft, Landmark } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';

interface MonasteryHistoryProps {
  onBack?: () => void;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
  onOpenCalendar?: () => void;
}

export default function MonasteryHistory({ onBack }: MonasteryHistoryProps) {
  const { language } = useLanguage();
  const isKm = language === 'km';

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col pb-8 md:pb-6 font-battambang transition-colors duration-200">
      <div className="w-full space-y-5">
        {onBack && (
          <div className="hidden md:flex items-center">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-accent)] transition-colors cursor-pointer py-1"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>{isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}</span>
            </button>
          </div>
        )}

        <section className="wsd-matte-card rounded-[20px] px-6 py-16 sm:py-20 flex flex-col items-center justify-center text-center gap-3.5">
          <Landmark
            className="w-10 h-10 text-orange-600 dark:text-orange-400 stroke-[1.5]"
            aria-hidden="true"
          />
          <p className="font-title text-[16px] sm:text-[18px] text-[var(--wsd-heading)] leading-relaxed">
            ប្រវត្តិវត្តកំពុងរៀបចំ
          </p>
        </section>
      </div>
    </div>
  );
}
