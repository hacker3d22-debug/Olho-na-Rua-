import {
  CivicReport,
  OutageCoverageScope,
  ReportCategory,
  ReportStatus,
  UrgencyLevel,
} from '../types/report';

export interface CategoryMeta {
  id: ReportCategory;
  label: string;
  shortLabel: string;
  pinColor: string;
  iconBgClass: string;
  iconTextClass: string;
  barColorClass: string;
}

export const REPORT_CATEGORIES: CategoryMeta[] = [
  {
    id: 'Buraco no Asfalto',
    label: 'Buraco no Asfalto',
    shortLabel: 'Buraco',
    pinColor: '#d97706',
    iconBgClass: 'bg-amber-50',
    iconTextClass: 'text-amber-700',
    barColorClass: 'bg-amber-500',
  },
  {
    id: 'Sem Energia',
    label: 'Sem Energia',
    shortLabel: 'Energia',
    pinColor: '#eab308',
    iconBgClass: 'bg-yellow-50',
    iconTextClass: 'text-yellow-700',
    barColorClass: 'bg-yellow-500',
  },
  {
    id: 'Sem Água',
    label: 'Sem Água',
    shortLabel: 'Água',
    pinColor: '#0284c7',
    iconBgClass: 'bg-sky-50',
    iconTextClass: 'text-sky-700',
    barColorClass: 'bg-sky-600',
  },
  {
    id: 'Árvore Caída',
    label: 'Árvore Caída',
    shortLabel: 'Árvore',
    pinColor: '#15803d',
    iconBgClass: 'bg-emerald-50',
    iconTextClass: 'text-emerald-700',
    barColorClass: 'bg-emerald-600',
  },
  {
    id: 'Iluminação Pública',
    label: 'Iluminação Pública',
    shortLabel: 'Iluminação',
    pinColor: '#4338ca',
    iconBgClass: 'bg-indigo-50',
    iconTextClass: 'text-indigo-700',
    barColorClass: 'bg-indigo-600',
  },
  {
    id: 'Lixo/Entulho',
    label: 'Lixo/Entulho',
    shortLabel: 'Lixo',
    pinColor: '#78716c',
    iconBgClass: 'bg-stone-100',
    iconTextClass: 'text-stone-700',
    barColorClass: 'bg-stone-500',
  },
  {
    id: 'Alagamento',
    label: 'Alagamento',
    shortLabel: 'Alagamento',
    pinColor: '#0f766e',
    iconBgClass: 'bg-teal-50',
    iconTextClass: 'text-teal-700',
    barColorClass: 'bg-teal-600',
  },
  {
    id: 'Alerta de Segurança',
    label: 'Alerta de Segurança',
    shortLabel: 'Segurança',
    pinColor: '#dc2626',
    iconBgClass: 'bg-red-50',
    iconTextClass: 'text-red-700',
    barColorClass: 'bg-red-600',
  },
];

export const CATEGORY_MAP: Record<ReportCategory, CategoryMeta> = REPORT_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<ReportCategory, CategoryMeta>
);

export const URGENCY_META: Record<
  UrgencyLevel,
  { label: string; weight: number; textClass: string; dotClass: string; buttonActiveClass: string }
> = {
  Baixa: {
    label: 'Baixa',
    weight: 0,
    textClass: 'text-slate-600',
    dotClass: 'bg-slate-400',
    buttonActiveClass: 'border-slate-800 bg-slate-900 text-white',
  },
  Média: {
    label: 'Média',
    weight: 3,
    textClass: 'text-amber-700',
    dotClass: 'bg-amber-500',
    buttonActiveClass: 'border-amber-600 bg-amber-600 text-white',
  },
  'Alta/Risco': {
    label: 'Alta/Risco',
    weight: 6,
    textClass: 'text-red-700',
    dotClass: 'bg-red-600',
    buttonActiveClass: 'border-red-600 bg-red-600 text-white',
  },
};

export const STATUS_META: Record<ReportStatus, { label: string; textClass: string }> = {
  'Em aberto': {
    label: 'Em aberto',
    textClass: 'text-amber-700',
  },
  'Aguardando confirmação': {
    label: 'Aguardando confirmação',
    textClass: 'text-sky-700',
  },
  Resolvido: {
    label: 'Resolvido',
    textClass: 'text-emerald-700',
  },
};

export function getDaysOpen(createdAt: string, resolvedAt?: string): number {
  const start = new Date(createdAt).getTime();
  const end = resolvedAt ? new Date(resolvedAt).getTime() : Date.now();
  const diffDays = Math.floor((end - start) / (1000 * 60 * 60 * 24));
  return Math.max(0, diffDays);
}

export function formatDaysOpenLabel(days: number): string {
  if (days === 0) return 'Hoje';
  if (days === 1) return '1 dia em aberto';
  return `${days} dias em aberto`;
}

export function formatDateBR(isoDate: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(isoDate));
}

export const OUTAGE_COVERAGE_OPTIONS: Array<{
  id: OutageCoverageScope;
  label: string;
  shortLabel: string;
  description: string;
  rank: number;
  radiusMeters: number;
}> = [
  {
    id: 'full_street',
    label: 'Rua inteira / quarteirão',
    shortLabel: 'Rua inteira',
    description: 'Toda a extensão da rua ou vários imóveis seguidos estão sem luz.',
    rank: 3,
    radiusMeters: 65,
  },
  {
    id: 'partial_street',
    label: 'Parcial (trecho ou um lado)',
    shortLabel: 'Parcial',
    description: 'Apenas um trecho da rua, esquina ou parte dos imóveis caiu.',
    rank: 2,
    radiusMeters: 42,
  },
  {
    id: 'few_houses',
    label: 'Só minha casa / poucas casas',
    shortLabel: 'Poucas casas',
    description: 'Queda pontual no seu imóvel ou em poucas residências próximas.',
    rank: 1,
    radiusMeters: 22,
  },
];

export const OUTAGE_COVERAGE_MAP: Record<
  OutageCoverageScope,
  (typeof OUTAGE_COVERAGE_OPTIONS)[number]
> = OUTAGE_COVERAGE_OPTIONS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<OutageCoverageScope, (typeof OUTAGE_COVERAGE_OPTIONS)[number]>
);

export function isUtilityOutageCategory(category: ReportCategory): boolean {
  return category === 'Sem Energia' || category === 'Sem Água' || category === 'Alagamento';
}

export const isLinearStreetCategory = isUtilityOutageCategory;

export type HeatIntensityLevel = 'low' | 'medium' | 'high' | 'critical';

export interface HeatPaletteStop {
  halo: string;
  stroke: string;
  border: string;
  fill: string;
}

export interface StreetHeatStyle extends HeatPaletteStop {
  level: HeatIntensityLevel;
  label: string;
  haloWeight: number;
  strokeWeight: number;
  haloOpacity: number;
  strokeOpacity: number;
  fillOpacity: number;
}

export const HEAT_CATEGORY_PALETTES: Record<
  'Sem Energia' | 'Sem Água' | 'Alagamento',
  Record<HeatIntensityLevel, HeatPaletteStop>
> = {
  'Sem Energia': {
    low: { halo: '#fde047', stroke: '#ca8a04', border: '#eab308', fill: '#facc15' },
    medium: { halo: '#f59e0b', stroke: '#b45309', border: '#d97706', fill: '#f59e0b' },
    high: { halo: '#f97316', stroke: '#c2410c', border: '#ea580c', fill: '#fb923c' },
    critical: { halo: '#ef4444', stroke: '#991b1b', border: '#dc2626', fill: '#f87171' },
  },
  'Sem Água': {
    low: { halo: '#7dd3fc', stroke: '#0284c7', border: '#0284c7', fill: '#38bdf8' },
    medium: { halo: '#38bdf8', stroke: '#0369a1', border: '#0284c7', fill: '#0ea5e9' },
    high: { halo: '#2563eb', stroke: '#1d4ed8', border: '#1e40af', fill: '#3b82f6' },
    critical: { halo: '#6366f1', stroke: '#4338ca', border: '#3730a3', fill: '#4f46e5' },
  },
  Alagamento: {
    low: { halo: '#5eead4', stroke: '#0f766e', border: '#0d9488', fill: '#2dd4bf' },
    medium: { halo: '#06b6d4', stroke: '#0e7490', border: '#0891b2', fill: '#22d3ee' },
    high: { halo: '#0284c7', stroke: '#075985', border: '#0369a1', fill: '#0ea5e9' },
    critical: { halo: '#4f46e5', stroke: '#312e81', border: '#3730a3', fill: '#6366f1' },
  },
};

const HEAT_LEVEL_LABELS: Record<HeatIntensityLevel, string> = {
  low: '1 relato',
  medium: '2–3 relatos',
  high: '4–5 relatos',
  critical: '6+ relatos',
};

export function computeStreetHeatIntensity(params: {
  category: ReportCategory;
  reportsCount?: number;
  coverageScope?: OutageCoverageScope;
  lastActivityIso?: string;
}): StreetHeatStyle {
  const rawCount =
    typeof params.reportsCount === 'number' && Number.isFinite(params.reportsCount)
      ? Math.max(1, Math.trunc(params.reportsCount))
      : 1;

  const parsedMs = params.lastActivityIso ? Date.parse(params.lastActivityIso) : NaN;
  const ageHours = Number.isFinite(parsedMs)
    ? Math.max(0, (Date.now() - parsedMs) / 3_600_000)
    : 12;

  const recencyDecay = ageHours > 72 ? 0.76 : ageHours > 48 ? 0.86 : 1;
  const effectiveCount =
    ageHours <= 6 && params.coverageScope === 'full_street' && rawCount >= 2
      ? rawCount + 1
      : rawCount;

  const level: HeatIntensityLevel =
    effectiveCount >= 6
      ? 'critical'
      : effectiveCount >= 4
        ? 'high'
        : effectiveCount >= 2
          ? 'medium'
          : 'low';

  const paletteGroup =
    params.category === 'Sem Água'
      ? HEAT_CATEGORY_PALETTES['Sem Água']
      : params.category === 'Alagamento'
        ? HEAT_CATEGORY_PALETTES.Alagamento
        : HEAT_CATEGORY_PALETTES['Sem Energia'];
  const colors = paletteGroup[level];

  const isFull = params.coverageScope === 'full_street';
  const weightsByLevel: Record<
    HeatIntensityLevel,
    { halo: number; stroke: number; haloOp: number; strokeOp: number; fillOp: number }
  > = {
    low: { halo: isFull ? 13 : 11, stroke: 3, haloOp: 0.24, strokeOp: 0.8, fillOp: 0.2 },
    medium: { halo: isFull ? 17 : 15, stroke: 4, haloOp: 0.32, strokeOp: 0.86, fillOp: 0.25 },
    high: { halo: isFull ? 21 : 19, stroke: 5, haloOp: 0.39, strokeOp: 0.92, fillOp: 0.31 },
    critical: { halo: isFull ? 25 : 22, stroke: 6, haloOp: 0.46, strokeOp: 0.96, fillOp: 0.36 },
  };
  const w = weightsByLevel[level];

  return {
    ...colors,
    level,
    label: HEAT_LEVEL_LABELS[level],
    haloWeight: w.halo,
    strokeWeight: w.stroke,
    haloOpacity: Number((w.haloOp * recencyDecay).toFixed(2)),
    strokeOpacity: Number((w.strokeOp * recencyDecay).toFixed(2)),
    fillOpacity: Number((w.fillOp * recencyDecay).toFixed(2)),
  };
}

export function getOutageCoverageOptionsForCategory(category: ReportCategory) {
  if (category === 'Sem Água') {
    return [
      {
        ...OUTAGE_COVERAGE_OPTIONS[0],
        description:
          'Toda a extensão da rua ou vários imóveis seguidos estão sem água.',
      },
      {
        ...OUTAGE_COVERAGE_OPTIONS[1],
        description:
          'Apenas um trecho da rua, esquina ou parte dos imóveis ficou sem água.',
      },
      {
        ...OUTAGE_COVERAGE_OPTIONS[2],
        description:
          'Falta de água pontual no seu imóvel ou em poucas residências próximas.',
      },
    ];
  }
  if (category === 'Alagamento') {
    return [
      {
        ...OUTAGE_COVERAGE_OPTIONS[0],
        description:
          'Toda a extensão da rua ou vários quarteirões seguidos estão alagados.',
      },
      {
        ...OUTAGE_COVERAGE_OPTIONS[1],
        description:
          'Apenas um trecho da rua, esquina ou faixa de rolamento está alagado.',
      },
      {
        ...OUTAGE_COVERAGE_OPTIONS[2],
        description:
          'Acúmulo pontual em frente a poucos imóveis, bueiro ou ponto de ônibus.',
      },
    ];
  }
  return OUTAGE_COVERAGE_OPTIONS;
}

export function getOutageCoverageRank(scope?: OutageCoverageScope): number {
  if (!scope) return 0;
  return OUTAGE_COVERAGE_MAP[scope]?.rank ?? 0;
}

export function promoteOutageCoverage(
  current?: OutageCoverageScope,
  incoming?: OutageCoverageScope
): OutageCoverageScope {
  const curRank = getOutageCoverageRank(current);
  const incRank = getOutageCoverageRank(incoming);
  if (incRank >= curRank && incoming) return incoming;
  if (current) return current;
  return incoming ?? 'partial_street';
}

export function calculatePriorityScore(report: CivicReport): number {
  const days = getDaysOpen(report.createdAt, report.resolution?.resolvedAt);
  const urgencyWeight = URGENCY_META[report.urgency].weight;
  const legacyStreets = report.affectedStreets?.length ?? 0;
  const streetsCount =
    typeof report.affectedStreetsCount === 'number' && report.affectedStreetsCount >= 1
      ? Math.max(report.affectedStreetsCount, legacyStreets)
      : Math.max(1, legacyStreets);
  const isOutage = isUtilityOutageCategory(report.category);
  const coverageBonus = isOutage && report.outageCoverage === 'full_street' ? 2 : 0;
  const affectedBonus = isOutage
    ? Math.max(0, streetsCount - 1) * 2 + coverageBonus
    : 0;
  return report.confirmations * 3 + days * 2 + urgencyWeight + affectedBonus;
}

export function slugifyCityId(name: string, state: string): string {
  const cleanName = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const cleanState = state
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return `${cleanName}-${cleanState}`;
}
