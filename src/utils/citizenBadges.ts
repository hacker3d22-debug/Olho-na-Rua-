import {
  CitizenBadgeStats,
  CitizenTierNumber,
  CivicReport,
  PetPost,
} from '../types/report';

export interface CitizenTierDefinition {
  tier: CitizenTierNumber;
  title: string;
  shortTag: string;
  subtitle: string;
  minPosts: number;
  minImpactScore: number;
  minResolved: number;
  minAccountDays: number;
  tenureLabel: string;
  accentTextClass: string;
  showcaseSurfaceClass: string;
  showcaseBorderClass: string;
  progressBarClass: string;
}

export const CITIZEN_TIER_DEFINITIONS: CitizenTierDefinition[] = [
  {
    tier: 0,
    title: 'Vizinho Chegando',
    shortTag: 'Iniciante',
    subtitle: 'Publique sua primeira ocorrência ou alerta animal para desbloquear o primeiro brasão.',
    minPosts: 0,
    minImpactScore: 0,
    minResolved: 0,
    minAccountDays: 0,
    tenureLabel: 'Recém-chegado',
    accentTextClass: 'text-slate-600',
    showcaseSurfaceClass: 'bg-slate-50/75',
    showcaseBorderClass: 'border-slate-200',
    progressBarClass: 'bg-teal-600',
  },
  {
    tier: 1,
    title: 'Primeiro Olhar',
    shortTag: '1ª publicação',
    subtitle: 'Marco de estreia na zeladoria colaborativa do bairro.',
    minPosts: 1,
    minImpactScore: 4,
    minResolved: 0,
    minAccountDays: 0,
    tenureLabel: 'Qualquer tempo',
    accentTextClass: 'text-teal-700',
    showcaseSurfaceClass: 'bg-teal-50/50',
    showcaseBorderClass: 'border-teal-200/90',
    progressBarClass: 'bg-teal-600',
  },
  {
    tier: 2,
    title: 'Morador Ativo',
    shortTag: '30+ dias',
    subtitle: 'Participação recorrente apoiando vizinhos e acompanhando demandas.',
    minPosts: 3,
    minImpactScore: 15,
    minResolved: 0,
    minAccountDays: 30,
    tenureLabel: '1+ mês',
    accentTextClass: 'text-teal-800',
    showcaseSurfaceClass: 'bg-teal-50/75',
    showcaseBorderClass: 'border-teal-300/80',
    progressBarClass: 'bg-teal-700',
  },
  {
    tier: 3,
    title: 'Guardião do Bairro',
    shortTag: '6+ meses',
    subtitle: 'Histórico consistente de relatos úteis que ajudam a solucionar problemas.',
    minPosts: 8,
    minImpactScore: 50,
    minResolved: 2,
    minAccountDays: 180,
    tenureLabel: '6+ meses',
    accentTextClass: 'text-emerald-800',
    showcaseSurfaceClass: 'bg-emerald-50/65',
    showcaseBorderClass: 'border-emerald-300/90',
    progressBarClass: 'bg-emerald-700',
  },
  {
    tier: 4,
    title: 'Referência Urbana',
    shortTag: '1+ ano',
    subtitle: 'Um ano ou mais fortalecendo o mapa colaborativo e soluções na cidade.',
    minPosts: 15,
    minImpactScore: 120,
    minResolved: 5,
    minAccountDays: 365,
    tenureLabel: '1+ ano',
    accentTextClass: 'text-emerald-900',
    showcaseSurfaceClass: 'bg-gradient-to-br from-emerald-50/80 via-white to-amber-50/60',
    showcaseBorderClass: 'border-amber-300/90',
    progressBarClass: 'bg-gradient-to-r from-emerald-700 to-amber-500',
  },
  {
    tier: 5,
    title: 'Pilar da Cidade',
    shortTag: '2+ anos',
    subtitle: 'Veterania de dois anos ou mais com alto impacto comprovado na comunidade.',
    minPosts: 25,
    minImpactScore: 250,
    minResolved: 10,
    minAccountDays: 730,
    tenureLabel: '2+ anos',
    accentTextClass: 'text-amber-900',
    showcaseSurfaceClass: 'bg-gradient-to-br from-slate-900 via-slate-900 to-teal-950 text-white',
    showcaseBorderClass: 'border-amber-400/70',
    progressBarClass: 'bg-gradient-to-r from-amber-400 to-amber-500',
  },
];

export function parseCitizenTierNumber(value: unknown): CitizenTierNumber | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const n = Math.trunc(value);
  if (n === 0 || n === 1 || n === 2 || n === 3 || n === 4 || n === 5) {
    return n;
  }
  return undefined;
}

export function getCitizenTierDefinition(tier?: CitizenTierNumber | number): CitizenTierDefinition {
  const parsed = parseCitizenTierNumber(tier) ?? 0;
  return CITIZEN_TIER_DEFINITIONS[parsed] ?? CITIZEN_TIER_DEFINITIONS[0];
}

export function computeCitizenAccountAgeDays(createdAtIso?: string, nowMs = Date.now()): number {
  if (!createdAtIso) return 0;
  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs) || createdMs > nowMs) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / 86_400_000));
}

export function formatMemberTenureLabel(createdAtIso?: string, nowMs = Date.now()): string {
  const days = computeCitizenAccountAgeDays(createdAtIso, nowMs);
  if (days < 1) return 'Entrou hoje';
  if (days < 30) return `${days} ${days === 1 ? 'dia' : 'dias'} no app`;
  const years = Math.floor(days / 365);
  if (years >= 1) {
    return `${years} ${years === 1 ? 'ano' : 'anos'} de comunidade`;
  }
  const months = Math.max(1, Math.floor(days / 30));
  return `${months} ${months === 1 ? 'mês' : 'meses'} de comunidade`;
}

export interface CitizenProgressRequirement {
  key: 'posts' | 'impact' | 'resolved' | 'days';
  label: string;
  current: number;
  target: number;
  met: boolean;
}

export interface CitizenBadgeProgress {
  currentTier: CitizenTierNumber;
  definition: CitizenTierDefinition;
  nextDefinition: CitizenTierDefinition | null;
  accountAgeDays: number;
  tenureLabel: string;
  stats: {
    validPostsCount: number;
    resolvedCount: number;
    supportsGivenCount: number;
    impactScore: number;
  };
  progressPercent: number;
  requirements: CitizenProgressRequirement[];
  blockingHint: string | null;
}

export function evaluateCitizenTierFromMetrics(metrics: {
  validPostsCount: number;
  resolvedCount: number;
  impactScore: number;
  accountAgeDays: number;
}): CitizenTierNumber {
  for (let i = CITIZEN_TIER_DEFINITIONS.length - 1; i >= 1; i--) {
    const def = CITIZEN_TIER_DEFINITIONS[i];
    if (
      metrics.validPostsCount >= def.minPosts &&
      metrics.impactScore >= def.minImpactScore &&
      metrics.resolvedCount >= def.minResolved &&
      metrics.accountAgeDays >= def.minAccountDays
    ) {
      return def.tier;
    }
  }
  return 0;
}

export function computeLocalCitizenMetrics(input: {
  userReports: CivicReport[];
  userPetPosts: PetPost[];
  supportsGivenCount: number;
}): {
  validPostsCount: number;
  resolvedCount: number;
  supportsGivenCount: number;
  impactScore: number;
} {
  const validReports = input.userReports.filter((r) => !r.isSeed);
  const validPets = input.userPetPosts;

  const validPostsCount = validReports.length + validPets.length;
  const resolvedReports = validReports.filter((r) => r.status === 'Resolvido').length;
  const closedPets = validPets.filter(
    (p) => p.status === 'adopted' || p.status === 'rescued'
  ).length;
  const resolvedCount = resolvedReports + closedPets;

  let receivedSupportPoints = 0;
  for (const r of validReports) {
    // Author gets +1 for own initial confirmation automatically, so community supports = max(0, confirmations - 1)
    const communitySupports = Math.max(0, Math.trunc(Number(r.confirmations || 0)) - 1);
    receivedSupportPoints += Math.min(10, communitySupports);
  }
  for (const p of validPets) {
    const petSupports = Math.max(0, Math.trunc(Number(p.supportCount || 0)));
    receivedSupportPoints += Math.min(10, petSupports);
  }

  const supportsGivenCount = Math.max(0, Math.trunc(input.supportsGivenCount));
  const impactScore =
    validPostsCount * 4 +
    resolvedCount * 8 +
    supportsGivenCount +
    receivedSupportPoints;

  return {
    validPostsCount,
    resolvedCount,
    supportsGivenCount,
    impactScore,
  };
}

export const CITIZEN_BADGE_TEST_EVENT = 'olhonarua:citizen-badge-test-changed';
const SEEN_CITIZEN_TIER_KEY_PREFIX = 'olhonarua_seen_citizen_tier_v1_';
const BADGE_TEST_BASELINE_KEY_PREFIX = 'olhonarua_badge_test_baseline_v1_';

export interface CitizenBadgeTestBaseline {
  resetAtIso: string;
  baseSupportsGivenCount: number;
  excludedPostIds?: string[];
}

export function getSeenCitizenTier(uid?: string): CitizenTierNumber | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${SEEN_CITIZEN_TIER_KEY_PREFIX}${uid}`);
    if (raw === null) return null;
    const parsed = parseCitizenTierNumber(Number(raw));
    return parsed ?? null;
  } catch {
    return null;
  }
}

export function setSeenCitizenTier(uid: string, tier: CitizenTierNumber): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${SEEN_CITIZEN_TIER_KEY_PREFIX}${uid}`, String(tier));
  } catch {
    // Ignore localStorage restrictions
  }
}

export function getCitizenBadgeTestBaseline(uid?: string): CitizenBadgeTestBaseline | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${BADGE_TEST_BASELINE_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CitizenBadgeTestBaseline>;
    if (
      typeof parsed.resetAtIso === 'string' &&
      Number.isFinite(Date.parse(parsed.resetAtIso)) &&
      typeof parsed.baseSupportsGivenCount === 'number' &&
      Number.isFinite(parsed.baseSupportsGivenCount)
    ) {
      return {
        resetAtIso: parsed.resetAtIso,
        baseSupportsGivenCount: Math.max(0, Math.trunc(parsed.baseSupportsGivenCount)),
        excludedPostIds: Array.isArray(parsed.excludedPostIds)
          ? parsed.excludedPostIds.filter((id): id is string => typeof id === 'string')
          : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function notifyCitizenBadgeTestChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(CITIZEN_BADGE_TEST_EVENT));
  }
}

export function resetCitizenBadgeForTest(
  uid: string,
  currentSupportsGivenCount: number,
  excludedPostIds: string[] = []
): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    const baseline: CitizenBadgeTestBaseline = {
      resetAtIso: new Date().toISOString(),
      baseSupportsGivenCount: Math.max(0, Math.trunc(currentSupportsGivenCount)),
      excludedPostIds,
    };
    window.localStorage.setItem(`${BADGE_TEST_BASELINE_KEY_PREFIX}${uid}`, JSON.stringify(baseline));
    window.localStorage.setItem(`${SEEN_CITIZEN_TIER_KEY_PREFIX}${uid}`, '0');
    notifyCitizenBadgeTestChanged();
  } catch {
    // Ignore localStorage restrictions
  }
}

export function clearCitizenBadgeTestReset(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${BADGE_TEST_BASELINE_KEY_PREFIX}${uid}`);
    notifyCitizenBadgeTestChanged();
  } catch {
    // Ignore localStorage restrictions
  }
}

export function computeCitizenBadgeProgress(input: {
  uid?: string;
  serverBadge?: CitizenBadgeStats;
  userReports: CivicReport[];
  userPetPosts: PetPost[];
  supportsGivenCount: number;
  createdAt?: string;
  nowMs?: number;
}): CitizenBadgeProgress {
  const nowMs = input.nowMs ?? Date.now();
  const accountAgeDays = computeCitizenAccountAgeDays(input.createdAt, nowMs);
  const tenureLabel = formatMemberTenureLabel(input.createdAt, nowMs);

  const testBaseline = input.uid ? getCitizenBadgeTestBaseline(input.uid) : null;
  const resetAtMs = testBaseline ? Date.parse(testBaseline.resetAtIso) : NaN;
  const excludedSet =
    testBaseline?.excludedPostIds ? new Set(testBaseline.excludedPostIds) : null;

  const scopedReports = testBaseline
    ? input.userReports.filter((r) =>
        excludedSet
          ? !excludedSet.has(r.id)
          : Number.isFinite(resetAtMs) && Date.parse(r.createdAt) >= resetAtMs
      )
    : input.userReports;
  const scopedPets = testBaseline
    ? input.userPetPosts.filter((p) =>
        excludedSet
          ? !excludedSet.has(p.id)
          : Number.isFinite(resetAtMs) && Date.parse(p.createdAt) >= resetAtMs
      )
    : input.userPetPosts;
  const scopedSupports = testBaseline
    ? Math.max(0, input.supportsGivenCount - testBaseline.baseSupportsGivenCount)
    : input.supportsGivenCount;

  const localMetrics = computeLocalCitizenMetrics({
    userReports: scopedReports,
    userPetPosts: scopedPets,
    supportsGivenCount: scopedSupports,
  });

  // Authoritative server stats win once populated, unless an admin test baseline is active
  const mergedStats = testBaseline
    ? localMetrics
    : {
        validPostsCount: Math.max(
          localMetrics.validPostsCount,
          input.serverBadge?.validPostsCount ?? 0
        ),
        resolvedCount: Math.max(
          localMetrics.resolvedCount,
          input.serverBadge?.resolvedCount ?? 0
        ),
        supportsGivenCount: Math.max(
          localMetrics.supportsGivenCount,
          input.serverBadge?.supportsGivenCount ?? 0
        ),
        impactScore: Math.max(
          localMetrics.impactScore,
          input.serverBadge?.impactScore ?? 0
        ),
      };

  const computedTier = evaluateCitizenTierFromMetrics({
    ...mergedStats,
    accountAgeDays,
  });

  const serverTier = testBaseline ? 0 : (input.serverBadge?.tier ?? 0);
  const currentTier = (Math.max(computedTier, serverTier) as CitizenTierNumber);
  const definition = getCitizenTierDefinition(currentTier);
  const nextDefinition =
    currentTier < 5 ? CITIZEN_TIER_DEFINITIONS[currentTier + 1] : null;

  if (!nextDefinition) {
    return {
      currentTier,
      definition,
      nextDefinition: null,
      accountAgeDays,
      tenureLabel,
      stats: mergedStats,
      progressPercent: 100,
      requirements: [],
      blockingHint: null,
    };
  }

  const requirements: CitizenProgressRequirement[] = [
    {
      key: 'posts',
      label: 'Publicações válidas',
      current: mergedStats.validPostsCount,
      target: nextDefinition.minPosts,
      met: mergedStats.validPostsCount >= nextDefinition.minPosts,
    },
    {
      key: 'impact',
      label: 'Pontos de impacto',
      current: mergedStats.impactScore,
      target: nextDefinition.minImpactScore,
      met: mergedStats.impactScore >= nextDefinition.minImpactScore,
    },
  ];

  if (nextDefinition.minResolved > 0) {
    requirements.push({
      key: 'resolved',
      label: 'Soluções concluídas',
      current: mergedStats.resolvedCount,
      target: nextDefinition.minResolved,
      met: mergedStats.resolvedCount >= nextDefinition.minResolved,
    });
  }

  if (nextDefinition.minAccountDays > 0) {
    requirements.push({
      key: 'days',
      label: 'Tempo de comunidade',
      current: accountAgeDays,
      target: nextDefinition.minAccountDays,
      met: accountAgeDays >= nextDefinition.minAccountDays,
    });
  }

  const ratios = requirements.map((req) =>
    req.target <= 0 ? 1 : Math.min(1, req.current / req.target)
  );
  const avgRatio = ratios.reduce((acc, val) => acc + val, 0) / Math.max(1, ratios.length);
  const progressPercent = Math.max(
    mergedStats.validPostsCount > 0 ? 8 : 0,
    Math.min(99, Math.round(avgRatio * 100))
  );

  const unmet = requirements.filter((req) => !req.met);
  let blockingHint: string | null = null;
  if (unmet.length === 1 && unmet[0].key === 'days') {
    const remainingDays = Math.max(1, unmet[0].target - unmet[0].current);
    blockingHint = `Metas de participação cumpridas — faltam ${remainingDays} ${
      remainingDays === 1 ? 'dia' : 'dias'
    } de comunidade para desbloquear ${nextDefinition.title}.`;
  } else if (currentTier === 0) {
    blockingHint = 'Publique sua primeira ocorrência urbana ou alerta Pet para conquistar Primeiro Olhar.';
  } else if (unmet.length > 0) {
    const parts = unmet.map((u) => {
      const diff = Math.max(1, u.target - u.current);
      if (u.key === 'posts') return `${diff} ${diff === 1 ? 'publicação' : 'publicações'}`;
      if (u.key === 'impact') return `${diff} pts de impacto`;
      if (u.key === 'resolved') return `${diff} ${diff === 1 ? 'solução' : 'soluções'}`;
      return `${diff} ${diff === 1 ? 'dia' : 'dias'} de comunidade`;
    });
    blockingHint = `Para ${nextDefinition.title}: faltam ${parts.join(', ')}.`;
  }

  return {
    currentTier,
    definition,
    nextDefinition,
    accountAgeDays,
    tenureLabel,
    stats: mergedStats,
    progressPercent,
    requirements,
    blockingHint,
  };
}
