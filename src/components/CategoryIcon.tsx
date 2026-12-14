import React, { useState } from 'react';
import {
  CloudRainWind,
  Construction,
  LightbulbOff,
  ShieldAlert,
  Trash2,
  Trees,
  Waves,
  ZapOff,
} from 'lucide-react';
import { CATEGORY_MAP } from '../constants/categories';
import { ReportCategory } from '../types/report';

interface CategoryIconProps {
  category: ReportCategory;
  className?: string;
  size?: number;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({
  category,
  className = '',
  size = 18,
}) => {
  switch (category) {
    case 'Buraco no Asfalto':
      return <Construction size={size} className={className} />;
    case 'Sem Energia':
      return <ZapOff size={size} className={className} />;
    case 'Sem Água':
      return <Waves size={size} className={className} />;
    case 'Árvore Caída':
      return <Trees size={size} className={className} />;
    case 'Iluminação Pública':
      return <LightbulbOff size={size} className={className} />;
    case 'Lixo/Entulho':
      return <Trash2 size={size} className={className} />;
    case 'Alagamento':
      return <CloudRainWind size={size} className={className} />;
    case 'Alerta de Segurança':
      return <ShieldAlert size={size} className={className} />;
  }
};

interface ReportPhotoProps {
  src?: string;
  alt: string;
  category: ReportCategory;
  className?: string;
  archivedLabel?: string;
}

export const ReportPhoto: React.FC<ReportPhotoProps> = ({
  src,
  alt,
  category,
  className = 'w-full aspect-[4/3]',
  archivedLabel,
}) => {
  const [hasError, setHasError] = useState(false);
  const meta = CATEGORY_MAP[category];

  if (!src || hasError) {
    return (
      <div
        className={`${className} ${meta.iconBgClass} flex flex-col items-center justify-center gap-1.5 border border-slate-200/70 text-center px-4 py-4`}
      >
        <div className="w-11 h-11 rounded-full bg-white/90 shadow-xs flex items-center justify-center">
          <CategoryIcon category={category} size={22} className={meta.iconTextClass} />
        </div>
        <span className={`text-xs font-medium ${meta.iconTextClass}`}>{category}</span>
        {archivedLabel && (
          <span className="text-[11px] text-slate-500 max-w-[240px] leading-tight">
            {archivedLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`${className} object-cover bg-slate-100`}
    />
  );
};
