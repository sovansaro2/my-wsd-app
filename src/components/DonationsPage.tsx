import { BiDonateHeart } from 'react-icons/bi';
import { useLanguage } from '../contexts/LanguageContext';
import { EmeraldHeaderBackdrop } from './ui/EmeraldHeaderBackdrop';

export default function DonationsPage({
  userRole: _userRole,
  onNavigateTab: _onNavigateTab,
}: {
  userRole?: 'admin' | 'user' | null;
  onNavigateTab?: (tab: 'records' | 'categories' | 'account') => void;
}) {
  const { language } = useLanguage();
  const isKm = language === 'km';

  return (
    <div className="w-full max-w-5xl mx-auto flex flex-col pb-10 md:pb-6 font-battambang transition-colors duration-200">
      <div className="relative -mx-3.5 -mt-4 px-3.5 pt-2.5 pb-1 md:mx-0 md:mt-0 md:px-0 md:pt-1 md:pb-0">
        <EmeraldHeaderBackdrop heightClassName="h-[calc(62%+18rem)]" />

        <section className="relative z-10 app-card rounded-[22px] px-6 py-16 sm:py-24 text-center flex flex-col items-center justify-center">
          <BiDonateHeart className="w-12 h-12 text-[#0E7466] dark:text-[#2DD4BF] stroke-none stroke-0 mb-3.5 opacity-90" />
          <h2 className="font-title text-xl sm:text-2xl text-[#0F1F1B] dark:text-white leading-snug mb-2">
            {isKm ? 'ទំព័របរិច្ចាគ' : 'Donations'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
            {isKm
              ? 'ទំព័រនេះកំពុងរៀបចំសម្រាប់បន្ថែមមុខងារថ្មីៗនាពេលខាងមុខ។'
              : 'This page is reserved for upcoming donation features.'}
          </p>
        </section>
      </div>
    </div>
  );
}
