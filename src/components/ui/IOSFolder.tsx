import React from 'react';

export interface IOSFolderProps {
  size?: number | string;
  className?: string;
  variant?: 'blue' | 'amber' | 'orange' | 'emerald' | 'purple' | 'slate' | 'teal' | 'red';
  hasPaper?: boolean;
}

export const IOSFolder = React.memo(function IOSFolder({
  size,
  className = 'w-6 h-6',
  variant = 'teal',
  hasPaper = true,
}: IOSFolderProps) {
  const idPrefix = `ios-fld-${variant}`;

  const colorThemes = {
    blue: {
      backTop: '#2E6F7D',
      backBottom: '#163F48',
      innerPocket: '#12323A',
      frontTop: '#235966',
      frontBottom: '#12323A',
      frontHighlight: 'rgba(226, 189, 66, 0.55)',
      frontShadow: 'rgba(18, 50, 58, 0.35)',
      paperBg: '#F8F6F0',
      paperLines: '#E2BD42',
    },
    amber: {
      backTop: '#EED068',
      backBottom: '#C49A24',
      innerPocket: '#9A7B1C',
      frontTop: '#E2BD42',
      frontBottom: '#A68118',
      frontHighlight: 'rgba(255, 250, 224, 0.7)',
      frontShadow: 'rgba(122, 94, 18, 0.32)',
      paperBg: '#FDFBF4',
      paperLines: '#C9A42C',
    },
    orange: {
      backTop: '#2E6F7D',
      backBottom: '#163F48',
      innerPocket: '#12323A',
      frontTop: '#235966',
      frontBottom: '#12323A',
      frontHighlight: 'rgba(226, 189, 66, 0.55)',
      frontShadow: 'rgba(18, 50, 58, 0.35)',
      paperBg: '#F8F6F0',
      paperLines: '#E2BD42',
    },
    teal: {
      backTop: '#2E6F7D',
      backBottom: '#163F48',
      innerPocket: '#12323A',
      frontTop: '#235966',
      frontBottom: '#12323A',
      frontHighlight: 'rgba(226, 189, 66, 0.55)',
      frontShadow: 'rgba(18, 50, 58, 0.35)',
      paperBg: '#F8F6F0',
      paperLines: '#E2BD42',
    },
    emerald: {
      backTop: '#3C857A',
      backBottom: '#1D5B52',
      innerPocket: '#13423C',
      frontTop: '#2E7066',
      frontBottom: '#164A43',
      frontHighlight: 'rgba(226, 189, 66, 0.5)',
      frontShadow: 'rgba(19, 66, 60, 0.35)',
      paperBg: '#F4F9F7',
      paperLines: '#80B5AB',
    },
    purple: {
      backTop: '#6B688E',
      backBottom: '#464366',
      innerPocket: '#32304A',
      frontTop: '#59567A',
      frontBottom: '#393754',
      frontHighlight: 'rgba(226, 189, 66, 0.45)',
      frontShadow: 'rgba(40, 38, 60, 0.35)',
      paperBg: '#F7F6FA',
      paperLines: '#ABA8C4',
    },
    slate: {
      backTop: '#7A8F94',
      backBottom: '#4A5E63',
      innerPocket: '#34454A',
      frontTop: '#64797E',
      frontBottom: '#3D5055',
      frontHighlight: 'rgba(248, 246, 240, 0.55)',
      frontShadow: 'rgba(18, 50, 58, 0.3)',
      paperBg: '#F8F6F0',
      paperLines: '#B4C2C6',
    },
    red: {
      backTop: '#C95B5B',
      backBottom: '#982B2B',
      innerPocket: '#751D1D',
      frontTop: '#B84040',
      frontBottom: '#7E2121',
      frontHighlight: 'rgba(246, 212, 160, 0.55)',
      frontShadow: 'rgba(117, 29, 29, 0.36)',
      paperBg: '#FDF8F7',
      paperLines: '#D48A8A',
    },
  };

  const theme = colorThemes[variant] || colorThemes.teal;

  const styleProps: React.CSSProperties = {};
  if (typeof size === 'number') {
    styleProps.width = `${size}px`;
    styleProps.height = `${(size * 0.82)}px`;
  } else if (typeof size === 'string') {
    styleProps.width = size;
  }

  return (
    <svg
      viewBox="0 0 100 82"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`inline-block select-none shrink-0 ${className}`}
      style={styleProps}
      aria-label="folder"
    >
      <defs>
        <linearGradient id={`${idPrefix}-backGrad`} x1="50" y1="6" x2="50" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={theme.backTop} />
          <stop offset="100%" stopColor={theme.backBottom} />
        </linearGradient>

        <linearGradient id={`${idPrefix}-frontGrad`} x1="50" y1="24" x2="50" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={theme.frontTop} />
          <stop offset="100%" stopColor={theme.frontBottom} />
        </linearGradient>

        <linearGradient id={`${idPrefix}-innerGrad`} x1="50" y1="20" x2="50" y2="35" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={theme.innerPocket} stopOpacity="0.4" />
          <stop offset="100%" stopColor={theme.innerPocket} stopOpacity="0" />
        </linearGradient>

        <linearGradient id={`${idPrefix}-paperGrad`} x1="50" y1="12" x2="50" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor={theme.paperBg} />
        </linearGradient>

        <filter id={`${idPrefix}-frontShadow`} x="-4" y="20" width="108" height="64" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor={theme.frontShadow} />
        </filter>

        <filter id={`${idPrefix}-baseShadow`} x="0" y="0" width="100" height="84" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.5" floodColor="rgba(0,0,0,0.12)" />
        </filter>
      </defs>

      <g filter={`url(#${idPrefix}-baseShadow)`}>
        <path
          d="M8 15C8 10.5817 11.5817 7 16 7H37.5C40.8 7 43.8 8.8 45.4 11.6L48.2 16.6C49.3 18.5 51.3 19.7 53.5 19.7H84C88.4183 19.7 92 23.2817 92 27.7V69C92 73.4183 88.4183 77 84 77H16C11.5817 77 8 73.4183 8 69V15Z"
          fill={`url(#${idPrefix}-backGrad)`}
        />

        <path
          d="M16 8.2H37.5C40.4 8.2 43.1 9.8 44.5 12.3L47.3 17.3C48.7 19.8 51.3 21.3 54.2 21.3H84C87.4 21.3 90.2 24 90.5 27.4"
          stroke="rgba(255, 255, 255, 0.45)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />

        <path
          d="M8 22H92V40C92 40 70 34 50 34C30 34 8 40 8 40V22Z"
          fill={`url(#${idPrefix}-innerGrad)`}
        />

        {hasPaper && (
          <g>
            <rect
              x="18"
              y="14"
              width="64"
              height="30"
              rx="4"
              fill={`url(#${idPrefix}-paperGrad)`}
              stroke="rgba(0,0,0,0.06)"
              strokeWidth="0.8"
            />
            <line x1="24" y1="21" x2="48" y2="21" stroke={theme.paperLines} strokeWidth="1.8" strokeLinecap="round" />
            <line x1="24" y1="26" x2="62" y2="26" stroke={theme.paperLines} strokeWidth="1.4" strokeLinecap="round" strokeOpacity="0.7" />
          </g>
        )}

        <g filter={`url(#${idPrefix}-frontShadow)`}>
          <path
            d="M6 31.5C6 27.3579 9.35786 24 13.5 24H86.5C90.6421 24 94 27.3579 94 31.5V69.5C94 73.6421 90.6421 77 86.5 77H13.5C9.35786 77 6 73.6421 6 69.5V31.5Z"
            fill={`url(#${idPrefix}-frontGrad)`}
          />
        </g>

        <path
          d="M13.5 24.8H86.5C89.8 24.8 92.5 27.3 92.8 30.6"
          stroke={theme.frontHighlight}
          strokeWidth="1.3"
          strokeLinecap="round"
        />

        <path
          d="M12 75.8H88"
          stroke="rgba(0, 0, 0, 0.15)"
          strokeWidth="1"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
});

export default IOSFolder;
