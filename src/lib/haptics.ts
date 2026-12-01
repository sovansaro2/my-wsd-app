// Native-style tactile haptic feedback engine (Android Vibration API + safe no-op fallback)

const canVibrate = (): boolean => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
  } catch {}
  return true;
};

const safeVibrate = (pattern: number | number[]) => {
  if (!canVibrate()) return;
  try {
    navigator.vibrate(pattern);
  } catch {}
};

export const haptic = {
  /** Subtle tick for bottom tab switches, toggles, and segment selections */
  selection: () => safeVibrate(8),
  /** Crisp light impact for button taps, pull-to-refresh threshold, and back gestures */
  light: () => safeVibrate(14),
  /** Medium impact for primary confirmations */
  medium: () => safeVibrate(22),
  /** Double-tap rhythm for completed sync or refresh */
  success: () => safeVibrate([10, 45, 16]),
  /** Distinct double pulse for error or blocked action */
  error: () => safeVibrate([24, 40, 24]),
};
