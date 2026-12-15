import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { SecondaryButton } from './LiquidGlass';
import { haptic } from '../../lib/haptics';

/* ========================================================================== */
/* CENTRALIZED PORTAL OVERLAY MANAGER                                         */
/* Handles:                                                                   */
/*  - Reference-counted iOS-safe body scroll lock & exact scroll restoration  */
/*  - Background interaction blocking (inert + aria-hidden on #root)          */
/*  - Top-most Escape key dismissal for nested dialogs/sheets                 */
/*  - Mobile virtual keyboard visualViewport height tracking (--wsd-vvh)      */
/*  - App-shell notification event ('wsd-overlay-change')                     */
/* ========================================================================== */

interface OverlayEntry {
  id: string;
  lockScroll: boolean;
  inertBackground: boolean;
  onEscape?: () => void;
}

const overlayStack: OverlayEntry[] = [];

let savedScrollY = 0;
let isBodyLocked = false;
let isRootInert = false;
let prevBodyStyles: {
  position: string;
  top: string;
  left: string;
  right: string;
  width: string;
  overflow: string;
} | null = null;
let viewportListenersAttached = false;
let escapeListenerAttached = false;

const syncVisualViewportHeight = () => {
  if (typeof window === 'undefined') return;
  const vv = window.visualViewport;
  const height = vv ? Math.round(vv.height) : window.innerHeight;
  document.documentElement.style.setProperty('--wsd-vvh', `${height}px`);
};

const attachViewportListeners = () => {
  if (viewportListenersAttached || typeof window === 'undefined') return;
  viewportListenersAttached = true;
  syncVisualViewportHeight();
  window.visualViewport?.addEventListener('resize', syncVisualViewportHeight);
  window.visualViewport?.addEventListener('scroll', syncVisualViewportHeight);
  window.addEventListener('resize', syncVisualViewportHeight);
};

const detachViewportListeners = () => {
  if (!viewportListenersAttached || typeof window === 'undefined') return;
  viewportListenersAttached = false;
  window.visualViewport?.removeEventListener('resize', syncVisualViewportHeight);
  window.visualViewport?.removeEventListener('scroll', syncVisualViewportHeight);
  window.removeEventListener('resize', syncVisualViewportHeight);
  document.documentElement.style.removeProperty('--wsd-vvh');
};

const handleGlobalKeyDown = (e: KeyboardEvent) => {
  if (e.key !== 'Escape' || overlayStack.length === 0) return;
  const top = overlayStack[overlayStack.length - 1];
  if (top?.onEscape) {
    e.preventDefault();
    e.stopPropagation();
    top.onEscape();
  }
};

const syncGlobalOverlayState = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const needsScrollLock = overlayStack.some((o) => o.lockScroll);
  const needsInert = overlayStack.some((o) => o.inertBackground);
  const hasAny = overlayStack.length > 0;

  // 1. Body scroll lock (iOS-safe with exact scrollY capture & restore)
  if (needsScrollLock && !isBodyLocked) {
    savedScrollY = window.scrollY;
    const body = document.body;
    prevBodyStyles = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
    };
    body.style.position = 'fixed';
    body.style.top = `-${savedScrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    isBodyLocked = true;
  } else if (!needsScrollLock && isBodyLocked) {
    const body = document.body;
    if (prevBodyStyles) {
      body.style.position = prevBodyStyles.position;
      body.style.top = prevBodyStyles.top;
      body.style.left = prevBodyStyles.left;
      body.style.right = prevBodyStyles.right;
      body.style.width = prevBodyStyles.width;
      body.style.overflow = prevBodyStyles.overflow;
      prevBodyStyles = null;
    } else {
      body.style.position = '';
      body.style.top = '';
      body.style.left = '';
      body.style.right = '';
      body.style.width = '';
      body.style.overflow = '';
    }
    isBodyLocked = false;
    window.scrollTo(0, savedScrollY);
  }

  // 2. Disable background app shell interaction while any overlay is open
  const rootEl = document.getElementById('root') as (HTMLElement & { inert?: boolean }) | null;
  if (rootEl) {
    if (needsInert && !isRootInert) {
      rootEl.setAttribute('aria-hidden', 'true');
      rootEl.inert = true;
      isRootInert = true;
    } else if (!needsInert && isRootInert) {
      rootEl.removeAttribute('aria-hidden');
      rootEl.inert = false;
      isRootInert = false;
    }
  }

  // 3. Mobile keyboard visualViewport height tracking
  if (hasAny) {
    attachViewportListeners();
  } else {
    detachViewportListeners();
  }

  // 4. Global top-most Escape key listener
  if (hasAny && !escapeListenerAttached) {
    escapeListenerAttached = true;
    window.addEventListener('keydown', handleGlobalKeyDown, true);
  } else if (!hasAny && escapeListenerAttached) {
    escapeListenerAttached = false;
    window.removeEventListener('keydown', handleGlobalKeyDown, true);
  }

  // 5. Notify App Shell (disables pull-to-refresh & edge-swipe-back while active)
  window.dispatchEvent(
    new CustomEvent('wsd-overlay-change', {
      detail: { count: overlayStack.length },
    })
  );
};

export function useOverlayLock({
  active = true,
  lockScroll = true,
  inertBackground = true,
  onEscape,
}: {
  active?: boolean;
  lockScroll?: boolean;
  inertBackground?: boolean;
  onEscape?: () => void;
}) {
  const id = useId();
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;

    const entry: OverlayEntry = {
      id,
      lockScroll,
      inertBackground,
      onEscape: () => onEscapeRef.current?.(),
    };

    overlayStack.push(entry);
    syncGlobalOverlayState();

    return () => {
      const idx = overlayStack.findIndex((o) => o.id === id);
      if (idx !== -1) {
        overlayStack.splice(idx, 1);
      }
      syncGlobalOverlayState();
    };
  }, [active, id, lockScroll, inertBackground]);
}

export function useActiveOverlayCount(): number {
  const [count, setCount] = useState<number>(() => overlayStack.length);

  useEffect(() => {
    setCount(overlayStack.length);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ count?: number }>).detail;
      setCount(typeof detail?.count === 'number' ? detail.count : overlayStack.length);
    };
    window.addEventListener('wsd-overlay-change', onChange);
    return () => window.removeEventListener('wsd-overlay-change', onChange);
  }, []);

  return count;
}

/* ========================================================================== */
/* OVERLAY PORTAL PRIMITIVE                                                   */
/* Renders children directly under document.body above the entire App Shell.  */
/* ========================================================================== */

export interface OverlayPortalProps {
  children: React.ReactNode;
  onClose?: () => void;
  closeOnEscape?: boolean;
  lockScroll?: boolean;
  inertBackground?: boolean;
  restoreFocus?: boolean;
  zIndexClass?: string;
  className?: string;
}

export const OverlayPortal: React.FC<OverlayPortalProps> = ({
  children,
  onClose,
  closeOnEscape = true,
  lockScroll = true,
  inertBackground = true,
  restoreFocus = true,
  zIndexClass = 'z-[9000]',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useOverlayLock({
    active: true,
    lockScroll,
    inertBackground,
    onEscape: closeOnEscape ? onClose : undefined,
  });

  // Capture triggering focus and restore on close
  useEffect(() => {
    if (!restoreFocus || typeof document === 'undefined') return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    const frame = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        container.focus({ preventScroll: true });
      }
    });

    return () => {
      window.cancelAnimationFrame(frame);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        try {
          prev.focus({ preventScroll: true });
        } catch {
          // Ignore unfocusable elements
        }
      }
    };
  }, [restoreFocus]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={containerRef}
      tabIndex={-1}
      data-wsd-overlay="true"
      data-no-ptr="true"
      className={`fixed inset-0 ${zIndexClass} outline-none ${className}`}
    >
      {children}
    </div>,
    document.body
  );
};

/* ========================================================================== */
/* MODAL SHEET                                                                */
/* Mobile bottom sheet / Desktop centered dialog with:                        */
/*  - Portal rendering above the entire App Shell (z-[9000])                  */
/*  - Mobile keyboard-aware viewport height (--wsd-vvh)                       */
/*  - Sticky header, independently scrollable body, sticky safe-area footer   */
/* ========================================================================== */

export interface ModalSheetProps {
  onClose: () => void;
  title?: React.ReactNode;
  ariaLabel?: string;
  maxWidthClass?: string;
  zIndexClass?: string;
  closeLabel?: string;
  headerExtra?: React.ReactNode;
  footer?: React.ReactNode;
  draggable?: boolean;
  bodyClassName?: string;
  children: React.ReactNode;
}

export const ModalSheet: React.FC<ModalSheetProps> = ({
  onClose,
  title,
  ariaLabel,
  maxWidthClass = 'sm:max-w-xl',
  zIndexClass = 'z-[9000]',
  closeLabel = 'Close',
  headerExtra,
  footer,
  draggable = false,
  bodyClassName = '',
  children,
}) => {
  return (
    <OverlayPortal
      onClose={onClose}
      zIndexClass={zIndexClass}
      className="flex items-end sm:items-center justify-center sm:p-4"
    >
      {/* Translucent Backdrop */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={onClose}
        className="fixed inset-0 wsd-glass-overlay"
      />

      {/* Sheet Container */}
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 40 }}
        transition={{ type: 'spring', damping: 30, stiffness: 360 }}
        drag={draggable ? 'y' : false}
        dragConstraints={draggable ? { top: 0 } : undefined}
        dragElastic={draggable ? { top: 0.04, bottom: 0.35 } : undefined}
        onDragEnd={
          draggable
            ? (_, info) => {
                if (info.offset.y > 85 || info.velocity.y > 480) {
                  haptic.selection();
                  onClose();
                }
              }
            : undefined
        }
        onClick={(e) => e.stopPropagation()}
        style={{
          maxHeight:
            'calc(var(--wsd-vvh, 100dvh) - max(0.75rem, env(safe-area-inset-top)) - 0.5rem)',
        }}
        className={`relative z-10 w-full ${maxWidthClass} wsd-glass-sheet rounded-t-[28px] sm:rounded-[24px] flex flex-col overflow-hidden`}
      >
        {/* Mobile grab indicator */}
        <div
          className={`sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 ${
            draggable ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          <span className="w-10 h-1 rounded-full bg-[var(--wsd-border)]" />
        </div>

        {/* Sticky Header */}
        {title !== undefined && (
          <div className="shrink-0 px-4 py-2.5 border-b border-[var(--wsd-hairline)] flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">{title}</div>
            <div className="flex items-center gap-0.5 shrink-0">
              {headerExtra}
              <button
                type="button"
                onClick={onClose}
                aria-label={closeLabel}
                className="w-11 h-11 -mr-2 rounded-full text-[var(--wsd-text-secondary)] hover:text-[var(--wsd-text)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5 stroke-[1.8]" />
              </button>
            </div>
          </div>
        )}

        {/* Independently Scrollable Body */}
        <div
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ios-scroll ${bodyClassName}`}
        >
          {children}
        </div>

        {/* Sticky Safe-Area Action Footer */}
        {footer && (
          <div className="shrink-0 px-4 pt-2.5 pb-[max(0.75rem,calc(env(safe-area-inset-bottom)+0.35rem))] border-t border-[var(--wsd-hairline)] bg-[var(--wsd-glass-sheet)]">
            {footer}
          </div>
        )}
      </motion.div>
    </OverlayPortal>
  );
};

/* ========================================================================== */
/* CONFIRM DIALOG                                                             */
/* Portal-based alertdialog layered cleanly above sheets and App Shell.       */
/* ========================================================================== */

export interface ConfirmDialogProps {
  title: string;
  description: string;
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  destructive?: boolean;
  zIndexClass?: string;
  busy?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title,
  description,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
  destructive = true,
  zIndexClass = 'z-[9100]',
  busy = false,
}) => {
  return (
    <OverlayPortal
      onClose={busy ? undefined : onCancel}
      closeOnEscape={!busy}
      zIndexClass={zIndexClass}
      className="flex items-end sm:items-center justify-center sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        onClick={busy ? undefined : onCancel}
        className="fixed inset-0 wsd-glass-overlay"
      />
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        initial={{ opacity: 0, y: 32 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 32 }}
        transition={{ type: 'spring', damping: 30, stiffness: 360 }}
        onClick={(e) => e.stopPropagation()}
        style={{
          maxHeight:
            'calc(var(--wsd-vvh, 100dvh) - max(1rem, env(safe-area-inset-top)) - 1rem)',
        }}
        className="relative z-10 w-full sm:max-w-sm wsd-glass-sheet rounded-t-[26px] sm:rounded-[22px] flex flex-col overflow-hidden"
      >
        {/* Mobile grab indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-[var(--wsd-border)]" />
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain ios-scroll px-5 pt-4 pb-4 space-y-2">
          <h3 className="font-title text-[16px] text-[var(--wsd-text)] leading-[1.55]">
            {title}
          </h3>
          <p className="text-[13.5px] text-[var(--wsd-text-secondary)] leading-[1.65] break-words">
            {description}
          </p>
        </div>

        <div className="shrink-0 px-5 pt-2.5 pb-[max(1.125rem,calc(env(safe-area-inset-bottom)+0.75rem))] border-t border-[var(--wsd-hairline)] flex items-center gap-2.5">
          <SecondaryButton onClick={onCancel} disabled={busy} className="flex-1">
            {cancelLabel}
          </SecondaryButton>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`flex-1 min-h-[44px] px-4 rounded-[14px] text-[14px] font-medium cursor-pointer wsd-pressable disabled:opacity-50 ${
              destructive
                ? 'bg-[var(--wsd-danger)] text-white hover:opacity-92'
                : 'bg-[var(--wsd-accent)] text-[var(--wsd-accent-fg)] hover:bg-[var(--wsd-accent-strong)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </motion.div>
    </OverlayPortal>
  );
};
