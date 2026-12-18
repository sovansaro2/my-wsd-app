import { ChevronLeft } from 'lucide-react';
import Users from './Users';
import { useLanguage } from '../contexts/LanguageContext';

interface AdminPanelProps {
  initialTab?: 'users';
  onNavigateTab?: (tab: string) => void;
  onBack?: () => void;
}

export default function AdminPanel({ onBack }: AdminPanelProps) {
  const { language } = useLanguage();

  return (
    <div className="min-h-full flex flex-col max-w-6xl mx-auto w-full font-battambang">
      <div className="no-print hidden md:flex items-center justify-between gap-3 pb-3 mb-4 border-b border-[var(--wsd-hairline)]">
        <div className="flex items-center gap-2 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-1.5 -ml-1.5 text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-heading)] transition-colors cursor-pointer shrink-0"
              title={language === 'en' ? 'Back' : 'ត្រឡប់'}
              aria-label={language === 'en' ? 'Back' : 'ត្រឡប់'}
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-title text-lg sm:text-xl text-[var(--wsd-heading)] truncate">
              {language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}
            </h1>
            <p className="text-xs text-[var(--wsd-text-muted)] font-battambang mt-0.5 truncate">
              {language === 'en' ? 'User accounts and roles' : 'គណនី និងសិទ្ធិអ្នកប្រើប្រាស់'}
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 min-w-0 animate-tab-enter">
        <Users hideHeader={true} />
      </div>
    </div>
  );
}
