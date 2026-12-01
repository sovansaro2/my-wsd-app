/**
 * Soft, ethereal Nature & Water atmospheric background canvas.
 * Inspired by Wat Veary Bakaram (វត្តវារីបាការាម · វត្តស្នាយដួច) beside calm water and lush nature.
 * Rendered as a single fixed GPU layer with ultra-soft pastel washes so text & cards stay effortlessly legible.
 */
export function NatureWaterBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden gpu-layer"
    >
      {/* Base misty aqua-alabaster (light) / deep moonlit river (dark) */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#EDF6F5] via-[#F2F8F7] to-[#EEF5F3] dark:from-[#071516] dark:via-[#091819] dark:to-[#071312]" />

      {/* Top-left serene river water mist wash (soft diffused aqua-teal) */}
      <div
        className="absolute -top-24 -left-24 w-[24rem] h-[24rem] sm:w-[36rem] sm:h-[36rem] rounded-full opacity-80 dark:opacity-55 blur-[72px] sm:blur-[96px]"
        style={{
          background:
            'radial-gradient(circle, rgba(45, 212, 191, 0.16) 0%, rgba(56, 189, 248, 0.09) 46%, transparent 72%)',
        }}
      />

      {/* Mid-right soft botanical nature-leaf sage mist */}
      <div
        className="absolute top-[28%] -right-28 w-[22rem] h-[22rem] sm:w-[34rem] sm:h-[34rem] rounded-full opacity-75 dark:opacity-50 blur-[76px] sm:blur-[104px]"
        style={{
          background:
            'radial-gradient(circle, rgba(16, 185, 129, 0.13) 0%, rgba(52, 211, 153, 0.07) 48%, transparent 74%)',
        }}
      />

      {/* Bottom-left tranquil lake reflection aqua wash */}
      <div
        className="absolute -bottom-28 left-[8%] w-[26rem] h-[22rem] sm:w-[40rem] sm:h-[30rem] rounded-full opacity-75 dark:opacity-50 blur-[80px] sm:blur-[108px]"
        style={{
          background:
            'radial-gradient(circle, rgba(56, 189, 248, 0.12) 0%, rgba(20, 184, 166, 0.08) 50%, transparent 74%)',
        }}
      />

      {/* Subtle warm dawn sunlight shimmer over water (very faint) */}
      <div
        className="hidden sm:block absolute top-[12%] left-[42%] w-[24rem] h-[18rem] rounded-full opacity-60 dark:opacity-25 blur-[92px]"
        style={{
          background:
            'radial-gradient(circle, rgba(253, 230, 138, 0.12) 0%, rgba(167, 243, 208, 0.06) 55%, transparent 75%)',
        }}
      />

      {/* Delicate blurred water ripple & nature silhouette contours */}
      <svg
        viewBox="0 0 1200 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full opacity-[0.22] dark:opacity-[0.14] blur-[1.5px]"
      >
        <path
          d="M-80 260C120 220 280 295 490 258C700 221 890 285 1280 235"
          stroke="url(#waterWave1)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M-60 540C180 505 360 580 610 538C860 496 1020 562 1280 520"
          stroke="url(#waterWave2)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M-100 760C160 725 390 795 650 752C910 709 1060 770 1280 734"
          stroke="url(#waterWave1)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <defs>
          <linearGradient id="waterWave1" x1="0" y1="0" x2="1200" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0" />
            <stop offset="35%" stopColor="#14B8A6" stopOpacity="0.45" />
            <stop offset="70%" stopColor="#10B981" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="waterWave2" x1="0" y1="0" x2="1200" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0" />
            <stop offset="40%" stopColor="#38BDF8" stopOpacity="0.4" />
            <stop offset="75%" stopColor="#2DD4BF" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
}
