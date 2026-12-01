interface EmeraldHeaderBackdropProps {
  heightClassName?: string;
  roundedClassName?: string;
}

export function EmeraldHeaderBackdrop({
  heightClassName = 'h-[calc(66%+18rem)]',
  roundedClassName = 'rounded-b-[32px]',
}: EmeraldHeaderBackdropProps) {
  return (
    <div
      aria-hidden="true"
      className={`md:hidden absolute inset-x-0 -top-72 ${heightClassName} bg-gradient-to-b from-[#065F46] via-[#065F46] via-75% to-[#11926C] dark:from-[#063E2F] dark:via-[#063E2F] dark:via-75% dark:to-[#0A624B] ${roundedClassName} overflow-hidden pointer-events-none select-none`}
    >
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
          fillOpacity="0.45"
        />
        <path
          d="M142 54C165 48 184 58 186 76C166 78 150 70 142 54Z"
          fill="white"
          fillOpacity="0.35"
        />
      </svg>
    </div>
  );
}
