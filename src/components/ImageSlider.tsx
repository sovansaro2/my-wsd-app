import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useLanguage } from '../contexts/LanguageContext';

interface SlideImage {
  id: string;
  src: string;
  alt: string;
}

const SLIDE_INTERVAL_MS = 7500;

const slideModules = import.meta.glob<string>(
  '../assets/slides/*.{webp,jpg,jpeg,png,avif,WEBP,JPG,JPEG,PNG,AVIF}',
  { eager: true, import: 'default' }
);

const SLIDE_IMAGES: SlideImage[] = Object.entries(slideModules)
  .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
  .map(([path, src], idx) => ({
    id: path,
    src,
    alt: `វត្តស្នាយដួច ${idx + 1}`,
  }));

export default function ImageSlider({ active = true }: { active?: boolean }) {
  const { language } = useLanguage();
  const isKm = language === 'km';
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [hasMounted, setHasMounted] = useState(false);
  const [retryMap, setRetryMap] = useState<Record<number, number>>({});
  const [failedSet, setFailedSet] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    const raf = requestAnimationFrame(() => setHasMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const total = SLIDE_IMAGES.length;

  const findNextValidIndex = useCallback(
    (start: number, step: 1 | -1) => {
      if (total <= 1) return 0;
      for (let i = 1; i <= total; i++) {
        const candidate = (start + i * step + total) % total;
        if (!failedSet.has(candidate)) return candidate;
      }
      return (start + step + total) % total;
    },
    [total, failedSet]
  );

  const nextSlide = useCallback(() => {
    if (total <= 1) return;
    setCurrentIndex((prev) => findNextValidIndex(prev, 1));
  }, [total, findNextValidIndex]);

  const prevSlide = useCallback(() => {
    if (total <= 1) return;
    setCurrentIndex((prev) => findNextValidIndex(prev, -1));
  }, [total, findNextValidIndex]);

  useEffect(() => {
    if (!active || isPaused || total <= 1) return;
    const interval = setInterval(() => {
      nextSlide();
    }, SLIDE_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [active, isPaused, nextSlide, total]);

  // Proactively preload the next 2 slides so every crossfade is instant and never blank
  useEffect(() => {
    if (total <= 1) return;
    const toPreload = [
      (currentIndex + 1) % total,
      (currentIndex + 2) % total,
      (currentIndex - 1 + total) % total,
    ];
    toPreload.forEach((idx) => {
      if (failedSet.has(idx)) return;
      const img = new window.Image();
      img.decoding = 'async';
      img.src = SLIDE_IMAGES[idx].src;
    });
  }, [currentIndex, total, failedSet]);

  const handleImageError = useCallback(
    (idx: number) => {
      const retries = retryMap[idx] || 0;
      if (retries < 2) {
        setRetryMap((prev) => ({ ...prev, [idx]: retries + 1 }));
        return;
      }
      setFailedSet((prev) => {
        if (prev.has(idx)) return prev;
        const next = new Set(prev);
        next.add(idx);
        return next;
      });
      if (idx === currentIndex && total > 1) {
        setCurrentIndex((prev) => (prev + 1) % total);
      }
    },
    [retryMap, currentIndex, total]
  );

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const diff = touchStartX - touchEndX;

    if (Math.abs(diff) > 40) {
      if (diff > 0) {
        nextSlide();
      } else {
        prevSlide();
      }
    }
    setTouchStartX(null);
    setIsPaused(false);
  };

  const activeIndices = useMemo(() => {
    if (total === 0) return new Set<number>();
    if (total <= 3) return new Set(SLIDE_IMAGES.map((_, idx) => idx));
    return new Set([
      (currentIndex - 1 + total) % total,
      currentIndex,
      (currentIndex + 1) % total,
    ]);
  }, [currentIndex, total]);

  const visibleDotIndices = useMemo(() => {
    if (total <= 9) {
      return SLIDE_IMAGES.map((_, idx) => idx);
    }
    const maxDots = 7;
    const half = Math.floor(maxDots / 2);
    let start = currentIndex - half;
    let end = currentIndex + half;

    if (start < 0) {
      start = 0;
      end = maxDots - 1;
    } else if (end >= total) {
      end = total - 1;
      start = total - maxDots;
    }

    const indices: number[] = [];
    for (let i = start; i <= end; i++) {
      indices.push(i);
    }
    return indices;
  }, [currentIndex, total]);

  if (total === 0) {
    return (
      <div className="gold-slider-aura w-full">
        <div className="gold-slider-frame w-full">
          <div className="gold-slider-beam" aria-hidden="true" />
          <div className="relative z-10 w-full overflow-hidden rounded-[22px] ring-1 ring-[#FEF9C3]/65 dark:ring-[#FDE047]/40 bg-gradient-to-br from-[#CBEAE4] to-[#DFF3EF] dark:from-[#0E2F2D] dark:to-[#13423F] select-none aspect-[16/10] sm:aspect-[16/9] max-h-[240px] sm:max-h-[300px] md:max-h-[340px] flex flex-col items-center justify-center text-center px-6">
            <img
              src="/logo.png"
              alt="វត្តស្នាយដួច"
              className="w-14 h-14 sm:w-16 sm:h-16 object-contain opacity-95 mb-2.5"
            />
            <p className="font-title text-lg sm:text-xl text-[#0B4F46] dark:text-white">
              វត្តវារីបាការាម ហៅវត្តស្នាយដួច
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="gold-slider-aura w-full">
      <div className="gold-slider-frame w-full">
        <div className="gold-slider-beam" aria-hidden="true" />
        <div
          className="relative z-10 w-full overflow-hidden rounded-[22px] ring-1 ring-[#FEF9C3]/65 dark:ring-[#FDE047]/40 bg-gradient-to-br from-[#CBEAE4] to-[#DFF3EF] dark:from-[#0E2F2D] dark:to-[#13423F] select-none aspect-[16/10] sm:aspect-[16/9] max-h-[235px] sm:max-h-[300px] md:max-h-[340px]"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
      {SLIDE_IMAGES.map((image, idx) => {
        if (!activeIndices.has(idx) || failedSet.has(idx)) return null;
        const isActive = currentIndex === idx;
        const isZooming = isActive && hasMounted;
        const retryCount = retryMap[idx] || 0;
        const resolvedSrc =
          retryCount > 0
            ? `${image.src}${image.src.includes('?') ? '&' : '?'}r=${retryCount}`
            : image.src;
        const driftClass =
          idx % 2 === 0
            ? isZooming
              ? 'scale-[1.07] translate-x-1'
              : 'scale-100 translate-x-0'
            : isZooming
              ? 'scale-[1.07] -translate-x-1'
              : 'scale-100 translate-x-0';

        return (
          <div
            key={`${image.id}-${retryCount}`}
            className={`absolute inset-0 w-full h-full transition-opacity duration-[1300ms] ease-in-out ${
              isActive ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
            }`}
          >
            <img
              src={resolvedSrc}
              alt={image.alt}
              referrerPolicy="no-referrer"
              loading="eager"
              decoding="async"
              onError={() => handleImageError(idx)}
              className={`w-full h-full object-cover object-center text-transparent transform-gpu will-change-transform transition-transform duration-[7500ms] ease-out ${driftClass}`}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/15 to-transparent pointer-events-none" />
          </div>
        );
      })}

      {/* Welcome Caption Overlay (Bottom-Left) */}
      <div className="absolute bottom-6 left-4 right-24 z-20 pointer-events-none">
        <p className="text-[12.5px] sm:text-sm font-medium text-white/95 drop-shadow-sm leading-[1.6]">
          {isKm ? 'សូមស្វាគមន៍មកកាន់កម្មវិធី' : 'Welcome to'}
        </p>
        <p className="text-[14px] sm:text-base font-title text-white drop-shadow-sm leading-[1.55]">
          {isKm ? 'គ្រប់គ្រងទិន្នន័យ វត្តស្នាយដួច' : 'Wat Snay Duoc Management'}
        </p>
        <span className="inline-block w-8 h-[3px] rounded-full bg-[#F5B724] mt-1" />
      </div>

      {/* Subtle Emerald Wave + Delicate Lotus Accent (Bottom-Right) */}
      <svg
        viewBox="0 0 120 56"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="absolute bottom-0 right-0 w-28 sm:w-36 h-auto z-20 pointer-events-none select-none"
      >
        <path
          d="M120 56H0C22 46 44 30 74 26C95 23 110 14 120 0V56Z"
          fill="url(#slider-wave-grad)"
          fillOpacity="0.8"
        />
        {/* Delicate lotus silhouette */}
        <g transform="translate(74, 16) scale(0.9)">
          <path d="M18 28C10 26 4 21 3 16C9 15 14 18 18 24C22 18 27 15 33 16C32 21 26 26 18 28Z" fill="#A7F3D0" fillOpacity="0.9" />
          <path d="M18 26C12 22 9 14 11 8C15 11 17 16 18 22C19 16 21 11 25 8C27 14 24 22 18 26Z" fill="#F9A8D4" />
          <path d="M18 25C15 19 15 11 18 5C21 11 21 19 18 25Z" fill="#FCE7F3" />
          <circle cx="18" cy="24" r="2.2" fill="#FBBF24" />
        </g>
        <defs>
          <linearGradient id="slider-wave-grad" x1="15" y1="56" x2="115" y2="8" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2A9687" />
            <stop offset="1" stopColor="#7AD7C9" />
          </linearGradient>
        </defs>
      </svg>

      {/* Minimal Centered Pagination Dots */}
      {total > 1 && (
        <div className="absolute bottom-2.5 left-0 right-0 flex items-center justify-center gap-1.5 z-20 pointer-events-none">
          {visibleDotIndices.map((idx, pos) => {
            const isActive = currentIndex === idx;
            const isEdge =
              total > 9 &&
              ((pos === 0 && idx > 0) ||
                (pos === visibleDotIndices.length - 1 && idx < total - 1));
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                aria-label={`Go to slide ${idx + 1}`}
                className={`rounded-full transition-all duration-500 ease-out cursor-pointer pointer-events-auto ${
                  isActive
                    ? 'w-5 h-1.5 bg-[#F5B724] shadow-xs'
                    : isEdge
                      ? 'w-[3px] h-[3px] bg-white/45'
                      : 'w-1.5 h-1.5 bg-white/75 hover:bg-white'
                }`}
              />
            );
          })}
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
