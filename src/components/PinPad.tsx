import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, useIsPresent } from 'motion/react';
import { Delete } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { playFailSound } from '../lib/sound';

interface PinPadProps {
  title: string;
  subtitle: string;
  notice?: string;
  error?: string;
  stepKey?: string;
  onComplete: (pin: string) => void;
  onCancel?: () => void;
  onForgotPin?: () => void;
  isLoading?: boolean;
}

export default function PinPad({
  title,
  subtitle,
  notice,
  error,
  stepKey,
  onComplete,
  onCancel,
  onForgotPin,
  isLoading = false,
}: PinPadProps) {
  const { language } = useLanguage();
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const submittedRef = useRef(false);

  const present = useIsPresent();
  const digits = useRef('');
  const pending = useRef<number | undefined>(undefined);
  // Reset entered digits cleanly whenever the PIN step or title changes
  useEffect(() => {
    digits.current = '';
    setPin('');
    submittedRef.current = false;
    return () => window.clearTimeout(pending.current);
  }, [stepKey, title]);

  // Shake & clear digits whenever a new error is displayed
  useEffect(() => {
    if (error) {
      digits.current = '';
      playFailSound();
      setShake(true);
      setPin('');
      submittedRef.current = false;
      const timer = setTimeout(() => setShake(false), 480);
      return () => clearTimeout(timer);
    }
  }, [error]);

  const handleKeyPress = useCallback(
    (key: string) => {
      if (!present || isLoading || submittedRef.current) return;
      if (key !== 'backspace' && !/^[0-9]$/.test(key)) return;
      const next = key === 'backspace' ? digits.current.slice(0, -1) : digits.current + key;
      digits.current = next;
      setPin(next);
      if (next.length === 4) {
        submittedRef.current = true;
        pending.current = window.setTimeout(() => onCompleteRef.current(next), 60);
      }
    },
    [isLoading, present]
  );

  // Support desktop/external keyboard numeric entry & backspace
  useEffect(() => {
    if (!present) { window.clearTimeout(pending.current); return; }
    const onKeyDown = (e: KeyboardEvent) => {
      if (isLoading || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKeyPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKeyPress('backspace');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleKeyPress, isLoading, present]);

  return (
    <div className="flex flex-col items-center justify-center w-full max-w-[320px] mx-auto relative select-none">
      <div className="text-center mb-5 sm:mb-6 w-full flex flex-col items-center px-2">
        <h2 className="text-[19px] sm:text-[21px] font-title text-[var(--wsd-text)] mb-1 leading-snug">
          {title}
        </h2>
        <p className="text-[13px] text-[var(--wsd-text-secondary)] font-battambang leading-relaxed">
          {subtitle}
        </p>
      </div>

      {notice && !error && (
        <p className="text-xs text-[var(--wsd-success)] font-medium text-center mb-3 px-2 font-battambang leading-relaxed">
          {notice}
        </p>
      )}

      <motion.div
        className="flex gap-4 mb-5 sm:mb-7 h-7 items-center"
        animate={shake ? { x: [-10, 10, -10, 10, 0] } : {}}
        transition={{ duration: 0.38 }}
        aria-label={language === 'en' ? `${pin.length} of 4 digits entered` : `បានបញ្ចូល ${pin.length} ក្នុងចំណោម 4 ខ្ទង់`}
      >
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className={`w-3.5 h-3.5 rounded-full border-2 transition-all duration-150 ${
              index < pin.length
                ? 'bg-[var(--wsd-accent)] border-[var(--wsd-accent)] scale-110'
                : 'border-[var(--wsd-border)] bg-transparent'
            }`}
          />
        ))}
      </motion.div>

      {error && (
        <p
          role="alert"
          className="text-[var(--wsd-danger)] text-[13px] font-medium mb-4 text-center px-2 font-battambang leading-relaxed -mt-1"
        >
          {error}
        </p>
      )}

      <div className="grid grid-cols-3 gap-x-5 sm:gap-x-7 gap-y-3 sm:gap-y-3.5 w-full px-2">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
          <button
            key={num}
            type="button"
            onClick={() => handleKeyPress(num.toString())}
            disabled={isLoading}
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-[26px] sm:text-[28px] font-semibold font-rajdhani text-[var(--wsd-text)] wsd-glass-control hover:border-[var(--wsd-accent)]/40 active:scale-95 transition-all mx-auto cursor-pointer disabled:opacity-50"
          >
            {num}
          </button>
        ))}

        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-[13px] font-medium text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] active:scale-95 transition-all mx-auto font-battambang cursor-pointer disabled:opacity-50"
          >
            {language === 'km' ? 'បោះបង់' : 'Cancel'}
          </button>
        ) : (
          <div />
        )}

        <button
          type="button"
          onClick={() => handleKeyPress('0')}
          disabled={isLoading}
          className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-[26px] sm:text-[28px] font-semibold font-rajdhani text-[var(--wsd-text)] wsd-glass-control hover:border-[var(--wsd-accent)]/40 active:scale-95 transition-all mx-auto cursor-pointer disabled:opacity-50"
        >
          0
        </button>

        <button
          type="button"
          onClick={() => handleKeyPress('backspace')}
          disabled={isLoading || pin.length === 0}
          aria-label={language === 'en' ? 'Delete digit' : 'លុបលេខ'}
          className="w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] active:scale-95 transition-all mx-auto cursor-pointer disabled:opacity-35"
        >
          <Delete className="w-6 h-6 sm:w-7 sm:h-7 stroke-[1.75]" />
        </button>
      </div>

      {onForgotPin && (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={onForgotPin}
            disabled={isLoading}
            className="min-h-[36px] px-3 text-[12.5px] font-medium text-[var(--wsd-accent)] hover:underline font-battambang cursor-pointer disabled:opacity-50"
          >
            {language === 'km' ? 'ភ្លេច PIN? កំណត់ឡើងវិញដោយប្រើពាក្យសម្ងាត់' : 'Forgot PIN? Reset with password'}
          </button>
        </div>
      )}
    </div>
  );
}
