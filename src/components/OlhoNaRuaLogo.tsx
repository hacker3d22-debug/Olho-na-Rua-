import React from 'react';

interface OlhoNaRuaLogoProps {
  className?: string;
  variant?: 'default' | 'onDark';
}

export const OlhoNaRuaLogo: React.FC<OlhoNaRuaLogoProps> = ({
  className = 'w-8 h-8',
  variant = 'default',
}) => {
  const pinFill = variant === 'onDark' ? '#14b8a6' : '#0f766e';
  const eyeColor = '#0f766e';

  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M 109.8 269.1 A 160 160 0 1 1 402.2 269.1 C 364.4 354.1 296 424 265 459 Q 256 470 247 459 C 216 424 147.6 354.1 109.8 269.1 Z"
        fill={pinFill}
      />
      <circle cx="256" cy="204" r="108" fill="#ffffff" />
      <path
        d="M 170 204 Q 256 116 342 204 Q 256 292 170 204 Z"
        stroke={eyeColor}
        strokeWidth="14"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="256" cy="204" r="28" stroke={eyeColor} strokeWidth="11" />
      <circle cx="256" cy="204" r="14" fill={eyeColor} />
    </svg>
  );
};
