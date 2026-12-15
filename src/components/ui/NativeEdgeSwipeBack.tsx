import { useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { haptic } from '../../lib/haptics';

interface NativeEdgeSwipeBackProps {
  enabled: boolean;
  onBack: () => void;
}

const EDGE_ZONE_PX = 28;
const SWIPE_THRESHOLD_PX = 76;
const MAX_VISUAL_OFFSET_PX = 52;

/**
 * iOS / React Navigation native left-edge swipe-back gesture.
 * Uses strictly passive touch listeners so vertical scrolling is never impeded.
 */
export function NativeEdgeSwipeBack({ enabled, onBack }: NativeEdgeSwipeBackProps) {
  const [dragOffset, setDragOffset] = useState(0);

  const trackingRef = useRef(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const rawDxRef = useRef(0);
  const thresholdHitRef = useRef(false);
  const onBackRef = useRef(onBack);

  onBackRef.current = onBack;

  useEffect(() => {
    if (!enabled) {
      setDragOffset(0);
      trackingRef.current = false;
      return;
    }

    const handleTouchStart = (e: TouchEvent) => {
      if (window.innerWidth >= 768) return;
      if (e.touches.length !== 1) return;

      const touch = e.touches[0];
      if (touch.clientX > EDGE_ZONE_PX) return;

      trackingRef.current = true;
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      rawDxRef.current = 0;
      thresholdHitRef.current = false;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!trackingRef.current || e.touches.length !== 1) return;

      const touch = e.touches[0];
      const dx = touch.clientX - startXRef.current;
      const dy = touch.clientY - startYRef.current;

      // Cancel if user is clearly scrolling vertically
      if (rawDxRef.current < 16 && Math.abs(dy) > Math.abs(dx) * 1.15) {
        trackingRef.current = false;
        rawDxRef.current = 0;
        setDragOffset(0);
        return;
      }

      if (dx <= 8) {
        rawDxRef.current = 0;
        setDragOffset(0);
        return;
      }

      rawDxRef.current = dx;
      const damped = Math.min(MAX_VISUAL_OFFSET_PX, Math.pow(dx, 0.85) * 1.15);
      setDragOffset(damped);

      if (dx >= SWIPE_THRESHOLD_PX && !thresholdHitRef.current) {
        thresholdHitRef.current = true;
        haptic.light();
      } else if (dx < SWIPE_THRESHOLD_PX && thresholdHitRef.current) {
        thresholdHitRef.current = false;
      }
    };

    const handleTouchEnd = () => {
      if (!trackingRef.current) return;
      const shouldGoBack = rawDxRef.current >= SWIPE_THRESHOLD_PX;

      trackingRef.current = false;
      rawDxRef.current = 0;
      thresholdHitRef.current = false;
      setDragOffset(0);

      if (shouldGoBack) {
        onBackRef.current();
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
  }, [enabled]);

  const progress = Math.min(1, dragOffset / MAX_VISUAL_OFFSET_PX);
  const isVisible = dragOffset > 2;
  const isArmed = rawDxRef.current >= SWIPE_THRESHOLD_PX;

  return (
    <div
      aria-hidden={!isVisible}
      className="md:hidden fixed left-0 top-1/2 -translate-y-1/2 z-[65] pointer-events-none"
    >
      <div
        style={{
          transform: `translate3d(${isVisible ? Math.round(dragOffset - 22) : -48}px, 0, 0) scale(${isArmed ? 1.08 : 0.92 + progress * 0.1})`,
          opacity: isVisible ? Math.min(1, progress * 1.4) : 0,
          transition: trackingRef.current
            ? 'none'
            : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
        }}
        className={`w-10 h-10 rounded-full flex items-center justify-center shadow-[0_6px_20px_rgba(6,95,70,0.28)] gpu-layer border ${
          isArmed
            ? 'bg-[#065F46] text-white border-white/25'
            : 'bg-white/95 dark:bg-[#132621]/95 text-[#065F46] dark:text-[#34D399] border-emerald-950/10 dark:border-emerald-400/20'
        }`}
      >
        <ChevronLeft className="w-5 h-5 stroke-[2.5] -ml-0.5" />
      </div>
    </div>
  );
}
