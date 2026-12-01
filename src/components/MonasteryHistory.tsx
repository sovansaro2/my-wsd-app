import {
  ArrowLeft,
  MapPin,
  Landmark,
  BookOpen,
  FolderOpen,
  CalendarDays,
  Phone,
  ArrowRight,
  Compass,
} from 'lucide-react';
import ImageSlider from './ImageSlider';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';
import { useLanguage } from '../contexts/LanguageContext';

interface MonasteryHistoryProps {
  onBack?: () => void;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
  onOpenCalendar?: () => void;
}

export default function MonasteryHistory({
  onBack,
  onNavigateTab,
  onOpenCalendar,
}: MonasteryHistoryProps) {
  const { language } = useLanguage();
  const isKm = language === 'km';

  return (
    <div className="flex flex-col pb-8 md:pb-4 font-battambang transition-colors duration-200">
      <div className="w-full space-y-5 sm:space-y-6">
        {/* Mobile Curved Emerald Backdrop + Back Action + Monastery Hero */}
        <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-0 md:pb-0 space-y-3">
          <EmeraldHeaderBackdrop heightClassName="h-[calc(70%+18rem)]" />

          {onBack && (
            <div className="relative z-10 flex items-center">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 text-sm font-medium text-white md:text-[#0A7355] md:dark:text-[#34D399] hover:opacity-80 active:scale-95 transition-all cursor-pointer py-1"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>{isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}</span>
              </button>
            </div>
          )}

          {/* Sacred Emerald Sanctuary Hero Card */}
          <section className="relative z-10 bg-gradient-to-br from-[#066349] via-[#0A7D5C] to-[#109870] dark:from-[#064A37] dark:via-[#086147] dark:to-[#0C7A5B] rounded-[24px] p-6 sm:p-8 text-white shadow-[0_10px_28px_rgba(6,95,70,0.22)] border border-white/15 overflow-hidden">
            <svg
              viewBox="0 0 220 140"
              fill="none"
              aria-hidden="true"
              className="absolute -bottom-3 -right-3 w-48 h-auto opacity-[0.12] pointer-events-none select-none"
            >
              <path d="M180 15C148 44 122 76 105 120" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M164 32C140 24 120 34 115 55C136 57 155 49 164 32Z" fill="white" fillOpacity="0.45" />
              <path d="M140 64C164 58 184 68 186 88C165 90 148 82 140 64Z" fill="white" fillOpacity="0.35" />
            </svg>
            <div className="relative z-10">
              <p className="text-xs sm:text-sm font-medium text-[#FDE047] tracking-wide mb-2">
                {isKm ? 'ប្រវត្តិ និងព័ត៌មានវត្ត' : 'Monastery Heritage & Profile'}
              </p>
              <h1 className="font-moul text-2xl sm:text-3xl text-white leading-snug">
                {isKm ? 'វត្តវារីបាការាម' : 'Wat Veary Bakaram'}
              </h1>
              <p className="font-title text-xl sm:text-2xl text-[#FDE047] mt-2 leading-snug">
                {isKm ? 'ហៅ វត្តស្នាយដួច' : 'Known as Wat Snay Duoc'}
              </p>
              <p className="text-sm sm:text-[15px] text-emerald-50/90 mt-3 leading-relaxed max-w-2xl">
                {isKm
                  ? 'ស្ថាប័នព្រះពុទ្ធសាសនា និងសហគមន៍'
                  : 'Buddhist sanctuary for Dhamma learning, preservation, and community harmony.'}
              </p>
            </div>
          </section>
        </div>

        {/* Monastery Photo Showcase */}
        <div className="w-full relative z-10">
          <ImageSlider />
        </div>

        {/* Section Title: ស្គាល់អំពីវត្ត */}
        <div className="space-y-3.5 sm:space-y-4">
          <div className="flex items-center gap-2.5 px-1">
            <span className="w-1 h-5 rounded-full bg-[#0A7355] dark:bg-[#34D399]" aria-hidden="true" />
            <h2 className="font-title text-xl sm:text-2xl text-[#0F1F1B] dark:text-white">
              {isKm ? 'ស្គាល់អំពីវត្ត' : 'About the Monastery'}
            </h2>
          </div>

          {/* Card 1: About Wat Snay Duoc */}
          <article className="app-card rounded-[22px] p-5 sm:p-6">
            <div className="flex items-center gap-2.5 mb-2.5">
              <Landmark className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] shrink-0" />
              <h3 className="font-title text-lg sm:text-xl text-[#0F1F1B] dark:text-white">
                {isKm ? 'អំពីវត្តស្នាយដួច' : 'About Wat Snay Duoc'}
              </h3>
            </div>
            <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {isKm
                ? 'វត្តវារីបាការាម ហៅ វត្តស្នាយដួច គឺជាទីអារាមដ៏ស្ងប់ស្ងាត់សម្រាប់ការសិក្សាព្រះធម៌ ការប្រតិបត្តិធម៌ សីល សមាធិ បញ្ញា និងការរួបរួមសាមគ្គីរបស់ពុទ្ធបរិស័ទក្នុងសហគមន៍។ ទីអារាមនេះជាកន្លែងរក្សាប្រពៃណី វប្បធម៌ និងព្រះពុទ្ធសាសនាឱ្យគង់វង្សយូរអង្វែង។'
                : 'Wat Veary Bakaram, widely known as Wat Snay Duoc, is a peaceful Buddhist sanctuary dedicated to Dhamma study, spiritual practice, and community unity. It serves as a center for preserving Khmer Buddhist heritage and supporting charitable works.'}
            </p>
          </article>

          {/* Grid for Location & Community Work */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
            {/* Card 2: Location */}
            <article className="app-card rounded-[22px] p-5 sm:p-6">
              <div className="flex items-center gap-2.5 mb-2.5">
                <MapPin className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] shrink-0" />
                <h3 className="font-title text-lg sm:text-xl text-[#0F1F1B] dark:text-white">
                  {isKm ? 'ទីតាំងវត្ត' : 'Monastery Location'}
                </h3>
              </div>
              <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {isKm
                  ? 'ភូមិពន្លាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ'
                  : 'Ponleang Village, Cheung Kuon Commune, Samraong District, Takeo Province, Cambodia'}
              </p>
              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-white/[0.06] flex items-center gap-2 text-xs sm:text-sm text-[#0F1F1B] dark:text-emerald-200/90">
                <Compass className="w-4 h-4 text-[#D98A16] dark:text-[#FBBF24] shrink-0" />
                <span>
                  {isKm
                    ? 'ព្រះរាជាណាចក្រកម្ពុជា'
                    : 'Kingdom of Cambodia'}
                </span>
              </div>
            </article>

            {/* Card 3: Contact & Monks Committee */}
            <article className="app-card rounded-[22px] p-5 sm:p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2.5 mb-2.5">
                  <Phone className="w-5 h-5 text-[#0A7355] dark:text-[#34D399] shrink-0" />
                  <h3 className="font-title text-lg sm:text-xl text-[#0F1F1B] dark:text-white">
                    {isKm ? 'ទំនាក់ទំនង' : 'Contact & Committee'}
                  </h3>
                </div>
                <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {isKm
                    ? 'សម្រាប់ព័ត៌មានអំពីពិធីបុណ្យ ការប្រគេនចង្ហាន់ ឬការចូលរួមកសាងសមិទ្ធផល សូមទំនាក់ទំនងព្រះចៅអធិការ ព្រះសង្ឃ និងគណៈកម្មការវត្តស្នាយដួច។'
                    : 'For inquiries regarding Buddhist ceremonies, offerings, or monastery development projects, please contact the Abbot, resident monks, and monastery committee.'}
                </p>
              </div>
              {onOpenCalendar && (
                <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-white/[0.06]">
                  <button
                    type="button"
                    onClick={onOpenCalendar}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0A7355] dark:text-[#34D399] hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    <CalendarDays className="w-4 h-4 shrink-0" />
                    <span>{isKm ? 'មើលប្រតិទិន និងកម្មវិធីបុណ្យ' : 'View Ceremonies & Calendar'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              )}
            </article>
          </div>

          {/* Card 4: Transparency & Achievements Navigation */}
          <article className="app-card rounded-[22px] p-5 sm:p-6">
            <h3 className="font-title text-lg sm:text-xl text-[#0F1F1B] dark:text-white mb-2">
              {isKm ? 'តម្លាភាព និងសមិទ្ធផលវត្ត' : 'Transparency & Monastery Records'}
            </h3>
            <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
              {isKm
                ? 'រាល់បច្ច័យសទ្ធាជ្រះថ្លារបស់ពុទ្ធបរិស័ទ និងសប្បុរសជន ត្រូវបានកត់ត្រាដោយតម្លាភាព និងបង្ហាញជាសាធារណៈតាមវេនសីល និងគម្រោងកសាងនីមួយៗ។'
                : 'Every offering and contribution from devotees and benefactors is recorded transparently and shared openly across Seil periods and construction projects.'}
            </p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
              {onNavigateTab && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('records')}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-[#0A7355] dark:text-[#34D399] hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    <BookOpen className="w-4 h-4 shrink-0" />
                    <span>{isKm ? 'បញ្ជីចំណូល-ចំណាយ' : 'Financial Records'}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab('categories')}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-[#0A7355] dark:text-[#34D399] hover:opacity-80 transition-opacity cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 shrink-0" />
                    <span>{isKm ? 'បញ្ជីផ្សេងៗ និងគម្រោងកសាង' : 'Project & Name Lists'}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                </>
              )}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
