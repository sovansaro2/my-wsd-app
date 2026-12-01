interface EmeraldHeaderBackdropProps {
  heightClassName?: string;
  roundedClassName?: string;
}

/**
 * Balanced Nature & Water curved mobile backdrop.
 * Blends medium-soft serene river-teal into luminous seafoam jade (richer than pale pastel,
 * yet noticeably softer and calmer than heavy dark emerald).
 */
export function EmeraldHeaderBackdrop({
  heightClassName = 'h-[calc(66%+18rem)]',
  roundedClassName = 'rounded-b-[34px]',
}: EmeraldHeaderBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`md:hidden absolute inset-x-0 -top-72 ${heightClassName} bg-gradient-to-b from-[#2B8E81] via-[#3BA89A] via-72% to-[#67C6BA] dark:from-[#144B46] dark:via-[#195E57] dark:via-72% dark:to-[#22746C] ${roundedClassName} overflow-hidden pointer-events-none select-none`}
    >
      {/* Soft misty aqua-water highlight glow */}
      <div
        className="absolute -bottom-10 -left-10 w-60 h-44 rounded-full blur-2xl opacity-45 dark:opacity-28"
        style={{
          background: 'radial-gradient(circle, rgba(186, 230, 253, 0.65) 0%, rgba(153, 246, 228, 0.3) 50%, transparent 74%)',
        }}
      />

      {/* Delicate flowing water ripple curves */}
      <svg
        viewBox="0 0 360 110"
        fill="none"
        preserveAspectRatio="none"
        className="absolute bottom-0 inset-x-0 w-full h-24 text-white opacity-[0.2] dark:opacity-[0.18] select-none"
      >
        <path
          d="M-10 68C65 48 130 86 210 66C280 48 325 74 375 58"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M-10 88C75 72 150 102 235 84C300 70 335 90 375 78"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
      </svg>

      {/* Subtle decorative botanical leaf arc */}
      <svg
        viewBox="0 0 220 120"
        fill="none"
        className="absolute bottom-3 right-0 w-44 h-auto text-white opacity-[0.17] dark:opacity-[0.15] select-none"
      >
        <path
          d="M180 10C150 35 125 65 110 105"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M165 25C142 18 122 28 118 48C138 50 156 42 165 25Z"
          fill="currentColor"
          fillOpacity="0.44"
        />
        <path
          d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z"
          fill="currentColor"
          fillOpacity="0.34"
        />
      </svg>
    </div>
  );
}
