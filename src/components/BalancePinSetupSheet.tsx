import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, Lock as LockIcon, ShieldCheck, X } from 'lucide-react';
import { OverlayPortal } from './ui/ModalOverlay';
import PinPad from './PinPad';
import { api, pinSignal } from '../lib/apiClient';
import { useLanguage } from '../contexts/LanguageContext';

export type BalancePinFlowMode = 'setup' | 'change' | 'reset';
type BalancePinStep = 'verify_password' | 'verify_current' | 'enter_new' | 'confirm_new';

export interface BalancePinSetupSheetProps {
  mode: BalancePinFlowMode;
  hasPasswordIdentity: boolean;
  isGoogleOnly: boolean;
  legacyReplacementRequired?: boolean;
  onClose: () => void;
  onSuccess: (mode: BalancePinFlowMode) => void;
}

export function mapBalancePinApiError(err: any, language: string, t: (key: any) => string): string {
  const code = String(err?.code || '');
  const retrySec = typeof err?.retryAfterSeconds === 'number' ? err.retryAfterSeconds : 0;
  const remaining = typeof err?.remainingAttempts === 'number' ? err.remainingAttempts : null;

  if (code === 'PIN_LOCKED_OUT' || code === 'PIN_RATE_LIMITED') {
    const mins = retrySec > 0 ? Math.max(1, Math.ceil(retrySec / 60)) : 5;
    return language === 'en'
      ? `Too many PIN attempts. Please wait ~${mins} min and try again.`
      : `ព្យាយាមច្រើនដងពេក។ សូមរង់ចាំប្រហែល ${mins} នាទី ហើយព្យាយាមម្ដងទៀត។`;
  }
  if (code === 'PIN_INCORRECT') {
    if (remaining !== null) {
      return language === 'en'
        ? `Current PIN is incorrect (${remaining} attempts remaining).`
        : `លេខកូដ PIN ចាស់មិនត្រឹមត្រូវទេ (នៅសល់ ${remaining} ដង)។`;
    }
    return t('sec_modal_pin_err_incorrect');
  }
  if (code === 'PIN_UNCHANGED') {
    return language === 'en'
      ? 'New PIN must be different from your current PIN.'
      : 'PIN ថ្មីត្រូវតែខុសពី PIN បច្ចុប្បន្ន។';
  }
  if (code === 'CURRENT_PASSWORD_REQUIRED' || code === 'CURRENT_PASSWORD_INVALID') {
    return language === 'en'
      ? 'Current account password is incorrect.'
      : 'ពាក្យសម្ងាត់គណនីបច្ចុប្បន្នមិនត្រឹមត្រូវទេ។';
  }
  if (code === 'PIN_REAUTH_UNSUPPORTED_GOOGLE_ONLY') {
    return language === 'en'
      ? 'Google-only accounts cannot set or reset Balance PIN via password reauthentication.'
      : 'គណនី Google-only មិនអាចកំណត់ ឬកំណត់ឡើងវិញនូវ PIN តាមពាក្យសម្ងាត់បានទេ។';
  }
  if (
    code === 'PIN_PEPPER_UNAVAILABLE' ||
    code === 'PIN_SECURITY_UNAVAILABLE' ||
    code === 'PIN_HASH_UNSUPPORTED'
  ) {
    return language === 'en'
      ? 'Balance PIN security service is temporarily unavailable.'
      : 'សេវាសុវត្ថិភាព PIN មិនអាចប្រើប្រាស់បានជាបណ្ដោះអាសន្ន។';
  }
  if (code === 'PIN_FORMAT_INVALID') {
    return language === 'en'
      ? 'Balance PIN must be exactly 4 numeric digits.'
      : 'លេខកូដ PIN ត្រូវតែមាន ៤ ខ្ទង់ជាលេខ។';
  }
  return err?.message || t('sec_modal_pin_err_fail');
}

export default function BalancePinSetupSheet({
  mode: initialMode,
  hasPasswordIdentity,
  isGoogleOnly,
  legacyReplacementRequired = false,
  onClose,
  onSuccess,
}: BalancePinSetupSheetProps) {
  const { t, language } = useLanguage();
  const [flowMode, setFlowMode] = useState<BalancePinFlowMode>(initialMode);
  const [step, setStep] = useState<BalancePinStep>(() =>
    initialMode === 'change' ? 'verify_current' : 'verify_password'
  );
  const [reauthPassword, setReauthPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [tempNewPin, setTempNewPin] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  const mounted = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    mounted.current = true;
    const close = () => closeRef.current();
    window.addEventListener('financial-access-ended', close);
    return () => {
      mounted.current = false;
      window.removeEventListener('financial-access-ended', close);
    };
  }, []);

  const canUsePasswordReauth = !isGoogleOnly && hasPasswordIdentity;

  useEffect(() => {
    if (step === 'verify_password' && canUsePasswordReauth) {
      const timer = window.setTimeout(() => {
        passwordInputRef.current?.focus({ preventScroll: true });
      }, 140);
      return () => window.clearTimeout(timer);
    }
  }, [step, canUsePasswordReauth]);

  const handleClose = () => {
    if (isSubmitting) return;
    onClose();
  };

  const handlePasswordContinue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUsePasswordReauth) {
      setError(
        language === 'en'
          ? 'Google-only accounts cannot set or reset Balance PIN via password reauthentication.'
          : 'គណនី Google-only មិនអាចកំណត់ ឬកំណត់ឡើងវិញនូវ PIN តាមពាក្យសម្ងាត់បានទេ។'
      );
      return;
    }
    if (!reauthPassword.trim()) {
      setError(
        language === 'en'
          ? 'Please enter your current account password.'
          : 'សូមបញ្ចូលពាក្យសម្ងាត់គណនីបច្ចុប្បន្នរបស់អ្នក។'
      );
      return;
    }
    setError('');
    setStep('enter_new');
  };

  const handlePinStepComplete = async (pin: string) => {
    const scope = pinSignal();
    if (step === 'verify_current') {
      try {
        setIsSubmitting(true);
        setError('');
        await api.verifyBalancePin(pin, false);
        if (!mounted.current || scope.aborted) return;
        setCurrentPin(pin);
        setStep('enter_new');
      } catch (err: any) {
        if (!mounted.current || scope.aborted) return;
        setError(mapBalancePinApiError(err, language, t));
      } finally {
        if (mounted.current && !scope.aborted) setIsSubmitting(false);
      }
      return;
    }

    if (step === 'enter_new') {
      if (flowMode === 'change' && currentPin && pin === currentPin) {
        setError(
          language === 'en'
            ? 'New PIN must be different from your current PIN.'
            : 'PIN ថ្មីត្រូវតែខុសពី PIN បច្ចុប្បន្ន។'
        );
        return;
      }
      setError('');
      setTempNewPin(pin);
      setStep('confirm_new');
      return;
    }

    if (step === 'confirm_new') {
      if (pin !== tempNewPin) {
        setError(t('sec_modal_pin_err_match'));
        setTempNewPin('');
        setStep('enter_new');
        return;
      }

      try {
        setIsSubmitting(true);
        setError('');
        if (flowMode === 'reset') {
          await api.resetBalancePin(pin, reauthPassword);
        } else if (flowMode === 'change' && currentPin) {
          await api.updateBalancePin(pin, { current_pin: currentPin });
        } else {
          await api.updateBalancePin(pin, { current_password: reauthPassword });
        }
        if (mounted.current && !scope.aborted) onSuccess(flowMode);
      } catch (err: any) {
        if (!mounted.current || scope.aborted) return;
        const msg = mapBalancePinApiError(err, language, t);
        setError(msg);
        if (err?.code === 'CURRENT_PASSWORD_INVALID' || err?.code === 'CURRENT_PASSWORD_REQUIRED') {
          setTempNewPin('');
          setStep('verify_password');
        } else if (err?.code === 'PIN_INCORRECT') {
          setCurrentPin('');
          setTempNewPin('');
          setStep('verify_current');
        } else if (err?.code === 'PIN_UNCHANGED') {
          setTempNewPin('');
          setStep('enter_new');
        }
      } finally {
        if (mounted.current && !scope.aborted) setIsSubmitting(false);
      }
    }
  };

  const sheetTitle =
    flowMode === 'reset'
      ? language === 'en'
        ? 'Reset Balance PIN'
        : 'កំណត់ PIN សុវត្ថិភាពឡើងវិញ'
      : flowMode === 'change'
      ? language === 'en'
        ? 'Change Balance PIN'
        : 'ប្តូរ PIN សុវត្ថិភាព'
      : language === 'en'
      ? 'Set Up Balance PIN'
      : 'កំណត់ PIN សុវត្ថិភាពទឹកប្រាក់';

  return (
    <OverlayPortal
      onClose={handleClose}
      closeOnEscape={!isSubmitting}
      zIndexClass="z-[9100]"
      className="flex items-end sm:items-center justify-center sm:p-4 h-[var(--wsd-vvh,100dvh)]"
    >
      {/* Translucent Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={handleClose}
        className="fixed inset-0 wsd-glass-overlay"
      />

      {/* Portal Sheet — cleanly layered above mobile floating bottom nav and keyboard-aware */}
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={sheetTitle}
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
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1 rounded-full bg-[var(--wsd-border)]" />
        </div>

        {/* Sticky Sheet Header */}
        <div className="shrink-0 px-5 py-3 border-b border-[var(--wsd-hairline)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-[var(--wsd-accent)] stroke-[1.75] shrink-0" />
            <h3 className="font-title text-[16px] text-[var(--wsd-text)] leading-snug truncate">
              {sheetTitle}
            </h3>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label={language === 'en' ? 'Close' : 'បិទ'}
            className="w-10 h-10 -mr-2 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5 stroke-[1.8]" />
          </button>
        </div>

        {/* Independently Scrollable Sheet Body with Safe-Area Bottom Clearance */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain ios-scroll px-5 pt-4 pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+1rem))]">
          {step === 'verify_password' && !canUsePasswordReauth ? (
            <div className="space-y-4 text-center py-2">
              <LockIcon className="w-7 h-7 text-[var(--wsd-accent)] mx-auto stroke-[1.75]" />
              <p className="text-[13.5px] text-[var(--wsd-text-secondary)] leading-relaxed">
                {language === 'en'
                  ? 'Balance PIN setup requires password reauthentication and is currently unavailable for Google-only accounts.'
                  : 'ការកំណត់ PIN ទឹកប្រាក់ត្រូវការផ្ទៀងផ្ទាត់ពាក្យសម្ងាត់ ដូច្នេះមិនទាន់អាចប្រើបានសម្រាប់គណនី Google-only ឡើយ។'}
              </p>
              <button
                type="button"
                onClick={handleClose}
                className="w-full min-h-[44px] px-4 rounded-[14px] text-sm font-medium text-[var(--wsd-text)] wsd-glass-control wsd-pressable cursor-pointer"
              >
                {t('about_close')}
              </button>
            </div>
          ) : step === 'verify_password' ? (
            <form onSubmit={handlePasswordContinue} className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-[13.5px] text-[var(--wsd-text-secondary)] leading-relaxed">
                  {legacyReplacementRequired && flowMode === 'setup'
                    ? language === 'en'
                      ? 'Your legacy PIN was retired for security. Enter your current account password to set a new 4-digit PIN.'
                      : 'PIN ចាស់ត្រូវបានបិទដើម្បីសុវត្ថិភាព។ សូមបញ្ចូលពាក្យសម្ងាត់គណនីបច្ចុប្បន្ន ដើម្បីកំណត់ PIN ៤ ខ្ទង់ថ្មី។'
                    : language === 'en'
                    ? 'Enter your current account password before setting a new 4-digit Balance PIN.'
                    : 'សូមបញ្ចូលពាក្យសម្ងាត់គណនីបច្ចុប្បន្ន មុនពេលកំណត់ PIN ៤ ខ្ទង់ថ្មី។'}
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  className="text-[13px] text-[var(--wsd-danger)] font-medium leading-relaxed"
                >
                  {error}
                </p>
              )}

              <div className="relative">
                <input
                  ref={passwordInputRef}
                  type={showPassword ? 'text' : 'password'}
                  value={reauthPassword}
                  onChange={(e) => {
                    setReauthPassword(e.target.value);
                    if (error) setError('');
                  }}
                  onFocus={(e) => {
                    window.setTimeout(() => {
                      e.target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                    }, 220);
                  }}
                  placeholder={language === 'en' ? 'Current password' : 'ពាក្យសម្ងាត់បច្ចុប្បន្ន'}
                  autoComplete="current-password"
                  disabled={isSubmitting}
                  className="w-full min-h-[48px] pl-4 pr-11 py-3 rounded-[14px] border border-[var(--wsd-border)] bg-[var(--wsd-surface)] text-[15px] text-[var(--wsd-text)] font-rajdhani focus:outline-none focus:border-[var(--wsd-accent)] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className="flex-1 min-h-[44px] px-4 rounded-[14px] text-sm font-medium text-[var(--wsd-text)] wsd-glass-control wsd-pressable cursor-pointer disabled:opacity-50"
                >
                  {t('about_close')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 min-h-[44px] px-4 rounded-[14px] text-sm font-medium text-[var(--wsd-accent-fg)] bg-[var(--wsd-accent)] hover:bg-[var(--wsd-accent-strong)] wsd-pressable cursor-pointer disabled:opacity-50"
                >
                  {language === 'en' ? 'Continue' : 'បន្ត'}
                </button>
              </div>
            </form>
          ) : (
            <div className="pt-1">
              <PinPad
                stepKey={`${flowMode}:${step}`}
                title={
                  step === 'verify_current'
                    ? t('sec_modal_pin_verify_title')
                    : step === 'enter_new'
                    ? t('sec_modal_pin_new_title')
                    : t('sec_modal_pin_confirm_title')
                }
                subtitle={
                  step === 'verify_current'
                    ? t('sec_modal_pin_verify_sub')
                    : step === 'enter_new'
                    ? t('sec_modal_pin_new_sub')
                    : t('sec_modal_pin_confirm_sub')
                }
                error={error}
                onComplete={handlePinStepComplete}
                onCancel={handleClose}
                onForgotPin={
                  step === 'verify_current' && canUsePasswordReauth
                    ? () => {
                        setFlowMode('reset');
                        setStep('verify_password');
                        setReauthPassword('');
                        setCurrentPin('');
                        setTempNewPin('');
                        setError('');
                      }
                    : undefined
                }
                isLoading={isSubmitting}
              />
            </div>
          )}
        </div>
      </motion.div>
    </OverlayPortal>
  );
}
