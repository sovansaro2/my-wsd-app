import {
  ArrowLeft,
  MapPin,
  BookOpen,
  FolderOpen,
  CalendarDays,
  ChevronRight,
  FileText,
} from 'lucide-react';
import ImageSlider from './ImageSlider';
import { useLanguage } from '../contexts/LanguageContext';

interface MonasteryHistoryProps {
  onBack?: () => void;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
  onOpenCalendar?: () => void;
}

interface HistoryChapter {
  number: string;
  titleKm: string;
  titleEn: string;
  paragraphsKm: string[];
  paragraphsEn: string[];
}

/**
 * Sample placeholder chronicle content — replace with official monastery history text when ready.
 */
const HISTORY_CHAPTERS: HistoryChapter[] = [
  {
    number: '01',
    titleKm: 'ប្រវត្តិសង្ខេប និងការកកើតវត្ត',
    titleEn: 'Origins & Founding',
    paragraphsKm: [
      'វត្តវារីបាការាម ហៅ វត្តស្នាយដួច គឺជាទីអារាមព្រះពុទ្ធសាសនាដ៏ចំណាស់ និងស្ងប់ស្ងាត់មួយ ស្ថិតនៅភូមិពន្លាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ។ ទីអារាមនេះត្រូវបានកសាងឡើងដោយសទ្ធាជ្រះថ្លារបស់ព្រះសង្ឃ អាចារ្យ គណៈកម្មការ និងពុទ្ធបរិស័ទចំណុះជើងវត្ត ដើម្បីជាទីសក្ការបូជា និងជាមជ្ឈមណ្ឌលអប់រំសីលធម៌សង្គម។',
      'តាមរយៈប្រវត្តិសាស្ត្រដ៏យូរលង់ វត្តស្នាយដួចបានដើរតួនាទីយ៉ាងសំខាន់ក្នុងការរក្សាប្រពៃណី ទំនៀមទម្លាប់ វប្បធម៌ខ្មែរ និងការសិក្សាព្រះធម៌វិន័យសម្រាប់ភិក្ខុ សាមណេរ និងយុវជនជំនាន់ក្រោយ។',
    ],
    paragraphsEn: [
      'Wat Veary Bakaram, widely known as Wat Snay Duoc, is a tranquil Buddhist monastery located in Ponleang Village, Cheung Kuon Commune, Samraong District, Takeo Province. Founded through the collective devotion of monks, elders, and local families, it serves as a place of worship and moral education.',
      'Across generations, the monastery has preserved Khmer Buddhist traditions, cultural heritage, and Dhamma-Vinaya learning for resident monastics and the surrounding community.',
    ],
  },
  {
    number: '02',
    titleKm: 'ទីតាំងភូមិសាស្ត្រ និងបរិវេណវត្ត',
    titleEn: 'Geography & Monastery Grounds',
    paragraphsKm: [
      'បរិវេណវត្តមានបរិយាកាសស្រស់ស្រាយ ហ៊ុមព័ទ្ធដោយដើមឈើត្រជាក់ និងស្រះទឹកធម្មជាតិ ដែលផ្តល់ភាពស្ងប់ស្ងាត់ស័ក្តិសមសម្រាប់ការប្រតិបត្តិធម៌ សីល សមាធិ និងបញ្ញា។',
      'ព្រំប្រទល់ និងផ្ទៃដីវត្តត្រូវបានថែរក្សា និងអភិវឌ្ឍជាបន្តបន្ទាប់ ដោយមានផ្លូវចូលងាយស្រួលសម្រាប់ពុទ្ធបរិស័ទជិតឆ្ងាយមកធ្វើបុណ្យទានតាមរដូវកាលនានា។',
    ],
    paragraphsEn: [
      'The monastery grounds offer a peaceful atmosphere surrounded by shade trees and natural water ponds, creating a quiet sanctuary suited for Dhamma study and meditation.',
      'Its grounds and access paths have been continuously cared for and improved to welcome devotees from near and far during seasonal Buddhist ceremonies.',
    ],
  },
  {
    number: '03',
    titleKm: 'សំណង់សាសនា និងសមិទ្ធផលសំខាន់ៗ',
    titleEn: 'Sacred Architecture & Achievements',
    paragraphsKm: [
      'ដោយមានការចូលរួមបច្ច័យសទ្ធាពីសប្បុរសជនក្នុង និងក្រៅប្រទេស វត្តបានកសាង និងជួសជុលសមិទ្ធផលសំខាន់ៗជាច្រើន រួមមាន ព្រះវិហារ សាលាឆាន់ កុដិព្រះសង្ឃ ខ្លោងទ្វារ របងវត្ត និងប្រព័ន្ធទឹកភ្លើងសម្រាប់ប្រើប្រាស់ប្រចាំថ្ងៃ។',
      'រាល់សមិទ្ធផលទាំងអស់គឺជាផលនៃការរួបរួមសាមគ្គី និងការគ្រប់គ្រងបច្ច័យដោយតម្លាភាព ដើម្បីប្រយោជន៍រួមនៃព្រះពុទ្ធសាសនា និងសហគមន៍។',
    ],
    paragraphsEn: [
      'Through generous contributions from benefactors both locally and abroad, the monastery has built and restored key structures including the Preah Vihear (ordination hall), dining hall, monastic quarters, temple gate, perimeter walls, and daily utilities.',
      'Each milestone reflects community unity and transparent stewardship for the lasting benefit of Buddhism and local society.',
    ],
  },
  {
    number: '04',
    titleKm: 'តួនាទីក្នុងសហគមន៍ និងទស្សនវិស័យ',
    titleEn: 'Community Role & Vision',
    paragraphsKm: [
      'ក្រៅពីពិធីបុណ្យប្រពៃណីដូចជា បុណ្យចូលឆ្នាំថ្មី បុណ្យភ្ជុំបិណ្ឌ បុណ្យកឋិនទាន និងថ្ងៃសីលប្រចាំខែ វត្តស្នាយដួចក៏ចូលរួមគាំទ្រសកម្មភាពមនុស្សធម៌ និងការអប់រំក្នុងសហគមន៍ផងដែរ។',
      'នៅពេលអនាគត វត្តបន្តពង្រឹងការគ្រប់គ្រងបែបឌីជីថលប្រកបដោយតម្លាភាព ដើម្បីរក្សាទុកឯកសារប្រវត្តិសាស្ត្រ កំណត់ត្រាហិរញ្ញវត្ថុ និងឈ្មោះសប្បុរសជនឱ្យបានគង់វង្សយូរអង្វែង។',
    ],
    paragraphsEn: [
      'Beyond traditional observances such as Khmer New Year, Pchum Ben, Kathina, and monthly Seil days, Wat Snay Duoc actively supports charitable outreach and community education.',
      'Looking ahead, the monastery continues strengthening transparent digital stewardship to preserve historical records, financial accounts, and benefactor recognition for future generations.',
    ],
  },
];

export default function MonasteryHistory({
  onBack,
  onNavigateTab,
  onOpenCalendar,
}: MonasteryHistoryProps) {
  const { language } = useLanguage();
  const isKm = language === 'km';

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col pb-8 md:pb-6 transition-colors duration-200">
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

        {/* Formal Editorial Chronicle Header (Direct on Canvas — Zero Heavy Boxes) */}
        <header className="pt-1 pb-4 border-b border-[var(--wsd-hairline)] text-center space-y-2.5">
          <img
            src="/logo.png"
            alt="វត្តស្នាយដួច"
            className="w-11 h-11 rounded-full object-contain mx-auto border border-[var(--wsd-border)]"
          />
          <p className="text-[11.5px] text-[var(--wsd-text-muted)] tracking-wide">
            {isKm ? 'ឯកសារប្រវត្តិវត្តអារាម' : 'Monastery Chronicle'}
          </p>
          <h1 className="font-moul text-[18px] sm:text-[22px] text-[var(--wsd-heading)] leading-[1.75]">
            {isKm ? 'វត្តវារីបាការាម ហៅវត្តស្នាយដួច' : 'Wat Veary Bakaram (Wat Snay Duoc)'}
          </h1>
          <p className="inline-flex items-center justify-center gap-1.5 text-[12.5px] text-[var(--wsd-text-secondary)] leading-relaxed">
            <MapPin className="w-3.5 h-3.5 text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
            <span>
              {isKm
                ? 'ភូមិពន្លាំង ឃុំជើងគួន ស្រុកសំរោង ខេត្តតាកែវ'
                : 'Ponleang, Cheung Kuon, Samraong, Takeo, Cambodia'}
            </span>
          </p>
        </header>

        {/* Compact Monastery Photo Showcase */}
        <div className="w-full">
          <ImageSlider />
        </div>

        {/* Quiet Placeholder Draft Indicator */}
        <div
          role="note"
          className="wsd-matte-card rounded-[12px] px-3.5 py-2.5 flex items-center gap-2 text-[12px] text-[var(--wsd-text-secondary)]"
        >
          <FileText className="w-4 h-4 text-[var(--wsd-text-muted)] shrink-0 stroke-[1.7]" />
          <span>
            {isKm
              ? 'អត្ថបទសាកល្បងបណ្ដោះអាសន្ន — ឯកសារប្រវត្តិផ្លូវការនឹងត្រូវដាក់ជំនួសនៅពេលក្រោយ។'
              : 'Sample draft text — official monastery history document will replace this placeholder.'}
          </span>
        </div>

        {/* Long-Form Chronicle Chapters (Clean Editorial Reading Rhythm on Canvas) */}
        <article className="divide-y divide-[var(--wsd-hairline)]">
          {HISTORY_CHAPTERS.map((chapter) => {
            const paragraphs = isKm ? chapter.paragraphsKm : chapter.paragraphsEn;
            return (
              <section key={chapter.number} className="py-5 first:pt-1 space-y-3">
                <div className="flex items-baseline gap-2.5">
                  <span className="font-rajdhani font-semibold text-[13px] tabular-nums text-[var(--wsd-text-muted)] shrink-0">
                    {chapter.number}
                  </span>
                  <h2 className="font-title text-[16px] sm:text-[17px] text-[var(--wsd-heading)] leading-[1.5]">
                    {isKm ? chapter.titleKm : chapter.titleEn}
                  </h2>
                </div>

                <div className="space-y-3 pl-0 sm:pl-6">
                  {paragraphs.map((text, idx) => (
                    <p
                      key={idx}
                      className="text-[14px] sm:text-[15px] text-[var(--wsd-text)] leading-[1.9] text-justify"
                    >
                      {text}
                    </p>
                  ))}
                </div>
              </section>
            );
          })}
        </article>

        {/* Compact Related Links Footer (Border-Only Matte Card) */}
        {(onOpenCalendar || onNavigateTab) && (
          <section className="wsd-matte-card rounded-[16px] divide-y divide-[var(--wsd-hairline)] overflow-hidden">
            {onOpenCalendar && (
              <button
                type="button"
                onClick={onOpenCalendar}
                className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--wsd-accent-soft)]/50 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5 text-[13.5px] text-[var(--wsd-text)]">
                  <CalendarDays className="w-[18px] h-[18px] text-[var(--wsd-accent)] stroke-[1.7] shrink-0" />
                  <span>{isKm ? 'ប្រតិទិន និងកម្មវិធីបុណ្យ' : 'Ceremonies & Calendar'}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] shrink-0" />
              </button>
            )}
            {onNavigateTab && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab('records')}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--wsd-accent-soft)]/50 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5 text-[13.5px] text-[var(--wsd-text)]">
                    <BookOpen className="w-[18px] h-[18px] text-[var(--wsd-accent)] stroke-[1.7] shrink-0" />
                    <span>{isKm ? 'បញ្ជីហិរញ្ញវត្ថុតាមវេនសីល' : 'Financial Records'}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('categories')}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--wsd-accent-soft)]/50 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5 text-[13.5px] text-[var(--wsd-text)]">
                    <FolderOpen className="w-[18px] h-[18px] text-[var(--wsd-accent)] stroke-[1.7] shrink-0" />
                    <span>{isKm ? 'បញ្ជីផ្សេងៗ និងគម្រោងកសាង' : 'Project & Name Lists'}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--wsd-text-muted)] shrink-0" />
                </button>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
