import React from 'react';

interface BrandMarkProps {
  className?: string;
  theme?: 'light' | 'dark';
  framed?: boolean;
}

/**
 * Official Unique Aluminium & Interiors architectural window mark (P1 / P6).
 * Matches the brand identity kit: Deep Slate (#0F172A) + Forest Green (#15803D) on light,
 * White (#FFFFFF) + Bright Green (#4ADE80) on dark surfaces.
 */
export function UniqueBrandMark({
  className = 'w-8 h-8',
  theme = 'light',
  framed = false,
}: BrandMarkProps) {
  const frameColor = theme === 'dark' ? '#4ADE80' : '#15803D';
  const paneColor = theme === 'dark' ? '#FFFFFF' : '#0F172A';

  if (framed) {
    return (
      <svg
        viewBox="0 0 88 84"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <rect
          x="4"
          y="4"
          width="80"
          height="76"
          stroke={paneColor}
          strokeWidth="3.2"
          fill="none"
        />
        <g transform="translate(9.5, 8.5) scale(0.78)">
          <polygon
            points="6,8 20,13 20,19 13,17 13,67 20,65 20,71 6,76"
            fill={frameColor}
          />
          <polygon
            points="22,6 52,18 45,21 31,15 31,69 45,63 52,66 22,78"
            fill={frameColor}
          />
          <polygon points="39,28 58,21.5 58,40 39,40" fill={paneColor} />
          <polygon points="62,20 82,13 82,40 62,40" fill={paneColor} />
          <polygon points="39,44 58,44 58,62.5 39,56" fill={paneColor} />
          <polygon points="62,44 82,44 82,71 62,64" fill={paneColor} />
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 88 84"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <polygon
        points="6,8 20,13 20,19 13,17 13,67 20,65 20,71 6,76"
        fill={frameColor}
      />
      <polygon
        points="22,6 52,18 45,21 31,15 31,69 45,63 52,66 22,78"
        fill={frameColor}
      />
      <polygon points="39,28 58,21.5 58,40 39,40" fill={paneColor} />
      <polygon points="62,20 82,13 82,40 62,40" fill={paneColor} />
      <polygon points="39,44 58,44 58,62.5 39,56" fill={paneColor} />
      <polygon points="62,44 82,44 82,71 62,64" fill={paneColor} />
    </svg>
  );
}

export function UniqueBrandLockup({
  prefix = 'Unique',
  suffix = 'ALUMINIUM & INTERIORS',
  theme = 'dark',
  compact = false,
}: {
  prefix?: string;
  suffix?: string;
  theme?: 'dark' | 'light';
  compact?: boolean;
}) {
  const isDark = theme === 'dark';
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      <UniqueBrandMark
        theme={theme}
        framed={!compact}
        className={compact ? 'w-7 h-7 shrink-0' : 'w-9 h-9 shrink-0'}
      />
      <div className="min-w-0 leading-none">
        <div
          className={`font-bold tracking-tight truncate ${
            compact ? 'text-[15px]' : 'text-[17px]'
          } ${isDark ? 'text-white' : 'text-[#0F172A]'}`}
        >
          {prefix}
        </div>
        <div
          className={`font-bold uppercase tracking-[0.12em] truncate mt-0.5 ${
            compact ? 'text-[7.5px]' : 'text-[8.5px]'
          } ${isDark ? 'text-[#4ADE80]' : 'text-[#15803D]'}`}
        >
          {suffix}
        </div>
        {!compact && (
          <div
            className={`text-[8.5px] font-medium tracking-[0.08em] uppercase truncate mt-1 ${
              isDark ? 'text-slate-400' : 'text-slate-500'
            }`}
          >
            Since 1996 · Bengaluru
          </div>
        )}
      </div>
    </div>
  );
}
