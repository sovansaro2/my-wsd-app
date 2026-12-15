/**
 * Bright neutral editorial canvas with subtle, calm sage architectural lighting.
 * Stationary luminance accents give translucent navigation & controls subtle optical depth
 * without dull gray-green haze, gradients, or decorative motion.
 */
export function NatureWaterBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden gpu-layer bg-[var(--wsd-bg)]"
    >
      {/* Top-right clean sage architectural light */}
      <div
        className="absolute -top-28 -right-24 w-[24rem] h-[22rem] sm:w-[38rem] sm:h-[30rem] rounded-full blur-[90px] opacity-85 dark:opacity-65"
        style={{
          background:
            'radial-gradient(circle, rgba(84, 128, 111, 0.16) 0%, rgba(120, 158, 143, 0.06) 52%, transparent 74%)',
        }}
      />

      {/* Mid-left airy pale sage-ivory daylight wash */}
      <div
        className="absolute top-[34%] -left-28 w-[20rem] h-[20rem] sm:w-[32rem] sm:h-[28rem] rounded-full blur-[96px] opacity-80 dark:opacity-50"
        style={{
          background:
            'radial-gradient(circle, rgba(114, 152, 136, 0.12) 0%, rgba(176, 198, 189, 0.05) 54%, transparent 76%)',
        }}
      />

      {/* Bottom subtle sage refraction anchor behind the floating navigation dock */}
      <div
        className="absolute -bottom-24 left-1/2 -translate-x-1/2 w-[24rem] h-[14rem] sm:w-[38rem] sm:h-[18rem] rounded-full blur-[86px] opacity-80 dark:opacity-70"
        style={{
          background:
            'radial-gradient(circle, rgba(61, 94, 82, 0.14) 0%, rgba(102, 140, 125, 0.05) 55%, transparent 76%)',
        }}
      />
    </div>
  );
}
