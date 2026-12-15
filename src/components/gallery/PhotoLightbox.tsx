import React, { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Download,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import type { GalleryPhoto } from './galleryPreviewData';
import { haptic } from '../../lib/haptics';
import { useOverlayLock } from '../ui/ModalOverlay';
import {
  LIGHTBOX_MIN_SCALE,
  LIGHTBOX_MAX_SCALE,
  LIGHTBOX_DOUBLE_TAP_SCALE,
  LIGHTBOX_SLIDE_GAP_PX,
  LIGHTBOX_SNAP_DURATION_MS,
  getPointDistance,
  getPointMidpoint,
  clampLightboxPan,
  computeSwipeDragX,
  resolveSwipeOutcome,
  computePinchTransform,
  type GesturePoint,
} from './photoGestureMath';

interface PhotoLightboxProps {
  photos: GalleryPhoto[];
  initialIndex: number;
  albumTitle: string;
  language: 'km' | 'en';
  onClose: () => void;
  onVisibilityChange?: (open: boolean) => void;
}

type GestureMode = 'idle' | 'pending' | 'swipe' | 'pan' | 'pinch';

export const PhotoLightbox: React.FC<PhotoLightboxProps> = ({
  photos,
  initialIndex,
  albumTitle,
  language,
  onClose,
  onVisibilityChange,
}) => {
  const isKm = language === 'km';
  const total = photos.length;

  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(0, Math.min(total - 1, initialIndex))
  );
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState<GesturePoint>({ x: 0, y: 0 });
  const [dragX, setDragX] = useState(0);
  const [isTrackAnimating, setIsTrackAnimating] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const currentImgRef = useRef<HTMLImageElement | null>(null);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  // Latest state mirrored in refs for race-free rapid pointer & transition handling
  const currentIndexRef = useRef(currentIndex);
  const scaleRef = useRef(scale);
  const panRef = useRef(pan);
  const reducedMotionRef = useRef(prefersReducedMotion);
  currentIndexRef.current = currentIndex;
  scaleRef.current = scale;
  panRef.current = pan;
  reducedMotionRef.current = prefersReducedMotion;

  const snapTimerRef = useRef<number | null>(null);
  const pendingIndexRef = useRef<number | null>(null);

  const pointersRef = useRef<Map<number, GesturePoint>>(new Map());
  const gestureRef = useRef<{
    mode: GestureMode;
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    startPanX: number;
    startPanY: number;
    pinchStartDist: number;
    pinchStartScale: number;
    pinchStartPanX: number;
    pinchStartPanY: number;
    pinchStartMidX: number;
    pinchStartMidY: number;
    hadPinch: boolean;
    moved: boolean;
  }>({
    mode: 'idle',
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    startPanX: 0,
    startPanY: 0,
    pinchStartDist: 1,
    pinchStartScale: 1,
    pinchStartPanX: 0,
    pinchStartPanY: 0,
    pinchStartMidX: 0,
    pinchStartMidY: 0,
    hadPinch: false,
    moved: false,
  });

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);

  // Track reduced-motion media preference
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const getStageMetrics = useCallback(() => {
    const stage = stageRef.current;
    const img = currentImgRef.current;
    const stageWidth = stage?.clientWidth || window.innerWidth || 390;
    const stageHeight = stage?.clientHeight || window.innerHeight || 720;
    const imgWidth = img?.offsetWidth || stageWidth * 0.9;
    const imgHeight = img?.offsetHeight || stageHeight * 0.7;
    return { stageWidth, stageHeight, imgWidth, imgHeight };
  }, []);

  const clampPanToStage = useCallback(
    (x: number, y: number, targetScale: number): GesturePoint => {
      const { stageWidth, stageHeight, imgWidth, imgHeight } = getStageMetrics();
      return clampLightboxPan(x, y, targetScale, stageWidth, stageHeight, imgWidth, imgHeight);
    },
    [getStageMetrics]
  );

  // Prevent Safari proprietary gesture events from hijacking pinch-to-zoom, and re-clamp pan on resize
  useEffect(() => {
    const stage = stageRef.current;
    const preventSafariGesture = (e: Event) => {
      e.preventDefault();
    };
    const onResize = () => {
      if (scaleRef.current > 1.02) {
        setPan((prev) => clampPanToStage(prev.x, prev.y, scaleRef.current));
      }
    };

    stage?.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    stage?.addEventListener('gesturechange', preventSafariGesture, { passive: false });
    window.addEventListener('resize', onResize);

    return () => {
      stage?.removeEventListener('gesturestart', preventSafariGesture);
      stage?.removeEventListener('gesturechange', preventSafariGesture);
      window.removeEventListener('resize', onResize);
    };
  }, [clampPanToStage]);

  const resetZoom = useCallback(() => {
    scaleRef.current = 1;
    panRef.current = { x: 0, y: 0 };
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const flushPendingTransition = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (pendingIndexRef.current !== null) {
      const target = pendingIndexRef.current;
      pendingIndexRef.current = null;
      currentIndexRef.current = target;
      setIsTrackAnimating(false);
      setDragX(0);
      setCurrentIndex(target);
      resetZoom();
    }
  }, [resetZoom]);

  const snapBackToCurrent = useCallback(() => {
    if (reducedMotionRef.current) {
      setIsTrackAnimating(false);
      setDragX(0);
      return;
    }
    setIsTrackAnimating(true);
    setDragX(0);
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
    }
    snapTimerRef.current = window.setTimeout(() => {
      setIsTrackAnimating(false);
      snapTimerRef.current = null;
    }, LIGHTBOX_SNAP_DURATION_MS);
  }, []);

  const animateSlideBy = useCallback(
    (delta: -1 | 1) => {
      flushPendingTransition();
      const curr = currentIndexRef.current;
      const target = curr + delta;
      if (target < 0 || target >= total) {
        snapBackToCurrent();
        return;
      }

      haptic.selection();
      resetZoom();

      if (reducedMotionRef.current) {
        currentIndexRef.current = target;
        setIsTrackAnimating(false);
        setDragX(0);
        setCurrentIndex(target);
        return;
      }

      const stageW = stageRef.current?.clientWidth || window.innerWidth || 390;
      const slideDistance = stageW + LIGHTBOX_SLIDE_GAP_PX;
      pendingIndexRef.current = target;
      setIsTrackAnimating(true);
      setDragX(delta > 0 ? -slideDistance : slideDistance);

      snapTimerRef.current = window.setTimeout(() => {
        pendingIndexRef.current = null;
        snapTimerRef.current = null;
        currentIndexRef.current = target;
        setIsTrackAnimating(false);
        setDragX(0);
        setCurrentIndex(target);
      }, LIGHTBOX_SNAP_DURATION_MS);
    },
    [flushPendingTransition, resetZoom, snapBackToCurrent, total]
  );

  const goPrev = useCallback(() => {
    if (currentIndexRef.current <= 0) return;
    animateSlideBy(-1);
  }, [animateSlideBy]);

  const goNext = useCallback(() => {
    if (currentIndexRef.current >= total - 1) return;
    animateSlideBy(1);
  }, [animateSlideBy, total]);

  const jumpToIndex = useCallback(
    (idx: number) => {
      if (idx < 0 || idx >= total || idx === currentIndexRef.current) return;
      flushPendingTransition();
      haptic.selection();
      resetZoom();
      currentIndexRef.current = idx;
      setIsTrackAnimating(false);
      setDragX(0);
      setCurrentIndex(idx);
    },
    [flushPendingTransition, resetZoom, total]
  );

  // Preload adjacent images for smooth instant swiping
  useEffect(() => {
    if (total <= 1) return;
    const candidates = [currentIndex - 1, currentIndex + 1, currentIndex + 2];
    candidates.forEach((idx) => {
      if (idx < 0 || idx >= total) return;
      const photo = photos[idx];
      if (!photo?.src) return;
      const img = new window.Image();
      img.decoding = 'async';
      img.src = photo.src;
    });
  }, [currentIndex, photos, total]);

  // Automatically scroll active thumbnail into view
  useEffect(() => {
    activeThumbRef.current?.scrollIntoView({
      behavior: reducedMotionRef.current ? 'auto' : 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [currentIndex]);

  // Centralized scroll lock, background inert blocking, & Escape close
  useOverlayLock({
    active: true,
    lockScroll: true,
    inertBackground: true,
    onEscape: onClose,
  });

  // Notify App Shell & support keyboard Left / Right / Zoom shortcuts
  useEffect(() => {
    onVisibilityChange?.(true);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setScale((s) => {
          const next = Math.min(LIGHTBOX_MAX_SCALE, +(s + 0.5).toFixed(2));
          scaleRef.current = next;
          return next;
        });
      } else if (e.key === '-') {
        e.preventDefault();
        setScale((s) => {
          const next = Math.max(LIGHTBOX_MIN_SCALE, +(s - 0.5).toFixed(2));
          if (next <= 1.02) {
            scaleRef.current = 1;
            panRef.current = { x: 0, y: 0 };
            setPan({ x: 0, y: 0 });
            return 1;
          }
          scaleRef.current = next;
          setPan((p) => {
            const clamped = clampPanToStage(p.x, p.y, next);
            panRef.current = clamped;
            return clamped;
          });
          return next;
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
      }
      window.removeEventListener('keydown', onKeyDown);
      onVisibilityChange?.(false);
    };
  }, [clampPanToStage, goPrev, goNext, onVisibilityChange]);

  // Double-tap toggles 1x <-> 2.25x zoom toward tapped coordinates
  const toggleDoubleTapZoom = useCallback(
    (clientX: number, clientY: number) => {
      haptic.selection();
      if (scaleRef.current > 1.08) {
        resetZoom();
        return;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) {
        scaleRef.current = LIGHTBOX_DOUBLE_TAP_SCALE;
        panRef.current = { x: 0, y: 0 };
        setScale(LIGHTBOX_DOUBLE_TAP_SCALE);
        setPan({ x: 0, y: 0 });
        return;
      }
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const rawPanX = (centerX - clientX) * (LIGHTBOX_DOUBLE_TAP_SCALE - 1);
      const rawPanY = (centerY - clientY) * (LIGHTBOX_DOUBLE_TAP_SCALE - 1);
      const clamped = clampPanToStage(rawPanX, rawPanY, LIGHTBOX_DOUBLE_TAP_SCALE);
      scaleRef.current = LIGHTBOX_DOUBLE_TAP_SCALE;
      panRef.current = clamped;
      setScale(LIGHTBOX_DOUBLE_TAP_SCALE);
      setPan(clamped);
    },
    [clampPanToStage, resetZoom]
  );

  // Unified Touch + Desktop Pointer Gesture Handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    flushPendingTransition();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback for synthetic events
    }

    const pt: GesturePoint = { x: e.clientX, y: e.clientY };
    pointersRef.current.set(e.pointerId, pt);

    const g = gestureRef.current;

    if (pointersRef.current.size === 2) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.max(10, getPointDistance(p1, p2));
      const mid = getPointMidpoint(p1, p2);
      g.mode = 'pinch';
      g.hadPinch = true;
      g.moved = true;
      g.pinchStartDist = dist;
      g.pinchStartScale = scaleRef.current;
      g.pinchStartPanX = panRef.current.x;
      g.pinchStartPanY = panRef.current.y;
      g.pinchStartMidX = mid.x;
      g.pinchStartMidY = mid.y;
      setIsTrackAnimating(false);
      setDragX(0);
      setIsDragging(true);
      return;
    }

    if (pointersRef.current.size === 1) {
      const now = performance.now();
      g.mode = 'pending';
      g.startX = pt.x;
      g.startY = pt.y;
      g.startTime = now;
      g.lastX = pt.x;
      g.lastTime = now;
      g.velocityX = 0;
      g.startPanX = panRef.current.x;
      g.startPanY = panRef.current.y;
      g.hadPinch = false;
      g.moved = false;
      setIsTrackAnimating(false);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    const pt: GesturePoint = { x: e.clientX, y: e.clientY };
    pointersRef.current.set(e.pointerId, pt);

    const g = gestureRef.current;

    // 1. Two-pointer pinch-to-zoom
    if (pointersRef.current.size >= 2 && g.mode === 'pinch') {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = getPointDistance(p1, p2);
      const mid = getPointMidpoint(p1, p2);
      const rect = stageRef.current?.getBoundingClientRect();
      const { stageWidth, stageHeight, imgWidth, imgHeight } = getStageMetrics();

      const next = computePinchTransform({
        startDist: g.pinchStartDist,
        currentDist: dist,
        startScale: g.pinchStartScale,
        startPan: { x: g.pinchStartPanX, y: g.pinchStartPanY },
        startMid: { x: g.pinchStartMidX, y: g.pinchStartMidY },
        currentMid: mid,
        stageCenter: {
          x: rect ? rect.left + rect.width / 2 : stageWidth / 2,
          y: rect ? rect.top + rect.height / 2 : stageHeight / 2,
        },
        stageWidth,
        stageHeight,
        imgWidth,
        imgHeight,
      });

      scaleRef.current = next.scale;
      panRef.current = next.pan;
      setScale(next.scale);
      setPan(next.pan);
      return;
    }

    if (pointersRef.current.size !== 1) return;

    const dx = pt.x - g.startX;
    const dy = pt.y - g.startY;
    const distMoved = Math.hypot(dx, dy);

    // 2. Zoomed panning (never triggers photo swipe while zoomed)
    if (scaleRef.current > 1.02) {
      if (g.mode === 'pending' && distMoved > 5) {
        g.mode = 'pan';
        g.moved = true;
        setIsDragging(true);
      }
      if (g.mode === 'pan') {
        const clamped = clampPanToStage(g.startPanX + dx, g.startPanY + dy, scaleRef.current);
        panRef.current = clamped;
        setPan(clamped);
      }
      return;
    }

    // 3. Unzoomed horizontal photo swipe (interactive 1:1 tracking)
    if (g.mode === 'pending' && distMoved > 6) {
      g.moved = true;
      if (Math.abs(dx) >= Math.abs(dy) * 0.75) {
        g.mode = 'swipe';
        setIsDragging(true);
      }
    }

    if (g.mode === 'swipe') {
      const now = performance.now();
      const dt = Math.max(1, now - g.lastTime);
      const instantVx = (pt.x - g.lastX) / dt;
      g.velocityX = g.velocityX * 0.35 + instantVx * 0.65;
      g.lastX = pt.x;
      g.lastTime = now;

      setDragX(computeSwipeDragX(dx, currentIndexRef.current, total));
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Safe fallback
    }

    const g = gestureRef.current;

    // One finger lifted during a 2-finger pinch while second remains down
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      g.startX = remaining.x;
      g.startY = remaining.y;
      g.startPanX = panRef.current.x;
      g.startPanY = panRef.current.y;
      g.mode = scaleRef.current > 1.05 ? 'pan' : 'idle';
      return;
    }

    if (pointersRef.current.size > 0) return;

    setIsDragging(false);

    // Complete pinch without accidental tap or swipe
    if (g.mode === 'pinch' || g.hadPinch) {
      if (scaleRef.current < 1.08) {
        resetZoom();
      } else {
        const clamped = clampPanToStage(panRef.current.x, panRef.current.y, scaleRef.current);
        panRef.current = clamped;
        setPan(clamped);
      }
      g.mode = 'idle';
      g.hadPinch = false;
      return;
    }

    // Complete horizontal swipe
    if (g.mode === 'swipe') {
      const dx = e.clientX - g.startX;
      const stageWidth = stageRef.current?.clientWidth || window.innerWidth || 390;
      const outcome = resolveSwipeOutcome({
        dx,
        velocityX: g.velocityX,
        stageWidth,
        currentIndex: currentIndexRef.current,
        total,
        scale: scaleRef.current,
        cancelled,
      });

      g.mode = 'idle';

      if (outcome !== 0) {
        animateSlideBy(outcome);
      } else {
        snapBackToCurrent();
      }
      return;
    }

    // Complete zoomed pan
    if (g.mode === 'pan') {
      if (scaleRef.current <= 1.04) {
        resetZoom();
      } else {
        const clamped = clampPanToStage(panRef.current.x, panRef.current.y, scaleRef.current);
        panRef.current = clamped;
        setPan(clamped);
      }
      g.mode = 'idle';
      return;
    }

    // Clean single-tap vs double-tap
    const elapsed = performance.now() - g.startTime;
    const totalMoved = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
    g.mode = 'idle';

    if (!cancelled && !g.moved && totalMoved < 8 && elapsed < 320) {
      const now = performance.now();
      const prevTap = lastTapRef.current;

      if (
        prevTap &&
        now - prevTap.time < 260 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 44
      ) {
        lastTapRef.current = null;
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        toggleDoubleTapZoom(e.clientX, e.clientY);
        return;
      }

      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = window.setTimeout(() => {
        setShowControls((prev) => !prev);
        singleTapTimerRef.current = null;
      }, 240);
    }
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const activePhoto = photos[currentIndex];
    if (!activePhoto || isDownloading) return;
    setIsDownloading(true);
    try {
      const response = await fetch(activePhoto.src);
      const blob = await response.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      const ext = blob.type.includes('png')
        ? 'png'
        : blob.type.includes('jpeg')
          ? 'jpg'
          : 'webp';
      link.download = `wat-snay-duoc-${currentIndex + 1}.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      haptic.success();
    } catch {
      const link = document.createElement('a');
      link.href = activePhoto.src;
      link.download = `wat-snay-duoc-${currentIndex + 1}.webp`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setIsDownloading(false);
    }
  };

  const currentPhoto = photos[currentIndex];
  const prevPhoto = currentIndex > 0 ? photos[currentIndex - 1] : null;
  const nextPhoto = currentIndex < total - 1 ? photos[currentIndex + 1] : null;

  if (!currentPhoto || typeof document === 'undefined') return null;

  const currentCaption = isKm ? currentPhoto.captionKm : currentPhoto.captionEn;
  const controlsDuration = prefersReducedMotion ? 0 : 0.18;

  return createPortal(
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={albumTitle}
      initial={{ opacity: prefersReducedMotion ? 1 : 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: prefersReducedMotion ? 1 : 0 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
      className="fixed inset-0 z-[9999] bg-black flex flex-col select-none touch-none overflow-hidden"
      data-no-ptr="true"
      data-wsd-overlay="true"
    >
      {/* Safe-Area Top Translucent Overlay Bar (Container pointer-events-none so swipes work near edges) */}
      <motion.div
        initial={false}
        animate={{
          opacity: showControls ? 1 : 0,
          y: showControls || prefersReducedMotion ? 0 : -14,
        }}
        transition={{ duration: controlsDuration, ease: [0.22, 1, 0.36, 1] }}
        className="pointer-events-none absolute top-0 left-0 right-0 z-30 bg-gradient-to-b from-black/82 via-black/42 to-transparent pt-[max(0.75rem,env(safe-area-inset-top))] pl-[max(0.875rem,env(safe-area-inset-left))] pr-[max(0.875rem,env(safe-area-inset-right))] pb-5 flex items-center justify-between gap-2"
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          aria-label={isKm ? 'បិទ' : 'Close'}
          className={`w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white flex items-center justify-center cursor-pointer wsd-pressable shrink-0 ${
            showControls ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <X className="w-5 h-5 stroke-[2]" />
        </button>

        <div className="min-w-0 flex-1 text-center px-2">
          <div
            data-testid="lightbox-counter"
            className="text-[14px] font-rajdhani font-semibold tabular-nums text-white leading-tight"
          >
            {currentIndex + 1} / {total}
          </div>
          <p className="text-[12px] text-white/80 truncate leading-[1.6] py-0.5">
            {albumTitle}
          </p>
        </div>

        <div
          className={`flex items-center gap-1.5 shrink-0 ${
            showControls ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {scale > 1.05 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                resetZoom();
              }}
              aria-label={isKm ? 'ទំហំដើម' : 'Reset zoom'}
              className="w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white flex items-center justify-center cursor-pointer wsd-pressable"
            >
              <RotateCcw className="w-[18px] h-[18px] stroke-[1.85]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                scaleRef.current = 2;
                panRef.current = { x: 0, y: 0 };
                setScale(2);
                setPan({ x: 0, y: 0 });
              }}
              aria-label={isKm ? 'ពង្រីក' : 'Zoom in'}
              className="hidden sm:flex w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white items-center justify-center cursor-pointer wsd-pressable"
            >
              <ZoomIn className="w-[18px] h-[18px] stroke-[1.85]" />
            </button>
          )}

          {scale > 1.05 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const next = Math.max(LIGHTBOX_MIN_SCALE, +(scale - 0.6).toFixed(2));
                if (next <= 1.02) {
                  resetZoom();
                } else {
                  scaleRef.current = next;
                  const clamped = clampPanToStage(panRef.current.x, panRef.current.y, next);
                  panRef.current = clamped;
                  setScale(next);
                  setPan(clamped);
                }
              }}
              aria-label={isKm ? 'បង្រួម' : 'Zoom out'}
              className="hidden sm:flex w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white items-center justify-center cursor-pointer wsd-pressable"
            >
              <ZoomOut className="w-[18px] h-[18px] stroke-[1.85]" />
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            disabled={isDownloading}
            aria-label={isKm ? 'ទាញយករូបភាព' : 'Download photo'}
            className="w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white flex items-center justify-center cursor-pointer wsd-pressable disabled:opacity-50"
          >
            <Download className="w-[18px] h-[18px] stroke-[1.9]" />
          </button>
        </div>
      </motion.div>

      {/* Pure Black Interactive Carousel Stage (Touch + Desktop Pointer Drag, Pinch, Pan, Double-Tap) */}
      <div
        ref={stageRef}
        data-testid="lightbox-stage"
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        className={`relative flex-1 w-full h-full overflow-hidden touch-none select-none ${
          isDragging
            ? 'cursor-grabbing'
            : scale > 1.02 || total > 1
              ? 'cursor-grab'
              : 'cursor-default'
        }`}
      >
        {/* Desktop Side Arrows (Bounded to first / last photo) */}
        {total > 1 && scale <= 1.02 && showControls && (
          <>
            {currentIndex > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goPrev();
                }}
                aria-label={isKm ? 'រូបភាពមុន' : 'Previous photo'}
                className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white items-center justify-center cursor-pointer wsd-pressable"
              >
                <ChevronLeft className="w-5 h-5 stroke-[2]" />
              </button>
            )}
            {currentIndex < total - 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  goNext();
                }}
                aria-label={isKm ? 'រូបភាពបន្ទាប់' : 'Next photo'}
                className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-white/14 hover:bg-white/24 border border-white/18 backdrop-blur-xl text-white items-center justify-center cursor-pointer wsd-pressable"
              >
                <ChevronRight className="w-5 h-5 stroke-[2]" />
              </button>
            )}
          </>
        )}

        {/* 3-Slide Interactive Track: [Previous, Current, Next] */}
        <div
          className="relative w-full h-full will-change-transform"
          style={{
            transform: `translate3d(${dragX}px, 0, 0)`,
            transition:
              isTrackAnimating && !prefersReducedMotion
                ? `transform ${LIGHTBOX_SNAP_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
                : 'none',
          }}
        >
          {prevPhoto && (
            <div
              key={`prev-${prevPhoto.id}`}
              aria-hidden="true"
              className="absolute inset-0 w-full h-full flex items-center justify-center pointer-events-none"
              style={{
                transform: `translate3d(calc(-100% - ${LIGHTBOX_SLIDE_GAP_PX}px), 0, 0)`,
              }}
            >
              <img
                src={prevPhoto.src}
                alt=""
                draggable={false}
                className="max-h-full max-w-full w-auto h-auto object-contain"
              />
            </div>
          )}

          <div
            key={`curr-${currentPhoto.id}`}
            className="absolute inset-0 w-full h-full flex items-center justify-center"
          >
            <img
              ref={currentImgRef}
              src={currentPhoto.src}
              alt={currentCaption}
              draggable={false}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
                transition:
                  isDragging || prefersReducedMotion
                    ? 'none'
                    : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
              className="max-h-full max-w-full w-auto h-auto object-contain will-change-transform pointer-events-none"
            />
          </div>

          {nextPhoto && (
            <div
              key={`next-${nextPhoto.id}`}
              aria-hidden="true"
              className="absolute inset-0 w-full h-full flex items-center justify-center pointer-events-none"
              style={{
                transform: `translate3d(calc(100% + ${LIGHTBOX_SLIDE_GAP_PX}px), 0, 0)`,
              }}
            >
              <img
                src={nextPhoto.src}
                alt=""
                draggable={false}
                className="max-h-full max-w-full w-auto h-auto object-contain"
              />
            </div>
          )}
        </div>
      </div>

      {/* Safe-Area Bottom Caption & Synchronized Thumbnail Strip (Outer bar pointer-events-none) */}
      <motion.div
        initial={false}
        animate={{
          opacity: showControls ? 1 : 0,
          y: showControls || prefersReducedMotion ? 0 : 18,
        }}
        transition={{ duration: controlsDuration, ease: [0.22, 1, 0.36, 1] }}
        className="pointer-events-none absolute bottom-0 left-0 right-0 z-30 bg-gradient-to-t from-black/88 via-black/52 to-transparent pt-6 px-4 pb-[max(0.875rem,calc(env(safe-area-inset-bottom)+0.5rem))] flex flex-col items-center gap-2"
      >
        {currentCaption && (
          <p
            data-testid="lightbox-caption"
            className="px-3 py-1 rounded-[10px] bg-black/62 backdrop-blur-md border border-white/12 text-[12.5px] text-white/95 text-center max-w-xl leading-[1.6] line-clamp-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
          >
            {currentCaption}
          </p>
        )}

        {total > 1 && (
          <div
            className={`flex items-center gap-1.5 overflow-x-auto max-w-full py-1 px-1 ${
              showControls ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {photos.map((photo, idx) => {
              const isSelected = idx === currentIndex;
              return (
                <button
                  key={photo.id}
                  ref={isSelected ? activeThumbRef : null}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    jumpToIndex(idx);
                  }}
                  aria-label={`${isKm ? 'រូបភាពទី' : 'Photo'} ${idx + 1}`}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`relative shrink-0 w-11 h-11 rounded-[9px] overflow-hidden transition-all cursor-pointer ${
                    isSelected
                      ? 'ring-2 ring-white opacity-100 scale-105'
                      : 'opacity-45 hover:opacity-80'
                  }`}
                >
                  <img
                    src={photo.src}
                    alt=""
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                </button>
              );
            })}
          </div>
        )}
      </motion.div>
    </motion.div>,
    document.body
  );
};
