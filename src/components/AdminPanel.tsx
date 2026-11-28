import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Users as UsersIcon, FileText, Shield, ArrowLeft } from 'lucide-react';
import Users from './Users';
import InvitationLetter from './InvitationLetter';
import { useLanguage } from '../contexts/LanguageContext';

interface AdminPanelProps {
  initialTab?: 'users' | 'invitation';
  onNavigateTab?: (tab: string) => void;
  onBack?: () => void;
}

export default function AdminPanel({ initialTab = 'users', onBack }: AdminPanelProps) {
  const { language } = useLanguage();
  const [currentSubTab, setCurrentSubTab] = useState<'users' | 'invitation'>(initialTab);

  return (
    <div className="min-h-full flex flex-col max-w-6xl mx-auto w-full">
      <div className="no-print bg-white dark:bg-[#10252C] border border-[#EAE6DC] dark:border-teal-900/40 rounded-[22px] px-4 sm:px-6 py-3.5 sm:py-4 mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-[0_2px_10px_rgba(18,50,58,0.03)]">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="p-1.5 -ml-1 text-[#6B7477] hover:text-[#12323A] dark:text-slate-400 dark:hover:text-[#E2BD42] transition-colors cursor-pointer shrink-0"
              title={language === 'en' ? 'Back' : 'ត្រឡប់'}
              aria-label={language === 'en' ? 'Back' : 'ត្រឡប់'}
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#163F48] dark:text-[#E2BD42] shrink-0" />
              <h1 className="font-title text-lg sm:text-xl text-[#12323A] dark:text-white truncate">
                {language === 'en' ? 'Management' : 'ផ្ទាំងគ្រប់គ្រង'}
              </h1>
            </div>
            <p className="text-xs text-[#6B7477] dark:text-slate-400 font-battambang mt-0.5 truncate">
              {language === 'en'
                ? 'Accounts, roles, and invitation letters'
                : 'គណនី សិទ្ធិ និងលិខិតអញ្ជើញ'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:inline-flex items-center p-1 rounded-xl bg-[#F8F6F0] dark:bg-[#0B171B] border border-[#EAE6DC] dark:border-teal-900/40 shrink-0">
          <button
            type="button"
            onClick={() => setCurrentSubTab('users')}
            className={`flex items-center justify-center gap-2 px-3.5 py-1.5 text-xs sm:text-sm font-battambang rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              currentSubTab === 'users'
                ? 'bg-[#163F48] text-white dark:bg-[#163F48] dark:text-[#E2BD42] font-bold shadow-xs'
                : 'text-[#5C6669] dark:text-slate-400 hover:text-[#12323A] dark:hover:text-white'
            }`}
          >
            <UsersIcon className="w-4 h-4 shrink-0" />
            <span>{language === 'en' ? 'Users' : 'អ្នកប្រើប្រាស់'}</span>
          </button>

          <button
            type="button"
            onClick={() => setCurrentSubTab('invitation')}
            className={`flex items-center justify-center gap-2 px-3.5 py-1.5 text-xs sm:text-sm font-battambang rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              currentSubTab === 'invitation'
                ? 'bg-[#163F48] text-white dark:bg-[#163F48] dark:text-[#E2BD42] font-bold shadow-xs'
                : 'text-[#5C6669] dark:text-slate-400 hover:text-[#12323A] dark:hover:text-white'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>{language === 'en' ? 'Letters' : 'លិខិតអញ្ជើញ'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-w-0">
        <AnimatePresence mode="wait">
          {currentSubTab === 'users' && (
            <motion.div
              key="admin-users"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
            >
              <Users hideHeader={true} />
            </motion.div>
          )}

          {currentSubTab === 'invitation' && (
            <motion.div
              key="admin-invitation"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
            >
              <InvitationLetter />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
