/**
 * Shared button styling presets harmonized with WSD Soft Liquid Glass tokens.
 */

export const BUTTON_STYLES = {
  // Neutral translucent/bordered control without heavy shadow
  offWhiteBorder:
    "bg-[var(--wsd-surface)] hover:bg-[var(--wsd-surface-secondary)]/70 active:scale-[0.98] border border-[var(--wsd-border)] text-[var(--wsd-text)] shadow-none font-medium transition-all rounded-[12px] flex items-center justify-center gap-2 min-h-[44px]",

  // Muted close/cancel button
  mutedClose:
    "bg-[var(--wsd-surface-secondary)]/75 hover:bg-[var(--wsd-surface-secondary)] active:scale-[0.98] text-[var(--wsd-text-secondary)] border border-transparent shadow-none font-medium transition-all rounded-[12px] flex items-center justify-center gap-2 min-h-[44px]",
} as const;

export type ButtonVariant = keyof typeof BUTTON_STYLES;

export const offWhiteBorderBtn = BUTTON_STYLES.offWhiteBorder;
