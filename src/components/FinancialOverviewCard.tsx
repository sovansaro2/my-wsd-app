import React, { useState, useEffect } from 'react';
import { Eye, EyeOff, Lock as LockIcon, X, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import PinPad from './PinPad';
import { api } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';

interface FinancialRecord {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  description: string;
  seil_id: string;
}

interface SeilPeriod {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  previous_balance?: number;
}

interface FinancialOverviewCardProps {
  className?: string;
  variant?: 'normal' | 'embedded';
  userRole?: 'admin' | 'user' | null;
  onNavigateToSecurity?: () => void;
}

export default function FinancialOverviewCard({
  className = '',
  variant = 'normal',
  userRole,
  onNavigateToSecurity
}: FinancialOverviewCardProps) {
  if (userRole !== undefined && userRole !== 'admin') {
    return null;
  }

  const { t, language } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [financials, setFinancials] = useState<FinancialRecord[]>([]);
  const [seils, setSeils] = useState<SeilPeriod[]>([]);
  
  const [isAmountVisible, setIsAmountVisible] = useState(false);
  const [showPinPad, setShowPinPad] = useState(false);
  const [isPinLoading, setIsPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [isLockedOut, setIsLockedOut] = useState(false);
  const [showSetupPrompt, setShowSetupPrompt] = useState(false);

  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    if (isAmountVisible) {
      timeoutId = setTimeout(() => setIsAmountVisible(false), 30000);
    }
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [isAmountVisible]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        setIsAmountVisible(false);
        setShowPinPad(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  useEffect(() => {
    try {
      const cachedSeils = localStorage.getItem('cached_seils');
      const cachedFin = localStorage.getItem('cached_financials');
      if (cachedSeils) setSeils(JSON.parse(cachedSeils));
      if (cachedFin) setFinancials(JSON.parse(cachedFin));
    } catch {}
    fetchFinancialData();
  }, []);

  const fetchFinancialData = async () => {
    try {
      setLoading(true);
      const [seilData, finData] = await Promise.all([
        api.getSeilPeriods(),
        api.getFinancialRecords('')
      ]);
      if (seilData) {
        setSeils(seilData);
        try { localStorage.setItem('cached_seils', JSON.stringify(seilData)); } catch {}
      }
      if (finData) {
        setFinancials(finData);
        try { localStorage.setItem('cached_financials', JSON.stringify(finData)); } catch {}
      }
    } catch (err) {
      console.warn('Could not refresh financial data, using cached data if available:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleVisibility = async () => {
    if (isAmountVisible) {
      setIsAmountVisible(false);
      return;
    }

    if (isLockedOut) {
      setPinError(language === 'km' ? 'សូមរង់ចាំបន្តិច ហើយព្យាយាមម្ដងទៀត។' : 'Too many attempts. Please wait.');
      setShowPinPad(true);
      return;
    }

    try {
      setIsPinLoading(true);
      const profile = await api.getMe();
      if (!profile?.has_balance_pin) {
        setShowSetupPrompt(true);
      } else {
        setShowPinPad(true);
        setPinError('');
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsPinLoading(false);
    }
  };

  const handlePinSubmit = async (pin: string) => {
    if (isLockedOut) return;
    try {
      setIsPinLoading(true);
      setPinError('');
      await api.verifyBalancePin(pin);

      setIsAmountVisible(true);
      setShowPinPad(false);
      setFailedAttempts(0);
    } catch (err: any) {
      const attempts = failedAttempts + 1;
      setFailedAttempts(attempts);
      if (attempts >= 5) {
        setIsLockedOut(true);
        setPinError(language === 'km' ? 'ព្យាយាមច្រើនដងពេក សូមរង់ចាំបន្តិច ហើយព្យាយាមម្ដងទៀត។' : 'Too many failed attempts. Please wait.');
        setTimeout(() => {
          setIsLockedOut(false);
          setFailedAttempts(0);
          setPinError('');
        }, 60000);
      } else {
        setPinError(language === 'km' ? 'PIN មិនត្រឹមត្រូវ' : 'Incorrect PIN');
      }
    } finally {
      setIsPinLoading(false);
    }
  };

  let totalIncome = 0;
  let totalExpense = 0;

  financials.forEach((record) => {
    if (record.type === 'income') totalIncome += record.amount;
    if (record.type === 'expense') totalExpense += record.amount;
  });

  let balance = 0;
  if (seils.length > 0) {
    const latestSeil = seils[0];
    const latestSeilFin = financials.filter((f) => f.seil_id === latestSeil.id);
    let latestIncome = 0;
    let latestExpense = 0;
    latestSeilFin.forEach((f) => {
      if (f.type === 'income') latestIncome += f.amount;
      if (f.type === 'expense') latestExpense += f.amount;
    });
    const previousBalance = latestSeil.previous_balance || 0;
    balance = previousBalance + latestIncome - latestExpense;
  } else {
    balance = totalIncome - totalExpense;
  }

  const seilCount = seils.length > 0 ? seils.length : 0;

  return (
    <>
      <section
        className={
          variant === 'embedded'
            ? `bg-white dark:bg-[#111F1B] w-full p-4 sm:p-5 flex flex-col justify-between font-battambang transition-colors ${className}`
            : `app-card rounded-[20px] p-4 sm:p-5 flex flex-col justify-between font-battambang transition-colors ${className}`
        }
      >
        <div>
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
            <div className="min-w-0">
              <span className="text-[11px] sm:text-xs font-medium text-slate-400 dark:text-slate-400 block">
                {t('dashboard_total_report', { count: seilCount > 0 ? seilCount : '...' })}
              </span>
              <h2 className="text-[13px] sm:text-sm font-semibold text-[#0F1F1B] dark:text-slate-100 leading-snug mt-0.5">
                {t('dashboard_actual_balance')}
              </h2>
            </div>
            <button
              onClick={handleToggleVisibility}
              disabled={loading || isPinLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-[#0A7355] dark:text-[#34D399] border border-emerald-950/[0.1] dark:border-emerald-400/20 hover:border-[#0A7355]/40 dark:hover:border-[#34D399]/40 active:scale-95 transition-all cursor-pointer disabled:opacity-60 shrink-0"
              title={
                isAmountVisible
                  ? language === 'en'
                    ? 'Hide balance'
                    : 'លាក់ទឹកប្រាក់'
                  : language === 'en'
                  ? 'Show balance'
                  : 'បង្ហាញទឹកប្រាក់'
              }
            >
              {isPinLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0A7355] dark:text-[#34D399]" />
              ) : isAmountVisible ? (
                <>
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>{t('common_hide')}</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span>{t('common_show')}</span>
                </>
              )}
            </button>
          </div>

          <div className="py-3.5">
            <p className="text-2xl sm:text-[26px] font-bold font-rajdhani text-[#0F1F1B] dark:text-white tracking-tight tabular-nums leading-none">
              {loading ? (
                <span className="text-slate-400 dark:text-slate-600 text-lg font-normal">...</span>
              ) : isAmountVisible ? (
                `៛ ${balance.toLocaleString()}`
              ) : (
                '៛ •••••••'
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-white/[0.06] pt-3 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="pr-3">
            <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 mb-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
              <span className="truncate">{t('dashboard_total_income')}</span>
            </div>
            <p className="text-sm sm:text-[15px] font-bold font-rajdhani text-[#0A7355] dark:text-[#34D399] tabular-nums truncate">
              {loading ? '...' : isAmountVisible ? `+ ៛ ${totalIncome.toLocaleString()}` : '៛ ••••'}
            </p>
          </div>

          <div className="pl-3.5">
            <div className="flex items-center gap-1.5 text-[11.5px] text-slate-500 dark:text-slate-400 mb-1">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0"></span>
              <span className="truncate">{t('dashboard_total_expense')}</span>
            </div>
            <p className="text-sm sm:text-[15px] font-bold font-rajdhani text-[#C23B3B] dark:text-rose-400 tabular-nums truncate">
              {loading ? '...' : isAmountVisible ? `- ៛ ${totalExpense.toLocaleString()}` : '៛ ••••'}
            </p>
          </div>
        </div>
      </section>

      <AnimatePresence>
        {showSetupPrompt && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSetupPrompt(false)}
              className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative w-full max-w-sm bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl rounded-[24px] border border-emerald-950/[0.08] dark:border-emerald-400/15 shadow-2xl p-6 z-[101] font-battambang"
            >
              <div className="flex justify-between items-center mb-4">
                <div className="flex items-center gap-2.5">
                  <LockIcon className="w-5 h-5 text-[#0A7355] dark:text-[#34D399]" />
                  <h3 className="text-base font-semibold text-[#0F1F1B] dark:text-white">
                    {language === 'km' ? 'សុវត្ថិភាពទឹកប្រាក់' : 'Balance Security'}
                  </h3>
                </div>
                <button
                  onClick={() => setShowSetupPrompt(false)}
                  className="text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white transition-colors p-1 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="text-sm text-slate-500 dark:text-slate-400 mb-6 leading-relaxed">
                <p className="mb-2">
                  {language === 'km'
                    ? 'ដើម្បីមើលទឹកប្រាក់បាន លោកអ្នកត្រូវកំណត់ PIN សុវត្ថិភាព ៤ ខ្ទង់ជាមុនសិន។'
                    : 'To view balances, please set up a 4-digit security PIN first.'}
                </p>
                <p>
                  {language === 'km' ? (
                    <>
                      សូមចូលទៅកាន់៖ <br />
                      <span className="text-[#0F1F1B] dark:text-slate-200 font-medium">
                        គណនី {'>'} ពាក្យសម្ងាត់ និងសុវត្ថិភាព {'>'} សុវត្ថិភាព PIN
                      </span>
                    </>
                  ) : (
                    <>
                      Go to: <br />
                      <span className="text-[#0F1F1B] dark:text-slate-200 font-medium">
                        Account {'>'} Password & Security {'>'} PIN Security
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex gap-2.5">
                <button
                  onClick={() => setShowSetupPrompt(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.1] hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  {t('about_close')}
                </button>
                {onNavigateToSecurity && (
                  <button
                    onClick={() => {
                      setShowSetupPrompt(false);
                      onNavigateToSecurity();
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl text-sm font-medium text-white bg-[#0A7355] hover:bg-[#065F46] transition-colors cursor-pointer"
                  >
                    {language === 'km' ? 'កំណត់ PIN' : 'Set PIN'}
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPinPad && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isPinLoading && setShowPinPad(false)}
              className="fixed inset-0 bg-[#031F18]/55 dark:bg-black/65 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-sm bg-white/98 dark:bg-[#111F1B]/98 backdrop-blur-xl rounded-[24px] border border-emerald-950/[0.08] dark:border-emerald-400/15 shadow-2xl p-6 z-[101]"
            >
              <button
                onClick={() => !isPinLoading && setShowPinPad(false)}
                disabled={isPinLoading}
                className="absolute top-4 right-4 text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <PinPad
                title={language === 'km' ? 'បញ្ចូល PIN សុវត្ថិភាព' : 'Enter Security PIN'}
                subtitle={language === 'km' ? 'ដើម្បីមើលរបាយការណ៍សាច់ប្រាក់' : 'To reveal financial balance'}
                error={pinError}
                onComplete={handlePinSubmit}
                isLoading={isPinLoading}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
