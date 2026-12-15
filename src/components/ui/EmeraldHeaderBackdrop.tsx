interface EmeraldHeaderBackdropProps {
  heightClassName?: string;
  roundedClassName?: string;
}

/**
 * Calm muted-sage mobile header backdrop for screens awaiting Phase 02+ redesign.
 * Decorative glow orbs, water ripples, and botanical leaf watermarks have been removed.
 */
export function EmeraldHeaderBackdrop({
  heightClassName = 'h-[calc(66%+18rem)]',
  roundedClassName = 'rounded-b-[28px]',
}: EmeraldHeaderBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`md:hidden absolute inset-x-0 -top-72 ${heightClassName} bg-[#49685D] dark:bg-[#23322D] ${roundedClassName} pointer-events-none select-none`}
    />
  );
}
