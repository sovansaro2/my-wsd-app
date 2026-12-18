import { uniqueRows } from '../lib/listRows';
import { cachedProfile as readOwnedProfile, scopedStorage } from '../lib/offlineScope';
import { scrubLegacySeilStorageKey } from '../lib/offlineStore';
import { stripPrivateSeilPeriodFieldsList } from '../../shared/dataPrivacy';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Eye, EyeOff, ShieldCheck, X, Loader2, Wallet, ArrowDownLeft, ArrowUpRight, Lock } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import PinPad from './PinPad';
import BalancePinSetupSheet, { type BalancePinFlowMode } from './BalancePinSetupSheet';
import { OverlayPortal } from './ui/ModalOverlay';
import { api, clearInMemoryPinAuthToken, getInMemoryPinAuthToken, invalidateFinancialAccess, pinSignal } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';

interface ProtectedBalanceData {
  balance: number;
  total_income: number;
  total_expense: number;
  seil_count: number;
}

interface FinancialOverviewCardProps {
  className?: string;
  variant?: 'normal' | 'embedded' | 'hero';
  userRole?: 'admin' | 'user' | null;
  onNavigateToSecurity?: () => void;
  onPinConfigured?: () => void;
}

function formatPinErrorMessage(err: any, language: string): string {
  const code = String(err?.code || '');
  const retrySec = typeof err?.retryAfterSeconds === 'number' ? err.retryAfterSeconds : 0;
  const remaining = typeof err?.remainingAttempts === 'number' ? err.remainingAttempts : null;

  if (code === 'PIN_LOCKED_OUT' || code === 'PIN_RATE_LIMITED') {
    const mins = retrySec > 0 ? Math.max(1, Math.ceil(retrySec / 60)) : 5;
    return language === 'en'
      ? `PIN temporarily locked due to too many attempts. Please wait ~${mins} min.`
      : `លេខកូដ PIN ត្រូវបានផ្អាកបណ្ដោះអាសន្នដោយសារព្យាយាមខុសច្រើនដង។ សូមរង់ចាំប្រហែល ${mins} នាទី។`;
  }
  if (code === 'PIN_INCORRECT') {
    if (remaining !== null) {
      return language === 'en'
        ? `Incorrect PIN (${remaining} attempts remaining).`
        : `PIN មិនត្រឹមត្រូវ (នៅសល់ ${remaining} ដង)។`;
    }
    return language === 'en' ? 'Incorrect PIN.' : 'PIN មិនត្រឹមត្រូវ។';
  }
  if (code === 'PIN_AUTH_EXPIRED' || code === 'PIN_AUTH_REVOKED' || code === 'PIN_AUTH_SESSION_MISMATCH') {
    return language === 'en'
      ? 'PIN authorization expired. Please enter your PIN again.'
      : 'សិទ្ធិមើលទឹកប្រាក់បានផុតកំណត់។ សូមបញ្ចូល PIN ម្ដងទៀត។';
  }
  if (code === 'PIN_NOT_CONFIGURED') {
    return language === 'en'
      ? 'Please set up a new 4-digit Balance PIN first.'
      : 'សូមកំណត់ PIN សុវត្ថិភាព ៤ ខ្ទង់ថ្មីជាមុនសិន។';
  }
  if (code === 'PIN_PEPPER_UNAVAILABLE' || code === 'PIN_SECURITY_UNAVAILABLE' || code === 'PIN_HASH_UNSUPPORTED') {
    return language === 'en'
      ? 'Balance PIN security service is temporarily unavailable.'
      : 'សេវាសុវត្ថិភាព PIN មិនអាចប្រើប្រាស់បានជាបណ្ដោះអាសន្ន។';
  }
  return language === 'en' ? 'Unable to verify PIN. Please try again.' : 'មិនអាចផ្ទៀងផ្ទាត់ PIN បានទេ។ សូមព្យាយាមម្ដងទៀត។';
}

function formatPinStatusErrorMessage(err: any, language: string): string {
  const code = String(err?.code || '');
  if (code === 'REQUEST_TIMEOUT' || code === 'AUTH_REFRESH_TIMEOUT' || err?.isTimeout) {
    return language === 'en'
      ? 'Request timed out. Please tap Show to try again.'
      : 'ការតភ្ជាប់យូរពេក។ សូមចុច «បង្ហាញ» ដើម្បីព្យាយាមម្ដងទៀត។';
  }
  if (code === 'OFFLINE') {
    return language === 'en'
      ? 'You are offline. Please connect to the internet and try again.'
      : 'មិនមានអ៊ីនធឺណិតទេ។ សូមភ្ជាប់អ៊ីនធឺណិត រួចព្យាយាមម្ដងទៀត។';
  }
  if (
    err?.status === 401 ||
    code === 'AUTH_TOKEN_MISSING' ||
    code === 'AUTH_TOKEN_EXPIRED' ||
    code === 'AUTH_TOKEN_INVALID' ||
    code === 'AUTH_SESSION_REVOKED' ||
    code === 'SESSION_CUTOFF_EXCEEDED' ||
    code === 'ADMIN_FRESH_AUTH_REQUIRED' ||
    code === 'SESSION_CHANGED'
  ) {
    return language === 'en'
      ? 'Session expired. Please sign in again.'
      : 'សម័យប្រើប្រាស់បានផុតកំណត់។ សូមចូលគណនីម្ដងទៀត។';
  }
  return language === 'en'
    ? 'Unable to verify Balance PIN status. Please try again.'
    : 'មិនអាចពិនិត្យស្ថានភាព PIN សុវត្ថិភាពបានទេ។ សូមព្យាយាមម្ដងទៀត។';
}

const PIN_STATUS_REQUEST_TIMEOUT_MS = 8000;
const PIN_STATUS_WATCHDOG_TIMEOUT_MS = 8500;

export default function FinancialOverviewCard({
  className = '',
  variant = 'normal',
  userRole,
  onPinConfigured,
}: FinancialOverviewCardProps) {
  const isNonAdmin = userRole !== 'admin';

  const { t, language } = useLanguage();
  const mirror = scopedStorage();
  const [loading, setLoading] = useState(true);
  const [seilCount, setSeilCount] = useState<number | null>(null);
  // Protected balance numbers stay strictly null until server-side PIN verification succeeds
  const [balanceData, setBalanceData] = useState<ProtectedBalanceData | null>(null);

  const [isAmountVisible, setIsAmountVisible] = useState(false);
  const [showPinPad, setShowPinPad] = useState(false);
  const [pinSetupMode, setPinSetupMode] = useState<BalancePinFlowMode | null>(null);
  const [isPinLoading, setIsPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinNotice, setPinNotice] = useState('');
  const [statusError, setStatusError] = useState('');
  const [legacyReplacementRequired, setLegacyReplacementRequired] = useState(false);
  const [hasPasswordIdentity, setHasPasswordIdentity] = useState(true);
  const [isGoogleOnly, setIsGoogleOnly] = useState(false);

  const isMountedRef = useRef(true);
  const pinStatusAbortRef = useRef<AbortController | null>(null);
  const pinStatusRequestIdRef = useRef(0);

  const hideAndClearBalance = useCallback(() => {
    setIsAmountVisible(false);
    setBalanceData(null);
  }, []);

  const cancelPendingPinStatusCheck = useCallback(() => {
    pinStatusRequestIdRef.current += 1;
    if (pinStatusAbortRef.current) {
      try {
        pinStatusAbortRef.current.abort();
      } catch {
        // Ignore abort errors
      }
      pinStatusAbortRef.current = null;
    }
    if (isMountedRef.current) {
      setIsPinLoading(false);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      invalidateFinancialAccess();
      pinStatusRequestIdRef.current += 1;
      if (pinStatusAbortRef.current) {
        try {
          pinStatusAbortRef.current.abort();
        } catch {
          // Ignore abort errors
        }
        pinStatusAbortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (isNonAdmin) return;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (isAmountVisible) {
      timeoutId = setTimeout(() => {
        invalidateFinancialAccess();
      }, 30000);
    }
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [isAmountVisible, isNonAdmin, hideAndClearBalance]);

  useEffect(() => {
    if (isNonAdmin) return;
    const handleSessionCleared = () => {
      cancelPendingPinStatusCheck();
      hideAndClearBalance();
      setShowPinPad(false);
      setPinSetupMode(null);
      setStatusError('');
    };
    window.addEventListener('financial-access-ended', handleSessionCleared);
    return () => {
      window.removeEventListener('financial-access-ended', handleSessionCleared);
    };
  }, [isNonAdmin, hideAndClearBalance, cancelPendingPinStatusCheck]);

  useEffect(() => {
    if (isNonAdmin) return;
    let cancelled = false;
    try {
      const cleanedSeils = scrubLegacySeilStorageKey(mirror, 'cached_seils');
      if (cleanedSeils) {
        setSeilCount(uniqueRows(cleanedSeils).length);
      }
      // Remove any legacy privileged financial cache from shared localStorage
      mirror.removeItem('cached_financials');
      mirror.removeItem('cached_financial_balance');
    } catch {}

    let revision = 0;
    const fetchPublicSeilCount = async () => {
      const current = ++revision;
      try {
        setLoading(true);
        const seilData = await api.getSeilPeriods();
        if (!cancelled && revision === current && Array.isArray(seilData)) {
          setSeilCount(uniqueRows(seilData).length);
          try {
            mirror.setItem('cached_seils', JSON.stringify(stripPrivateSeilPeriodFieldsList(seilData)));
          } catch {}
        }
      } catch (err) {
        console.warn('Could not refresh seil count:', err);
      } finally {
        if (!cancelled && current === revision) setLoading(false);
      }
    };

    fetchPublicSeilCount();
    window.addEventListener('wsd-data-refreshed', fetchPublicSeilCount);
    return () => {
      window.removeEventListener('wsd-data-refreshed', fetchPublicSeilCount);
      cancelled = true;
    };
  }, [isNonAdmin]);

  if (isNonAdmin) {
    return null;
  }

  const handleToggleVisibility = async () => {
    if (isAmountVisible) {
      cancelPendingPinStatusCheck();
      hideAndClearBalance();
      clearInMemoryPinAuthToken();
      setStatusError('');
      return;
    }

    if (pinStatusAbortRef.current) {
      return;
    }

    const controller = new AbortController();
    pinStatusAbortRef.current = controller;
    const requestId = ++pinStatusRequestIdRef.current;
    let watchdogTimedOut = false;
    const watchdogId = window.setTimeout(() => {
      watchdogTimedOut = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort errors
      }
    }, PIN_STATUS_WATCHDOG_TIMEOUT_MS);

    try {
      setIsPinLoading(true);
      setPinError('');
      setPinNotice('');
      setStatusError('');

      const profile = await api.getMe({
        signal: controller.signal,
        timeoutMs: PIN_STATUS_REQUEST_TIMEOUT_MS,
        retries: 0,
        throwOnError: true,
      });

      if (!isMountedRef.current || requestId !== pinStatusRequestIdRef.current) {
        return;
      }

      // Strictly require an explicit boolean `has_balance_pin` from verified `/api/auth/me`.
      // Never assume no PIN exists when a response is missing, malformed, or failed.
      if (!profile || profile.role !== 'admin' || typeof profile.has_balance_pin !== 'boolean') {
        hideAndClearBalance();
        setStatusError(formatPinStatusErrorMessage({ code: 'PIN_STATUS_INVALID' }, language));
        return;
      }

      const resolvedIsGoogleOnly = Boolean(profile.is_google_only);
      const resolvedHasPassword = profile.has_password_identity === true;

      setIsGoogleOnly(resolvedIsGoogleOnly);
      setHasPasswordIdentity(resolvedHasPassword);
      setLegacyReplacementRequired(Boolean(profile.legacy_pin_replacement_required));

      if (profile.has_balance_pin === false) {
        // Verified server-side: no PIN configured yet -> open the secure PIN setup flow
        setPinSetupMode('setup');
      } else {
        // Verified server-side: PIN exists -> open the PIN verification flow
        setShowPinPad(true);
        if (profile.pin_locked_until && Date.parse(profile.pin_locked_until) > Date.now()) {
          const secs = Math.ceil((Date.parse(profile.pin_locked_until) - Date.now()) / 1000);
          setPinError(
            formatPinErrorMessage({ code: 'PIN_LOCKED_OUT', retryAfterSeconds: secs }, language)
          );
        }
      }
    } catch (e: any) {
      if (!isMountedRef.current || requestId !== pinStatusRequestIdRef.current) {
        return;
      }
      if (!watchdogTimedOut && e?.code === 'REQUEST_CANCELLED') {
        return;
      }
      console.error('Failed to initialize Balance PIN flow:', e);
      hideAndClearBalance();
      const effectiveError = watchdogTimedOut ? { code: 'REQUEST_TIMEOUT', isTimeout: true } : e;
      setStatusError(formatPinStatusErrorMessage(effectiveError, language));
    } finally {
      window.clearTimeout(watchdogId);
      if (pinStatusAbortRef.current === controller) {
        pinStatusAbortRef.current = null;
      }
      if (isMountedRef.current && requestId === pinStatusRequestIdRef.current) {
        setIsPinLoading(false);
      }
    }
  };

  const handlePinSubmit = async (pin: string) => {
    const scope = pinSignal();
    try {
      setIsPinLoading(true);
      setPinError('');
      setPinNotice('');
      await api.verifyBalancePin(pin);
      if (scope.aborted) return;
      const protectedBalance = await api.getFinancialBalance();
      if (scope.aborted || !isMountedRef.current || document.hidden) return;
      const expires = Date.parse(protectedBalance?.pin_auth_expires_at);
      if (!getInMemoryPinAuthToken() || protectedBalance?.access_scope !== 'privileged' ||
          !Number.isFinite(expires) || expires <= Date.now() || protectedBalance?.balance == null ||
          !Number.isFinite(Number(protectedBalance.balance))) throw new Error('Invalid protected balance');
      setBalanceData({
        balance: Number(protectedBalance?.balance) || 0,
        total_income: Number(protectedBalance?.total_income) || 0,
        total_expense: Number(protectedBalance?.total_expense) || 0,
        seil_count: protectedBalance?.seil_count ?? seilCount ?? 0,
      });
      if (typeof protectedBalance?.seil_count === 'number') {
        setSeilCount(protectedBalance.seil_count);
      }
      setIsAmountVisible(true);
      setShowPinPad(false);
    } catch (err: any) {
      if (scope.aborted) return;
      clearInMemoryPinAuthToken();
      hideAndClearBalance();
      if (err?.code === 'PIN_NOT_CONFIGURED') {
        setShowPinPad(false);
        setLegacyReplacementRequired(Boolean(err?.legacyPinReplacementRequired));
        setPinSetupMode('setup');
        return;
      }
      setPinError(formatPinErrorMessage(err, language));
    } finally {
      if (!scope.aborted) setIsPinLoading(false);
    }
  };

  const handlePinSetupSuccess = (completedMode: BalancePinFlowMode) => {
    setPinSetupMode(null);
    setLegacyReplacementRequired(false);
    setStatusError('');
    setPinError('');
    try {
      const raw = readOwnedProfile();
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          parsed.has_balance_pin = true;
          parsed.legacy_pin_replacement_required = false;
          localStorage.setItem('cached_user_profile', JSON.stringify(parsed));
        }
      }
    } catch {}
    onPinConfigured?.();

    // Immediately transition to server-side PIN verification so protected amounts
    // are strictly revealed ONLY after successful POST /api/profiles/me/verify-pin
    setPinNotice(
      completedMode === 'reset'
        ? language === 'en'
          ? 'Balance PIN reset successfully. Enter your new PIN to view amounts.'
          : 'បានកំណត់ PIN ថ្មីឡើងវិញជោគជ័យ។ សូមបញ្ចូល PIN ថ្មីដើម្បីមើលទឹកប្រាក់។'
        : language === 'en'
        ? 'Balance PIN created successfully. Enter your PIN to view amounts.'
        : 'បានកំណត់ PIN សុវត្ថិភាពជោគជ័យ។ សូមបញ្ចូល PIN ដើម្បីមើលទឹកប្រាក់។'
    );
    setShowPinPad(true);
  };

  const displayBalance = balanceData?.balance ?? 0;
  const displayIncome = balanceData?.total_income ?? 0;
  const displayExpense = balanceData?.total_expense ?? 0;

  const isHero = variant === 'hero';

  return (
    <>
      <section
        className={
          variant === 'embedded'
            ? `bg-transparent w-full px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col justify-between font-battambang transition-colors ${className}`
            : isHero
            ? `wsd-matte-card rounded-[18px] px-3.5 py-3 sm:px-4 sm:py-3.5 h-full flex flex-col justify-between font-battambang transition-colors ${className}`
            : `wsd-matte-card rounded-[18px] px-3.5 py-3 sm:px-4 sm:py-3.5 flex flex-col justify-between font-battambang transition-colors ${className}`
        }
      >
        <div>
          <div className="flex items-center justify-between gap-2.5 pb-2 border-b border-[var(--wsd-hairline)]">
            <div className="min-w-0 flex items-center gap-2">
              <Wallet className="w-[17px] h-[17px] text-emerald-600 dark:text-emerald-400 stroke-[1.85] shrink-0" />
              <div className="min-w-0">
                <h2 className="text-[13.5px] sm:text-[14.5px] font-title text-[var(--wsd-heading)] leading-tight">
                  {t('dashboard_actual_balance')}
                </h2>
                <span className="text-[11px] font-medium text-[var(--wsd-text-muted)] block leading-tight mt-0.5">
                  {t('dashboard_total_report', { count: seilCount ?? (loading ? '...' : '—') })}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleVisibility}
              disabled={isPinLoading}
              className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-lg text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-400 border border-[var(--wsd-border)] hover:border-emerald-600/50 dark:hover:border-emerald-400/50 active:scale-95 transition-all cursor-pointer disabled:opacity-60 shrink-0"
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
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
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

          <div className="py-2 sm:py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[24px] sm:text-[26px] font-bold font-rajdhani text-[var(--wsd-heading)] tracking-tight tabular-nums leading-none">
                {loading && !isAmountVisible ? (
                  <span className="text-[var(--wsd-text-muted)] text-base font-normal">...</span>
                ) : isAmountVisible && balanceData ? (
                  <>
                    <span className="text-emerald-700 dark:text-emerald-400 mr-1">៛</span>
                    {displayBalance.toLocaleString()}
                  </>
                ) : (
                  <>
                    <span className="text-emerald-700 dark:text-emerald-400 mr-1">៛</span>
                    <span className="tracking-widest text-[var(--wsd-text-secondary)]">•••••••</span>
                  </>
                )}
              </p>
              {!isAmountVisible && (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--wsd-text-muted)] shrink-0">
                  <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400 stroke-[2]" />
                  <span>PIN</span>
                </span>
              )}
            </div>
            {statusError && (
              <p
                role="alert"
                className="mt-1.5 text-xs font-medium text-[var(--wsd-danger)] leading-relaxed"
              >
                {statusError}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-[var(--wsd-hairline)] pt-2 border-t border-[var(--wsd-hairline)]">
          <div className="pr-3">
            <div className="flex items-center gap-1 text-[11px] text-[var(--wsd-text-muted)] mb-0.5">
              <ArrowDownLeft className="w-3 h-3 text-emerald-600 dark:text-emerald-400 stroke-[2] shrink-0" />
              <span className="truncate">{t('dashboard_total_income')}</span>
            </div>
            <p className="text-[14px] sm:text-[15px] font-bold font-rajdhani text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight truncate">
              {loading && !isAmountVisible
                ? '...'
                : isAmountVisible && balanceData
                ? `+ ៛ ${displayIncome.toLocaleString()}`
                : '៛ ••••'}
            </p>
          </div>

          <div className="pl-3">
            <div className="flex items-center gap-1 text-[11px] text-[var(--wsd-text-muted)] mb-0.5">
              <ArrowUpRight className="w-3 h-3 text-rose-500 dark:text-rose-400 stroke-[2] shrink-0" />
              <span className="truncate">{t('dashboard_total_expense')}</span>
            </div>
            <p className="text-[14px] sm:text-[15px] font-bold font-rajdhani text-rose-600 dark:text-rose-400 tabular-nums leading-tight truncate">
              {loading && !isAmountVisible
                ? '...'
                : isAmountVisible && balanceData
                ? `- ៛ ${displayExpense.toLocaleString()}`
                : '៛ ••••'}
            </p>
          </div>
        </div>
      </section>

      <AnimatePresence>
        {pinSetupMode && (
          <BalancePinSetupSheet
            mode={pinSetupMode}
            hasPasswordIdentity={hasPasswordIdentity}
            isGoogleOnly={isGoogleOnly}
            legacyReplacementRequired={legacyReplacementRequired}
            onClose={() => setPinSetupMode(null)}
            onSuccess={handlePinSetupSuccess}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showPinPad && (
          <OverlayPortal
            onClose={() => !isPinLoading && setShowPinPad(false)}
            closeOnEscape={!isPinLoading}
            zIndexClass="z-[9100]"
            className="flex items-end sm:items-center justify-center sm:p-4 h-[var(--wsd-vvh,100dvh)]"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => !isPinLoading && setShowPinPad(false)}
              className="fixed inset-0 wsd-glass-overlay"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={language === 'km' ? 'បញ្ចូល PIN សុវត្ថិភាព' : 'Enter Security PIN'}
              initial={{ opacity: 0, y: 36 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 36 }}
              transition={{ type: 'spring', damping: 30, stiffness: 360 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                maxHeight:
                  'calc(var(--wsd-vvh, 100dvh) - max(0.75rem, env(safe-area-inset-top)) - 0.5rem)',
              }}
              className="relative z-10 w-full sm:max-w-sm wsd-glass-sheet rounded-t-[28px] sm:rounded-[24px] flex flex-col overflow-hidden font-battambang"
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
                <span className="w-10 h-1 rounded-full bg-[var(--wsd-border)]" />
              </div>

              <div className="shrink-0 px-5 py-2.5 border-b border-[var(--wsd-hairline)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-5 h-5 text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
                  <span className="font-title text-[15px] text-[var(--wsd-text)] truncate">
                    {language === 'km' ? 'សុវត្ថិភាពទឹកប្រាក់' : 'Balance Security'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => !isPinLoading && setShowPinPad(false)}
                  disabled={isPinLoading}
                  aria-label={language === 'en' ? 'Close' : 'បិទ'}
                  className="w-10 h-10 -mr-2 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] flex items-center justify-center cursor-pointer disabled:opacity-50"
                >
                  <X className="w-5 h-5 stroke-[1.8]" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain ios-scroll px-5 pt-4 pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+1rem))]">
                <PinPad
                  stepKey="verify_balance"
                  title={language === 'km' ? 'បញ្ចូល PIN សុវត្ថិភាព' : 'Enter Security PIN'}
                  subtitle={
                    language === 'km'
                      ? 'ដើម្បីមើលរបាយការណ៍សាច់ប្រាក់'
                      : 'To reveal financial balance'
                  }
                  notice={pinNotice}
                  error={pinError}
                  onComplete={handlePinSubmit}
                  onCancel={() => !isPinLoading && setShowPinPad(false)}
                  onForgotPin={
                    !isGoogleOnly && hasPasswordIdentity
                      ? () => {
                          setShowPinPad(false);
                          setPinError('');
                          setPinNotice('');
                          setPinSetupMode('reset');
                        }
                      : undefined
                  }
                  isLoading={isPinLoading}
                />
              </div>
            </motion.div>
          </OverlayPortal>
        )}
      </AnimatePresence>
    </>
  );
}
