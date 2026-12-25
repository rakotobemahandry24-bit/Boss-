import { useState } from 'react';
import { validateSafeMediaSrc } from '../lib/api';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showOnline?: boolean;
  isOnline?: boolean;
  ring?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

function getInitials(name: string): string {
  const parts = (name || 'M').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export function Avatar({
  src,
  name,
  size = 'md',
  showOnline = false,
  isOnline = false,
  ring = false,
  className = '',
}: AvatarProps) {
  const [errored, setErrored] = useState(false);
  const safeSrc = validateSafeMediaSrc(src);
  const hasImg = Boolean(safeSrc) && !errored;

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${SIZE_MAP[size]} rounded-full overflow-hidden flex items-center justify-center font-display font-semibold select-none ${
          ring ? 'ring-2 ring-[#1D6FFF] ring-offset-2 ring-offset-white dark:ring-offset-[#0A1628]' : ''
        } ${
          hasImg
            ? 'bg-slate-200 dark:bg-slate-800'
            : 'bg-gradient-to-br from-[#0F2140] to-[#1D6FFF] text-white'
        }`}
      >
        {hasImg ? (
          <img
            src={safeSrc}
            alt={name}
            referrerPolicy="no-referrer"
            onError={() => setErrored(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>
      {showOnline && isOnline && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0A1628]"
        />
      )}
    </div>
  );
}
