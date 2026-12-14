import React from 'react';
import { CitizenTierNumber } from '../types/report';
import { getCitizenTierDefinition } from '../utils/citizenBadges';

interface CitizenTierCrestSvgProps {
  tier: CitizenTierNumber;
  className?: string;
}

/**
 * Custom civic crest geometry evolving cleanly from Tier 0 -> Tier 5
 * in deep teal, emerald, and classic muted gold (zero cartoonish pills).
 */
export const CitizenTierCrestSvg: React.FC<CitizenTierCrestSvgProps> = ({
  tier,
  className = 'w-4 h-4',
}) => {
  if (tier <= 0) {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="3 2.5" />
        <circle cx="12" cy="12" r="2.5" fill="#94a3b8" />
      </svg>
    );
  }

  if (tier === 1) {
    // Primeiro Olhar: Clean geometric teal civic eye inside a refined diamond/pin ring
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" fill="#f0fdfa" stroke="#0d9488" strokeWidth="1.75" />
        <path
          d="M6.5 12C8.3 9.4 10.1 8.4 12 8.4C13.9 8.4 15.7 9.4 17.5 12C15.7 14.6 13.9 15.6 12 15.6C10.1 15.6 8.3 14.6 6.5 12Z"
          stroke="#0f766e"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="1.8" fill="#0f766e" />
      </svg>
    );
  }

  if (tier === 2) {
    // Morador Ativo: Solid deep-teal geometric shield with crisp center chevron
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.75L19.5 5.6V11.4C19.5 16.05 16.35 19.95 12 21.4C7.65 19.95 4.5 16.05 4.5 11.4V5.6L12 2.75Z"
          fill="#0f766e"
          stroke="#115e59"
          strokeWidth="1.2"
        />
        <path
          d="M8.75 12.2L11 14.45L15.4 9.7"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (tier === 3) {
    // Guardião do Bairro: Faceted emerald shield with inner light framing
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.5L20 5.6V11.6C20 16.55 16.65 20.55 12 22C7.35 20.55 4 16.55 4 11.6V5.6L12 2.5Z"
          fill="#047857"
          stroke="#064e3b"
          strokeWidth="1.2"
        />
        <path
          d="M12 4.6L17.6 6.8V11.4C17.6 15.1 15.2 18.2 12 19.5C8.8 18.2 6.4 15.1 6.4 11.4V6.8L12 4.6Z"
          stroke="#a7f3d0"
          strokeWidth="1.15"
        />
        <path
          d="M12 8.2L13.1 10.5L15.6 10.85L13.8 12.6L14.25 15.1L12 13.9L9.75 15.1L10.2 12.6L8.4 10.85L10.9 10.5L12 8.2Z"
          fill="#ecfdf5"
        />
      </svg>
    );
  }

  if (tier === 4) {
    // Referência Urbana (1+ ano): Deep emerald shield trimmed in warm gold with laurel arc
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.3L20.2 5.4V11.5C20.2 16.65 16.75 20.7 12 22.1C7.25 20.7 3.8 16.65 3.8 11.5V5.4L12 2.3Z"
          fill="#065f46"
          stroke="#d97706"
          strokeWidth="1.5"
        />
        <path
          d="M7.5 14.9C6.85 13.65 6.65 12.1 7.15 10.5M16.5 14.9C17.15 13.65 17.35 12.1 16.85 10.5"
          stroke="#fcd34d"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M12 7.2L13.3 9.9L16.25 10.3L14.1 12.35L14.65 15.3L12 13.9L9.35 15.3L9.9 12.35L7.75 10.3L10.7 9.9L12 7.2Z"
          fill="#fde68a"
        />
      </svg>
    );
  }

  // Tier 5 — Pilar da Cidade (2+ anos): Classic obsidian-teal & gold laurel medallion
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="pilarGoldRing" x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#b45309" />
        </linearGradient>
      </defs>
      <path
        d="M12 2L20.4 5.2V11.5C20.4 16.85 16.85 20.95 12 22.35C7.15 20.95 3.6 16.85 3.6 11.5V5.2L12 2Z"
        fill="#0f172a"
        stroke="url(#pilarGoldRing)"
        strokeWidth="1.7"
      />
      <path
        d="M6.8 14.4C6 12.8 6.1 10.7 7.1 9.1M17.2 14.4C18 12.8 17.9 10.7 16.9 9.1"
        stroke="#fbbf24"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path
        d="M8.5 13.9L9.4 9.5L12 11.4L14.6 9.5L15.5 13.9H8.5Z"
        fill="url(#pilarGoldRing)"
      />
      <rect x="8.6" y="14.9" width="6.8" height="1.35" rx="0.675" fill="#fde68a" />
    </svg>
  );
};

interface CitizenTierEmblemProps {
  tier?: CitizenTierNumber | number;
  variant?: 'micro' | 'inline' | 'showcase';
  tenureHint?: string;
  onDarkSurface?: boolean;
  className?: string;
}

/**
 * Discrete civic emblem rendered inline in detail headers and comments.
 * Deliberately unboxed (no pill capsule) to preserve Feed/Detail visual restraint
 * and keep clear separation from institutional VerifiedBadgePill.
 */
export const CitizenTierEmblem: React.FC<CitizenTierEmblemProps> = ({
  tier,
  variant = 'micro',
  tenureHint,
  onDarkSurface = false,
  className = '',
}) => {
  const def = getCitizenTierDefinition(tier);
  if (def.tier <= 0 && variant !== 'showcase') {
    return null;
  }

  const accessibleTitle = tenureHint
    ? `Nível cívico: ${def.title} (${tenureHint})`
    : `Nível cívico: ${def.title} · ${def.tenureLabel}`;

  if (variant === 'showcase') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 ${className}`.trim()} title={accessibleTitle}>
        <CitizenTierCrestSvg tier={def.tier} className="w-11 h-11" />
      </span>
    );
  }

  if (variant === 'inline') {
    const labelColor = onDarkSurface
      ? 'text-amber-200'
      : def.tier >= 5
      ? 'text-amber-900'
      : def.tier >= 3
      ? 'text-emerald-800'
      : 'text-teal-800';

    return (
      <span
        title={accessibleTitle}
        aria-label={accessibleTitle}
        className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap ${labelColor} ${className}`.trim()}
      >
        <CitizenTierCrestSvg tier={def.tier} className="w-4 h-4 shrink-0" />
        <span>{def.title}</span>
      </span>
    );
  }

  // 'micro' variant for comments: compact geometric crest + clean accessible title
  return (
    <span
      title={accessibleTitle}
      aria-label={accessibleTitle}
      className={`inline-flex items-center shrink-0 align-middle ${className}`.trim()}
    >
      <CitizenTierCrestSvg tier={def.tier} className="w-3.5 h-3.5" />
    </span>
  );
};
