interface EmeraldHeaderBackdropProps {
  heightClassName?: string;
  roundedClassName?: string;
}

/**
 * Soft Nature & Water curved mobile backdrop.
 * Blends serene river-teal and misty botanical emerald with subtle water-ripple curves.
 */
export function EmeraldHeaderBackdrop({
  heightClassName = 'h-[calc(66%+18rem)]',
  roundedClassName = 'rounded-b-[34px]',
}: EmeraldHeaderBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`md:hidden absolute inset-x-0 -top-72 ${heightClassName} bg-gradient-to-b from-[#0E7466] via-[#138577] via-72% to-[#289F96] dark:from-[#0A4741] dark:via-[#0D5952] dark:via-72% dark:to-[#136F6A] ${roundedClassName} overflow-hidden pointer-events-none select-none`}
    >
      {/* Soft misty aqua-water highlight glow */}
      <div
        className="absolute -bottom-10 -left-10 w-56 h-40 rounded-full blur-2xl opacity-35 dark:opacity-25"
        style={{
          background: 'radial-gradient(circle, rgba(125, 211, 252, 0.55) 0%, transparent 72%)',
        }}
      />

      {/* Delicate flowing water ripple curves */}
      <svg
        viewBox="0 0 360 110"
        fill="none"
        preserveAspectRatio="none"
        className="absolute bottom-0 inset-x-0 w-full h-24 opacity-[0.16] select-none"
      >
        <path
          d="M-10 68C65 48 130 86 210 66C280 48 325 74 375 58"
          stroke="white"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M-10 88C75 72 150 102 235 84C300 70 335 90 375 78"
          stroke="white"
          strokeWidth="1.1"
          strokeLinecap="round"
        />
      </svg>

      {/* Subtle decorative botanical leaf arc */}
      <svg
        viewBox="0 0 220 120"
        fill="none"
        className="absolute bottom-3 right-0 w-44 h-auto opacity-[0.14] select-none"
      >
        <path
          d="M180 10C150 35 125 65 110 105"
          stroke="white"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          d="M165 25C142 18 122 28 118 48C138 50 156 42 165 25Z"
          fill="white"
          fillOpacity="0.42"
        />
        <path
          d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z"
          fill="white"
          fillOpacity="0.32"
        />
      </svg>
    </div>
  );
}
