import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  AdminAccessInfo,
  LocalSponsor,
  ReportCategory,
  SPONSOR_BOOST_WEIGHTS,
  SponsorBoostTier,
  SponsorScopeType,
  SponsorStatus,
} from '../types/report';
import { db, functions, IS_CLOUD_FUNCTIONS_ENABLED } from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  dedupeInFlight,
  executeWithResilience,
  isFirestoreBlocked,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';

const CACHE_TTL_MS = 10 * 60 * 1000;
const SESSION_SEEN_IMPRESSIONS_KEY = 'olhonarua_seen_sponsor_impressions_v1';

interface CachedEntry {
  expiresAt: number;
  sponsors: LocalSponsor[];
}

const eligibleSponsorsCache = new Map<string, CachedEntry>();
const pendingImpressionIds = new Set<string>();
let impressionFlushTimer: number | null = null;
let hasBoundVisibilityFlush = false;

const PT_BR_PREFIX_EXPANSIONS: Record<string, string> = {
  jd: 'jardim',
  jdm: 'jardim',
  vl: 'vila',
  pq: 'parque',
  prq: 'parque',
  cj: 'conjunto',
  conj: 'conjunto',
  st: 'santo',
  sta: 'santa',
  sto: 'santo',
  av: 'avenida',
  r: 'rua',
  pca: 'praca',
  pc: 'praca',
  ns: 'nossa senhora',
};

export function normalizeNeighborhoodKey(raw?: string | null): string {
  if (!raw) return '';
  const stripped = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,;:/\\_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return '';

  return stripped
    .split(' ')
    .map((token) => PT_BR_PREFIX_EXPANSIONS[token] ?? token)
    .join(' ')
    .slice(0, 80);
}

export function parseNeighborhoodsInput(
  rawList: string,
  fallbackPrimary?: string
): { display: string[]; keys: string[] } {
  const parts = rawList
    .split(/[,;\n]+/)
    .map((item) => item.trim().slice(0, 80))
    .filter(Boolean);

  if (parts.length === 0 && fallbackPrimary && fallbackPrimary.trim()) {
    parts.push(fallbackPrimary.trim().slice(0, 80));
  }

  const display: string[] = [];
  const keys: string[] = [];
  const seenKeys = new Set<string>();

  for (const part of parts) {
    const key = normalizeNeighborhoodKey(part);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    display.push(part);
    keys.push(key);
    if (display.length >= 30) break;
  }

  return { display, keys };
}

export function getEffectiveSponsorScope(sponsor: LocalSponsor): SponsorScopeType {
  return sponsor.scopeType ?? 'city';
}

export function getEffectiveBoostTier(sponsor: LocalSponsor): SponsorBoostTier {
  if (sponsor.boostTier) return sponsor.boostTier;
  const scope = getEffectiveSponsorScope(sponsor);
  if (scope === 'national') return 'national_boost';
  if (scope === 'state') return 'state_boost';
  return 'local_standard';
}

export function getDefaultBoostWeight(tier: SponsorBoostTier): number {
  return SPONSOR_BOOST_WEIGHTS[tier] ?? SPONSOR_BOOST_WEIGHTS.local_standard;
}

export function parseScheduleTimestamp(
  raw: string | undefined,
  endOfDay: boolean
): number | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const suffix = endOfDay ? 'T23:59:59.999' : 'T00:00:00.000';
    const ms = new Date(`${trimmed}${suffix}`).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = new Date(trimmed).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function toDateTimeLocalInputValue(
  raw?: string,
  fallbackEndOfDay = false
): string {
  const ms = parseScheduleTimestamp(raw, fallbackEndOfDay);
  if (ms === null) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateTimeLocalInputValue(localVal: string): string | null {
  const trimmed = localVal.trim();
  if (!trimmed) return null;
  const ms = parseScheduleTimestamp(trimmed, false);
  if (ms === null) return null;
  return new Date(ms).toISOString();
}

export interface SponsorCountdownInfo {
  phase: 'until_start' | 'until_end' | 'expired';
  targetMs: number;
  remainingMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  compactLabel: string;
  isUrgent: boolean;
}

export function formatRemainingDuration(remainingMs: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  compactLabel: string;
} {
  const safeMs = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(safeMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  let compactLabel: string;
  if (days > 0) {
    compactLabel = `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  } else if (hours > 0) {
    compactLabel = `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
  } else {
    compactLabel = `${pad(minutes)}m ${pad(seconds)}s`;
  }

  return { days, hours, minutes, seconds, compactLabel };
}

export function getSponsorCountdown(
  sponsor: Pick<LocalSponsor, 'status' | 'startsAt' | 'endsAt'>,
  nowMs = Date.now()
): SponsorCountdownInfo | null {
  const startMs = parseScheduleTimestamp(sponsor.startsAt, false);
  const endMs = parseScheduleTimestamp(sponsor.endsAt, true);

  if (endMs !== null && nowMs >= endMs) {
    return {
      phase: 'expired',
      targetMs: endMs,
      remainingMs: 0,
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      compactLabel: '00m 00s',
      isUrgent: true,
    };
  }

  if (startMs !== null && nowMs < startMs) {
    const remainingMs = startMs - nowMs;
    const parts = formatRemainingDuration(remainingMs);
    return {
      phase: 'until_start',
      targetMs: startMs,
      remainingMs,
      ...parts,
      isUrgent: false,
    };
  }

  if (endMs !== null) {
    const remainingMs = endMs - nowMs;
    const parts = formatRemainingDuration(remainingMs);
    return {
      phase: 'until_end',
      targetMs: endMs,
      remainingMs,
      ...parts,
      isUrgent: remainingMs <= 2 * 60 * 60 * 1000,
    };
  }

  return null;
}

export function getNextSponsorTransitionMs(
  sponsors: LocalSponsor[],
  nowMs = Date.now()
): number | null {
  let nextMs: number | null = null;
  for (const s of sponsors) {
    if (s.status === 'paused' || s.status === 'expired') continue;
    const startMs = parseScheduleTimestamp(s.startsAt, false);
    const endMs = parseScheduleTimestamp(s.endsAt, true);
    if (startMs !== null && startMs > nowMs) {
      nextMs = nextMs === null ? startMs : Math.min(nextMs, startMs);
    }
    if (endMs !== null && endMs > nowMs) {
      nextMs = nextMs === null ? endMs : Math.min(nextMs, endMs);
    }
  }
  return nextMs;
}

export function computeEffectiveSponsorStatus(
  sponsor: LocalSponsor,
  nowMs = Date.now()
): SponsorStatus {
  if (sponsor.status === 'paused') return 'paused';

  const endMs = parseScheduleTimestamp(sponsor.endsAt, true);
  if (endMs !== null && nowMs >= endMs) {
    return 'expired';
  }

  const startMs = parseScheduleTimestamp(sponsor.startsAt, false);
  if (startMs !== null && nowMs < startMs) {
    return 'scheduled';
  }

  if (sponsor.status === 'expired') return 'expired';
  if (sponsor.status === 'scheduled' && !sponsor.startsAt) return 'scheduled';

  return 'active';
}

export function computeSponsorCtr(
  sponsor: Pick<LocalSponsor, 'impressions' | 'clicks'>
): number {
  const impressions = typeof sponsor.impressions === 'number' ? sponsor.impressions : 0;
  const clicks = typeof sponsor.clicks === 'number' ? sponsor.clicks : 0;
  if (impressions <= 0) return 0;
  return Math.min(100, (clicks / impressions) * 100);
}

function toIsoDate(value: unknown): string | undefined {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return undefined;
}

export function mapSponsorDoc(id: string, data: Record<string, unknown>): LocalSponsor {
  const validScope =
    data.scopeType === 'neighborhood' ||
    data.scopeType === 'city' ||
    data.scopeType === 'state' ||
    data.scopeType === 'national'
      ? data.scopeType
      : undefined;

  const validBoost =
    data.boostTier === 'local_standard' ||
    data.boostTier === 'city_boost' ||
    data.boostTier === 'state_boost' ||
    data.boostTier === 'national_boost'
      ? data.boostTier
      : undefined;

  const validStatus =
    data.status === 'active' ||
    data.status === 'paused' ||
    data.status === 'scheduled' ||
    data.status === 'expired'
      ? data.status
      : undefined;

  const targetNeighborhoods = Array.isArray(data.targetNeighborhoods)
    ? data.targetNeighborhoods.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : undefined;

  const neighborhoodKeys = Array.isArray(data.neighborhoodKeys)
    ? data.neighborhoodKeys.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    : undefined;

  const targetStateUFs = Array.isArray(data.targetStateUFs)
    ? data.targetStateUFs
        .filter((v): v is string => typeof v === 'string' && /^[A-Z]{2}$/.test(v.trim().toUpperCase()))
        .map((v) => v.trim().toUpperCase())
    : undefined;

  const targetCategories = Array.isArray(data.targetCategories)
    ? data.targetCategories.filter((v): v is ReportCategory => typeof v === 'string')
    : undefined;

  return {
    id,
    cityId: String(data.cityId || 'global'),
    cityState:
      typeof data.cityState === 'string' && /^[A-Z]{2}$/.test(data.cityState.trim().toUpperCase())
        ? data.cityState.trim().toUpperCase()
        : undefined,
    scopeType: validScope,
    targetNeighborhoods,
    neighborhoodKeys,
    targetStateUFs,
    targetCategories,
    boostTier: validBoost,
    priorityWeight: typeof data.priorityWeight === 'number' ? data.priorityWeight : undefined,
    status: validStatus,
    startsAt: typeof data.startsAt === 'string' ? data.startsAt : undefined,
    endsAt: typeof data.endsAt === 'string' ? data.endsAt : undefined,
    showCountdown: data.showCountdown === true ? true : undefined,
    isOfficialSponsor: data.isOfficialSponsor === true ? true : undefined,
    businessName: String(data.businessName || ''),
    segment: String(data.segment || ''),
    neighborhood: String(data.neighborhood || ''),
    message: String(data.message || ''),
    offerText: String(data.offerText || ''),
    contactLabel: String(data.contactLabel || ''),
    mediaType:
      data.mediaType === 'image' || data.mediaType === 'video' ? data.mediaType : undefined,
    mediaUrl: typeof data.mediaUrl === 'string' ? data.mediaUrl : undefined,
    logoUrl: typeof data.logoUrl === 'string' ? data.logoUrl : undefined,
    actionUrl: typeof data.actionUrl === 'string' ? data.actionUrl : undefined,
    whatsappUrl: typeof data.whatsappUrl === 'string' ? data.whatsappUrl : undefined,
    websiteUrl: typeof data.websiteUrl === 'string' ? data.websiteUrl : undefined,
    socialUrl: typeof data.socialUrl === 'string' ? data.socialUrl : undefined,
    impressions: typeof data.impressions === 'number' ? data.impressions : 0,
    clicks: typeof data.clicks === 'number' ? data.clicks : 0,
    createdAt: toIsoDate(data.createdAt),
    updatedAt: toIsoDate(data.updatedAt),
  };
}

export function invalidateSponsorCache(): void {
  eligibleSponsorsCache.clear();
  firestoreCache.invalidateSponsorsPrefix();
}

async function runSponsorQueryWithFallback(
  orderedConstraints: Parameters<typeof query>[1][],
  fallbackConstraints: Parameters<typeof query>[1][]
): Promise<LocalSponsor[]> {
  if (isFirestoreBlocked()) return [];
  const sponsorsCol = collection(db, 'sponsors');
  try {
    const snap = await executeWithResilience('sponsorService.query', () =>
      getDocs(query(sponsorsCol, ...orderedConstraints))
    );
    trackFirestoreDocsRead('sponsorService.query', snap.size);
    return snap.docs.map((d) => mapSponsorDoc(d.id, d.data() as Record<string, unknown>));
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'failed-precondition') {
      try {
        const snap = await executeWithResilience('sponsorService.fallbackQuery', () =>
          getDocs(query(sponsorsCol, ...fallbackConstraints))
        );
        trackFirestoreDocsRead('sponsorService.fallbackQuery', snap.size);
        return snap.docs.map((d) => mapSponsorDoc(d.id, d.data() as Record<string, unknown>));
      } catch {
        return [];
      }
    }
    return [];
  }
}

export interface EligibleSponsorsQueryParams {
  cityId: string;
  cityState: string;
}

export interface RankSponsorsContext {
  cityId: string;
  cityState: string;
  userNeighborhood?: string;
  dominantNeighborhood?: string;
  activeCategory?: ReportCategory | 'Todos';
}

export const sponsorService = {
  /**
   * Busca anúncios elegíveis para a cidade atual em 3 camadas enxutas + TTL curto:
   * 1) Bairro/Cidade (`cityId == cityId`, preservando documentos legados sem `status`/`scopeType`)
   * 2) Estadual (`scopeType == 'state'`, `status == 'active'`, `targetStateUFs array-contains UF`)
   * 3) Nacional / Multi-Estado (`scopeType == 'national'`, `status == 'active'`)
   */
  async getEligibleSponsorsForCity({
    cityId,
    cityState,
  }: EligibleSponsorsQueryParams): Promise<LocalSponsor[]> {
    const cleanCityId = cityId.trim().toLowerCase();
    const cleanUf = cityState.trim().toUpperCase();
    const cacheKey = `${cleanCityId}__${cleanUf}`;

    const nowCheckMs = Date.now();
    const cached = eligibleSponsorsCache.get(cacheKey);
    if (cached && cached.expiresAt > nowCheckMs) {
      trackFirestoreCacheHit('sponsorService.getEligibleSponsorsForCity');
      return cached.sponsors.filter(
        (sponsor) => computeEffectiveSponsorStatus(sponsor, nowCheckMs) === 'active'
      );
    }

    const persisted = firestoreCache.readSponsors(cacheKey, isFirestoreBlocked());
    if (persisted) {
      trackFirestoreCacheHit('sponsorService.getEligibleSponsorsForCity.persistent');
      eligibleSponsorsCache.set(cacheKey, {
        expiresAt: nowCheckMs + CACHE_TTL_MS,
        sponsors: persisted,
      });
      return persisted.filter(
        (sponsor) => computeEffectiveSponsorStatus(sponsor, nowCheckMs) === 'active'
      );
    }

    if (isFirestoreBlocked()) {
      return [];
    }

    return dedupeInFlight(
      `sponsors:${cacheKey}`,
      'sponsorService.getEligibleSponsorsForCity',
      async () => {
        const [localDocs, stateDocs, nationalDocs] = await Promise.all([
          runSponsorQueryWithFallback(
            [where('cityId', '==', cleanCityId), orderBy('createdAt', 'desc'), limit(20)],
            [where('cityId', '==', cleanCityId), limit(20)]
          ),
          /^[A-Z]{2}$/.test(cleanUf)
            ? runSponsorQueryWithFallback(
                [
                  where('status', '==', 'active'),
                  where('scopeType', '==', 'state'),
                  where('targetStateUFs', 'array-contains', cleanUf),
                  orderBy('createdAt', 'desc'),
                  limit(12),
                ],
                [
                  where('status', '==', 'active'),
                  where('scopeType', '==', 'state'),
                  where('targetStateUFs', 'array-contains', cleanUf),
                  limit(12),
                ]
              )
            : Promise.resolve([]),
          runSponsorQueryWithFallback(
            [
              where('status', '==', 'active'),
              where('scopeType', '==', 'national'),
              orderBy('createdAt', 'desc'),
              limit(8),
            ],
            [
              where('status', '==', 'active'),
              where('scopeType', '==', 'national'),
              limit(8),
            ]
          ),
        ]);

        const merged = new Map<string, LocalSponsor>();
        for (const s of [...localDocs, ...stateDocs, ...nationalDocs]) {
          if (!merged.has(s.id)) {
            merged.set(s.id, s);
          }
        }

        const nowMs = Date.now();
        const eligible = Array.from(merged.values()).filter((sponsor) => {
          if (computeEffectiveSponsorStatus(sponsor, nowMs) !== 'active') return false;
          const scope = getEffectiveSponsorScope(sponsor);
          if (scope === 'state') {
            if (!sponsor.targetStateUFs || sponsor.targetStateUFs.length === 0) {
              return sponsor.cityState === cleanUf || sponsor.cityId === cleanCityId;
            }
            return sponsor.targetStateUFs.includes(cleanUf);
          }
          if (scope === 'national') {
            if (sponsor.targetStateUFs && sponsor.targetStateUFs.length > 0) {
              return sponsor.targetStateUFs.includes(cleanUf);
            }
            return true;
          }
          return sponsor.cityId === cleanCityId;
        });

        eligibleSponsorsCache.set(cacheKey, {
          expiresAt: nowMs + CACHE_TTL_MS,
          sponsors: eligible,
        });
        firestoreCache.writeSponsors(cacheKey, eligible);

        return eligible;
      }
    );
  },

  /**
   * Lista campanhas visíveis no Painel Administrativo:
   * - Admin Local (regional_moderator): apenas campanhas de bairro/cidade dos municípios autorizados
   * - Admin Estadual (state_admin): campanhas locais e estaduais apenas dos estados (UFs) autorizados
   * - Super Admin: campanhas da cidade + todas as campanhas Estaduais e Nacionais
   */
  async getAdminSponsorsForScope(
    cityId: string,
    access: AdminAccessInfo | null
  ): Promise<LocalSponsor[]> {
    if (!access) return [];
    const cleanCityId = cityId.trim().toLowerCase();
    const cleanCityUf = cleanCityId.match(/-([a-z]{2})$/)?.[1]?.toUpperCase() ?? '';
    const isSuperAdmin = access.role === 'super_admin';
    const isStateAdmin = access.role === 'state_admin';

    if (!isSuperAdmin && !isStateAdmin) {
      if (access.cityIds.length === 0) return [];
      const localDocs = await runSponsorQueryWithFallback(
        [
          where('cityId', 'in', access.cityIds.slice(0, 10)),
          orderBy('createdAt', 'desc'),
          limit(40),
        ],
        [where('cityId', 'in', access.cityIds.slice(0, 10)), limit(40)]
      );
      return localDocs
        .filter((s) => {
          const scope = getEffectiveSponsorScope(s);
          return scope === 'neighborhood' || scope === 'city';
        })
        .sort((a, b) => {
          const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
          const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
          return bTime - aTime;
        });
    }

    if (isStateAdmin) {
      const authorizedUFs = access.stateUFs.map((u) => u.trim().toUpperCase()).filter(Boolean);
      if (authorizedUFs.length === 0) return [];
      const canSeeSelectedCity = cleanCityUf && authorizedUFs.includes(cleanCityUf);

      const [selectedCityDocs, ufCityDocs, stateDocs] = await Promise.all([
        canSeeSelectedCity
          ? runSponsorQueryWithFallback(
              [where('cityId', '==', cleanCityId), orderBy('createdAt', 'desc'), limit(40)],
              [where('cityId', '==', cleanCityId), limit(40)]
            )
          : Promise.resolve([]),
        runSponsorQueryWithFallback(
          [
            where('cityState', 'in', authorizedUFs.slice(0, 10)),
            orderBy('createdAt', 'desc'),
            limit(40),
          ],
          [where('cityState', 'in', authorizedUFs.slice(0, 10)), limit(40)]
        ),
        runSponsorQueryWithFallback(
          [where('scopeType', '==', 'state'), orderBy('createdAt', 'desc'), limit(40)],
          [where('scopeType', '==', 'state'), limit(40)]
        ),
      ]);

      const merged = new Map<string, LocalSponsor>();
      for (const s of [...selectedCityDocs, ...ufCityDocs, ...stateDocs]) {
        const scope = getEffectiveSponsorScope(s);
        if (scope === 'national') continue;
        if (scope === 'state') {
          const targetUFs = s.targetStateUFs ?? [];
          const hasAuthorizedUf =
            targetUFs.length > 0
              ? targetUFs.some((uf) => authorizedUFs.includes(uf.toUpperCase()))
              : Boolean(s.cityState && authorizedUFs.includes(s.cityState.toUpperCase()));
          if (!hasAuthorizedUf) continue;
        } else {
          const sponsorUf =
            s.cityState?.toUpperCase() ||
            s.cityId.match(/-([a-z]{2})$/i)?.[1]?.toUpperCase() ||
            '';
          if (!sponsorUf || !authorizedUFs.includes(sponsorUf)) continue;
        }

        if (!merged.has(s.id)) {
          merged.set(s.id, s);
        }
      }

      return Array.from(merged.values()).sort((a, b) => {
        const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
        return bTime - aTime;
      });
    }

    const [cityDocs, stateDocs, nationalDocs] = await Promise.all([
      runSponsorQueryWithFallback(
        [where('cityId', '==', cleanCityId), orderBy('createdAt', 'desc'), limit(40)],
        [where('cityId', '==', cleanCityId), limit(40)]
      ),
      runSponsorQueryWithFallback(
        [where('scopeType', '==', 'state'), orderBy('createdAt', 'desc'), limit(40)],
        [where('scopeType', '==', 'state'), limit(40)]
      ),
      runSponsorQueryWithFallback(
        [where('scopeType', '==', 'national'), orderBy('createdAt', 'desc'), limit(40)],
        [where('scopeType', '==', 'national'), limit(40)]
      ),
    ]);

    const merged = new Map<string, LocalSponsor>();
    for (const s of [...cityDocs, ...stateDocs, ...nationalDocs]) {
      if (!merged.has(s.id)) {
        merged.set(s.id, s);
      }
    }

    return Array.from(merged.values()).sort((a, b) => {
      const aTime = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const bTime = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return bTime - aTime;
    });
  },

  /**
   * Ranqueia anúncios combinando peso do impulsionamento, proximidade de bairro,
   * afinidade com a categoria filtrada e regra de equilíbrio de vitrine (2 locais : 1 estadual/nacional).
   */
  rankSponsorsWithBoost(
    sponsors: LocalSponsor[],
    context: RankSponsorsContext
  ): LocalSponsor[] {
    const userKey = normalizeNeighborhoodKey(context.userNeighborhood);
    const dominantKey = normalizeNeighborhoodKey(context.dominantNeighborhood);

    const getSponsorNeighborhoodKeys = (sponsor: LocalSponsor): string[] => {
      const candidateKeys = new Set<string>();
      const primaryKey = normalizeNeighborhoodKey(sponsor.neighborhood);
      if (primaryKey) candidateKeys.add(primaryKey);
      for (const k of sponsor.neighborhoodKeys ?? []) {
        const norm = normalizeNeighborhoodKey(k);
        if (norm) candidateKeys.add(norm);
      }
      for (const n of sponsor.targetNeighborhoods ?? []) {
        const norm = normalizeNeighborhoodKey(n);
        if (norm) candidateKeys.add(norm);
      }
      return Array.from(candidateKeys);
    };

    const matchesNeighborhoodStrictly = (keyArr: string[], targetKey: string): boolean => {
      if (!targetKey || keyArr.length === 0) return false;
      if (keyArr.includes(targetKey)) return true;
      return keyArr.some(
        (k) =>
          targetKey.startsWith(`${k} `) ||
          targetKey.endsWith(` ${k}`) ||
          k.startsWith(`${targetKey} `) ||
          k.endsWith(` ${targetKey}`)
      );
    };

    // Anúncios configurados como "Apenas Bairro" só aparecem quando o bairro do usuário
    // está identificado (via GPS, perfil ou filtro do feed) e corresponde ao(s) bairro(s)-alvo.
    const eligibleSponsors = sponsors.filter((sponsor) => {
      const scope = getEffectiveSponsorScope(sponsor);
      if (scope !== 'neighborhood') return true;
      const keyArr = getSponsorNeighborhoodKeys(sponsor);
      return matchesNeighborhoodStrictly(keyArr, userKey);
    });

    if (eligibleSponsors.length <= 1) return eligibleSponsors;

    const scored = eligibleSponsors.map((sponsor) => {
      const scope = getEffectiveSponsorScope(sponsor);
      const tier = getEffectiveBoostTier(sponsor);
      const baseWeight =
        typeof sponsor.priorityWeight === 'number'
          ? sponsor.priorityWeight
          : getDefaultBoostWeight(tier);

      let score = baseWeight;

      if (scope === 'neighborhood' || scope === 'city') {
        const keyArr = getSponsorNeighborhoodKeys(sponsor);
        const matchesExactUser = Boolean(userKey && keyArr.includes(userKey));
        const matchesBoundaryUser = Boolean(
          userKey && !matchesExactUser && matchesNeighborhoodStrictly(keyArr, userKey)
        );
        const matchesDominant = Boolean(dominantKey && keyArr.includes(dominantKey));

        if (matchesExactUser) {
          score += scope === 'neighborhood' ? 75 : 55;
        } else if (matchesBoundaryUser) {
          score += 45;
        } else if (matchesDominant) {
          score += 25;
        }
      }

      if (
        context.activeCategory &&
        context.activeCategory !== 'Todos' &&
        sponsor.targetCategories &&
        sponsor.targetCategories.includes(context.activeCategory)
      ) {
        score += 35;
      }

      if (sponsor.mediaUrl) {
        score += 2;
      }

      return { sponsor, scope, score };
    });

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const aTime = new Date(a.sponsor.createdAt || 0).getTime();
      const bTime = new Date(b.sponsor.createdAt || 0).getTime();
      return bTime - aTime;
    });

    const localPool = scored
      .filter((item) => item.scope === 'neighborhood' || item.scope === 'city')
      .map((item) => item.sponsor);
    const broadPool = scored
      .filter((item) => item.scope === 'state' || item.scope === 'national')
      .map((item) => item.sponsor);

    // Equilíbrio de vitrine: até 2 locais para 1 estadual/nacional
    const balanced: LocalSponsor[] = [];
    let li = 0;
    let bi = 0;

    while (li < localPool.length || bi < broadPool.length) {
      for (let k = 0; k < 2 && li < localPool.length; k += 1) {
        balanced.push(localPool[li]);
        li += 1;
      }
      if (bi < broadPool.length) {
        balanced.push(broadPool[bi]);
        bi += 1;
      }
    }

    return balanced;
  },

  /**
   * Enfileira impressão única na sessão para envio em lote à Cloud Function
   * (evita flood de gravações por rolagem/troca rápida no carrossel).
   */
  queueSponsorImpression(sponsorId: string): void {
    if (!sponsorId || sponsorId === 'generic-sponsor' || sponsorId.startsWith('sp-')) {
      return;
    }
    if (!IS_CLOUD_FUNCTIONS_ENABLED) return;

    try {
      const raw = window.sessionStorage.getItem(SESSION_SEEN_IMPRESSIONS_KEY);
      const seenList: string[] = raw ? JSON.parse(raw) : [];
      if (Array.isArray(seenList) && seenList.includes(sponsorId)) {
        return;
      }
      const nextSeen = Array.isArray(seenList) ? [...seenList, sponsorId].slice(-100) : [sponsorId];
      window.sessionStorage.setItem(SESSION_SEEN_IMPRESSIONS_KEY, JSON.stringify(nextSeen));
    } catch {
      // Fallback silencioso se sessionStorage estiver bloqueado
    }

    pendingImpressionIds.add(sponsorId);

    if (!hasBoundVisibilityFlush && typeof document !== 'undefined') {
      hasBoundVisibilityFlush = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          void this.flushSponsorImpressions();
        }
      });
    }

    if (pendingImpressionIds.size >= 10) {
      void this.flushSponsorImpressions();
      return;
    }

    if (impressionFlushTimer === null && typeof window !== 'undefined') {
      impressionFlushTimer = window.setTimeout(() => {
        impressionFlushTimer = null;
        void this.flushSponsorImpressions();
      }, 2500);
    }
  },

  async flushSponsorImpressions(): Promise<void> {
    if (impressionFlushTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(impressionFlushTimer);
      impressionFlushTimer = null;
    }
    if (pendingImpressionIds.size === 0 || !IS_CLOUD_FUNCTIONS_ENABLED) return;

    const batchIds = Array.from(pendingImpressionIds).slice(0, 15);
    batchIds.forEach((id) => pendingImpressionIds.delete(id));

    try {
      const callTrack = httpsCallable<{ sponsorIds: string[] }, { ok: boolean }>(
        functions,
        'trackSponsorImpressions'
      );
      await callTrack({ sponsorIds: batchIds });
    } catch {
      // Telemetria não bloqueante
    }
  },
};
