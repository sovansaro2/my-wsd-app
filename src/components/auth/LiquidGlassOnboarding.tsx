import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  Globe,
  Landmark,
  Moon,
  Sun,
  Wallet,
} from 'lucide-react';
import slideGate from '../../assets/slides/slide-06.webp';
import slideVihear from '../../assets/slides/slide-01.webp';
import slideGrounds from '../../assets/slides/slide-03.webp';

interface OnboardingSlideItem {
  id: number;
  image: string;
  icon: React.ComponentType<{ className?: string }>;
  titleKm: string;
  titleEn: string;
  descriptionKm: string;
  descriptionEn: string;
}

const ONBOARDING_SLIDES: OnboardingSlideItem[] = [
  {
    id: 0,
    image: slideGate,
    icon: Landmark,
    titleKm: 'គ្រប់គ្រងទិន្នន័យវត្ត',
    titleEn: 'Monastery Data',
    descriptionKm: 'រៀបចំ និងរក្សាទុកទិន្នន័យវត្ត។',
    descriptionEn: 'Organize and safeguard monastery records.',
  },
  {
    id: 1,
    image: slideVihear,
    icon: Wallet,
    titleKm: 'ហិរញ្ញវត្ថុវត្ត',
    titleEn: 'Monastery Finance',
    descriptionKm: 'គ្រប់គ្រងចំណូល និងចំណាយ។',
    descriptionEn: 'Manage monastery income and expenses.',
  },
  {
    id: 2,
    image: slideGrounds,
    icon: FileCheck2,
    titleKm: 'ប្រតិទិន និងបញ្ជីឈ្មោះ',
    titleEn: 'Calendar & Lists',
    descriptionKm: 'តាមដានកម្មវិធីបុណ្យ និងបញ្ជីផ្សេងៗ។',
    descriptionEn: 'Track ceremonies and community lists.',
  },
];

export interface LiquidGlassOnboardingProps {
  isKm: boolean;
  theme: 'light' | 'dark';
  currentSlide: number;
  onSlideChange: (index: number) => void;
  onToggleLanguage: () => void;
  onToggleTheme: () => void;
  onFinish: (targetMode: 'login' | 'register') => void;
}

export const LiquidGlassOnboarding: React.FC<LiquidGlassOnboardingProps> = ({
  isKm,
  theme,
  currentSlide,
  onSlideChange,
  onToggleLanguage,
  onToggleTheme,
  onFinish,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  const pointerIdRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const startTimeRef = useRef(0);
  const isHorizontalDragRef = useRef(false);

  const totalSlides = ONBOARDING_SLIDES.length;
  const safeIndex = Math.max(0, Math.min(totalSlides - 1, currentSlide));
  const isFirstSlide = safeIndex === 0;
  const isLastSlide = safeIndex === totalSlides - 1;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && safeIndex < totalSlides - 1) {
        onSlideChange(safeIndex + 1);
      } else if (e.key === 'ArrowLeft' && safeIndex > 0) {
        onSlideChange(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [safeIndex, totalSlides, onSlideChange]);

  const handleNext = () => {
    if (safeIndex < totalSlides - 1) {
      onSlideChange(safeIndex + 1);
    } else {
      onFinish('login');
    }
  };

  const handlePrev = () => {
    if (safeIndex > 0) {
      onSlideChange(safeIndex - 1);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointerIdRef.current = e.pointerId;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    startTimeRef.current = performance.now();
    isHorizontalDragRef.current = false;
    setDragOffsetX(0);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;

    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (!isHorizontalDragRef.current) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        pointerIdRef.current = null;
        setDragOffsetX(0);
        return;
      }
      isHorizontalDragRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure on synthetic pointers
      }
    }

    const atStartEdge = isFirstSlide && dx > 0;
    const atEndEdge = isLastSlide && dx < 0;
    const factor = atStartEdge || atEndEdge ? 0.24 : 0.48;
    const clamped = Math.max(-84, Math.min(84, dx * factor));
    setDragOffsetX(clamped);
  };

  const handlePointerFinish = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    if (pointerIdRef.current !== e.pointerId) return;

    const dx = e.clientX - startXRef.current;
    const elapsed = Math.max(16, performance.now() - startTimeRef.current);
    const velocity = Math.abs(dx) / elapsed;
    const wasDragging = isHorizontalDragRef.current;

    pointerIdRef.current = null;
    isHorizontalDragRef.current = false;
    setDragOffsetX(0);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (cancelled || !wasDragging) return;

    const shouldCommit = Math.abs(dx) > 42 || (Math.abs(dx) > 20 && velocity > 0.34);
    if (!shouldCommit) return;

    if (dx < 0 && safeIndex < totalSlides - 1) {
      onSlideChange(safeIndex + 1);
    } else if (dx > 0 && safeIndex > 0) {
      onSlideChange(safeIndex - 1);
    }
  };

  return (
    <motion.div
      key="mobile-onboarding"
      initial={prefersReducedMotion ? false : { opacity: 0.94 }}
      animate={{ opacity: 1 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, y: 10 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => handlePointerFinish(e, false)}
      onPointerCancel={(e) => handlePointerFinish(e, true)}
      className="md:hidden fixed inset-0 z-50 flex flex-col justify-between bg-[#141A18] dark:bg-[#0B100E] text-white select-none overflow-hidden touch-pan-y"
    >
      {/* Full-Screen Authentic Monastery Photographs with Soft Atmospheric Blur (10px) */}
      {ONBOARDING_SLIDES.map((slide, idx) => {
        const isActive = idx === safeIndex;
        return (
          <div
            key={slide.id}
            aria-hidden={!isActive}
            className={`absolute inset-0 transition-opacity duration-450 ease-out pointer-events-none ${
              isActive ? 'opacity-100 z-[1]' : 'opacity-0 z-0'
            }`}
          >
            {!failedImages[slide.id] && (
              <img
                src={slide.image}
                alt={isKm ? slide.titleKm : slide.titleEn}
                referrerPolicy="no-referrer"
                loading="eager"
                decoding="async"
                draggable={false}
                onError={() => setFailedImages((prev) => ({ ...prev, [slide.id]: true }))}
                className="w-full h-full object-cover object-[center_26%] blur-[10px] scale-[1.06] brightness-[0.94] dark:brightness-[0.76] gpu-layer"
              />
            )}
          </div>
        );
      })}

      {/* Subtle Dark Readability Gradient for Accessible White Typography */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-[2] bg-gradient-to-b from-black/48 via-black/18 via-[36%] to-black/78 dark:from-black/60 dark:via-black/32 dark:to-black/86 pointer-events-none"
      />

      {/* Top Brand Bar: Official Logo + Monastery Name Directly Over Background + Translucent Controls */}
      <header className="relative z-10 flex items-center justify-between gap-2 px-3.5 sm:px-5 pt-[max(0.85rem,var(--wsd-safe-top))]">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src="/logo.png"
            alt={isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
            className="w-8 h-8 sm:w-9 sm:h-9 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.4)]"
          />
          <span
            className={`text-[14.5px] sm:text-[15.5px] text-white leading-[1.45] truncate drop-shadow-[0_1px_6px_rgba(0,0,0,0.38)] ${
              isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
            }`}
          >
            {isKm ? 'វត្តស្នាយដួច' : 'Wat Snay Duoc'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleLanguage}
            aria-label={isKm ? 'Switch to English' : 'ប្តូរជាភាសាខ្មែរ'}
            className="wsd-glass-onboarding-control wsd-pressable min-h-[44px] min-w-[44px] px-2.5 rounded-full inline-flex items-center justify-center gap-1 text-[12.5px] font-rajdhani font-semibold text-white cursor-pointer whitespace-nowrap"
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

          <button
            type="button"
            onClick={() => onFinish('login')}
            className={`wsd-glass-onboarding-control wsd-pressable min-h-[44px] px-3 rounded-full inline-flex items-center justify-center text-[13px] text-white cursor-pointer whitespace-nowrap ${
              isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
            }`}
          >
            {isKm ? 'រំលង' : 'Skip'}
          </button>
        </div>
      </header>

      {/* Upper Breathing Window — Keeps Softly Blurred Temple Architecture Visible */}
      <div aria-hidden="true" className="flex-1 min-h-[120px]" />

      {/* Lower-Third Cardless Centered Content + Bottom Safe-Area Controls */}
      <div className="relative z-10 w-full max-w-[390px] mx-auto px-5 pb-[max(1.25rem,var(--wsd-safe-bottom))] flex flex-col items-center">
        {/* Centered Feature Icon, Heading, and Short Description Directly Over Photography */}
        <div
          style={{
            transform: `translate3d(${dragOffsetX}px, 0, 0)`,
            transition:
              dragOffsetX === 0
                ? prefersReducedMotion
                  ? 'none'
                  : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                : 'none',
          }}
          className="w-full grid items-end gpu-layer"
        >
          {ONBOARDING_SLIDES.map((slide, idx) => {
            const isActive = idx === safeIndex;
            const SlideIcon = slide.icon;
            return (
              <div
                key={slide.id}
                aria-hidden={!isActive}
                className={`[grid-area:1/1] flex flex-col items-center text-center transition-[opacity,transform] duration-260 ease-out ${
                  isActive
                    ? 'opacity-100 translate-x-0 pointer-events-auto'
                    : idx < safeIndex
                      ? 'opacity-0 -translate-x-4 pointer-events-none'
                      : 'opacity-0 translate-x-4 pointer-events-none'
                }`}
              >
                {/* Small Clear Liquid Glass Icon Container */}
                <div className="wsd-glass-onboarding-icon w-14 h-14 rounded-[18px] flex items-center justify-center mb-4">
                  <SlideIcon className="w-[24px] h-[24px] stroke-[1.7] text-white" />
                </div>

                {/* Centered White Heading */}
                <h1
                  className={`text-[21px] sm:text-[23px] text-white leading-[1.45] mb-2 drop-shadow-[0_2px_10px_rgba(0,0,0,0.34)] ${
                    isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                  }`}
                >
                  {isKm ? slide.titleKm : slide.titleEn}
                </h1>

                {/* Centered Short Description */}
                <p
                  className={`text-[14px] sm:text-[15px] text-white/85 leading-[1.65] max-w-[290px] drop-shadow-[0_1px_6px_rgba(0,0,0,0.28)] ${
                    isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-medium'
                  }`}
                >
                  {isKm ? slide.descriptionKm : slide.descriptionEn}
                </p>
              </div>
            );
          })}
        </div>

        {/* Pagination Dots */}
        <div className="flex items-center justify-center gap-1.5 mt-6 mb-5">
          {ONBOARDING_SLIDES.map((slide, idx) => {
            const active = safeIndex === idx;
            return (
              <button
                key={slide.id}
                type="button"
                onClick={() => onSlideChange(idx)}
                aria-label={`Slide ${idx + 1}`}
                aria-current={active ? 'step' : undefined}
                className="min-w-[28px] min-h-[36px] flex items-center justify-center cursor-pointer"
              >
                <span
                  className={`block h-[5px] rounded-full transition-all duration-220 ${
                    active ? 'w-6 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/65'
                  }`}
                />
              </button>
            );
          })}
        </div>

        {/* Bottom Translucent Glass Navigation Controls */}
        <div className="w-full">
          {!isLastSlide ? (
            <div className="flex items-center gap-2.5">
              {!isFirstSlide && (
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label={isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}
                  className="wsd-glass-onboarding-control wsd-pressable min-w-[48px] min-h-[48px] w-12 h-12 shrink-0 rounded-[16px] text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5 stroke-[1.85]" />
                </button>
              )}

              <button
                type="button"
                onClick={handleNext}
                className={`wsd-glass-onboarding-primary wsd-pressable flex-1 min-h-[48px] px-5 rounded-[16px] text-white text-[15px] flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                }`}
              >
                <span>{isKm ? 'បន្ទាប់' : 'Next'}</span>
                <ChevronRight className="w-[18px] h-[18px] stroke-[1.9] shrink-0" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrev}
                aria-label={isKm ? 'ត្រឡប់ក្រោយ' : 'Back'}
                className="wsd-glass-onboarding-control wsd-pressable min-w-[48px] min-h-[48px] w-12 h-12 shrink-0 rounded-[16px] text-white flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5 stroke-[1.85]" />
              </button>

              <button
                type="button"
                onClick={() => onFinish('register')}
                className={`wsd-glass-onboarding-control wsd-pressable flex-1 min-h-[48px] px-3 rounded-[16px] text-white text-[14.5px] flex items-center justify-center cursor-pointer whitespace-nowrap ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                }`}
              >
                {isKm ? 'ចុះឈ្មោះ' : 'Register'}
              </button>

              <button
                type="button"
                onClick={() => onFinish('login')}
                className={`wsd-glass-onboarding-primary wsd-pressable flex-1 min-h-[48px] px-3 rounded-[16px] text-white text-[14.5px] flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  isKm ? 'font-hanuman font-normal' : 'font-rajdhani font-semibold'
                }`}
              >
                <span>{isKm ? 'ចូលគណនី' : 'Sign In'}</span>
                <ArrowRight className="w-4 h-4 stroke-[1.9] shrink-0" />
              </button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
};
