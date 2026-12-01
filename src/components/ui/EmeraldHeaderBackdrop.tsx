interface EmeraldHeaderBackdropProps {
  heightClassName?: string;
  roundedClassName?: string;
}

/**
 * Soft Nature & Water curved mobile backdrop.
 * Uses airy misty river-aqua and pale botanical sage tones (never overly saturated/dark)
 * with subtle water-ripple curves and a delicate botanical leaf watermark.
 */
export function EmeraldHeaderBackdrop({
  heightClassName = 'h-[calc(66%+18rem)]',
  roundedClassName = 'rounded-b-[34px]',
}: EmeraldHeaderBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`md:hidden absolute inset-x-0 -top-72 ${heightClassName} bg-gradient-to-b from-[#CDECE6] via-[#D8F1EC] via-72% to-[#E4F6F3] dark:from-[#0D2E2C] dark:via-[#113A38] dark:via-72% dark:to-[#164946] border-b border-[#0E7466]/10 dark:border-teal-300/12 ${roundedClassName} overflow-hidden pointer-events-none select-none`}
    >
      {/* Soft luminous sky-water highlight mist */}
      <div
        className="absolute -bottom-12 -left-10 w-60 h-44 rounded-full blur-2xl opacity-70 dark:opacity-25"
        style={{
          background: 'radial-gradient(circle, rgba(255, 255, 255, 0.75) 0%, rgba(153, 246, 228, 0.32) 48%, transparent 74%)',
        }}
      />

      {/* Delicate flowing water ripple curves */}
      <svg
        viewBox="0 0 360 110"
        fill="none"
        preserveAspectRatio="none"
        className="absolute bottom-0 inset-x-0 w-full h-24 text-[#0E7466] dark:text-teal-200 opacity-[0.14] dark:opacity-[0.16] select-none"
      >
        <path
          d="M-10 68C65 48 130 86 210 66C280 48 325 74 375 58"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <path
          d="M-10 88C75 72 150 102 235 84C300 70 335 90 375 78"
          stroke="currentColor"
          strokeWidth="1.05"
          strokeLinecap="round"
        />
      </svg>

      {/* Subtle decorative botanical leaf arc */}
      <svg
        viewBox="0 0 220 120"
        fill="none"
        className="absolute bottom-3 right-0 w-44 h-auto text-[#0E7466] dark:text-teal-200 opacity-[0.12] dark:opacity-[0.14] select-none"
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
          fillOpacity="0.4"
        />
        <path
          d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z"
          fill="currentColor"
          fillOpacity="0.3"
        />
      </svg>
    </div>
  );
}
