import React from 'react';

export interface IOSFolderProps {
  size?: number | string;
  className?: string;
  variant?: 'blue' | 'amber' | 'orange' | 'emerald' | 'purple' | 'slate' | 'teal' | 'red' | 'stone';
  hasPaper?: boolean;
}

export const IOSFolder = React.memo(function IOSFolder({
  size,
  className = 'w-6 h-6',
  variant = 'teal',
}: IOSFolderProps) {
  const idPrefix = `ios-fld-${variant}`;

  const colorThemes = {
    blue: {
      back: '#065F46',
      frontTop: '#10B981',
      frontBottom: '#0A7355',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    teal: {
      back: '#065F46',
      frontTop: '#10B981',
      frontBottom: '#0A7355',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    orange: {
      back: '#065F46',
      frontTop: '#10B981',
      frontBottom: '#0A7355',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    amber: {
      back: '#C98A0C',
      frontTop: '#FCD34D',
      frontBottom: '#F59E0B',
      highlight: 'rgba(255, 255, 255, 0.55)',
    },
    emerald: {
      back: '#065F46',
      frontTop: '#10B981',
      frontBottom: '#0A7355',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    purple: {
      back: '#5B21B6',
      frontTop: '#8B5CF6',
      frontBottom: '#6D28D9',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    slate: {
      back: '#475569',
      frontTop: '#64748B',
      frontBottom: '#475569',
      highlight: 'rgba(255, 255, 255, 0.3)',
    },
    red: {
      back: '#991B1B',
      frontTop: '#EF4444',
      frontBottom: '#B91C1C',
      highlight: 'rgba(255, 255, 255, 0.35)',
    },
    stone: {
      back: '#3D4441',
      frontTop: '#6B7470',
      frontBottom: '#4A524F',
      highlight: 'rgba(255, 255, 255, 0.25)',
    },
  };

  const theme = colorThemes[variant] || colorThemes.teal;

  const styleProps: React.CSSProperties = {};
  if (typeof size === 'number') {
    styleProps.width = `${size}px`;
    styleProps.height = `${size * 0.82}px`;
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
        <linearGradient id={`${idPrefix}-frontGrad`} x1="50" y1="22" x2="50" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={theme.frontTop} />
          <stop offset="100%" stopColor={theme.frontBottom} />
        </linearGradient>
      </defs>

      <path
        d="M10 15C10 10.5817 13.5817 7 18 7H37.2C40.4 7 43.3 8.7 44.9 11.4L47.5 15.8C48.6 17.6 50.6 18.8 52.8 18.8H82C86.4183 18.8 90 22.3817 90 26.8V68C90 72.4183 86.4183 76 82 76H18C13.5817 76 10 72.4183 10 68V15Z"
        fill={theme.back}
      />

      <path
        d="M8 29.5C8 25.3579 11.3579 22 15.5 22H84.5C88.6421 22 92 25.3579 92 29.5V68.5C92 72.6421 88.6421 76 84.5 76H15.5C11.3579 76 8 72.6421 8 68.5V29.5Z"
        fill={`url(#${idPrefix}-frontGrad)`}
      />

      <path
        d="M15.5 23.2H84.5C87.6 23.2 90.2 25.5 90.6 28.5"
        stroke={theme.highlight}
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
});

export default IOSFolder;
