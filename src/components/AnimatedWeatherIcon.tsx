import React from 'react';

interface AnimatedWeatherIconProps {
  weatherCode: number;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 28,
  md: 40,
  lg: 52,
} as const;

export const AnimatedWeatherIcon: React.FC<AnimatedWeatherIconProps> = ({
  weatherCode,
  size = 'md',
  className = '',
}) => {
  const px = SIZE_MAP[size];

  // Clear sky (0) or Mainly clear (1)
  if (weatherCode === 0 || weatherCode === 1) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <g className="em-wx-sun" stroke="#D97706" strokeWidth="2.4" strokeLinecap="round">
          <line x1="24" y1="5" x2="24" y2="9.5" />
          <line x1="24" y1="38.5" x2="24" y2="43" />
          <line x1="5" y1="24" x2="9.5" y2="24" />
          <line x1="38.5" y1="24" x2="43" y2="24" />
          <line x1="10.6" y1="10.6" x2="13.8" y2="13.8" />
          <line x1="34.2" y1="34.2" x2="37.4" y2="37.4" />
          <line x1="37.4" y1="10.6" x2="34.2" y2="13.8" />
          <line x1="13.8" y1="34.2" x2="10.6" y2="37.4" />
        </g>
        <circle cx="24" cy="24" r="9.5" fill="#FBBF24" stroke="#D97706" strokeWidth="2" />
      </svg>
    );
  }

  // Partly cloudy (2)
  if (weatherCode === 2) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <g className="em-wx-sun" stroke="#D97706" strokeWidth="2" strokeLinecap="round">
          <line x1="17" y1="6" x2="17" y2="9.2" />
          <line x1="7.5" y1="15.5" x2="10.5" y2="15.5" />
          <line x1="10" y1="9" x2="12.2" y2="11.2" />
          <line x1="24" y1="9" x2="21.8" y2="11.2" />
        </g>
        <circle cx="17" cy="16" r="6.5" fill="#FBBF24" stroke="#D97706" strokeWidth="1.8" />
        <path
          className="em-wx-cloud"
          d="M16 35h18.5a6.5 6.5 0 0 0 1.2-12.9A8.5 8.5 0 0 0 19.3 20a6.8 6.8 0 0 0-3.3 15Z"
          fill="#F1F5F9"
          stroke="#64748B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Overcast (3)
  if (weatherCode === 3) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          d="M19 25h17.5a5.5 5.5 0 0 0 1-10.9A7.2 7.2 0 0 0 23.4 12a5.8 5.8 0 0 0-4.4 13Z"
          fill="#E2E8F0"
          stroke="#94A3B8"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          className="em-wx-cloud"
          d="M12.5 36h20a6.5 6.5 0 0 0 1.1-12.9A8.6 8.6 0 0 0 16.5 21a6.9 6.9 0 0 0-4 15Z"
          fill="#F8FAFC"
          stroke="#475569"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Fog / Mist (45, 48)
  if (weatherCode === 45 || weatherCode === 48) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          className="em-wx-cloud"
          d="M13 24h21a5.5 5.5 0 0 0 .9-10.9A7.5 7.5 0 0 0 20 11.2 6 6 0 0 0 13 24Z"
          fill="#F1F5F9"
          stroke="#64748B"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <g className="em-wx-mist" stroke="#64748B" strokeWidth="2.4" strokeLinecap="round">
          <line x1="10" y1="30" x2="36" y2="30" />
          <line x1="14" y1="36" x2="38" y2="36" />
        </g>
      </svg>
    );
  }

  // Thunderstorm / Hail (95, 96, 99)
  if (weatherCode >= 95) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          className="em-wx-cloud"
          d="M12.5 29h21a6 6 0 0 0 1-11.9A8.2 8.2 0 0 0 18.2 15a6.5 6.5 0 0 0-5.7 14Z"
          fill="#E2E8F0"
          stroke="#334155"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <polygon
          className="em-wx-flash"
          points="25,25 19.5,34 24.5,34 22.2,42 30,31.5 25,31.5"
          fill="#F59E0B"
          stroke="#B45309"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <line
          className="em-wx-rain-1"
          x1="15"
          y1="32"
          x2="13.5"
          y2="37.5"
          stroke="#0284C7"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <line
          className="em-wx-rain-2"
          x1="33"
          y1="32"
          x2="31.5"
          y2="37.5"
          stroke="#0284C7"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Snow (71-77, 85-86)
  if ((weatherCode >= 71 && weatherCode <= 77) || weatherCode === 85 || weatherCode === 86) {
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 48 48"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 ${className}`}
      >
        <path
          className="em-wx-cloud"
          d="M12.5 28h21a6 6 0 0 0 1-11.9A8.2 8.2 0 0 0 18.2 14a6.5 6.5 0 0 0-5.7 14Z"
          fill="#F1F5F9"
          stroke="#475569"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle className="em-wx-rain-1" cx="17" cy="34" r="2" fill="#0284C7" />
        <circle className="em-wx-rain-2" cx="24" cy="36" r="2" fill="#0284C7" />
        <circle className="em-wx-rain-3" cx="31" cy="34" r="2" fill="#0284C7" />
      </svg>
    );
  }

  // Drizzle / Rain / Rain Showers (51-67, 80-82, and fallback)
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path
        className="em-wx-cloud"
        d="M12.5 28.5h21a6 6 0 0 0 1-11.9A8.2 8.2 0 0 0 18.2 14.5a6.5 6.5 0 0 0-5.7 14Z"
        fill="#E0F2FE"
        stroke="#0369A1"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <line
        className="em-wx-rain-1"
        x1="17"
        y1="32"
        x2="15"
        y2="38"
        stroke="#0284C7"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <line
        className="em-wx-rain-2"
        x1="24.5"
        y1="32"
        x2="22.5"
        y2="38"
        stroke="#0284C7"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <line
        className="em-wx-rain-3"
        x1="32"
        y1="32"
        x2="30"
        y2="38"
        stroke="#0284C7"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
};
