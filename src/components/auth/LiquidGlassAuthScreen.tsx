import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  Compass,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
  Lock,
  Mail,
  Moon,
  Send,
  Sun,
  User,
} from 'lucide-react';
import slideGate from '../../assets/slides/slide-06.webp';

export type AuthViewMode = 'login' | 'register' | 'recovery';

export interface LiquidGlassAuthScreenProps {
  mode: AuthViewMode;
  isKm: boolean;
  theme: 'light' | 'dark';
  loginIdentifier: string;
  khmerName: string;
  latinName: string;
  email: string;
  password: string;
  showPassword: boolean;
  rememberMe: boolean;
  isLoading: boolean;
  error: string | null;
  success: string | null;
  onModeChange: (mode: AuthViewMode) => void;
  onIdentifierChange: (value: string) => void;
  onKhmerNameChange: (value: string) => void;
  onLatinNameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onToggleShowPassword: () => void;
  onRememberMeChange: (checked: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  onReopenOnboarding: () => void;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  googleOAuthEnabled?: boolean;
  isGoogleLoading?: boolean;
  googleNotice?: string | null;
  onGoogleSignIn?: () => void;
  onClearGoogleNotice?: () => void;
}

const GoogleBrandMark: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    className="w-[18px] h-[18px] shrink-0"
    fill="none"
  >
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09A6.97 6.97 0 0 1 5.48 12c0-.73.13-1.43.36-2.09V7.07H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.93l3.66-2.84Z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
      fill="#EA4335"
    />
  </svg>
);

export const LiquidGlassAuthScreen: React.FC<LiquidGlassAuthScreenProps> = ({
  mode,
  isKm,
  theme,
  loginIdentifier,
  khmerName,
  latinName,
  email,
  password,
  showPassword,
  rememberMe,
  isLoading,
  error,
  success,
  onModeChange,
  onIdentifierChange,
  onKhmerNameChange,
  onLatinNameChange,
  onEmailChange,
  onPasswordChange,
  onToggleShowPassword,
  onRememberMeChange,
  onSubmit,
  onReopenOnboarding,
  onToggleLanguage,
  onToggleTheme,
  googleOAuthEnabled = false,
  isGoogleLoading = false,
  googleNotice = null,
  onGoogleSignIn,
  onClearGoogleNotice,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const mainRef = useRef<HTMLElement>(null);
  const loginPasswordRef = useRef<HTMLInputElement>(null);
  const registerLatinRef = useRef<HTMLInputElement>(null);
  const registerEmailRef = useRef<HTMLInputElement>(null);
  const registerPasswordRef = useRef<HTMLInputElement>(null);
  const recoveryIdentifierRef = useRef<HTMLInputElement>(null);
  const recoveryTimerRef = useRef<number | null>(null);

  const [photoFailed, setPhotoFailed] = useState(false);
  const [showGoogleNotice, setShowGoogleNotice] = useState(false);
  const [isRecoveryLoading, setIsRecoveryLoading] = useState(false);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySuccess, setRecoverySuccess] = useState<string | null>(null);

  useEffect(() => {
    setShowGoogleNotice(false);
    setIsRecoveryLoading(false);
    setRecoveryReady(false);
    setRecoveryError(null);
    setRecoverySuccess(null);
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }
  }, [mode]);

  useEffect(() => {
    return () => {
      if (recoveryTimerRef.current !== null) {
        window.clearTimeout(recoveryTimerRef.current);
      }
    };
  }, []);

  // Track mobile software keyboard height via visualViewport so footer & inputs stay scrollable without clipping
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const syncKeyboardInset = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      mainRef.current?.style.setProperty('--wsd-kb-inset', `${inset}px`);
    };
    syncKeyboardInset();
    vv.addEventListener('resize', syncKeyboardInset);
    vv.addEventListener('scroll', syncKeyboardInset);
    return () => {
      vv.removeEventListener('resize', syncKeyboardInset);
      vv.removeEventListener('scroll', syncKeyboardInset);
      mainRef.current?.style.setProperty('--wsd-kb-inset', '0px');
    };
  }, []);

  const handleInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      window.setTimeout(() => {
        e.target.scrollIntoView({
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
          block: 'center',
        });
      }, 220);
    }
  };

  const handleFocusNext = (
    e: React.KeyboardEvent<HTMLInputElement>,
    nextRef: React.RefObject<HTMLInputElement | null>
  ) => {
    if (e.key === 'Enter' && nextRef.current) {
      e.preventDefault();
      nextRef.current.focus();
    }
  };

  const handleGoogleClick = () => {
    if (isLoading || isGoogleLoading) return;
    if (onGoogleSignIn) {
      onGoogleSignIn();
      return;
    }
    if (!googleOAuthEnabled) {
      setShowGoogleNotice(true);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    setShowGoogleNotice(false);
    onClearGoogleNotice?.();
    onSubmit(e);
  };

  const handleRecoverySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isRecoveryLoading) return;

    const trimmed = loginIdentifier.trim();
    setRecoveryError(null);
    setRecoverySuccess(null);

    if (trimmed.length < 2) {
      setRecoveryReady(false);
      setRecoveryError(
        isKm ? 'សូមបញ្ចូលអ៊ីម៉ែល ឬឈ្មោះគណនី។' : 'Enter a valid email or username.'
      );
      recoveryIdentifierRef.current?.focus();
      return;
    }

    setIsRecoveryLoading(true);
    if (recoveryTimerRef.current !== null) {
      window.clearTimeout(recoveryTimerRef.current);
    }
    recoveryTimerRef.current = window.setTimeout(() => {
      setIsRecoveryLoading(false);
      setRecoveryReady(true);
      setRecoverySuccess(
        isKm
          ? 'រួចរាល់! សូមទាក់ទងអ្នកគ្រប់គ្រងតាម Telegram ដើម្បីទទួលជំនួយ (ត្រូវការផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីបន្ថែម)។'
          : 'Ready. Contact support on Telegram for assistance (independent ownership verification is required).'
      );
      recoveryTimerRef.current = null;
    }, prefersReducedMotion ? 40 : 220);
  };

  const isRegister = mode === 'register';
  const activeError = mode === 'recovery' ? recoveryError || error : error;
  const activeSuccess = mode === 'recovery' ? recoverySuccess || success : success;

  const trimmedRecoveryAccount = loginIdentifier.trim();
  const telegramRecoveryHref =
    trimmedRecoveryAccount.length >= 2
      ? `https://t.me/sovansaro?text=${encodeURIComponent(
          isKm
            ? `សួស្តី! ខ្ញុំសុំស្តារពាក្យសម្ងាត់គណនី WSD APP៖ ${trimmedRecoveryAccount}`
            : `Hello, I need a password reset for WSD APP account: ${trimmedRecoveryAccount}`
        )}`
      : 'https://t.me/sovansaro';

  const inputBaseClass =
    'wsd-glass-auth-input relative z-0 w-full rounded-[14px] text-[16px] sm:text-[15px] leading-[1.45] ' +
    'text-white placeholder:text-white/55 caret-white ' +
    'focus:outline-none transition-[background-color,border-color,box-shadow] duration-150';

  const inputClass = `${inputBaseClass} ${isRegister ? 'h-[44px]' : 'h-[46px]'}`;

  const leadingIconClass =
    'w-[16px] h-[16px] stroke-[1.8] text-white/82 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none';

  const labelClass = `block text-[12.5px] text-white/85 ${
    isRegister ? 'mb-0.5' : 'mb-1'
  } pl-0.5 leading-[1.45] drop-shadow-[0_1px_4px_rgba(0,0,0,0.3)] ${
    isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
  }`;

  const resolvedGoogleNotice =
    googleNotice ||
    (showGoogleNotice && !googleOAuthEnabled
      ? isKm
        ? 'ការចូលដោយ Google មិនទាន់បើកដំណើរការនៅឡើយទេ។'
        : 'Google sign-in is not enabled yet.'
      : null);

  const renderGoogleSection = () => !googleOAuthEnabled ? null : (
    <div className={isRegister ? 'mt-2.5' : 'mt-3.5'}>
      <div
        className={`flex items-center gap-3 ${isRegister ? 'mb-2.5' : 'mb-3.5'}`}
        aria-hidden="true"
      >
        <span className="h-px flex-1 bg-white/22" />
        <span
          className={`text-[12.5px] text-white/75 leading-none ${
            isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
          }`}
        >
          {isKm ? 'ឬ' : 'or'}
        </span>
        <span className="h-px flex-1 bg-white/22" />
      </div>

      <button
        type="button"
        onClick={handleGoogleClick}
        disabled={isLoading || isGoogleLoading}
        aria-disabled={!googleOAuthEnabled || isLoading || isGoogleLoading}
        aria-busy={isGoogleLoading}
        className={`wsd-glass-google-btn wsd-pressable w-full ${
          isRegister ? 'min-h-[46px]' : 'min-h-[48px]'
        } px-4 rounded-[15px] text-[14.5px] flex items-center justify-center gap-2.5 cursor-pointer whitespace-nowrap disabled:opacity-65 disabled:cursor-not-allowed ${
          !googleOAuthEnabled ? 'opacity-90' : ''
        }`}
      >
        {isGoogleLoading ? (
          <>
            <Loader2 className="w-[18px] h-[18px] stroke-[2] animate-spin shrink-0" />
            {isKm ? (
              <span className="inline-flex items-baseline gap-1 font-hanuman font-normal">
                <span>កំពុងភ្ជាប់</span>
                <span className="font-rajdhani font-semibold">Google...</span>
              </span>
            ) : (
              <span className="font-rajdhani font-semibold">Connecting to Google...</span>
            )}
          </>
        ) : (
          <>
            <GoogleBrandMark />
            {isKm ? (
              <span className="inline-flex items-baseline gap-1 font-hanuman font-normal">
                <span>បន្តជាមួយ</span>
                <span className="font-rajdhani font-semibold">Google</span>
              </span>
            ) : (
              <span className="font-rajdhani font-semibold">Continue with Google</span>
            )}
          </>
        )}
      </button>

      <AnimatePresence initial={false}>
        {resolvedGoogleNotice && (
          <motion.div
            key="google-oauth-notice"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            role="status"
            className="mt-2 px-3 py-2 rounded-[12px] wsd-glass-onboarding-control text-white/90 text-[12.5px] leading-[1.55] flex items-center gap-2"
          >
            <Info className="w-[15px] h-[15px] stroke-[1.75] text-white/80 shrink-0" />
            <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}>
              {resolvedGoogleNotice}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  return (
    <main
      ref={mainRef}
      id="main-content"
      className="relative min-h-[100dvh] w-full flex flex-col overflow-x-clip font-hanuman font-normal text-white"
    >
      {/* Full-Screen Authentic Monastery Gate Photograph with Soft Atmospheric Blur (12px) */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden bg-[#141A18] dark:bg-[#0B100E]"
      >
        {!photoFailed && (
          <img
            src={slideGate}
            alt=""
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => setPhotoFailed(true)}
            className="w-full h-full object-cover object-[center_24%] blur-[12px] scale-[1.06] brightness-[0.92] dark:brightness-[0.72] transition-[filter] duration-300 gpu-layer"
          />
        )}

        {/* Subtle Dark Shading Gradient for Crisp White Text & Clear Glass Depth */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/44 via-black/30 via-[44%] to-black/74 dark:from-black/62 dark:via-black/52 dark:to-black/86" />
      </div>

      {/* Top Translucent Utility Controls (Safe-Area Aware) */}
      <header className="relative z-10 w-full max-w-[1200px] mx-auto px-3.5 sm:px-6 pt-[max(0.75rem,var(--wsd-safe-top))] flex items-center justify-between gap-2 shrink-0">
        {mode === 'recovery' ? (
          <button
            type="button"
            onClick={() => onModeChange('login')}
            className="wsd-glass-onboarding-control wsd-pressable min-h-[44px] px-3 rounded-full inline-flex items-center gap-1 text-[13px] text-white cursor-pointer whitespace-nowrap"
          >
            <ChevronLeft className="w-[17px] h-[17px] stroke-[1.8] shrink-0" />
            <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'}>
              {isKm ? 'ត្រឡប់' : 'Back'}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onReopenOnboarding}
            className="md:hidden wsd-glass-onboarding-control wsd-pressable min-h-[44px] px-3 rounded-full inline-flex items-center gap-1.5 text-[13px] text-white cursor-pointer whitespace-nowrap"
          >
            <Compass className="w-[16px] h-[16px] stroke-[1.75] shrink-0" />
            <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'}>
              {isKm ? 'ការណែនាំ' : 'Tour'}
            </span>
          </button>
        )}

        <div className={mode === 'recovery' ? 'hidden' : 'hidden md:block'} aria-hidden="true" />

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleLanguage}
            aria-label={isKm ? 'Switch to English' : 'ប្តូរជាភាសាខ្មែរ'}
            className="wsd-glass-onboarding-control wsd-pressable min-h-[44px] min-w-[44px] px-3 rounded-full inline-flex items-center justify-center gap-1.5 text-[12.5px] font-rajdhani font-semibold text-white cursor-pointer whitespace-nowrap"
          >
            <Globe className="w-[15px] h-[15px] stroke-[1.75] shrink-0" />
            <span>{isKm ? 'EN' : 'KM'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={
              theme === 'dark'
                ? isKm
                  ? 'ប្តូរទៅពន្លឺថ្ងៃ'
                  : 'Switch to light mode'
                : isKm
                  ? 'ប្តូរទៅពន្លឺងងឹត'
                  : 'Switch to dark mode'
            }
            className="wsd-glass-onboarding-control wsd-pressable min-h-[44px] min-w-[44px] w-11 h-11 rounded-full inline-flex items-center justify-center text-white cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-[17px] h-[17px] stroke-[1.75]" />
            ) : (
              <Moon className="w-[17px] h-[17px] stroke-[1.75]" />
            )}
          </button>
        </div>
      </header>

      {/* Cardless Centered Authentication Composition — Safe my-auto prevents overflow & keyboard clipping */}
      <div className="relative z-10 w-full flex-1 flex flex-col px-5 pt-2 pb-[calc(2rem+var(--wsd-safe-bottom)+var(--wsd-kb-inset,0px))]">
        <div className="w-full max-w-[368px] sm:max-w-[384px] mx-auto my-auto py-1">
          {/* Compact Centered Official Monastery Logo & Name */}
          <div
            className={`flex flex-col items-center text-center select-none ${
              isRegister ? 'mb-2.5 sm:mb-3.5' : 'mb-5'
            }`}
          >
            <img
              src="/logo.png"
              alt={isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
              className={`object-contain drop-shadow-[0_4px_14px_rgba(0,0,0,0.4)] ${
                isRegister
                  ? 'w-11 h-11 sm:w-12 sm:h-12 mb-1.5'
                  : 'w-12 h-12 sm:w-14 sm:h-14 mb-2'
              }`}
            />
            <h1
              className={`text-white leading-[1.4] drop-shadow-[0_2px_10px_rgba(0,0,0,0.36)] ${
                isRegister ? 'text-[18px] sm:text-[20px]' : 'text-[19px] sm:text-[21px]'
              } ${isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'}`}
            >
              {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
            </h1>
            {mode === 'recovery' && (
              <h2
                className={`mt-1 text-[14px] text-white/82 leading-[1.5] ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                }`}
              >
                {isKm ? 'ស្តារពាក្យសម្ងាត់' : 'Password Recovery'}
              </h2>
            )}
          </div>

          {/* Inline Error / Success Feedback (Icon + Text — High Contrast) */}
          <AnimatePresence initial={false}>
            {activeError && (
              <motion.div
                key="auth-error"
                initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                role="alert"
                className={`${
                  isRegister ? 'mb-2.5' : 'mb-3.5'
                } px-3.5 py-2.5 rounded-[14px] bg-red-950/65 backdrop-blur-xl border border-red-300/35 text-red-100 text-[13px] leading-[1.55]`}
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-[16px] h-[16px] stroke-[1.8] text-red-200 shrink-0 mt-0.5" />
                  <span className="flex-1">{activeError}</span>
                </div>
                {activeError.includes('supabase.com') && (
                  <div className="mt-2 pt-1.5 border-t border-red-200/20">
                    <a
                      href="https://supabase.com/dashboard"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[12.5px] font-rajdhani font-semibold text-white hover:underline"
                    >
                      <span>Supabase Dashboard</span>
                      <ArrowRight className="w-3.5 h-3.5 stroke-[1.9]" />
                    </a>
                  </div>
                )}
              </motion.div>
            )}

            {activeSuccess && (
              <motion.div
                key="auth-success"
                initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                role="status"
                className={`${
                  isRegister ? 'mb-2.5' : 'mb-3.5'
                } px-3.5 py-2.5 rounded-[14px] bg-emerald-950/65 backdrop-blur-xl border border-emerald-300/35 text-emerald-100 text-[13px] leading-[1.55] flex items-start gap-2`}
              >
                <CheckCircle2 className="w-[16px] h-[16px] stroke-[1.8] text-emerald-200 shrink-0 mt-0.5" />
                <span className="flex-1">{activeSuccess}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Direct Cardless Form Views */}
          <AnimatePresence mode="wait" initial={false}>
            {mode === 'login' && (
              <motion.div
                key="login-view"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                <form onSubmit={handleFormSubmit} noValidate className="space-y-3">
                  <div>
                    <label htmlFor="login-identifier" className={labelClass}>
                      {isKm ? 'អ៊ីម៉ែល ឬ ឈ្មោះគណនី' : 'Email or Username'}
                    </label>
                    <div className="relative">
                      <input
                        id="login-identifier"
                        type="text"
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={loginIdentifier}
                        onChange={(e) => {
                          if (showGoogleNotice) setShowGoogleNotice(false);
                          onIdentifierChange(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (!password) handleFocusNext(e, loginPasswordRef);
                        }}
                        onFocus={handleInputFocus}
                        placeholder="name@example.com"
                        className={`${inputClass} pl-9 pr-3 font-hanuman font-normal`}
                      />
                      <User aria-hidden="true" className={leadingIconClass} />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className={labelClass}>
                      {isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        ref={loginPasswordRef}
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        enterKeyHint="go"
                        value={password}
                        onChange={(e) => {
                          if (showGoogleNotice) setShowGoogleNotice(false);
                          onPasswordChange(e.target.value);
                        }}
                        onFocus={handleInputFocus}
                        placeholder="••••••••"
                        className={`${inputClass} pl-9 pr-11 font-rajdhani`}
                      />
                      <Lock aria-hidden="true" className={leadingIconClass} />
                      <button
                        type="button"
                        onClick={onToggleShowPassword}
                        aria-pressed={showPassword}
                        aria-label={
                          showPassword
                            ? isKm
                              ? 'លាក់ពាក្យសម្ងាត់'
                              : 'Hide password'
                            : isKm
                              ? 'បង្ហាញពាក្យសម្ងាត់'
                              : 'Show password'
                        }
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 z-10 min-w-[44px] min-h-[44px] w-11 h-11 rounded-[12px] text-white/80 hover:text-white transition-colors flex items-center justify-center cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-[18px] h-[18px] stroke-[1.75]" />
                        ) : (
                          <Eye className="w-[18px] h-[18px] stroke-[1.75]" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 min-h-[44px] pr-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => onRememberMeChange(e.target.checked)}
                        className="w-[16px] h-[16px] rounded border-white/40 accent-[#3D5E52] cursor-pointer"
                      />
                      <span
                        className={`text-[13px] text-white/85 leading-[1.5] whitespace-nowrap ${
                          isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                        }`}
                      >
                        {isKm ? 'ចងចាំខ្ញុំ' : 'Remember me'}
                      </span>
                    </label>

                    <button
                      type="button"
                      onClick={() => onModeChange('recovery')}
                      className={`min-h-[44px] pl-2 inline-flex items-center text-[13px] text-white/90 hover:text-white hover:underline leading-[1.5] cursor-pointer whitespace-nowrap ${
                        isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                      }`}
                    >
                      {isKm ? 'ភ្លេចពាក្យសម្ងាត់?' : 'Forgot password?'}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className={`wsd-glass-onboarding-primary wsd-pressable w-full min-h-[48px] px-5 rounded-[15px] text-white text-[15px] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                      isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                    }`}
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="w-[18px] h-[18px] stroke-[2] animate-spin shrink-0" />
                        <span>{isKm ? 'កំពុងចូល...' : 'Signing in...'}</span>
                      </>
                    ) : (
                      <>
                        <span>{isKm ? 'ចូលគណនី' : 'Sign In'}</span>
                        <ArrowRight className="w-[17px] h-[17px] stroke-[1.9] shrink-0" />
                      </>
                    )}
                  </button>
                </form>

                {renderGoogleSection()}

                <div className="mt-3.5 flex items-center justify-center gap-1 text-[13px] text-white/82">
                  <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}>
                    {isKm ? 'មិនទាន់មានគណនី?' : 'No account?'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onModeChange('register')}
                    className={`min-h-[44px] px-1.5 inline-flex items-center text-white underline-offset-4 hover:underline cursor-pointer whitespace-nowrap ${
                      isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                    }`}
                  >
                    {isKm ? 'ចុះឈ្មោះ' : 'Register'}
                  </button>
                </div>
              </motion.div>
            )}

            {mode === 'register' && (
              <motion.div
                key="register-view"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                <form onSubmit={handleFormSubmit} noValidate className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="register-khmer-name" className={labelClass}>
                        {isKm ? 'ឈ្មោះខ្មែរ' : 'Khmer Name'}
                      </label>
                      <div className="relative">
                        <input
                          id="register-khmer-name"
                          type="text"
                          required
                          autoComplete="name"
                          enterKeyHint="next"
                          value={khmerName}
                          onChange={(e) => {
                            if (showGoogleNotice) setShowGoogleNotice(false);
                            onKhmerNameChange(e.target.value);
                          }}
                          onKeyDown={(e) => handleFocusNext(e, registerLatinRef)}
                          onFocus={handleInputFocus}
                          placeholder={isKm ? 'ឧ. សុខ ដារ៉ា' : 'e.g. Sok Dara'}
                          className={`${inputClass} pl-9 pr-3 font-hanuman font-normal`}
                        />
                        <User aria-hidden="true" className={leadingIconClass} />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="register-latin-name" className={labelClass}>
                        {isKm ? 'ឈ្មោះឡាតាំង' : 'Latin Name'}
                      </label>
                      <div className="relative">
                        <input
                          ref={registerLatinRef}
                          id="register-latin-name"
                          type="text"
                          required
                          autoComplete="nickname"
                          enterKeyHint="next"
                          value={latinName}
                          onChange={(e) => {
                            if (showGoogleNotice) setShowGoogleNotice(false);
                            onLatinNameChange(e.target.value);
                          }}
                          onKeyDown={(e) => handleFocusNext(e, registerEmailRef)}
                          onFocus={handleInputFocus}
                          placeholder="Sok Dara"
                          className={`${inputClass} pl-9 pr-3 font-rajdhani font-medium`}
                        />
                        <User aria-hidden="true" className={leadingIconClass} />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="register-email" className={labelClass}>
                      {isKm ? 'អ៊ីម៉ែល' : 'Email'}
                    </label>
                    <div className="relative">
                      <input
                        ref={registerEmailRef}
                        id="register-email"
                        type="email"
                        required
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={email}
                        onChange={(e) => {
                          if (showGoogleNotice) setShowGoogleNotice(false);
                          onEmailChange(e.target.value);
                        }}
                        onKeyDown={(e) => handleFocusNext(e, registerPasswordRef)}
                        onFocus={handleInputFocus}
                        placeholder="name@example.com"
                        className={`${inputClass} pl-9 pr-3 font-rajdhani font-medium`}
                      />
                      <Mail aria-hidden="true" className={leadingIconClass} />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="register-password" className={labelClass}>
                      {isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                    </label>
                    <div className="relative">
                      <input
                        ref={registerPasswordRef}
                        id="register-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        enterKeyHint="done"
                        value={password}
                        onChange={(e) => {
                          if (showGoogleNotice) setShowGoogleNotice(false);
                          onPasswordChange(e.target.value);
                        }}
                        onFocus={handleInputFocus}
                        placeholder="••••••••"
                        className={`${inputClass} pl-9 pr-11 font-rajdhani`}
                      />
                      <Lock aria-hidden="true" className={leadingIconClass} />
                      <button
                        type="button"
                        onClick={onToggleShowPassword}
                        aria-pressed={showPassword}
                        aria-label={
                          showPassword
                            ? isKm
                              ? 'លាក់ពាក្យសម្ងាត់'
                              : 'Hide password'
                            : isKm
                              ? 'បង្ហាញពាក្យសម្ងាត់'
                              : 'Show password'
                        }
                        className="absolute right-0.5 top-1/2 -translate-y-1/2 z-10 min-w-[44px] min-h-[44px] w-11 h-11 rounded-[12px] text-white/80 hover:text-white transition-colors flex items-center justify-center cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-[18px] h-[18px] stroke-[1.75]" />
                        ) : (
                          <Eye className="w-[18px] h-[18px] stroke-[1.75]" />
                        )}
                      </button>
                    </div>
                    <p
                      className={`mt-1 text-[12px] flex items-center gap-1.5 leading-[1.4] transition-colors ${
                        password.length >= 6 ? 'text-emerald-200' : 'text-white/65'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 stroke-[1.8] shrink-0" />
                      <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}>
                        {isKm ? 'យ៉ាងតិច ៦ តួអក្សរ' : 'At least 6 characters'}
                      </span>
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoading}
                    className={`wsd-glass-onboarding-primary wsd-pressable w-full min-h-[46px] mt-0.5 px-5 rounded-[15px] text-white text-[15px] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                      isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                    }`}
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="w-[18px] h-[18px] stroke-[2] animate-spin shrink-0" />
                        <span>{isKm ? 'កំពុងចុះឈ្មោះ...' : 'Creating...'}</span>
                      </>
                    ) : (
                      <>
                        <span>{isKm ? 'ចុះឈ្មោះ' : 'Register'}</span>
                        <ArrowRight className="w-[17px] h-[17px] stroke-[1.9] shrink-0" />
                      </>
                    )}
                  </button>
                </form>

                {renderGoogleSection()}

                <div className="mt-2 flex items-center justify-center gap-1 text-[13px] text-white/82">
                  <span className={isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'}>
                    {isKm ? 'មានគណនីហើយ?' : 'Have an account?'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onModeChange('login')}
                    className={`min-h-[44px] px-1.5 inline-flex items-center text-white underline-offset-4 hover:underline cursor-pointer whitespace-nowrap ${
                      isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                    }`}
                  >
                    {isKm ? 'ចូលគណនី' : 'Sign In'}
                  </button>
                </div>
              </motion.div>
            )}

            {mode === 'recovery' && (
              <motion.div
                key="recovery-view"
                initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReducedMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                <p
                  className={`mb-4 text-center text-[13.5px] text-white/82 leading-[1.65] ${
                    isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                  }`}
                >
                  {isKm
                    ? 'ទាក់ទងអ្នកគ្រប់គ្រងតាម Telegram ដើម្បីទទួលជំនួយ (Telegram មិនមែនជាការផ្ទៀងផ្ទាត់កម្មសិទ្ធិគណនីទេ)។ គណនី Google សូមចូល ឬស្តារតាម Google ដោយផ្ទាល់។'
                    : 'Contact support on Telegram for assistance (Telegram alone does not verify ownership). For Google accounts, sign in or recover directly via Google.'}
                </p>

                <form onSubmit={handleRecoverySubmit} noValidate className="space-y-3.5">
                  <div>
                    <label htmlFor="recovery-identifier" className={labelClass}>
                      {isKm ? 'អ៊ីម៉ែល ឬ ឈ្មោះគណនី' : 'Email or Username'}
                    </label>
                    <div className="relative">
                      <input
                        ref={recoveryIdentifierRef}
                        id="recovery-identifier"
                        type="text"
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="send"
                        value={loginIdentifier}
                        onChange={(e) => {
                          if (recoveryError) setRecoveryError(null);
                          if (recoverySuccess) setRecoverySuccess(null);
                          if (recoveryReady) setRecoveryReady(false);
                          onIdentifierChange(e.target.value);
                        }}
                        onFocus={handleInputFocus}
                        placeholder="name@example.com"
                        className={`${inputClass} pl-9 pr-3 font-hanuman font-normal`}
                      />
                      <User aria-hidden="true" className={leadingIconClass} />
                    </div>
                  </div>

                  {recoveryReady ? (
                    <a
                      href={telegramRecoveryHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`wsd-glass-onboarding-primary wsd-pressable w-full min-h-[48px] px-5 rounded-[15px] text-white text-[15px] flex items-center justify-center gap-2 whitespace-nowrap ${
                        isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                      }`}
                    >
                      <Send className="w-[16px] h-[16px] stroke-[1.85] shrink-0" />
                      <span>{isKm ? 'បើក Telegram' : 'Open Telegram'}</span>
                    </a>
                  ) : (
                    <button
                      type="submit"
                      disabled={isRecoveryLoading || isLoading}
                      className={`wsd-glass-onboarding-primary wsd-pressable w-full min-h-[48px] px-5 rounded-[15px] text-white text-[15px] disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                        isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                      }`}
                    >
                      {isRecoveryLoading || isLoading ? (
                        <>
                          <Loader2 className="w-[18px] h-[18px] stroke-[2] animate-spin shrink-0" />
                          <span>{isKm ? 'កំពុងរៀបចំ...' : 'Preparing...'}</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-[16px] h-[16px] stroke-[1.85] shrink-0" />
                          <span>{isKm ? 'ស្នើសុំតាម Telegram' : 'Request via Telegram'}</span>
                        </>
                      )}
                    </button>
                  )}
                </form>

                <div className="mt-3.5 flex justify-center">
                  <button
                    type="button"
                    onClick={() => onModeChange('login')}
                    className={`min-h-[44px] px-2 inline-flex items-center text-[13px] text-white/85 hover:text-white hover:underline cursor-pointer whitespace-nowrap ${
                      isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                    }`}
                  >
                    {isKm ? 'ត្រឡប់ទៅចូលគណនី' : 'Back to Sign In'}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </main>
  );
};
