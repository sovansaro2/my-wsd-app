import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api } from '../lib/apiClient';
import { playSuccessSound, playFailSound } from '../lib/sound';
import { haptic } from '../lib/haptics';
import { NatureWaterBackdrop } from './ui/NatureWaterBackdrop';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  Eye,
  EyeOff,
  ChevronRight,
  ChevronLeft,
  ArrowRight,
  Landmark,
  Wallet,
  FileCheck2,
  User,
  Mail,
  Lock,
  Globe,
  Sun,
  Moon,
  Compass,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Send,
} from 'lucide-react';
import slideGate from '../assets/slides/slide-06.webp';
import slideVihear from '../assets/slides/slide-01.webp';
import slideGrounds from '../assets/slides/slide-03.webp';

const generateEmailFromUsername = (identifier: string) => {
  const normalized = identifier.trim().toLowerCase();

  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return normalized;
  }

  const spaced = normalized.replace(/\s+/g, ' ');
  const hex = Array.from(new TextEncoder().encode(spaced))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${hex}@wsd.local`;
};

interface OnboardingSlide {
  id: number;
  image: string;
  icon: React.ComponentType<{ className?: string }>;
  kickerKm: string;
  kickerEn: string;
  titleKm: string;
  titleEn: string;
  descriptionKm: string;
  descriptionEn: string;
  pointsKm: string[];
  pointsEn: string[];
}

const ONBOARDING_SLIDES: OnboardingSlide[] = [
  {
    id: 0,
    image: slideGate,
    icon: Landmark,
    kickerKm: 'វត្តស្នាយដួច',
    kickerEn: 'Wat Snay Duoc',
    titleKm: 'គ្រប់គ្រងទិន្នន័យវត្ត',
    titleEn: 'Monastery Data',
    descriptionKm: 'រក្សាទុកទិន្នន័យវត្តដោយសុវត្ថិភាព និងងាយស្រួល។',
    descriptionEn: 'Keep monastery records organized and secure.',
    pointsKm: ['សុវត្ថិភាព', 'រក្សាទុកស្វ័យប្រវត្តិ', 'គ្រប់ឧបករណ៍'],
    pointsEn: ['Secure', 'Auto Sync', 'Any Device'],
  },
  {
    id: 1,
    image: slideVihear,
    icon: Wallet,
    kickerKm: 'ហិរញ្ញវត្ថុវត្ត',
    kickerEn: 'Finance',
    titleKm: 'កត់ត្រាបច្ច័យ និងចំណាយ',
    titleEn: 'Income & Expenses',
    descriptionKm: 'តាមដានចំណូល-ចំណាយ និងសប្បុរសជនបានច្បាស់លាស់។',
    descriptionEn: 'Track offerings, expenses, and donors clearly.',
    pointsKm: ['វេនសីល', 'របាយការណ៍', 'ផ្ទៀងផ្ទាត់រហ័ស'],
    pointsEn: ['Seil Periods', 'Reports', 'Fast Audit'],
  },
  {
    id: 2,
    image: slideGrounds,
    icon: FileCheck2,
    kickerKm: 'រដ្ឋបាល និងប្រតិទិន',
    kickerEn: 'Calendar & Lists',
    titleKm: 'បញ្ជីឈ្មោះ និងប្រតិទិន',
    titleEn: 'Lists & Calendar',
    descriptionKm: 'ពិនិត្យថ្ងៃសីល បញ្ជីឈ្មោះ និងបោះពុម្ពលិខិតបានរហ័ស។',
    descriptionEn: 'Check holy days, name lists, and print documents.',
    pointsKm: ['ប្រតិទិន', 'បញ្ជីផ្សេងៗ', 'PDF'],
    pointsEn: ['Calendar', 'Name Lists', 'PDF'],
  },
];

export default function AuthComponent({
  onLogin,
}: {
  onLogin: (role: 'admin' | 'user') => void;
}) {
  const { language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const isKm = language === 'km';

  const [showMobileOnboarding, setShowMobileOnboarding] = useState(() => {
    try {
      return localStorage.getItem('has_seen_welcome_v1') !== 'true';
    } catch {
      return true;
    }
  });

  const [currentSlide, setCurrentSlide] = useState(0);
  const [isLogin, setIsLogin] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [loginIdentifier, setLoginIdentifier] = useState(() => {
    try {
      return localStorage.getItem('saved_login_identifier') || '';
    } catch {
      return '';
    }
  });

  const [khmerName, setKhmerName] = useState('');
  const [latinName, setLatinName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [dragOffsetX, setDragOffsetX] = useState(0);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  useEffect(() => {
    if (error) {
      playFailSound();
    }
  }, [error]);

  // Gentle auto-advance on desktop showcase when not actively in mobile onboarding
  useEffect(() => {
    const timer = setInterval(() => {
      if (!showMobileOnboarding) {
        setCurrentSlide((prev) => (prev + 1) % ONBOARDING_SLIDES.length);
      }
    }, 7000);
    return () => clearInterval(timer);
  }, [showMobileOnboarding]);

  const goToSlide = (idx: number) => {
    if (idx !== currentSlide) haptic.selection();
    setCurrentSlide(idx);
  };

  const handleNextSlide = () => {
    haptic.selection();
    if (currentSlide < ONBOARDING_SLIDES.length - 1) {
      setCurrentSlide((prev) => prev + 1);
    } else {
      finishOnboarding('login');
    }
  };

  const handlePrevSlide = () => {
    if (currentSlide > 0) {
      haptic.selection();
      setCurrentSlide((prev) => prev - 1);
    }
  };

  const finishOnboarding = (targetMode: 'login' | 'register' = 'login') => {
    haptic.light();
    try {
      localStorage.setItem('has_seen_welcome_v1', 'true');
    } catch {}
    setIsLogin(targetMode === 'login');
    setError(null);
    setSuccess(null);
    setShowMobileOnboarding(false);
  };

  const handleReopenOnboarding = () => {
    haptic.selection();
    setCurrentSlide(0);
    setShowMobileOnboarding(true);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
    setDragOffsetX(0);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const dx = e.touches[0].clientX - touchStartXRef.current;
    const dy = e.touches[0].clientY - touchStartYRef.current;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
      const clamped = Math.max(-72, Math.min(72, dx * 0.36));
      setDragOffsetX(clamped);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const dx = touchStartXRef.current - e.changedTouches[0].clientX;
    const dy = touchStartYRef.current - e.changedTouches[0].clientY;

    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) {
      if (dx > 0 && currentSlide < ONBOARDING_SLIDES.length - 1) {
        haptic.selection();
        setCurrentSlide((prev) => prev + 1);
      } else if (dx < 0 && currentSlide > 0) {
        haptic.selection();
        setCurrentSlide((prev) => prev - 1);
      }
    }

    setDragOffsetX(0);
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const switchMode = (loginMode: boolean) => {
    if (isLogin === loginMode) return;
    haptic.selection();
    setIsLogin(loginMode);
    setError(null);
    setSuccess(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    setSuccess(null);

    try {
      if (isLogin) {
        if (loginIdentifier.trim().length < 2) {
          setError(isKm ? 'សូមបញ្ចូលអ៊ីម៉ែល ឬឈ្មោះគណនី។' : 'Enter a valid email or username.');
          setIsLoading(false);
          return;
        }
        if (password.length < 6) {
          setError(isKm ? 'ពាក្យសម្ងាត់យ៉ាងតិច ៦ តួអក្សរ។' : 'Password must be 6+ characters.');
          setIsLoading(false);
          return;
        }

        const loginEmail = generateEmailFromUsername(loginIdentifier);
        const data = await api.login(loginEmail, password);
        localStorage.setItem('access_token', data.access_token);
        if (data.refresh_token) {
          localStorage.setItem('refresh_token', data.refresh_token);
        }
        if (data.user) {
          try {
            localStorage.setItem('cached_user_profile', JSON.stringify(data.user));
          } catch {}
        }

        if (rememberMe) {
          try {
            localStorage.setItem('saved_login_identifier', loginIdentifier.trim());
          } catch {}
        } else {
          try {
            localStorage.removeItem('saved_login_identifier');
          } catch {}
        }

        playSuccessSound();
        onLogin(data.user?.role || 'user');
      } else {
        if (khmerName.trim().length < 2) {
          setError(isKm ? 'ឈ្មោះខ្មែរយ៉ាងតិច ២ តួអក្សរ។' : 'Khmer name must be 2+ characters.');
          setIsLoading(false);
          return;
        }
        if (latinName.trim().length < 2) {
          setError(isKm ? 'ឈ្មោះឡាតាំងយ៉ាងតិច ២ តួអក្សរ។' : 'Latin name must be 2+ characters.');
          setIsLoading(false);
          return;
        }
        if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
          setError(isKm ? 'អ៊ីម៉ែលមិនត្រឹមត្រូវ។' : 'Invalid email address.');
          setIsLoading(false);
          return;
        }
        if (password.length < 6) {
          setError(isKm ? 'ពាក្យសម្ងាត់យ៉ាងតិច ៦ តួអក្សរ។' : 'Password must be 6+ characters.');
          setIsLoading(false);
          return;
        }

        await api.signup(
          email.trim().toLowerCase(),
          password,
          khmerName.trim(),
          latinName.trim()
        );
        playSuccessSound();
        setSuccess(isKm ? 'បង្កើតគណនីបានជោគជ័យ!' : 'Account created! Please sign in.');
        setLoginIdentifier(email.trim().toLowerCase());
        setIsLogin(true);
        setPassword('');
        setIsLoading(false);
      }
    } catch (err) {
      const errorMsg =
        err instanceof Error
          ? err.message
          : isKm
            ? 'មានបញ្ហា សូមព្យាយាមម្តងទៀត។'
            : 'Error occurred. Please try again.';
      if (
        errorMsg.includes('already registered') ||
        errorMsg.includes('already exists') ||
        errorMsg.includes('User already registered')
      ) {
        setError(isKm ? 'អ៊ីម៉ែលនេះមានអ្នកប្រើរួចហើយ។' : 'Email already registered.');
      } else if (
        errorMsg.includes('Invalid login credentials') ||
        errorMsg.includes('អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវទេ')
      ) {
        setError(isKm ? 'អ៊ីម៉ែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ។' : 'Incorrect email or password.');
      } else {
        setError(errorMsg);
      }
      setIsLoading(false);
    }
  };

  const isLastSlide = currentSlide === ONBOARDING_SLIDES.length - 1;

  const inputBaseClass =
    'w-full h-[50px] rounded-2xl bg-[#F4F7F6] dark:bg-white/[0.05] border border-emerald-950/[0.09] dark:border-white/[0.1] text-[15px] text-[#0F1F1B] dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-[#132620] focus:border-[#0A7355] dark:focus:border-[#34D399] focus:outline-none focus:ring-4 focus:ring-[#0A7355]/10 dark:focus:ring-[#34D399]/15 transition-all';

  return (
    <main
      id="main-content"
      className="relative min-h-[100dvh] w-full bg-transparent font-battambang text-[#0F1F1B] dark:text-white flex flex-col md:justify-center overflow-x-clip"
    >
      <NatureWaterBackdrop />

      {/* ================================================================= */}
      {/* NATIVE MOBILE ONBOARDING (ទំព័រណែនាំ) — Full-Screen Edge-to-Edge   */}
      {/* ================================================================= */}
      <AnimatePresence>
        {showMobileOnboarding && (
          <motion.div
            key="mobile-onboarding"
            initial={{ opacity: 0.92 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="md:hidden fixed inset-0 z-50 flex flex-col justify-between bg-[#073633] text-white select-none overflow-hidden"
          >
            {/* Full-Screen Monastery Photographs — Pre-mounted + Ken Burns gentle breathing motion */}
            {ONBOARDING_SLIDES.map((slide, idx) => {
              const isActiveSlide = idx === currentSlide;
              return (
                <div
                  key={slide.id}
                  aria-hidden={!isActiveSlide}
                  className={`absolute inset-0 transition-opacity duration-600 ease-out pointer-events-none ${
                    isActiveSlide ? 'opacity-100 z-[1]' : 'opacity-0 z-0'
                  }`}
                >
                  <img
                    src={slide.image}
                    alt={isKm ? slide.titleKm : slide.titleEn}
                    referrerPolicy="no-referrer"
                    loading="eager"
                    decoding="async"
                    className={`w-full h-full object-cover object-center gpu-layer ${
                      isActiveSlide ? 'animate-ken-burns' : ''
                    }`}
                  />
                </div>
              );
            })}

            {/* Soft Ethereal Water-Mist & Nature Atmospheric Scrim */}
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[2] bg-gradient-to-b from-[#063632]/65 via-[#0B4F48]/18 via-42% to-[#052B2A]/92 pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 z-[2] h-[58%] bg-gradient-to-t from-[#052928] via-[#093D3B]/84 to-transparent pointer-events-none"
            />

            {/* Soft Floating Aqua-Water & Sunlight Mist Motes */}
            <div aria-hidden="true" className="absolute inset-0 z-[3] pointer-events-none overflow-hidden">
              <span
                className="welcome-mote absolute top-[22%] left-[16%] w-2 h-2 rounded-full bg-teal-200/70 blur-[1px]"
                style={{ animationDelay: '0s', animationDuration: '6.8s' }}
              />
              <span
                className="welcome-mote absolute top-[34%] right-[18%] w-2.5 h-2.5 rounded-full bg-amber-200/65 blur-[1.5px]"
                style={{ animationDelay: '1.4s', animationDuration: '8.2s' }}
              />
              <span
                className="welcome-mote absolute top-[50%] left-[28%] w-1.5 h-1.5 rounded-full bg-sky-200/70 blur-[1px]"
                style={{ animationDelay: '2.6s', animationDuration: '7.4s' }}
              />
              <span
                className="welcome-mote absolute top-[44%] right-[30%] w-2 h-2 rounded-full bg-emerald-200/60 blur-[1.5px]"
                style={{ animationDelay: '0.8s', animationDuration: '9s' }}
              />
              <span
                className="welcome-mote absolute bottom-[36%] left-[12%] w-1.5 h-1.5 rounded-full bg-amber-100/65 blur-[1px]"
                style={{ animationDelay: '3.2s', animationDuration: '7.8s' }}
              />
              {/* Delicate blurred river-water shimmer arc */}
              <svg
                viewBox="0 0 390 120"
                fill="none"
                preserveAspectRatio="none"
                className="absolute bottom-28 inset-x-0 w-full h-24 opacity-[0.18] blur-[0.8px]"
              >
                <path
                  d="M-10 64C75 40 165 86 255 62C315 46 355 72 405 56"
                  stroke="#99F6E4"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
                <path
                  d="M-10 88C85 68 180 104 275 82C330 68 365 90 405 78"
                  stroke="#BAE6FD"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            {/* Top Controls Floating Directly Over Screen */}
            <div className="relative z-10 flex items-center justify-between px-4 pt-[max(0.85rem,env(safe-area-inset-top))]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-white p-0.5 shadow-md flex items-center justify-center shrink-0">
                  <img
                    src="/logo.png"
                    alt="វត្តស្នាយដួច"
                    className="w-full h-full object-contain rounded-full"
                  />
                </div>
                <div className="flex flex-col">
                  <span className="font-title text-[14.5px] text-white leading-[1.45]">
                    {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
                  </span>
                  <span className="font-rajdhani text-[12px] font-semibold text-emerald-100/85 tabular-nums leading-none">
                    0{currentSlide + 1} / 0{ONBOARDING_SLIDES.length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLanguage(isKm ? 'en' : 'km')}
                  aria-label={isKm ? 'Switch to English' : 'ប្តូរជាភាសាខ្មែរ'}
                  className="min-h-[44px] min-w-[44px] px-2 text-white/90 hover:text-white active:scale-95 transition-all flex items-center justify-center gap-1 text-[13px] font-rajdhani font-semibold cursor-pointer"
                >
                  <Globe className="w-4 h-4 stroke-[1.9]" />
                  <span>{isKm ? 'EN' : 'KM'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => finishOnboarding('login')}
                  className="min-h-[44px] px-3 text-white/95 hover:text-white active:opacity-75 text-[14px] font-medium font-battambang transition-opacity cursor-pointer whitespace-nowrap"
                >
                  {isKm ? 'រំលង' : 'Skip'}
                </button>
              </div>
            </div>

            {/* Bottom Content & Thumb-Zone Actions Directly Over Full Screen */}
            <div className="relative z-10 px-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-8 flex flex-col">
              {/* Stacked CSS Grid with live finger-follow drag parallax & zero height jump */}
              <div
                style={{
                  transform: `translate3d(${dragOffsetX}px, 0, 0)`,
                  transition: dragOffsetX === 0 ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
                }}
                className="grid items-end gpu-layer"
              >
                {ONBOARDING_SLIDES.map((slide, idx) => {
                  const isActiveSlide = idx === currentSlide;
                  const ItemIcon = slide.icon;
                  return (
                    <div
                      key={slide.id}
                      aria-hidden={!isActiveSlide}
                      className={`[grid-area:1/1] transition-[opacity,transform] duration-300 ease-out ${
                        isActiveSlide
                          ? 'opacity-100 translate-x-0 pointer-events-auto'
                          : idx < currentSlide
                            ? 'opacity-0 -translate-x-4 pointer-events-none'
                            : 'opacity-0 translate-x-4 pointer-events-none'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-2 text-[#F5B724]">
                        <ItemIcon className="w-5 h-5 stroke-[1.9] shrink-0" />
                        <span className="text-[13px] font-medium leading-[1.6]">
                          {isKm ? slide.kickerKm : slide.kickerEn}
                        </span>
                      </div>

                      <h2 className="font-title text-[24px] text-white leading-[1.5] text-balance mb-1.5 drop-shadow-xs">
                        {isKm ? slide.titleKm : slide.titleEn}
                      </h2>

                      <span
                        aria-hidden="true"
                        className="block w-9 h-[3px] rounded-full bg-[#F5B724] mb-3"
                      />

                      <p className="text-[14.5px] text-emerald-50/90 leading-[1.7] mb-3">
                        {isKm ? slide.descriptionKm : slide.descriptionEn}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-emerald-100/80 leading-[1.6]">
                        {(isKm ? slide.pointsKm : slide.pointsEn).map(
                          (point, pIdx, arr) => (
                            <React.Fragment key={point}>
                              <span>{point}</span>
                              {pIdx < arr.length - 1 && (
                                <span aria-hidden="true" className="text-[#F5B724]/80">
                                  ·
                                </span>
                              )}
                            </React.Fragment>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Progress Indicators & Native Actions */}
              <div className="pt-6">
                <div className="flex items-center justify-center gap-2 mb-5">
                  {ONBOARDING_SLIDES.map((slide, idx) => {
                    const active = currentSlide === idx;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        onClick={() => goToSlide(idx)}
                        aria-label={`Slide ${idx + 1}`}
                        className="py-2 px-0.5 flex items-center justify-center cursor-pointer"
                      >
                        <span
                          className={`block h-[6px] rounded-full transition-all duration-300 ${
                            active ? 'w-7 bg-[#F5B724]' : 'w-2 bg-white/35'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                {!isLastSlide ? (
                  <div className="flex items-center gap-2.5">
                    {currentSlide > 0 && (
                      <button
                        type="button"
                        onClick={handlePrevSlide}
                        aria-label={isKm ? 'ត្រឡប់ក្រោយ' : 'Previous'}
                        className="w-[52px] h-[52px] shrink-0 rounded-2xl border border-white/25 bg-white/15 text-white hover:bg-white/20 active:scale-95 transition-transform flex items-center justify-center cursor-pointer"
                      >
                        <ChevronLeft className="w-5 h-5 stroke-[2.2]" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleNextSlide}
                      className="welcome-cta-shimmer flex-1 h-[52px] px-6 rounded-2xl bg-white hover:bg-emerald-50 active:scale-[0.985] text-[#0E7466] text-[15.5px] font-semibold shadow-[0_10px_28px_rgba(0,0,0,0.24)] transition-transform flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <span>{isKm ? 'បន្ទាប់' : 'Continue'}</span>
                      <ChevronRight className="w-5 h-5 stroke-[2.3]" />
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => finishOnboarding('register')}
                      className="h-[52px] px-4 rounded-2xl border border-white/30 bg-white/15 text-white hover:bg-white/20 active:scale-[0.985] text-[15px] font-semibold transition-transform flex items-center justify-center cursor-pointer whitespace-nowrap"
                    >
                      {isKm ? 'ចុះឈ្មោះ' : 'Register'}
                    </button>

                    <button
                      type="button"
                      onClick={() => finishOnboarding('login')}
                      className="welcome-cta-shimmer h-[52px] px-5 rounded-2xl bg-white hover:bg-emerald-50 active:scale-[0.985] text-[#0E7466] text-[15px] font-semibold shadow-[0_10px_28px_rgba(0,0,0,0.24)] transition-transform flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <span>{isKm ? 'ចូលគណនី' : 'Sign In'}</span>
                      <ArrowRight className="w-4 h-4 stroke-[2.3]" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* AUTH WORKSPACE (ទំព័រចូលគណនី និងចុះឈ្មោះ) — Mobile Sheet + Desktop Split */}
      {/* ================================================================= */}
      <div className="relative z-10 w-full max-w-6xl mx-auto md:p-6 lg:p-8 flex-1 md:flex-none flex flex-col md:justify-center">
        <div className="w-full flex-1 md:flex-none bg-white/94 dark:bg-[#0D1E1F]/92 backdrop-blur-md md:rounded-[32px] md:shadow-[0_20px_60px_rgba(14,116,102,0.12)] dark:md:shadow-[0_20px_60px_rgba(0,0,0,0.45)] md:border md:border-teal-900/[0.08] dark:md:border-teal-400/12 overflow-hidden flex flex-col md:grid md:grid-cols-12 md:min-h-[680px]">
          {/* ---------------- DESKTOP LEFT: PHOTOGRAPH SHOWCASE ---------------- */}
          <div className="hidden md:flex md:col-span-6 lg:col-span-7 relative flex-col justify-between p-8 lg:p-11 text-white overflow-hidden select-none bg-[#0B5A52]">
            {/* Full-Bleed Real Monastery Photography — Pre-mounted + Ken Burns breathing */}
            {ONBOARDING_SLIDES.map((slide, idx) => {
              const isActiveSlide = idx === currentSlide;
              return (
                <div
                  key={slide.id}
                  aria-hidden={!isActiveSlide}
                  className={`absolute inset-0 transition-opacity duration-700 ease-out pointer-events-none ${
                    isActiveSlide ? 'opacity-100 z-[1]' : 'opacity-0 z-0'
                  }`}
                >
                  <img
                    src={slide.image}
                    alt={isKm ? slide.titleKm : slide.titleEn}
                    referrerPolicy="no-referrer"
                    loading="eager"
                    decoding="async"
                    className={`w-full h-full object-cover object-center gpu-layer ${
                      isActiveSlide ? 'animate-ken-burns' : ''
                    }`}
                  />
                </div>
              );
            })}

            {/* Soft Ethereal River-Water & Nature Sanctuary Scrim */}
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[2] bg-gradient-to-t from-[#052A29]/94 via-[#0A534C]/56 to-[#063936]/62 pointer-events-none"
            />
            <div aria-hidden="true" className="absolute inset-0 z-[3] pointer-events-none overflow-hidden">
              <span
                className="welcome-mote absolute top-[26%] left-[22%] w-2 h-2 rounded-full bg-teal-200/65 blur-[1px]"
                style={{ animationDelay: '0.4s', animationDuration: '7.2s' }}
              />
              <span
                className="welcome-mote absolute top-[42%] right-[24%] w-2.5 h-2.5 rounded-full bg-amber-200/55 blur-[1.5px]"
                style={{ animationDelay: '1.8s', animationDuration: '8.5s' }}
              />
              <span
                className="welcome-mote absolute bottom-[34%] left-[44%] w-2 h-2 rounded-full bg-sky-200/60 blur-[1px]"
                style={{ animationDelay: '2.9s', animationDuration: '7.6s' }}
              />
            </div>

            {/* Subtle Botanical Leaf Watermark */}
            <svg
              viewBox="0 0 220 120"
              fill="none"
              aria-hidden="true"
              className="absolute top-6 right-4 w-56 h-auto opacity-15 pointer-events-none"
            >
              <path d="M180 10C150 35 125 65 110 105" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M165 25C142 18 122 28 118 48C138 50 156 42 165 25Z" fill="white" fillOpacity="0.45" />
              <path d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z" fill="white" fillOpacity="0.35" />
            </svg>

            {/* Top Brand Lockup */}
            <div className="relative z-10 flex items-center justify-between">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-white p-1 shadow-lg flex items-center justify-center shrink-0">
                  <img
                    src="/logo.png"
                    alt="វត្តស្នាយដួច"
                    className="w-full h-full object-contain rounded-full"
                  />
                </div>
                <div>
                  <h1 className="font-title text-[21px] lg:text-[23px] text-white leading-[1.45]">
                    {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
                  </h1>
                  <p className="text-[13px] text-emerald-100/85 leading-[1.5]">
                    {isKm ? 'វត្តវារីបាការាម' : 'Wat Veary Bakaram'}
                  </p>
                </div>
              </div>

              <span className="font-rajdhani text-[13px] font-semibold text-emerald-100/80 tabular-nums">
                0{currentSlide + 1} / 0{ONBOARDING_SLIDES.length}
              </span>
            </div>

            {/* Bottom Editorial Feature Copy & Controls */}
            <div className="relative z-10 mt-auto pt-12">
              <div className="grid items-end max-w-lg">
                {ONBOARDING_SLIDES.map((slide, idx) => {
                  const isActiveSlide = idx === currentSlide;
                  const ItemIcon = slide.icon;
                  return (
                    <div
                      key={slide.id}
                      aria-hidden={!isActiveSlide}
                      className={`[grid-area:1/1] transition-[opacity,transform] duration-300 ease-out ${
                        isActiveSlide
                          ? 'opacity-100 translate-y-0 pointer-events-auto'
                          : 'opacity-0 translate-y-2 pointer-events-none'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-2.5 text-[#F5B724]">
                        <ItemIcon className="w-5 h-5 stroke-[1.9] shrink-0" />
                        <span className="text-[13.5px] font-medium leading-[1.6]">
                          {isKm ? slide.kickerKm : slide.kickerEn}
                        </span>
                      </div>

                      <h2 className="font-title text-2xl lg:text-[30px] text-white leading-[1.5] text-balance mb-2">
                        {isKm ? slide.titleKm : slide.titleEn}
                      </h2>

                      <span
                        aria-hidden="true"
                        className="block w-10 h-[3px] rounded-full bg-[#F5B724] mb-3.5"
                      />

                      <p className="text-[14.5px] text-emerald-50/90 leading-[1.75] mb-5">
                        {isKm ? slide.descriptionKm : slide.descriptionEn}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-emerald-100/90 leading-[1.6]">
                        {(isKm ? slide.pointsKm : slide.pointsEn).map(
                          (point, pIdx, arr) => (
                            <React.Fragment key={point}>
                              <span>{point}</span>
                              {pIdx < arr.length - 1 && (
                                <span aria-hidden="true" className="text-[#F5B724]/80">
                                  ·
                                </span>
                              )}
                            </React.Fragment>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Slide Navigation */}
              <div className="flex items-center justify-between mt-8 pt-5 border-t border-white/15">
                <div className="flex items-center gap-2">
                  {ONBOARDING_SLIDES.map((slide, idx) => (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      aria-label={`Slide ${idx + 1}`}
                      className="py-2 px-0.5 cursor-pointer"
                    >
                      <span
                        className={`block h-[6px] rounded-full transition-all duration-300 ${
                          currentSlide === idx
                            ? 'w-8 bg-[#F5B724]'
                            : 'w-2 bg-white/40 hover:bg-white/70'
                        }`}
                      />
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      goToSlide(
                        (currentSlide - 1 + ONBOARDING_SLIDES.length) % ONBOARDING_SLIDES.length
                      )
                    }
                    aria-label={isKm ? 'ផ្ទាំងមុន' : 'Previous slide'}
                    className="w-10 h-10 rounded-full border border-white/20 text-white/85 hover:text-white hover:border-white/45 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToSlide((currentSlide + 1) % ONBOARDING_SLIDES.length)}
                    aria-label={isKm ? 'ផ្ទាំងបន្ទាប់' : 'Next slide'}
                    className="w-10 h-10 rounded-full border border-white/20 text-white/85 hover:text-white hover:border-white/45 active:scale-95 transition-all flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* ---------------- MOBILE CURVED EMERALD HEADER ---------------- */}
          <div className="md:hidden relative bg-gradient-to-b from-[#065F46] via-[#0A7757] to-[#0E8D68] dark:from-[#063E2F] dark:via-[#074E3B] dark:to-[#0A624B] text-white pt-[max(0.75rem,env(safe-area-inset-top))] pb-12 px-4 overflow-hidden select-none">
            {/* Botanical Leaf Watermark */}
            <svg
              viewBox="0 0 220 120"
              fill="none"
              aria-hidden="true"
              className="absolute top-2 right-0 w-44 h-auto opacity-15 pointer-events-none"
            >
              <path d="M180 10C150 35 125 65 110 105" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M165 25C142 18 122 28 118 48C138 50 156 42 165 25Z" fill="white" fillOpacity="0.45" />
              <path d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z" fill="white" fillOpacity="0.35" />
            </svg>

            {/* Mobile Top Utility Bar */}
            <div className="relative z-10 flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={handleReopenOnboarding}
                className="min-h-[44px] px-1 inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-50/95 hover:text-white active:opacity-75 transition-opacity cursor-pointer whitespace-nowrap"
              >
                <Compass className="w-4 h-4 stroke-[1.9] shrink-0" />
                <span>{isKm ? 'ការណែនាំ' : 'Tour'}</span>
              </button>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setLanguage(isKm ? 'en' : 'km')}
                  aria-label={isKm ? 'Switch to English' : 'ប្តូរជាភាសាខ្មែរ'}
                  className="min-h-[44px] min-w-[44px] px-2 text-emerald-50/95 hover:text-white active:scale-95 transition-all inline-flex items-center justify-center gap-1 text-[13px] font-rajdhani font-semibold cursor-pointer"
                >
                  <Globe className="w-4 h-4 stroke-[1.9]" />
                  <span>{isKm ? 'EN' : 'KM'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                  aria-label={theme === 'dark' ? 'Light mode' : 'Dark mode'}
                  className="min-h-[44px] min-w-[44px] text-emerald-50/95 hover:text-white active:scale-95 transition-all inline-flex items-center justify-center cursor-pointer"
                >
                  {theme === 'dark' ? (
                    <Sun className="w-[18px] h-[18px] stroke-[1.9]" />
                  ) : (
                    <Moon className="w-[18px] h-[18px] stroke-[1.9]" />
                  )}
                </button>
              </div>
            </div>

            {/* Mobile Brand Emblem & Title */}
            <div className="relative z-10 flex flex-col items-center text-center pt-1 pb-2">
              <div className="w-[66px] h-[66px] rounded-full bg-white p-1.5 shadow-[0_8px_24px_rgba(4,47,36,0.28)] flex items-center justify-center mb-3">
                <img
                  src="/logo.png"
                  alt="វត្តស្នាយដួច"
                  className="w-full h-full object-contain rounded-full"
                />
              </div>
              <h1 className="font-title text-[20px] text-white leading-[1.5]">
                {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
              </h1>
              <p className="text-[12.5px] text-emerald-100/90 leading-[1.6]">
                {isKm ? 'វត្តវារីបាការាម' : 'Wat Veary Bakaram'}
              </p>
              <span
                aria-hidden="true"
                className="w-8 h-[3px] rounded-full bg-[#F5B724] mt-2"
              />
            </div>
          </div>

          {/* ---------------- RIGHT (DESKTOP) / CURVED SHEET (MOBILE): AUTH FORM ---------------- */}
          <div className="relative z-10 -mt-7 md:mt-0 flex-1 md:col-span-6 lg:col-span-5 bg-white dark:bg-[#101E1A] rounded-t-[30px] md:rounded-none px-5 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 md:p-8 lg:p-10 flex flex-col justify-between shadow-[0_-10px_30px_rgba(4,47,36,0.14)] md:shadow-none">
            {/* Desktop Top Controls */}
            <div className="hidden md:flex items-center justify-end gap-1 pb-2">
              <button
                type="button"
                onClick={() => setLanguage(isKm ? 'en' : 'km')}
                aria-label={isKm ? 'Switch to English' : 'ប្តូរជាភាសាខ្មែរ'}
                className="min-h-[40px] px-2.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0A7355] dark:hover:text-[#34D399] hover:bg-emerald-50/60 dark:hover:bg-white/[0.04] transition-colors inline-flex items-center gap-1.5 text-[13px] font-rajdhani font-semibold cursor-pointer"
              >
                <Globe className="w-4 h-4 stroke-[1.85]" />
                <span>{isKm ? 'EN' : 'KM'}</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label={theme === 'dark' ? 'Light mode' : 'Dark mode'}
                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-600 dark:text-slate-300 hover:text-[#0A7355] dark:hover:text-[#34D399] hover:bg-emerald-50/60 dark:hover:bg-white/[0.04] transition-colors inline-flex items-center justify-center cursor-pointer"
              >
                {theme === 'dark' ? (
                  <Sun className="w-[18px] h-[18px] stroke-[1.85]" />
                ) : (
                  <Moon className="w-[18px] h-[18px] stroke-[1.85]" />
                )}
              </button>
            </div>

            {/* Form Content Wrapper */}
            <div className="my-auto py-1 md:py-3 max-w-sm w-full mx-auto">
              {/* Desktop Header / Mobile Mode Heading */}
              <div className="mb-5 text-center md:text-left">
                <h2 className="font-title text-[21px] sm:text-[24px] text-[#0F1F1B] dark:text-white leading-[1.5]">
                  {isLogin
                    ? isKm
                      ? 'ចូលគណនី'
                      : 'Sign In'
                    : isKm
                      ? 'ចុះឈ្មោះ'
                      : 'Register'}
                </h2>
                <p className="text-[13.5px] text-slate-500 dark:text-slate-400 leading-[1.65] mt-0.5">
                  {isLogin
                    ? isKm
                      ? 'បញ្ចូលព័ត៌មានដើម្បីចូលប្រើប្រាស់'
                      : 'Enter your account details'
                    : isKm
                      ? 'បំពេញព័ត៌មានដើម្បីបង្កើតគណនី'
                      : 'Fill in your details below'}
                </p>
              </div>

              {/* Pure GPU Segmented Control (zero layoutId measurement jitter) */}
              <div
                role="tablist"
                aria-label={isKm ? 'ជម្រើសគណនី' : 'Authentication mode'}
                className="relative grid grid-cols-2 p-1 bg-[#EEF4F2] dark:bg-white/[0.06] rounded-2xl mb-6"
              >
                <span
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${isLogin ? '0%' : '100%'}, 0, 0)`,
                  }}
                  className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-0.25rem)] bg-white dark:bg-[#173028] rounded-[13px] shadow-[0_2px_8px_rgba(6,95,70,0.10)] transition-transform duration-200 ease-out gpu-layer"
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={isLogin}
                  onClick={() => switchMode(true)}
                  className={`relative z-10 h-[42px] text-[14.5px] font-semibold rounded-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                    isLogin
                      ? 'text-[#065F46] dark:text-[#34D399]'
                      : 'text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white'
                  }`}
                >
                  {isKm ? 'ចូលគណនី' : 'Sign In'}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={!isLogin}
                  onClick={() => switchMode(false)}
                  className={`relative z-10 h-[42px] text-[14.5px] font-semibold rounded-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                    !isLogin
                      ? 'text-[#065F46] dark:text-[#34D399]'
                      : 'text-slate-500 dark:text-slate-400 hover:text-[#0F1F1B] dark:hover:text-white'
                  }`}
                >
                  {isKm ? 'ចុះឈ្មោះ' : 'Register'}
                </button>
              </div>

              {/* Inline Alert Banners (Icon + Text — never color-only) */}
              <AnimatePresence>
                {error && (
                  <motion.div
                    key="auth-error"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    role="alert"
                    className="mb-4 px-4 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-500/25 text-rose-700 dark:text-rose-300 text-[13.5px] leading-[1.65]"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-[18px] h-[18px] shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                      <span className="flex-1">{error}</span>
                    </div>
                    {error.includes('supabase.com') && (
                      <div className="mt-2.5 pt-2 border-t border-rose-200/80 dark:border-rose-500/20">
                        <a
                          href="https://supabase.com/dashboard"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 font-semibold text-[#065F46] dark:text-[#34D399] hover:underline text-xs"
                        >
                          <span>ចូលទៅកាន់ Supabase Dashboard (Restore Project)</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                  </motion.div>
                )}

                {success && (
                  <motion.div
                    key="auth-success"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    role="status"
                    className="mb-4 px-4 py-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-500/25 text-[#065F46] dark:text-emerald-300 text-[13.5px] leading-[1.65] flex items-start gap-2.5"
                  >
                    <CheckCircle2 className="w-[18px] h-[18px] shrink-0 mt-0.5 text-[#0A7355] dark:text-[#34D399]" />
                    <span className="flex-1">{success}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Auth Form */}
              <form onSubmit={handleSubmit} className="space-y-4">
                {isLogin ? (
                  <>
                    <div>
                      <label
                        htmlFor="login-identifier"
                        className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                      >
                        {isKm ? 'អ៊ីម៉ែល ឬ ឈ្មោះគណនី' : 'Email or Username'}
                      </label>
                      <div className="relative">
                        <User
                          aria-hidden="true"
                          className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        />
                        <input
                          id="login-identifier"
                          type="text"
                          required
                          autoComplete="username"
                          value={loginIdentifier}
                          onChange={(e) => setLoginIdentifier(e.target.value)}
                          placeholder={isKm ? 'អ៊ីម៉ែល ឬ ឈ្មោះគណនី' : 'Email or username'}
                          className={`${inputBaseClass} pl-11 pr-4 font-battambang`}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                      >
                        {isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                      </label>
                      <div className="relative">
                        <Lock
                          aria-hidden="true"
                          className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                          className={`${inputBaseClass} pl-11 pr-12 font-rajdhani`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={
                            showPassword
                              ? isKm
                                ? 'លាក់ពាក្យសម្ងាត់'
                                : 'Hide password'
                              : isKm
                                ? 'បង្ហាញពាក្យសម្ងាត់'
                                : 'Show password'
                          }
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 text-slate-400 hover:text-[#0A7355] dark:hover:text-[#34D399] transition-colors flex items-center justify-center cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-[19px] h-[19px]" />
                          ) : (
                            <Eye className="w-[19px] h-[19px]" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-0.5">
                      <label className="inline-flex items-center gap-2.5 min-h-[36px] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-[17px] h-[17px] rounded border-slate-300 dark:border-slate-600 text-[#0A7355] focus:ring-[#0A7355] accent-[#0A7355] cursor-pointer"
                        />
                        <span className="text-[13.5px] text-slate-600 dark:text-slate-300 leading-[1.6]">
                          {isKm ? 'ចងចាំខ្ញុំ' : 'Remember me'}
                        </span>
                      </label>

                      <a
                        href="https://t.me/sovansaro"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[13.5px] font-medium text-[#0A7355] dark:text-[#34D399] hover:underline leading-[1.6]"
                      >
                        {isKm ? 'ភ្លេចពាក្យសម្ងាត់?' : 'Forgot?'}
                      </a>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label
                          htmlFor="register-khmer-name"
                          className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                        >
                          {isKm ? 'ឈ្មោះខ្មែរ' : 'Khmer Name'}
                        </label>
                        <div className="relative">
                          <User
                            aria-hidden="true"
                            className="w-[17px] h-[17px] text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                          />
                          <input
                            id="register-khmer-name"
                            type="text"
                            required
                            autoComplete="name"
                            value={khmerName}
                            onChange={(e) => setKhmerName(e.target.value)}
                            placeholder={isKm ? 'ឈ្មោះខ្មែរ' : 'Khmer name'}
                            className={`${inputBaseClass} pl-10 pr-3.5 font-battambang`}
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="register-latin-name"
                          className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                        >
                          {isKm ? 'ឈ្មោះឡាតាំង' : 'Latin Name'}
                        </label>
                        <input
                          id="register-latin-name"
                          type="text"
                          required
                          autoComplete="nickname"
                          value={latinName}
                          onChange={(e) => setLatinName(e.target.value)}
                          placeholder={isKm ? 'ឈ្មោះឡាតាំង' : 'Latin name'}
                          className={`${inputBaseClass} px-4 font-rajdhani font-medium`}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="register-email"
                        className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                      >
                        {isKm ? 'អ៊ីម៉ែល' : 'Email'}
                      </label>
                      <div className="relative">
                        <Mail
                          aria-hidden="true"
                          className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        />
                        <input
                          id="register-email"
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={isKm ? 'អ៊ីម៉ែល' : 'Email address'}
                          className={`${inputBaseClass} pl-11 pr-4 font-rajdhani font-medium`}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="register-password"
                        className="block text-[13.5px] font-medium text-[#0F1F1B] dark:text-slate-200 mb-1.5 leading-[1.6]"
                      >
                        {isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                      </label>
                      <div className="relative">
                        <Lock
                          aria-hidden="true"
                          className="w-[18px] h-[18px] text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        />
                        <input
                          id="register-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="new-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={isKm ? 'ពាក្យសម្ងាត់' : 'Password'}
                          className={`${inputBaseClass} pl-11 pr-12 font-rajdhani`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={
                            showPassword
                              ? isKm
                                ? 'លាក់ពាក្យសម្ងាត់'
                                : 'Hide password'
                              : isKm
                                ? 'បង្ហាញពាក្យសម្ងាត់'
                                : 'Show password'
                          }
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 text-slate-400 hover:text-[#0A7355] dark:hover:text-[#34D399] transition-colors flex items-center justify-center cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-[19px] h-[19px]" />
                          ) : (
                            <Eye className="w-[19px] h-[19px]" />
                          )}
                        </button>
                      </div>
                      <p
                        className={`mt-1.5 text-[12px] flex items-center gap-1.5 leading-[1.55] transition-colors ${
                          password.length >= 6
                            ? 'text-[#0A7355] dark:text-[#34D399]'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{isKm ? 'យ៉ាងតិច ៦ តួអក្សរ' : 'At least 6 characters'}</span>
                      </p>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-[52px] mt-1 px-6 rounded-2xl bg-gradient-to-r from-[#065F46] via-[#0A7355] to-[#0E8765] hover:brightness-105 active:scale-[0.985] text-white text-[15.5px] font-semibold shadow-[0_8px_22px_rgba(6,95,70,0.24)] transition-all disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>{isKm ? 'កំពុងដំណើរការ...' : 'Loading...'}</span>
                    </>
                  ) : (
                    <>
                      <span>
                        {isLogin
                          ? isKm
                            ? 'ចូលគណនី'
                            : 'Sign In'
                          : isKm
                            ? 'ចុះឈ្មោះ'
                            : 'Register'}
                      </span>
                      <ArrowRight className="w-4 h-4 stroke-[2.3]" />
                    </>
                  )}
                </button>
              </form>

              {/* Quick Switch Prompt */}
              <div className="mt-5 text-center text-[13.5px] text-slate-500 dark:text-slate-400 leading-[1.65]">
                <span>
                  {isLogin
                    ? isKm
                      ? 'មិនទាន់មានគណនី? '
                      : 'No account? '
                    : isKm
                      ? 'មានគណនីហើយ? '
                      : 'Have an account? '}
                </span>
                <button
                  type="button"
                  onClick={() => switchMode(!isLogin)}
                  className="font-semibold text-[#0A7355] dark:text-[#34D399] hover:underline cursor-pointer"
                >
                  {isLogin
                    ? isKm
                      ? 'ចុះឈ្មោះ'
                      : 'Register'
                    : isKm
                      ? 'ចូលគណនី'
                      : 'Sign In'}
                </button>
              </div>
            </div>

            {/* Quiet Footer Support Bar */}
            <div className="pt-4 mt-4 border-t border-emerald-950/[0.07] dark:border-white/[0.07] flex flex-col items-center gap-1 text-center">
              <a
                href="https://t.me/sovansaro"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400 hover:text-[#0A7355] dark:hover:text-[#34D399] transition-colors leading-[1.6]"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isKm ? 'ជំនួយ៖ ' : 'Support: '}
                  <span className="font-medium text-[#0A7355] dark:text-[#34D399]">
                    Telegram
                  </span>
                </span>
              </a>
              <p className="text-[11.5px] text-slate-400 dark:text-slate-500 leading-[1.6]">
                {isKm ? 'ប្រព័ន្ធគ្រប់គ្រង វត្តស្នាយដួច' : 'Wat Snay Duoc'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
