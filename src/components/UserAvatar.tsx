import React, { useEffect, useState } from 'react';

interface UserAvatarProps {
  src?: string;
  name?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

const AVATAR_TONES = [
  'bg-teal-100 text-teal-800 border-teal-200/80',
  'bg-sky-100 text-sky-800 border-sky-200/80',
  'bg-emerald-100 text-emerald-800 border-emerald-200/80',
  'bg-indigo-100 text-indigo-800 border-indigo-200/80',
  'bg-amber-100 text-amber-800 border-amber-200/80',
  'bg-rose-100 text-rose-800 border-rose-200/80',
];

function getInitials(name?: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'M';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getToneClass(name?: string): string {
  const clean = (name || 'Morador').trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
};

export const UserAvatar: React.FC<UserAvatarProps> = ({
  src,
  name,
  size = 'sm',
  className = '',
}) => {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const sizeClass = SIZE_CLASSES[size];
  const displayName = (name || '').trim() || 'Morador(a)';
  const trimmedSrc = (src || '').trim();

  if (trimmedSrc && !hasError) {
    return (
      <img
        src={trimmedSrc}
        alt={`Foto de perfil de ${displayName}`}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className={`${sizeClass} rounded-full object-cover border border-slate-200/90 bg-slate-100 shrink-0 ${className}`}
      />
    );
  }

  return (
    <span
      aria-label={`Avatar de ${displayName}`}
      className={`${sizeClass} ${getToneClass(displayName)} rounded-full border font-bold inline-flex items-center justify-center select-none shrink-0 ${className}`}
    >
      {getInitials(displayName)}
    </span>
  );
};
