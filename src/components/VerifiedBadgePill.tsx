import React from 'react';
import { Award, Building2, HeartHandshake, Landmark, ShieldCheck } from 'lucide-react';
import { VerifiedAccountType } from '../types/report';

interface VerifiedBadgePillProps {
  badgeType?: VerifiedAccountType;
  label?: string;
  size?: 'xs' | 'sm';
  className?: string;
}

const BADGE_STYLE_MAP: Record<
  VerifiedAccountType,
  {
    container: string;
    defaultLabel: string;
    Icon: typeof ShieldCheck;
  }
> = {
  municipal: {
    container: 'bg-blue-50 text-blue-700 border-blue-200',
    defaultLabel: 'Órgão Municipal Verificado',
    Icon: Building2,
  },
  ngo: {
    container: 'bg-teal-50 text-teal-700 border-teal-200',
    defaultLabel: 'ONG Parceira Verificada',
    Icon: HeartHandshake,
  },
  expert: {
    container: 'bg-amber-50 text-amber-800 border-amber-200',
    defaultLabel: 'Especialista Verificado',
    Icon: Award,
  },
  mandate: {
    container: 'bg-violet-50 text-violet-800 border-violet-200',
    defaultLabel: 'Mandato Eletivo Verificado',
    Icon: Landmark,
  },
};

export const VerifiedBadgePill: React.FC<VerifiedBadgePillProps> = ({
  badgeType = 'municipal',
  label,
  size = 'xs',
  className = '',
}) => {
  const meta = BADGE_STYLE_MAP[badgeType] ?? BADGE_STYLE_MAP.municipal;
  const { Icon } = meta;
  const resolvedLabel = (label || '').trim() || meta.defaultLabel;
  const sizeClasses =
    size === 'sm'
      ? 'px-2.5 py-0.5 text-[11px] gap-1'
      : 'px-2 py-0.5 text-[10px] gap-1';

  return (
    <span
      title={`Conta verificada: ${resolvedLabel}`}
      className={`inline-flex items-center rounded-full border font-bold tracking-tight whitespace-nowrap ${meta.container} ${sizeClasses} ${className}`.trim()}
    >
      <Icon className={size === 'sm' ? 'w-3.5 h-3.5 shrink-0' : 'w-3 h-3 shrink-0'} />
      <span>{resolvedLabel}</span>
      <ShieldCheck className={size === 'sm' ? 'w-3 h-3 shrink-0 opacity-80' : 'w-2.5 h-2.5 shrink-0 opacity-80'} />
    </span>
  );
};
