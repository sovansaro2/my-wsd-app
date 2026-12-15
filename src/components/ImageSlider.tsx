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
  const [retryMap, setRetryMap] = useState<Record<number, number>>({});
  const [failedSet, setFailedSet] = useState<Set<number>>(() => new Set());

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
    if (total <= 7) {
      return SLIDE_IMAGES.map((_, idx) => idx);
    }
    const maxDots = 5;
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
      <div className="relative w-full h-full min-h-[192px] sm:min-h-[240px] lg:min-h-[280px] overflow-hidden rounded-[20px] wsd-surface-editorial flex flex-col items-center justify-center text-center px-6 select-none">
        <img
          src="/logo.png"
          alt="វត្តស្នាយដួច"
          className="w-12 h-12 object-contain opacity-95 mb-2"
        />
        <p className="font-title text-[16px] text-[var(--wsd-text)]">
          វត្តវារីបាការាម ហៅវត្តស្នាយដួច
        </p>
      </div>
    );
  }

  return (
    <div
      data-no-ptr="true"
      className="relative w-full h-full overflow-hidden rounded-[20px] border border-[var(--wsd-border)] shadow-[0_8px_24px_-14px_rgba(22,28,26,0.16)] dark:shadow-[0_12px_28px_-12px_rgba(0,0,0,0.48)] bg-[var(--wsd-surface-secondary)] select-none aspect-[16/9.4] sm:aspect-[16/9] lg:aspect-auto lg:min-h-[280px]"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {SLIDE_IMAGES.map((image, idx) => {
        if (!activeIndices.has(idx) || failedSet.has(idx)) return null;
        const isActive = currentIndex === idx;
        const retryCount = retryMap[idx] || 0;
        const resolvedSrc =
          retryCount > 0
            ? `${image.src}${image.src.includes('?') ? '&' : '?'}r=${retryCount}`
            : image.src;

        return (
          <div
            key={`${image.id}-${retryCount}`}
            className={`absolute inset-0 w-full h-full transition-opacity duration-700 ease-out ${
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
              className="w-full h-full object-cover object-center text-transparent"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/48 via-black/8 to-transparent pointer-events-none" />
          </div>
        );
      })}

      {/* Integrated Translucent Glass Caption & Pagination Bar */}
      <div className="absolute inset-x-2.5 bottom-2.5 sm:inset-x-3 sm:bottom-3 z-20 flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-[13px] bg-black/24 backdrop-blur-xl backdrop-saturate-[175%] border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]">
        <p className="min-w-0 text-[13px] sm:text-[14px] font-title text-white leading-[1.5] truncate">
          {isKm ? 'វត្តវារីបាការាម ហៅវត្តស្នាយដួច' : 'Wat Veary Bakaram'}
        </p>

        {total > 1 && (
          <div className="shrink-0 flex items-center gap-1.5">
            {visibleDotIndices.map((idx, pos) => {
              const isActive = currentIndex === idx;
              const isEdge =
                total > 7 &&
                ((pos === 0 && idx > 0) ||
                  (pos === visibleDotIndices.length - 1 && idx < total - 1));
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  aria-label={`Slide ${idx + 1}`}
                  className={`rounded-full transition-all duration-200 cursor-pointer ${
                    isActive
                      ? 'w-3.5 h-1.5 bg-white'
                      : isEdge
                        ? 'w-1 h-1 bg-white/40'
                        : 'w-1.5 h-1.5 bg-white/55 hover:bg-white/90'
                  }`}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
