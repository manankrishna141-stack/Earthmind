import React from 'react';
import { Sprout } from 'lucide-react';

interface EarthMindLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export const EarthMindLogo: React.FC<EarthMindLogoProps> = ({
  size = 'md',
  showWordmark = true,
}) => {
  const iconBox =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : size === 'lg'
        ? 'w-11 h-11 rounded-xl'
        : 'w-9 h-9 rounded-xl';
  const iconSize = size === 'sm' ? 18 : size === 'lg' ? 24 : 20;
  const textClass =
    size === 'sm'
      ? 'text-lg font-semibold'
      : size === 'lg'
        ? 'text-2xl font-bold'
        : 'text-xl font-semibold';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div
        className={`${iconBox} bg-[#1F6E3E] text-white flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <Sprout size={iconSize} strokeWidth={2.2} />
      </div>
      {showWordmark && (
        <span
          className={`${textClass} tracking-tight text-[#1A241B] whitespace-nowrap shrink-0`}
          style={{ fontFamily: 'var(--font-display)' }}
        >
          EarthMind
        </span>
      )}
    </div>
  );
};
