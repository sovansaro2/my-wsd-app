import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { haptic } from '../../lib/haptics';

interface NativePullToRefreshProps {
  onRefresh: () => Promise<void> | void;
  disabled?: boolean;
}

const PULL_THRESHOLD = 54;
const MAX_PULL_DISTANCE = 74;

/**
 * Native React Native RefreshControl equivalent for mobile web.
 * Uses strictly passive touch listeners so OS momentum scrolling stays 100% GPU-composited.
 */
export function NativePullToRefresh({ onRefresh, disabled = false }: NativePullToRefreshProps) {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const thresholdCrossedRef = useRef(false);
  const pullDistanceRef = useRef(0);
  const isRefreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);

  onRefreshRef.current = onRefresh;
  isRefreshingRef.current = isRefreshing;

  useEffect(() => {
    if (disabled) return;

    const isMobileViewport = () => window.innerWidth < 768;

    const handleTouchStart = (e: TouchEvent) => {
      if (!isMobileViewport() || isRefreshingRef.current) return;
      if (e.touches.length !== 1) return;
      if (window.scrollY > 1) return;

      // Ignore touches inside horizontal carousels, inputs, or scrollable inner containers
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [data-no-ptr="true"]')) return;

      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      pullingRef.current = false;
      thresholdCrossedRef.current = false;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (startYRef.current === null || startXRef.current === null || isRefreshingRef.current) return;
      if (e.touches.length !== 1) return;

      const currentY = e.touches[0].clientY;
      const currentX = e.touches[0].clientX;
      const dy = currentY - startYRef.current;
      const dx = currentX - startXRef.current;

      if (!pullingRef.current) {
        if (window.scrollY > 1 || dy <= 10) return;
        // Require a clear vertical downward gesture
        if (Math.abs(dx) > dy * 0.75) {
          startYRef.current = null;
          startXRef.current = null;
          return;
        }
        pullingRef.current = true;
      }

      if (dy <= 0) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
        return;
      }

      // Smooth rubber-band damping curve
      const damped = Math.min(MAX_PULL_DISTANCE, Math.pow(dy, 0.84) * 1.55);
      pullDistanceRef.current = damped;
      setPullDistance(damped);

      if (damped >= PULL_THRESHOLD && !thresholdCrossedRef.current) {
        thresholdCrossedRef.current = true;
        haptic.light();
      } else if (damped < PULL_THRESHOLD && thresholdCrossedRef.current) {
        thresholdCrossedRef.current = false;
      }
    };

    const handleTouchEnd = async () => {
      if (startYRef.current === null) return;
      const shouldRefresh = pullingRef.current && pullDistanceRef.current >= PULL_THRESHOLD;

      startYRef.current = null;
      startXRef.current = null;
      pullingRef.current = false;
      thresholdCrossedRef.current = false;

      if (shouldRefresh && !isRefreshingRef.current) {
        setIsRefreshing(true);
        isRefreshingRef.current = true;
        setPullDistance(PULL_THRESHOLD);
        pullDistanceRef.current = PULL_THRESHOLD;
        const startedAt = Date.now();
        try {
          await Promise.resolve(onRefreshRef.current());
        } finally {
          const elapsed = Date.now() - startedAt;
          const remaining = Math.max(0, 620 - elapsed);
          window.setTimeout(() => {
            setIsRefreshing(false);
            isRefreshingRef.current = false;
            setPullDistance(0);
            pullDistanceRef.current = 0;
            haptic.success();
          }, remaining);
        }
      } else {
        setPullDistance(0);
        pullDistanceRef.current = 0;
      }
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [disabled]);

  const isVisible = pullDistance > 4 || isRefreshing;
  const progress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const isReady = pullDistance >= PULL_THRESHOLD;

  return (
    <div
      aria-hidden={!isVisible}
      className="md:hidden fixed left-0 right-0 top-[calc(4rem+env(safe-area-inset-top))] z-40 flex justify-center pointer-events-none"
    >
      <div
        style={{
          transform: `translate3d(0, ${isVisible ? Math.round(pullDistance - 12) : -44}px, 0) scale(${isVisible ? 0.72 + progress * 0.28 : 0.6})`,
          opacity: isVisible ? Math.min(1, progress * 1.25) : 0,
          transition: pullingRef.current
            ? 'none'
            : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease',
        }}
        className="w-10 h-10 rounded-full bg-white dark:bg-[#132621] border border-emerald-950/[0.08] dark:border-emerald-400/20 shadow-[0_6px_20px_rgba(6,95,70,0.2)] flex items-center justify-center gpu-layer"
      >
        <RefreshCw
          style={{
            transform: isRefreshing ? undefined : `rotate(${Math.round(progress * 260)}deg)`,
          }}
          className={`w-[18px] h-[18px] text-[#0A7355] dark:text-[#34D399] stroke-[2.2] ${
            isRefreshing ? 'animate-spin' : ''
          } ${isReady && !isRefreshing ? 'scale-110 transition-transform' : ''}`}
        />
      </div>
    </div>
  );
}
