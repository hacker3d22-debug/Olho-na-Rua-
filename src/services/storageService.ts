import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  Query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  getDaysOpen,
  getOutageCoverageRank,
  isUtilityOutageCategory,
  promoteOutageCoverage,
  REPORT_CATEGORIES,
  slugifyCityId,
} from '../constants/categories';
import { DEFAULT_CITIES, LOCAL_SPONSORS, SEED_REPORTS } from '../data/seedData';
import {
  AbuseReason,
  AffectedStreetEntry,
  ArchivedCityStats,
  CityInfo,
  CityStats,
  CityStatsDocument,
  CivicReport,
  CommentReplyTarget,
  JoinOutageOutcome,
  LocalSponsor,
  OutageCoverageScope,
  RATE_LIMIT_CONFIG,
  RateLimitBucket,
  ReportCategory,
  ReportComment,
  ReportStatus,
  ResolutionBuckets,
  StreetGeometrySegment,
  StreetParticipantEntry,
  UrgencyLevel,
  UserProfile,
  VerifiedAccountType,
} from '../types/report';
import { httpsCallable } from 'firebase/functions';
import { parseCitizenTierNumber } from '../utils/citizenBadges';
import { sanitizeReplyToTarget } from '../utils/commentThreads';
import {
  encodeGeohash,
  GeoBounds,
  getViewportGeohashPrefixes,
  isCoordInsideBounds,
} from '../utils/geohash';
import { deleteStorageAssetByUrl } from './imageService';
import {
  db,
  functions,
  handleFirestoreError,
  IS_CLOUD_FUNCTIONS_ENABLED,
  OperationType,
} from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  acquireSharedListener,
  dedupeInFlight,
  executeWithResilience,
  isFirestoreBlocked,
  isQuotaResourceError,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';

const STORAGE_KEYS = {
  SEED_REPORTS: 'olhonarua_seed_reports_v2',
  SELECTED_CITY: 'olhonarua_selected_city_v1',
  SAVED_CITIES: 'olhonarua_cities_v1',
  SEED_CONFIRMED_REPORTS: 'olhonarua_seed_confirmed_reports_v2',
  SEED_CONFIRMED_RESOLUTIONS: 'olhonarua_seed_confirmed_resolutions_v2',
  SEED_STREET_PARTICIPANTS: 'olhonarua_seed_street_participants_v1',
  LOCAL_RATE_LIMITS: 'olhonarua_rate_limits_v1',
  SEED_ABUSE_FLAGS: 'olhonarua_seed_abuse_flags_v1',
};

const ADMIN_EMAIL_LOWER = 'hacker3d22@gmail.com';
const DISCOVERY_REPORTS_CACHE_TTL_MS = 5 * 60 * 1000;
const discoveryReportsCache = new Map<
  string,
  { fetchedAt: number; reports: CivicReport[]; hasSameStateMatches: boolean }
>();

export const IS_SEED_DATA_ENABLED =
  import.meta.env.VITE_ENABLE_SEED_DATA === 'true' ||
  (import.meta.env.DEV && import.meta.env.VITE_ENABLE_SEED_DATA !== 'false');

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function normalizeStreetKey(address: string): string {
  const cleaned = address
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Strip trailing house numbers separated by comma or nº/n° (preserves "Rua 15 de Novembro")
    .replace(/(?:,\s*(?:n[o°.]?\s*)?\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?|\s+n[o°.]\s*\d+[a-z]?)\s*$/i, '')
    // Normalize common Brazilian thoroughfare prefixes
    .replace(/^r\.?\s+/i, 'rua ')
    .replace(/^av\.?\s+/i, 'avenida ')
    .replace(/^al\.?\s+/i, 'alameda ')
    .replace(/^tv\.?\s+/i, 'travessa ')
    .replace(/^estr?\.?\s+/i, 'estrada ')
    .replace(/^rod\.?\s+/i, 'rodovia ')
    .replace(/^p[cç]a?\.?\s+/i, 'praca ');

  const slug = cleaned
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  if (slug.length >= 2) return slug;
  return `rua-${slug || 'principal'}`;
}

export function normalizeNeighborhoodKey(neighborhood: string): string {
  return neighborhood
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\bjd\.?\b/g, 'jardim')
    .replace(/\bvl\.?\b/g, 'vila')
    .replace(/\bpq\.?\b/g, 'parque')
    .replace(/\bcj\.?\b/g, 'conjunto')
    .replace(/\bres\.?\b/g, 'residencial')
    .replace(/\bsta\.?\b/g, 'santa')
    .replace(/\bsto\.?\b/g, 'santo')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNeighborhoodSlug(neighborhood?: string | null): string {
  const slug = normalizeNeighborhoodKey(neighborhood || 'Centro')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug.length >= 2 ? slug : 'centro';
}

function shortStreetHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildOutageStreetKey(address: string, neighborhood?: string | null): string {
  const streetSlug = normalizeStreetKey(address);
  const neighSlug = normalizeNeighborhoodSlug(neighborhood);
  const combined = `${streetSlug}--${neighSlug}`;
  // Keep <= 88 chars so "${streetId}__${uid}" stays under Firestore's 128-char ID limit in Etapa 3
  if (combined.length <= 88) return combined;
  const suffix = shortStreetHash(combined);
  const maxBaseLen = Math.max(12, 88 - suffix.length - 1);
  return `${combined.slice(0, maxBaseLen).replace(/-+$/g, '')}-${suffix}`;
}

export function calculateHaversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseOutageCoverage(value: unknown): OutageCoverageScope | undefined {
  if (value === 'full_street' || value === 'partial_street' || value === 'few_houses') {
    return value;
  }
  return undefined;
}

function mergeStreetPointStrings(
  existingPoints: unknown,
  fallbackLat?: number,
  fallbackLng?: number,
  incomingCoord?: string | null
): string[] {
  const list: string[] = [];
  const pushDistinct = (raw: string) => {
    const [aStr, bStr] = raw.split(',');
    const a = Number(aStr);
    const b = Number(bStr);
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) {
      return;
    }
    const already = list.some((item) => {
      const [eLatStr, eLngStr] = item.split(',');
      const eLat = Number(eLatStr);
      const eLng = Number(eLngStr);
      return Math.abs(eLat - a) < 0.0002 && Math.abs(eLng - b) < 0.0002;
    });
    if (!already && list.length < 12) {
      list.push(`${a.toFixed(5)},${b.toFixed(5)}`);
    }
  };

  if (Array.isArray(existingPoints)) {
    existingPoints.forEach((p) => {
      if (typeof p === 'string') pushDistinct(p);
    });
  }
  if (
    typeof fallbackLat === 'number' &&
    Number.isFinite(fallbackLat) &&
    typeof fallbackLng === 'number' &&
    Number.isFinite(fallbackLng)
  ) {
    pushDistinct(`${fallbackLat.toFixed(5)},${fallbackLng.toFixed(5)}`);
  }
  if (incomingCoord) {
    pushDistinct(incomingCoord);
  }
  return list;
}

function parsePersistedGeometrySegments(raw: unknown): StreetGeometrySegment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const parsed: StreetGeometrySegment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawPts = (item as { points?: unknown }).points;
    if (!Array.isArray(rawPts)) continue;
    const points = rawPts
      .map((p) => (typeof p === 'string' ? p.trim() : ''))
      .filter((p) => /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(p));
    if (points.length >= 2) {
      parsed.push({ points });
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

function parseOsmWayIds(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = raw
    .map((val) => Math.trunc(Number(val)))
    .filter((num) => Number.isFinite(num) && num > 0);
  return ids.length > 0 ? ids : undefined;
}

function mapAffectedStreetDoc(
  docSnap: QueryDocumentSnapshot<DocumentData>,
  fallbackReportId: string
): AffectedStreetEntry {
  const d = docSnap.data();
  const osmResolvedAt =
    typeof d.osmResolvedAt === 'string'
      ? d.osmResolvedAt
      : d.osmResolvedAt instanceof Timestamp
        ? d.osmResolvedAt.toDate().toISOString()
        : undefined;
  return {
    id: docSnap.id,
    reportId: String(d.reportId || fallbackReportId),
    address: String(d.address || ''),
    streetKey: String(d.streetKey || docSnap.id),
    neighborhoodKey:
      typeof d.neighborhoodKey === 'string' ? d.neighborhoodKey : undefined,
    coverageScope: parseOutageCoverage(d.coverageScope),
    reportsCount:
      typeof d.reportsCount === 'number' && d.reportsCount >= 1
        ? d.reportsCount
        : 1,
    lat: typeof d.lat === 'number' ? d.lat : undefined,
    lng: typeof d.lng === 'number' ? d.lng : undefined,
    points: Array.isArray(d.points) ? d.points.map(String) : undefined,
    osmWayIds: parseOsmWayIds(d.osmWayIds),
    osmResolvedAt,
    geometrySegments: parsePersistedGeometrySegments(d.geometrySegments),
    authorId: typeof d.authorId === 'string' ? d.authorId : undefined,
    createdAt: timestampToIso(d.createdAt),
    updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
  };
}

export async function fetchVerifiedAccountPayload(
  uid: string,
  targetCityId?: string
): Promise<{ isOfficial: boolean; officialRole: string; badgeType: VerifiedAccountType } | null> {
  try {
    const snap = await getDoc(doc(db, 'verified_accounts', uid));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    const rawType = d.type;
    if (
      rawType !== 'municipal' &&
      rawType !== 'ngo' &&
      rawType !== 'expert' &&
      rawType !== 'mandate'
    ) {
      return null;
    }
    if (d.validUntil !== undefined && d.validUntil !== null) {
      if (
        !(d.validUntil instanceof Timestamp) ||
        d.validUntil.toMillis() <= Date.now() + 60_000
      ) {
        return null;
      }
    }
    const rawLabel = typeof d.badgeLabel === 'string' ? d.badgeLabel : '';
    if (rawLabel.length < 2 || rawLabel.length > 60) {
      return null;
    }
    if (rawType === 'municipal') {
      const accountCityId = typeof d.cityId === 'string' ? d.cityId : '';
      if (!targetCityId || accountCityId !== targetCityId) {
        return null;
      }
    }
    return {
      isOfficial: true,
      officialRole: rawLabel,
      badgeType: rawType,
    };
  } catch {
    return null;
  }
}

export function getReportAffectedStreetsCount(report: CivicReport): number {
  const legacyCount = report.affectedStreets?.length ?? 0;
  if (typeof report.affectedStreetsCount === 'number' && report.affectedStreetsCount >= 1) {
    return Math.max(report.affectedStreetsCount, legacyCount);
  }
  return Math.max(1, legacyCount);
}

export function extractStateUfFromCityId(cityId: string): string {
  const clean = (cityId || '').trim().toLowerCase();
  const match = clean.match(/-([a-z]{2})$/);
  return match ? match[1].toUpperCase() : 'GLOBAL';
}

function sanitizeNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) continue;
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      result[cleanKey] = Math.round(num);
    }
  }
  return result;
}

export function sanitizeDecimalNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) continue;
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      result[cleanKey] = Math.round(num * 10) / 10;
    }
  }
  return result;
}

export function sanitizeResolutionBuckets(raw: unknown): ResolutionBuckets {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const toInt = (val: unknown) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  return {
    under24h: toInt(src.under24h),
    days1to7: toInt(src.days1to7),
    days7to30: toInt(src.days7to30),
    over30d: toInt(src.over30d),
  };
}

function getResolutionBucketKey(daysOpen: number): keyof ResolutionBuckets {
  if (daysOpen < 1) return 'under24h';
  if (daysOpen <= 7) return 'days1to7';
  if (daysOpen <= 30) return 'days7to30';
  return 'over30d';
}

export function formatCityNameFallback(cityId: string): string {
  const withoutUf = cityId.replace(/-[a-z]{2}$/i, '');
  const words = withoutUf.split('-').filter(Boolean);
  if (words.length === 0) return cityId;
  return words
    .map((w) => (w.length <= 2 ? w.toLowerCase() : `${w.charAt(0).toUpperCase()}${w.slice(1)}`))
    .join(' ')
    .slice(0, 80);
}

function pickTopNeighborhood(
  counts: Record<string, number>,
  totalCap: number
): { name: string; count: number } | null {
  let topName = '';
  let topCount = 0;
  for (const [name, count] of Object.entries(counts)) {
    if (count > topCount) {
      topName = name;
      topCount = count;
    }
  }
  if (!topName || topCount <= 0) return null;
  return {
    name: topName.slice(0, 80),
    count: Math.min(topCount, Math.max(totalCap, 0)),
  };
}

export function cityStatsDocToCityStats(docData: CityStatsDocument): CityStats {
  const total = Math.max(0, Math.round(docData.total || 0));
  const openCount = Math.max(0, Math.round(docData.openCount || 0));
  const awaitingCount = Math.max(0, Math.round(docData.awaitingCount || 0));
  const resolvedCount = Math.max(0, Math.round(docData.resolvedCount || 0));
  const resolutionRate = total > 0 ? Math.round((resolvedCount / total) * 100) : 0;

  const avgResolutionDays =
    resolvedCount > 0 && typeof docData.totalResolutionDays === 'number'
      ? Math.round((docData.totalResolutionDays / resolvedCount) * 10) / 10
      : null;

  let topNeighborhood: { name: string; count: number } | null = null;
  if (docData.topNeighborhoodName && typeof docData.topNeighborhoodCount === 'number') {
    topNeighborhood = {
      name: docData.topNeighborhoodName,
      count: docData.topNeighborhoodCount,
    };
  } else if (docData.neighborhoodCounts) {
    topNeighborhood = pickTopNeighborhood(docData.neighborhoodCounts, total);
  }

  const catTotals = docData.categoryTotalCounts ?? {};
  const catOpens = docData.categoryOpenCounts ?? {};
  const categoryBreakdown = REPORT_CATEGORIES.map((cat) => {
    const count = Math.max(0, Math.round(catTotals[cat.id] ?? 0));
    const catOpen = Math.max(0, Math.round(catOpens[cat.id] ?? 0));
    return {
      category: cat.id,
      count,
      openCount: catOpen,
      percentage: total > 0 ? Math.round((count / total) * 100) : 0,
    };
  })
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  return {
    total,
    openCount,
    awaitingCount,
    resolvedCount,
    resolutionRate,
    avgResolutionDays,
    topNeighborhood,
    categoryBreakdown,
  };
}

export interface CreateReportInput {
  city: CityInfo;
  title: string;
  description: string;
  category: ReportCategory;
  urgency: UrgencyLevel;
  urgencyReason?: string;
  address: string;
  neighborhood: string;
  lat: number;
  lng: number;
  photoUrl?: string;
  outageCoverage?: OutageCoverageScope;
}

export interface UpdateReportInput {
  title: string;
  description: string;
  category: ReportCategory;
  urgency: UrgencyLevel;
  urgencyReason?: string;
  address: string;
  neighborhood: string;
  lat: number;
  lng: number;
  photoUrl?: string;
  removePhoto?: boolean;
  outageCoverage?: OutageCoverageScope;
}

export type ReportStatusScope = 'all' | 'open' | 'resolved';

const OPEN_STATUS_VALUES: ReportStatus[] = ['Em aberto', 'Aguardando confirmação'];

function buildScopedCloudReportsQuery(
  cityId: string,
  pageSize: number,
  statusScope: ReportStatusScope,
  cursorDoc?: QueryDocumentSnapshot<DocumentData> | Date
): Query<DocumentData> {
  const constraints = [where('cityId', '==', cityId)];
  const cursorArg =
    cursorDoc instanceof Date ? Timestamp.fromDate(cursorDoc) : cursorDoc;

  if (statusScope === 'open') {
    return cursorArg
      ? query(
          collection(db, 'reports'),
          ...constraints,
          where('status', 'in', OPEN_STATUS_VALUES),
          orderBy('createdAt', 'desc'),
          startAfter(cursorArg),
          limit(pageSize)
        )
      : query(
          collection(db, 'reports'),
          ...constraints,
          where('status', 'in', OPEN_STATUS_VALUES),
          orderBy('createdAt', 'desc'),
          limit(pageSize)
        );
  }

  if (statusScope === 'resolved') {
    return cursorArg
      ? query(
          collection(db, 'reports'),
          ...constraints,
          where('status', '==', 'Resolvido'),
          orderBy('resolvedAt', 'desc'),
          startAfter(cursorArg),
          limit(pageSize)
        )
      : query(
          collection(db, 'reports'),
          ...constraints,
          where('status', '==', 'Resolvido'),
          orderBy('resolvedAt', 'desc'),
          limit(pageSize)
        );
  }

  return cursorArg
    ? query(
        collection(db, 'reports'),
        ...constraints,
        orderBy('createdAt', 'desc'),
        startAfter(cursorArg),
        limit(pageSize)
      )
    : query(
        collection(db, 'reports'),
        ...constraints,
        orderBy('createdAt', 'desc'),
        limit(pageSize)
      );
}

function buildResolvedCreatedAtFallbackQuery(
  cityId: string,
  pageSize: number,
  cursorDoc?: QueryDocumentSnapshot<DocumentData> | Date
): Query<DocumentData> {
  const cursorArg =
    cursorDoc instanceof Date ? Timestamp.fromDate(cursorDoc) : cursorDoc;
  return cursorArg
    ? query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('status', '==', 'Resolvido'),
        orderBy('createdAt', 'desc'),
        startAfter(cursorArg),
        limit(pageSize)
      )
    : query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('status', '==', 'Resolvido'),
        orderBy('createdAt', 'desc'),
        limit(pageSize)
      );
}

function sortReportsForScope(
  list: CivicReport[],
  statusScope: ReportStatusScope
): CivicReport[] {
  if (statusScope === 'resolved') {
    return [...list].sort((a, b) => {
      const aTime = new Date(a.resolution?.resolvedAt || a.createdAt).getTime();
      const bTime = new Date(b.resolution?.resolvedAt || b.createdAt).getTime();
      return bTime - aTime;
    });
  }
  return [...list].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export interface ReportsPageUpdate {
  reports: CivicReport[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromCache?: boolean;
  hasError?: boolean;
}

export function mapReportDocs(
  docs: Array<{ id: string; data: () => Record<string, unknown> }>
): CivicReport[] {
  return docs.map((docSnap) => {
    const data = docSnap.data();
    const status = data.status as ReportStatus;
    const hasResolution =
      Boolean(data.resolutionNote) ||
      status === 'Resolvido' ||
      Boolean(data.resolvedAt);

    return {
      id: docSnap.id,
      cityId: String(data.cityId || ''),
      cityName: String(data.cityName || ''),
      cityState: String(data.cityState || ''),
      title: String(data.title || ''),
      description: String(data.description || ''),
      category: data.category as ReportCategory,
      urgency: data.urgency as UrgencyLevel,
      urgencyReason:
        typeof data.urgencyReason === 'string' && data.urgencyReason.trim()
          ? data.urgencyReason.trim()
          : undefined,
      status,
      address: String(data.address || ''),
      neighborhood: String(data.neighborhood || 'Centro'),
      lat: Number(data.lat || 0),
      lng: Number(data.lng || 0),
      geohash: typeof data.geohash === 'string' ? data.geohash : undefined,
      photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
      authorId: typeof data.authorId === 'string' ? data.authorId : undefined,
      authorName: typeof data.authorName === 'string' ? data.authorName : undefined,
      authorPhotoUrl:
        typeof data.authorPhotoUrl === 'string' ? data.authorPhotoUrl : undefined,
      authorIsOfficial: data.authorIsOfficial === true ? true : undefined,
      authorOfficialRole:
        typeof data.authorOfficialRole === 'string' && data.authorOfficialRole.trim()
          ? data.authorOfficialRole
          : undefined,
      authorBadgeType:
        data.authorBadgeType === 'municipal' ||
        data.authorBadgeType === 'ngo' ||
        data.authorBadgeType === 'expert' ||
        data.authorBadgeType === 'mandate'
          ? data.authorBadgeType
          : undefined,
      authorTier: parseCitizenTierNumber(data.authorTier),
      confirmations: Number(data.confirmations || 0),
      commentsCount: Number(data.commentsCount || 0),
      createdAt: timestampToIso(data.createdAt),
      editedAt: data.editedAt ? timestampToIso(data.editedAt) : undefined,
      comments: [],
      isSeed: false,
      resolution: hasResolution
        ? {
            note: data.resolutionNote
              ? String(data.resolutionNote)
              : 'Ocorrência marcada como resolvida pela moderação.',
            photoUrl:
              typeof data.resolutionPhotoUrl === 'string'
                ? data.resolutionPhotoUrl
                : undefined,
            submittedAt: timestampToIso(
              data.resolutionSubmittedAt || data.resolvedAt || data.createdAt
            ),
            submittedBy: String(
              data.resolutionSubmittedBy ||
                (data.resolutionNote ? 'Morador(a)' : 'Moderação')
            ),
            submittedById:
              typeof data.resolutionSubmittedById === 'string'
                ? data.resolutionSubmittedById
                : undefined,
            confirmationsCount: Number(data.resolutionConfirmationsCount || 1),
            resolvedAt: data.resolvedAt ? timestampToIso(data.resolvedAt) : undefined,
          }
        : undefined,
      outageCoverage: parseOutageCoverage(data.outageCoverage),
      affectedStreets: Array.isArray(data.affectedStreets)
        ? data.affectedStreets.map(String)
        : undefined,
      affectedCoords: Array.isArray(data.affectedCoords)
        ? data.affectedCoords.map(String)
        : undefined,
      affectedStreetsCount:
        typeof data.affectedStreetsCount === 'number'
          ? data.affectedStreetsCount
          : undefined,
      mediaArchivedAt: data.mediaArchivedAt
        ? timestampToIso(data.mediaArchivedAt)
        : undefined,
      retentionArchived: data.retentionArchived === true ? true : undefined,
    };
  });
}

export const storageService = {
  initializeIfNeeded(): void {
    if (IS_SEED_DATA_ENABLED) {
      if (!localStorage.getItem(STORAGE_KEYS.SEED_REPORTS)) {
        safeWriteJson(
          STORAGE_KEYS.SEED_REPORTS,
          SEED_REPORTS.map((r) => ({ ...r, isSeed: true }))
        );
      }
    } else {
      try {
        localStorage.removeItem(STORAGE_KEYS.SEED_REPORTS);
        localStorage.removeItem(STORAGE_KEYS.SEED_CONFIRMED_REPORTS);
        localStorage.removeItem(STORAGE_KEYS.SEED_CONFIRMED_RESOLUTIONS);
      } catch {
        // Ignore storage errors
      }
    }
    if (!localStorage.getItem(STORAGE_KEYS.SAVED_CITIES)) {
      safeWriteJson(STORAGE_KEYS.SAVED_CITIES, DEFAULT_CITIES);
    }
    if (!localStorage.getItem(STORAGE_KEYS.SELECTED_CITY)) {
      safeWriteJson(STORAGE_KEYS.SELECTED_CITY, DEFAULT_CITIES[0]);
    }
  },

  getCities(): CityInfo[] {
    this.initializeIfNeeded();
    return safeReadJson<CityInfo[]>(STORAGE_KEYS.SAVED_CITIES, DEFAULT_CITIES);
  },

  saveCity(city: CityInfo): CityInfo[] {
    const cities = this.getCities();
    const exists = cities.some((c) => c.id === city.id);
    const updated = exists
      ? cities.map((c) => (c.id === city.id ? city : c))
      : [city, ...cities];
    safeWriteJson(STORAGE_KEYS.SAVED_CITIES, updated);
    return updated;
  },

  getSelectedCity(): CityInfo {
    this.initializeIfNeeded();
    return safeReadJson<CityInfo>(STORAGE_KEYS.SELECTED_CITY, DEFAULT_CITIES[0]);
  },

  setSelectedCity(city: CityInfo): void {
    this.saveCity(city);
    safeWriteJson(STORAGE_KEYS.SELECTED_CITY, city);
  },

  getSeedReports(): CivicReport[] {
    this.initializeIfNeeded();
    if (!IS_SEED_DATA_ENABLED) return [];
    return safeReadJson<CivicReport[]>(
      STORAGE_KEYS.SEED_REPORTS,
      SEED_REPORTS.map((r) => ({ ...r, isSeed: true }))
    );
  },

  getSeedConfirmedIds(): string[] {
    if (!IS_SEED_DATA_ENABLED) return [];
    return safeReadJson<string[]>(STORAGE_KEYS.SEED_CONFIRMED_REPORTS, []);
  },

  getSeedConfirmedResolutionIds(): string[] {
    if (!IS_SEED_DATA_ENABLED) return [];
    return safeReadJson<string[]>(STORAGE_KEYS.SEED_CONFIRMED_RESOLUTIONS, []);
  },

  syncSeedAuthorIdentity(user: UserProfile): void {
    if (!IS_SEED_DATA_ENABLED) return;
    const current = this.getSeedReports();
    if (current.length === 0) return;
    let changed = false;
    const next = current.map((rep) => {
      let updatedRep = rep;
      if (rep.authorId === user.uid) {
        if (rep.authorName !== user.displayName || rep.authorPhotoUrl !== user.photoUrl) {
          changed = true;
          updatedRep = {
            ...updatedRep,
            authorName: user.displayName,
            authorPhotoUrl: user.photoUrl,
          };
        }
      }
      if (rep.comments.some((c) => c.authorId === user.uid)) {
        changed = true;
        updatedRep = {
          ...updatedRep,
          comments: rep.comments.map((c) =>
            c.authorId === user.uid
              ? { ...c, author: user.displayName, authorPhotoUrl: user.photoUrl }
              : c
          ),
        };
      }
      return updatedRep;
    });
    if (changed) {
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
    }
  },

  // Real-time Firestore subscription for the latest page filtered by cityId & statusScope
  subscribeToCloudReports(
    cityId: string,
    onUpdate: (update: ReportsPageUpdate) => void,
    pageSize = 20,
    statusScope: ReportStatusScope = 'all'
  ): Unsubscribe {
    const safePageSize = Math.max(5, Math.min(50, pageSize));
    const cacheScope = statusScope === 'resolved' ? 'resolved' : 'open';
    const cachedReal = firestoreCache.readCityReports(cityId, cacheScope, true);

    if (cachedReal && cachedReal.length > 0) {
      onUpdate({
        reports: sortReportsForScope(
          cachedReal.filter((r) => {
            if (statusScope === 'open') return r.status !== 'Resolvido';
            if (statusScope === 'resolved') return r.status === 'Resolvido';
            return true;
          }),
          statusScope
        ),
        lastDoc: null,
        hasMore: false,
        fromCache: true,
        hasError: false,
      });
    }

    const emitFallbackOnError = () => {
      const latestCached = firestoreCache.readCityReports(cityId, cacheScope, true);
      if (latestCached && latestCached.length > 0) {
        onUpdate({
          reports: sortReportsForScope(latestCached, statusScope),
          lastDoc: null,
          hasMore: false,
          fromCache: true,
          hasError: true,
        });
        return;
      }

      // Only permit demo seeds in explicit DEV mode when no real cache exists; NEVER inject seeds in production.
      if (IS_SEED_DATA_ENABLED && import.meta.env.DEV) {
        const seedFiltered = storageService.getSeedReports().filter((r) => r.cityId === cityId);
        onUpdate({
          reports: sortReportsForScope(seedFiltered, statusScope),
          lastDoc: null,
          hasMore: false,
          fromCache: true,
          hasError: true,
        });
        return;
      }

      onUpdate({
        reports: [],
        lastDoc: null,
        hasMore: false,
        fromCache: true,
        hasError: true,
      });
    };

    const listenerKey = `reports:${cityId}:${statusScope}:${safePageSize}`;

    return acquireSharedListener<ReportsPageUpdate>(
      listenerKey,
      `storageService.subscribeToCloudReports.${statusScope}`,
      (emit, emitError) => {
        let activeUnsubscribe: Unsubscribe | null = null;
        let isCancelled = false;

        const attachLocalCityFallback = () => {
          const fallbackQuery = query(
            collection(db, 'reports'),
            where('cityId', '==', cityId),
            limit(safePageSize)
          );
          activeUnsubscribe = onSnapshot(
            fallbackQuery,
            (fallbackSnap) => {
              if (isCancelled) return;
              trackFirestoreDocsRead('storageService.subscribeToCloudReports.fallback', fallbackSnap.size);
              const mapped = mapReportDocs(fallbackSnap.docs).filter((r) => {
                if (statusScope === 'open') return r.status !== 'Resolvido';
                if (statusScope === 'resolved') return r.status === 'Resolvido';
                return true;
              });
              const sorted = sortReportsForScope(mapped, statusScope);
              if (sorted.length > 0) {
                firestoreCache.writeCityReports(cityId, cacheScope, sorted);
              }
              emit({
                reports: sorted,
                lastDoc: null,
                hasMore: false,
                fromCache: false,
                hasError: false,
              });
            },
            (fallbackErr) => {
              emitError(fallbackErr);
            }
          );
        };

        const indexedQuery = buildScopedCloudReportsQuery(cityId, safePageSize, statusScope);

        activeUnsubscribe = onSnapshot(
          indexedQuery,
          (snapshot) => {
            if (isCancelled) return;
            trackFirestoreDocsRead(`storageService.subscribeToCloudReports.${statusScope}`, snapshot.size);
            const docs = snapshot.docs;
            const mapped = mapReportDocs(docs);
            if (mapped.length > 0) {
              firestoreCache.writeCityReports(cityId, cacheScope, mapped);
            }
            emit({
              reports: mapped,
              lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
              hasMore: docs.length === safePageSize,
              fromCache: false,
              hasError: false,
            });
          },
          (error) => {
            const code =
              typeof error === 'object' && error !== null && 'code' in error
                ? String((error as { code?: unknown }).code)
                : '';

            if (code === 'failed-precondition' && !isCancelled) {
              if (statusScope === 'resolved') {
                const createdAtFallback = buildResolvedCreatedAtFallbackQuery(cityId, safePageSize);
                activeUnsubscribe = onSnapshot(
                  createdAtFallback,
                  (fallbackSnap) => {
                    if (isCancelled) return;
                    trackFirestoreDocsRead('storageService.subscribeToCloudReports.resolvedFallback', fallbackSnap.size);
                    const docs = fallbackSnap.docs;
                    const mapped = sortReportsForScope(mapReportDocs(docs), 'resolved');
                    if (mapped.length > 0) {
                      firestoreCache.writeCityReports(cityId, 'resolved', mapped);
                    }
                    emit({
                      reports: mapped,
                      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
                      hasMore: docs.length === safePageSize,
                      fromCache: false,
                      hasError: false,
                    });
                  },
                  (secondaryErr) => {
                    const secondaryCode =
                      typeof secondaryErr === 'object' &&
                      secondaryErr !== null &&
                      'code' in secondaryErr
                        ? String((secondaryErr as { code?: unknown }).code)
                        : '';
                    if (secondaryCode === 'failed-precondition' && !isCancelled) {
                      attachLocalCityFallback();
                      return;
                    }
                    emitError(secondaryErr);
                  }
                );
                return;
              }

              attachLocalCityFallback();
              return;
            }

            emitError(error);
          }
        );

        return () => {
          isCancelled = true;
          if (activeUnsubscribe) activeUnsubscribe();
        };
      },
      onUpdate,
      (error) => {
        if (isQuotaResourceError(error)) {
          emitFallbackOnError();
          return;
        }
        emitFallbackOnError();
      }
    );
  },

  getCachedCityReports(
    cityId: string,
    statusScope: ReportStatusScope = 'open'
  ): { reports: CivicReport[]; cachedAt: number; isFresh: boolean } | null {
    const cacheScope = statusScope === 'resolved' ? 'resolved' : 'open';
    const cached = firestoreCache.readCityReportsWithMeta(cityId, cacheScope, true);
    if (!cached || cached.reports.length === 0) return null;
    const filtered = sortReportsForScope(
      cached.reports.filter((r) => {
        if (statusScope === 'open') return r.status !== 'Resolvido';
        if (statusScope === 'resolved') return r.status === 'Resolvido';
        return true;
      }),
      statusScope
    );
    if (filtered.length === 0) return null;
    return {
      reports: filtered,
      cachedAt: cached.cachedAt,
      isFresh: cached.isFresh,
    };
  },

  async fetchInitialCloudReportsPage(
    cityId: string,
    pageSize = 20,
    statusScope: ReportStatusScope = 'open'
  ): Promise<ReportsPageUpdate> {
    const safePageSize = Math.max(5, Math.min(50, pageSize));
    const cacheScope = statusScope === 'resolved' ? 'resolved' : 'open';

    if (isFirestoreBlocked()) {
      const cached = this.getCachedCityReports(cityId, statusScope);
      return {
        reports: cached?.reports ?? [],
        lastDoc: null,
        hasMore: false,
        fromCache: true,
        hasError: true,
      };
    }

    return dedupeInFlight(
      `initial_reports:${cityId}:${statusScope}:${safePageSize}`,
      `storageService.fetchInitialCloudReportsPage.${statusScope}`,
      async () => {
        try {
          const indexedQuery = buildScopedCloudReportsQuery(
            cityId,
            safePageSize,
            statusScope
          );
          const snap = await executeWithResilience(
            `storageService.fetchInitialCloudReportsPage.${statusScope}`,
            () => getDocs(indexedQuery)
          );
          trackFirestoreDocsRead(
            `storageService.fetchInitialCloudReportsPage.${statusScope}`,
            snap.size
          );
          const docs = snap.docs;
          const mapped = mapReportDocs(docs).filter((r) => !r.retentionArchived);
          if (mapped.length > 0) {
            firestoreCache.writeCityReports(cityId, cacheScope, mapped);
          }
          return {
            reports: mapped,
            lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
            hasMore: docs.length === safePageSize,
            fromCache: false,
            hasError: false,
          };
        } catch (error) {
          const code =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code)
              : '';
          if (code === 'failed-precondition') {
            try {
              const fallbackQuery =
                statusScope === 'resolved'
                  ? buildResolvedCreatedAtFallbackQuery(cityId, safePageSize)
                  : query(
                      collection(db, 'reports'),
                      where('cityId', '==', cityId),
                      limit(safePageSize)
                    );
              const fallbackSnap = await executeWithResilience(
                `storageService.fetchInitialCloudReportsPage.${statusScope}.fallback`,
                () => getDocs(fallbackQuery)
              );
              trackFirestoreDocsRead(
                `storageService.fetchInitialCloudReportsPage.${statusScope}.fallback`,
                fallbackSnap.size
              );
              const mapped = sortReportsForScope(
                mapReportDocs(fallbackSnap.docs).filter((r) => {
                  if (r.retentionArchived) return false;
                  if (statusScope === 'open') return r.status !== 'Resolvido';
                  if (statusScope === 'resolved') return r.status === 'Resolvido';
                  return true;
                }),
                statusScope
              );
              if (mapped.length > 0) {
                firestoreCache.writeCityReports(cityId, cacheScope, mapped);
              }
              return {
                reports: mapped,
                lastDoc:
                  fallbackSnap.docs.length > 0
                    ? fallbackSnap.docs[fallbackSnap.docs.length - 1]
                    : null,
                hasMore: fallbackSnap.docs.length === safePageSize,
                fromCache: false,
                hasError: false,
              };
            } catch {
              // Fall through to cache fallback below
            }
          }

          const cached = this.getCachedCityReports(cityId, statusScope);
          return {
            reports: cached?.reports ?? [],
            lastDoc: null,
            hasMore: false,
            fromCache: true,
            hasError: true,
          };
        }
      }
    );
  },

  subscribeToNewCloudReportsSince(
    cityId: string,
    sinceIso: string,
    statusScope: ReportStatusScope = 'open',
    onNewReports: (reports: CivicReport[]) => void,
    pageSize = 15
  ): Unsubscribe {
    const cleanCityId = cityId.trim();
    const sinceMs = Date.parse(sinceIso);
    if (!cleanCityId || !Number.isFinite(sinceMs) || isFirestoreBlocked()) {
      return () => undefined;
    }

    const safePageSize = Math.max(5, Math.min(30, pageSize));
    const sinceTs = Timestamp.fromMillis(sinceMs + 1);
    const listenerKey = `reports_delta:${cleanCityId}:${statusScope}:${sinceMs}:${safePageSize}`;

    return acquireSharedListener<CivicReport[]>(
      listenerKey,
      `storageService.subscribeToNewCloudReportsSince.${statusScope}`,
      (emit, emitError) => {
        const deltaQuery = query(
          collection(db, 'reports'),
          where('cityId', '==', cleanCityId),
          where('createdAt', '>', sinceTs),
          orderBy('createdAt', 'desc'),
          limit(safePageSize)
        );
        return onSnapshot(
          deltaQuery,
          (snapshot) => {
            if (snapshot.size > 0) {
              trackFirestoreDocsRead(
                `storageService.subscribeToNewCloudReportsSince.${statusScope}`,
                snapshot.size
              );
            }
            const mapped = mapReportDocs(snapshot.docs).filter((r) => {
              if (r.retentionArchived) return false;
              if (statusScope === 'open') return r.status !== 'Resolvido';
              if (statusScope === 'resolved') return r.status === 'Resolvido';
              return true;
            });
            if (mapped.length > 0) {
              emit(mapped);
            }
          },
          (error) => {
            emitError(error);
          }
        );
      },
      onNewReports,
      () => {
        // Non-blocking delta listener: keep cached feed intact on error
      }
    );
  },

  async fetchMoreCloudReports(
    cityId: string,
    cursorDoc: QueryDocumentSnapshot<DocumentData> | Date,
    pageSize = 20,
    statusScope: ReportStatusScope = 'all'
  ): Promise<ReportsPageUpdate> {
    if (isFirestoreBlocked()) {
      return { reports: [], lastDoc: null, hasMore: false, fromCache: true, hasError: true };
    }
    const safePageSize = Math.max(5, Math.min(50, pageSize));
    try {
      const nextQuery = buildScopedCloudReportsQuery(cityId, safePageSize, statusScope, cursorDoc);
      const snapshot = await executeWithResilience('storageService.fetchMoreCloudReports', () =>
        getDocs(nextQuery)
      );
      trackFirestoreDocsRead('storageService.fetchMoreCloudReports', snapshot.size);
      const docs = snapshot.docs;
      return {
        reports: mapReportDocs(docs),
        lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
        hasMore: docs.length === safePageSize,
      };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        if (statusScope === 'resolved') {
          try {
            const fallbackSnap = await executeWithResilience(
              'storageService.fetchMoreCloudReports.resolvedFallback',
              () => getDocs(buildResolvedCreatedAtFallbackQuery(cityId, safePageSize, cursorDoc))
            );
            trackFirestoreDocsRead(
              'storageService.fetchMoreCloudReports.resolvedFallback',
              fallbackSnap.size
            );
            const docs = fallbackSnap.docs;
            return {
              reports: sortReportsForScope(mapReportDocs(docs), 'resolved'),
              lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
              hasMore: docs.length === safePageSize,
            };
          } catch (secondaryErr) {
            const secondaryCode =
              typeof secondaryErr === 'object' && secondaryErr !== null && 'code' in secondaryErr
                ? String((secondaryErr as { code?: unknown }).code)
                : '';
            if (secondaryCode === 'failed-precondition' || isQuotaResourceError(secondaryErr)) {
              return { reports: [], lastDoc: null, hasMore: false };
            }
            handleFirestoreError(secondaryErr, OperationType.LIST, 'reports');
          }
        }
        return { reports: [], lastDoc: null, hasMore: false };
      }
      if (isQuotaResourceError(error)) {
        return { reports: [], lastDoc: null, hasMore: false, fromCache: true, hasError: true };
      }
      handleFirestoreError(error, OperationType.LIST, 'reports');
    }
  },

  /**
   * Bounded map viewport query using geohash prefixes + coordinates filter + TTL cache + deduplication.
   */
  async fetchReportsInViewport(options: {
    cityId: string;
    bounds: GeoBounds;
    statusScope?: 'open' | 'resolved' | 'all';
    maxItems?: number;
  }): Promise<CivicReport[]> {
    const cleanCityId = options.cityId.trim();
    if (!cleanCityId) return [];

    const scope = options.statusScope ?? 'open';
    const maxItems = Math.max(10, Math.min(80, options.maxItems ?? 60));
    const prefixes = getViewportGeohashPrefixes(options.bounds, 5);
    const cacheKey = `${cleanCityId}:${scope}:${prefixes.join(',')}`;

    const cached = firestoreCache.readViewportReports(cacheKey, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('storageService.fetchReportsInViewport');
      return cached.filter((r) => isCoordInsideBounds(r.lat, r.lng, options.bounds));
    }

    if (isFirestoreBlocked()) {
      return [];
    }

    return dedupeInFlight(`viewport:${cacheKey}`, 'storageService.fetchReportsInViewport', async () => {
      try {
        const merged = new Map<string, CivicReport>();
        const perPrefixLimit = Math.max(8, Math.ceil(maxItems / Math.max(1, prefixes.length)));

        let usedGeohashResults = false;

        if (prefixes.length > 0) {
          const prefixSnapshots = await Promise.allSettled(
            prefixes.map(async (prefix) => {
              const constraints = [
                where('cityId', '==', cleanCityId),
                ...(scope === 'resolved'
                  ? [where('status', '==', 'Resolvido')]
                  : scope === 'open'
                    ? [where('status', 'in', OPEN_STATUS_VALUES)]
                    : []),
                where('geohash', '>=', prefix),
                where('geohash', '<=', `${prefix}\uf8ff`),
                orderBy('geohash', 'asc'),
                orderBy('createdAt', 'desc'),
                limit(perPrefixLimit),
              ];
              const snap = await executeWithResilience('storageService.fetchReportsInViewport.geohash', () =>
                getDocs(query(collection(db, 'reports'), ...constraints))
              );
              trackFirestoreDocsRead('storageService.fetchReportsInViewport.geohash', snap.size);
              return mapReportDocs(snap.docs);
            })
          );

          for (const res of prefixSnapshots) {
            if (res.status === 'fulfilled' && res.value.length > 0) {
              usedGeohashResults = true;
              for (const rep of res.value) {
                if (!rep.retentionArchived && !merged.has(rep.id)) {
                  merged.set(rep.id, rep);
                }
              }
            }
          }
        }

        // Fallback for legacy reports missing `geohash` or before geohash composite index deploys
        if (!usedGeohashResults && !isFirestoreBlocked()) {
          const fallbackSnap = await executeWithResilience('storageService.fetchReportsInViewport.cityFallback', () =>
            getDocs(buildScopedCloudReportsQuery(cleanCityId, 30, scope))
          );
          trackFirestoreDocsRead('storageService.fetchReportsInViewport.cityFallback', fallbackSnap.size);
          for (const rep of mapReportDocs(fallbackSnap.docs)) {
            if (!rep.retentionArchived && !merged.has(rep.id)) {
              merged.set(rep.id, rep);
            }
          }
        }

        const allMerged = Array.from(merged.values()).slice(0, maxItems);
        firestoreCache.writeViewportReports(cacheKey, allMerged);
        return allMerged.filter((r) => isCoordInsideBounds(r.lat, r.lng, options.bounds));
      } catch {
        return [];
      }
    });
  },

  async getCloudReportById(reportId: string): Promise<CivicReport | null> {
    const cleanId = reportId.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId) || isFirestoreBlocked()) {
      return null;
    }
    return dedupeInFlight(`report:${cleanId}`, 'storageService.getCloudReportById', async () => {
      try {
        const snap = await executeWithResilience('storageService.getCloudReportById', () =>
          getDoc(doc(db, 'reports', cleanId))
        );
        trackFirestoreDocsRead('storageService.getCloudReportById', 1);
        if (!snap.exists()) return null;
        const mapped = mapReportDocs([
          { id: snap.id, data: () => snap.data() as Record<string, unknown> },
        ]);
        return mapped[0] ?? null;
      } catch {
        return null;
      }
    });
  },

  subscribeToReportComments(
    reportId: string,
    onUpdate: (comments: ReportComment[]) => void,
    maxComments = 50
  ): Unsubscribe {
    const path = `reports/${reportId}/comments`;
    return acquireSharedListener<ReportComment[]>(
      `report_comments:${reportId}:${maxComments}`,
      'storageService.subscribeToReportComments',
      (emit, emitError) => {
        const commentsQuery = query(
          collection(db, 'reports', reportId, 'comments'),
          orderBy('createdAt', 'asc'),
          limit(maxComments)
        );
        return onSnapshot(
          commentsQuery,
          (snapshot) => {
            trackFirestoreDocsRead('storageService.subscribeToReportComments', snapshot.size);
            const list: ReportComment[] = snapshot.docs
              .map((docSnap) => {
                const d = docSnap.data();
                return {
                  id: docSnap.id,
                  author: String(d.authorName || 'Morador(a)'),
                  authorId: typeof d.authorId === 'string' ? d.authorId : undefined,
                  authorPhotoUrl:
                    typeof d.authorPhotoUrl === 'string' ? d.authorPhotoUrl : undefined,
                  text: String(d.text || ''),
                  isOfficial: d.isOfficial === true ? true : undefined,
                  officialRole: typeof d.officialRole === 'string' ? d.officialRole : undefined,
                  badgeType: (d.badgeType as VerifiedAccountType) || undefined,
                  authorTier: parseCitizenTierNumber(d.authorTier),
                  parentCommentId:
                    typeof d.parentCommentId === 'string' && d.parentCommentId.trim()
                      ? d.parentCommentId.trim()
                      : undefined,
                  replyToAuthorId:
                    typeof d.replyToAuthorId === 'string' && d.replyToAuthorId.trim()
                      ? d.replyToAuthorId.trim()
                      : undefined,
                  replyToAuthorName:
                    typeof d.replyToAuthorName === 'string' && d.replyToAuthorName.trim()
                      ? d.replyToAuthorName.trim()
                      : undefined,
                  createdAt: timestampToIso(d.createdAt),
                };
              })
              .sort((a, b) => {
                if (a.isOfficial && !b.isOfficial) return -1;
                if (!a.isOfficial && b.isOfficial) return 1;
                return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
              });
            emit(list);
          },
          emitError
        );
      },
      onUpdate,
      (error) => {
        if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  async loadUserCloudConfirmedIds(uid: string): Promise<string[]> {
    const cached = firestoreCache.readConfirmedIds(uid, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('storageService.loadUserCloudConfirmedIds');
      return cached;
    }
    if (isFirestoreBlocked()) return [];

    const path = `users_private/${uid}/confirmations`;
    return dedupeInFlight(`confirmed_ids:${uid}`, 'storageService.loadUserCloudConfirmedIds', async () => {
      try {
        const q = query(
          collection(db, 'users_private', uid, 'confirmations'),
          where('uid', '==', uid),
          limit(500)
        );
        const snap = await executeWithResilience('storageService.loadUserCloudConfirmedIds', () =>
          getDocs(q)
        );
        trackFirestoreDocsRead('storageService.loadUserCloudConfirmedIds', snap.size);
        const ids = snap.docs.map((d) => d.id);
        firestoreCache.writeConfirmedIds(uid, ids);
        return ids;
      } catch (error) {
        if (isQuotaResourceError(error)) {
          return firestoreCache.readConfirmedIds(uid, true) || [];
        }
        handleFirestoreError(error, OperationType.LIST, path);
      }
    });
  },

  async prepareCloudRateLimitStep(
    uid: string,
    bucket: RateLimitBucket,
    userEmail?: string,
    isOperator = false
  ): Promise<{ isNew: boolean; payload: Record<string, unknown> }> {
    const isAdminUser = isOperator || userEmail?.toLowerCase() === ADMIN_EMAIL_LOWER;
    const cfg = RATE_LIMIT_CONFIG[bucket];
    const rateRef = doc(db, 'users_private', uid, 'rate_limits', bucket);
    let snap;
    try {
      snap = await getDoc(rateRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users_private/${uid}/rate_limits/${bucket}`);
    }

    if (!snap.exists()) {
      return {
        isNew: true,
        payload: {
          uid,
          bucket,
          lastActionAt: serverTimestamp(),
          windowStartedAt: serverTimestamp(),
          windowCount: 1,
          dayStartedAt: serverTimestamp(),
          dayCount: 1,
        },
      };
    }

    const d = snap.data();
    const nowMs = Date.now();
    const lastMs =
      d.lastActionAt instanceof Timestamp ? d.lastActionAt.toMillis() : 0;
    const winStartMs =
      d.windowStartedAt instanceof Timestamp ? d.windowStartedAt.toMillis() : nowMs;
    const dayStartMs =
      d.dayStartedAt instanceof Timestamp ? d.dayStartedAt.toMillis() : nowMs;
    const prevWinCount = Math.max(0, Math.trunc(Number(d.windowCount || 0)));
    const prevDayCount = Math.max(0, Math.trunc(Number(d.dayCount || 0)));

    const hourElapsed = nowMs - winStartMs >= 3600_000 + 5_000;
    const dayElapsed = nowMs - dayStartMs >= 86400_000 + 5_000;

    if (!isAdminUser) {
      const elapsedSec = (nowMs - lastMs) / 1000;
      if (lastMs > 0 && elapsedSec < cfg.cooldownSeconds) {
        const waitSec = Math.max(1, Math.ceil(cfg.cooldownSeconds - elapsedSec) + 1);
        const bucketNoun =
          bucket === 'reports'
            ? 'outra ocorrência'
            : bucket === 'pets'
              ? 'outra publicação de pet'
              : 'outro comentário';
        throw new Error(`Aguarde ${waitSec}s antes de enviar ${bucketNoun}.`);
      }

      if (!hourElapsed && prevWinCount >= cfg.maxPerHour) {
        const waitMin = Math.max(1, Math.ceil((3600_000 + 5_000 - (nowMs - winStartMs)) / 60_000));
        throw new Error(
          `Limite de ${cfg.maxPerHour} ${cfg.label} por hora atingido. Tente novamente em cerca de ${waitMin} min.`
        );
      }

      if (!dayElapsed && prevDayCount >= cfg.maxPerDay) {
        throw new Error(
          `Você atingiu o limite diário de ${cfg.maxPerDay} ${cfg.label}. Tente novamente amanhã.`
        );
      }
    }

    const nextWindowCount = hourElapsed ? 1 : Math.min(100, prevWinCount + 1);
    const nextDayCount = dayElapsed ? 1 : Math.min(500, prevDayCount + 1);

    const hasValidWinTs = d.windowStartedAt instanceof Timestamp;
    const hasValidDayTs = d.dayStartedAt instanceof Timestamp;

    return {
      isNew: false,
      payload: {
        uid,
        bucket,
        lastActionAt: serverTimestamp(),
        windowStartedAt: hourElapsed || !hasValidWinTs ? serverTimestamp() : d.windowStartedAt,
        windowCount: nextWindowCount,
        dayStartedAt: dayElapsed || !hasValidDayTs ? serverTimestamp() : d.dayStartedAt,
        dayCount: nextDayCount,
      },
    };
  },

  checkAndRecordLocalRateLimit(
    uid: string,
    bucket: RateLimitBucket,
    userEmail?: string,
    isOperator = false
  ): void {
    if (isOperator || userEmail?.toLowerCase() === ADMIN_EMAIL_LOWER) return;
    const cfg = RATE_LIMIT_CONFIG[bucket];
    const store = safeReadJson<
      Record<string, { lastMs: number; winStartMs: number; winCount: number; dayStartMs: number; dayCount: number }>
    >(STORAGE_KEYS.LOCAL_RATE_LIMITS, {});
    const key = `${uid}:${bucket}`;
    const nowMs = Date.now();
    const prev = store[key];

    if (!prev) {
      store[key] = {
        lastMs: nowMs,
        winStartMs: nowMs,
        winCount: 1,
        dayStartMs: nowMs,
        dayCount: 1,
      };
      safeWriteJson(STORAGE_KEYS.LOCAL_RATE_LIMITS, store);
      return;
    }

    const elapsedSec = (nowMs - prev.lastMs) / 1000;
    if (elapsedSec < cfg.cooldownSeconds) {
      const waitSec = Math.max(1, Math.ceil(cfg.cooldownSeconds - elapsedSec));
      const bucketNoun =
        bucket === 'reports'
          ? 'outra ocorrência'
          : bucket === 'pets'
            ? 'outra publicação de pet'
            : 'outro comentário';
      throw new Error(`Aguarde ${waitSec}s antes de enviar ${bucketNoun}.`);
    }

    const hourElapsed = nowMs - prev.winStartMs >= 3600_000;
    const dayElapsed = nowMs - prev.dayStartMs >= 86400_000;

    if (!hourElapsed && prev.winCount >= cfg.maxPerHour) {
      const waitMin = Math.max(1, Math.ceil((3600_000 - (nowMs - prev.winStartMs)) / 60_000));
      throw new Error(
        `Limite de ${cfg.maxPerHour} ${cfg.label} por hora atingido. Tente novamente em cerca de ${waitMin} min.`
      );
    }

    if (!dayElapsed && prev.dayCount >= cfg.maxPerDay) {
      throw new Error(
        `Você atingiu o limite diário de ${cfg.maxPerDay} ${cfg.label}. Tente novamente amanhã.`
      );
    }

    store[key] = {
      lastMs: nowMs,
      winStartMs: hourElapsed ? nowMs : prev.winStartMs,
      winCount: hourElapsed ? 1 : prev.winCount + 1,
      dayStartMs: dayElapsed ? nowMs : prev.dayStartMs,
      dayCount: dayElapsed ? 1 : prev.dayCount + 1,
    };
    safeWriteJson(STORAGE_KEYS.LOCAL_RATE_LIMITS, store);
  },

  async createCloudReport(
    input: CreateReportInput,
    user: UserProfile,
    options?: { isOperator?: boolean }
  ): Promise<string> {
    const rateStep = await this.prepareCloudRateLimitStep(
      user.uid,
      'reports',
      user.email,
      Boolean(options?.isOperator)
    );

    const reportRef = doc(collection(db, 'reports'));
    const reportId = reportRef.id;
    const confirmationRef = doc(db, 'reports', reportId, 'confirmations', user.uid);
    const userMirrorRef = doc(db, 'users_private', user.uid, 'confirmations', reportId);
    const rateLimitRef = doc(db, 'users_private', user.uid, 'rate_limits', 'reports');

    const cleanAddress = input.address.trim().slice(0, 160);
    const cleanNeighborhood = input.neighborhood.trim().slice(0, 80);
    if (cleanAddress.length < 2) {
      throw new Error('Informe a rua ou ponto de referência antes de publicar.');
    }
    if (cleanNeighborhood.length < 2) {
      throw new Error('Informe o bairro onde está o problema antes de publicar.');
    }
    if (
      !Number.isFinite(input.lat) ||
      !Number.isFinite(input.lng) ||
      input.lat < -90 ||
      input.lat > 90 ||
      input.lng < -180 ||
      input.lng > 180
    ) {
      throw new Error('Coordenadas inválidas. Marque novamente o local no mapa.');
    }

    const normalizedInputCityId = input.city.id
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100);
    const targetCityId =
      normalizedInputCityId.length >= 2
        ? normalizedInputCityId
        : slugifyCityId(input.city.name || 'cidade-atual', input.city.state || 'BR').slice(0, 100);
    const verifiedInfo = await fetchVerifiedAccountPayload(user.uid, targetCityId).catch(() => null);

    const safeCityName = (input.city.name.trim() || 'Cidade Atual').slice(0, 80);
    const safeCityState = (input.city.state.trim().toUpperCase() || 'BR').slice(0, 4);
    const rawTitle = input.title.trim().slice(0, 100);
    const safeTitle = (
      rawTitle.length >= 3 ? rawTitle : `${input.category} — ${cleanNeighborhood}`
    ).slice(0, 100);
    const safeDescription = (input.description.trim() || safeTitle).slice(0, 1000);
    const safeAuthorName = (user.displayName.trim() || 'Morador(a)').slice(0, 80);

    const basePayload: Record<string, unknown> = {
      cityId: targetCityId,
      cityName: safeCityName.length >= 2 ? safeCityName : 'Cidade Atual',
      cityState: safeCityState.length >= 2 ? safeCityState : 'BR',
      title: safeTitle,
      description: safeDescription,
      category: input.category,
      urgency: input.urgency,
      status: 'Em aberto',
      address: cleanAddress,
      neighborhood: cleanNeighborhood,
      lat: input.lat,
      lng: input.lng,
      geohash: encodeGeohash(input.lat, input.lng, 9),
      authorId: user.uid,
      authorName: safeAuthorName,
      confirmations: 1,
      commentsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.urgencyReason && input.urgencyReason.trim()) {
      basePayload.urgencyReason = input.urgencyReason.trim().slice(0, 160);
    }
    if (input.photoUrl && input.photoUrl.length <= 320000) {
      basePayload.photoUrl = input.photoUrl;
    }
    if (user.photoUrl && user.photoUrl.length <= 45000) {
      basePayload.authorPhotoUrl = user.photoUrl;
    }

    const cleanNeighborhoodKey = normalizeNeighborhoodSlug(cleanNeighborhood);
    const streetPayload = isUtilityOutageCategory(input.category)
      ? {
          streetId: buildOutageStreetKey(cleanAddress, cleanNeighborhood),
          neighborhoodKey: cleanNeighborhoodKey,
          coverageScope: (input.outageCoverage ?? 'partial_street') as OutageCoverageScope,
          initialPoint: `${input.lat.toFixed(5)},${input.lng.toFixed(5)}`,
        }
      : null;

    if (streetPayload) {
      basePayload.outageCoverage = streetPayload.coverageScope;
      basePayload.affectedStreetsCount = 1;
      basePayload.lastStreetId = streetPayload.streetId;
    }

    const buildPayload = (includeVerifiedBadge: boolean): Record<string, unknown> => {
      if (!includeVerifiedBadge || !verifiedInfo) {
        return basePayload;
      }
      return {
        ...basePayload,
        authorIsOfficial: true,
        authorOfficialRole: verifiedInfo.officialRole,
        authorBadgeType: verifiedInfo.badgeType,
      };
    };

    const buildCreateBatch = (includeRateLimit: boolean, includeVerifiedBadge: boolean) => {
      const b = writeBatch(db);
      if (streetPayload) {
        const streetRef = doc(
          db,
          'reports',
          reportId,
          'affected_streets',
          streetPayload.streetId
        );
        b.set(streetRef, {
          reportId,
          address: cleanAddress,
          streetKey: streetPayload.streetId,
          neighborhoodKey: streetPayload.neighborhoodKey,
          coverageScope: streetPayload.coverageScope,
          reportsCount: 1,
          lat: input.lat,
          lng: input.lng,
          points: [streetPayload.initialPoint],
          authorId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const participantRef = doc(
          db,
          'reports',
          reportId,
          'street_participants',
          `${streetPayload.streetId}__${user.uid}`
        );
        b.set(participantRef, {
          reportId,
          streetKey: streetPayload.streetId,
          uid: user.uid,
          coverageScope: streetPayload.coverageScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (includeRateLimit) {
        b.set(rateLimitRef, rateStep.payload);
      }
      b.set(reportRef, buildPayload(includeVerifiedBadge));
      b.set(confirmationRef, {
        uid: user.uid,
        reportId,
        createdAt: serverTimestamp(),
      });
      b.set(userMirrorRef, {
        uid: user.uid,
        reportId,
        createdAt: serverTimestamp(),
      });
      return b;
    };

    const isAdminUser =
      Boolean(options?.isOperator) || user.email?.toLowerCase() === ADMIN_EMAIL_LOWER;

    const getErrorCode = (err: unknown): string =>
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';

    const throwDiagnosedPermissionError = (err: unknown, usedVerifiedBadge: boolean): never => {
      const activePayload = buildPayload(usedVerifiedBadge);
      const diag = [
        `admin=${isAdminUser}`,
        `rateNew=${rateStep.isNew}`,
        `verified=${Boolean(verifiedInfo)}`,
        `cat=${input.category}`,
        `city=${targetCityId}`,
        `street=${streetPayload?.streetId || 'none'}`,
        `keys=${Object.keys(activePayload).join(',')}`,
      ].join(' ');
      console.error('createCloudReport permission-denied:', diag);
      const msg = err instanceof Error ? err.message : String(err);
      const enriched = new Error(`${msg} [${diag}]`);
      (enriched as Error & { code?: unknown }).code = getErrorCode(err) || 'permission-denied';
      handleFirestoreError(enriched, OperationType.CREATE, `reports/${reportId}`);
    };

    const finishCreate = () => {
      void this.syncCityStatsOnCreate(
        targetCityId,
        input.category,
        cleanNeighborhood,
        input.city.name
      );
      return reportId;
    };

    const hasVerified = Boolean(verifiedInfo);

    try {
      await buildCreateBatch(true, hasVerified).commit();
      return finishCreate();
    } catch (error) {
      if (getErrorCode(error) !== 'permission-denied') {
        handleFirestoreError(error, OperationType.CREATE, `reports/${reportId}`);
      }

      let lastErr: unknown = error;
      let usedVerifiedInLastAttempt = hasVerified;

      if (isAdminUser) {
        try {
          await buildCreateBatch(false, hasVerified).commit();
          return finishCreate();
        } catch (adminRetryErr) {
          lastErr = adminRetryErr;
          if (getErrorCode(adminRetryErr) !== 'permission-denied') {
            handleFirestoreError(adminRetryErr, OperationType.CREATE, `reports/${reportId}`);
          }
        }
      }

      if (hasVerified) {
        usedVerifiedInLastAttempt = false;
        try {
          await buildCreateBatch(!isAdminUser, false).commit();
          return finishCreate();
        } catch (badgeRetryErr) {
          lastErr = badgeRetryErr;
          if (getErrorCode(badgeRetryErr) !== 'permission-denied') {
            handleFirestoreError(badgeRetryErr, OperationType.CREATE, `reports/${reportId}`);
          }
        }
      }

      return throwDiagnosedPermissionError(lastErr, usedVerifiedInLastAttempt);
    }
  },

  async updateOwnReport(
    report: CivicReport,
    input: UpdateReportInput,
    uid: string
  ): Promise<{ updatedReport: CivicReport; seedReports?: CivicReport[] }> {
    if (report.status !== 'Em aberto') {
      throw new Error('Apenas ocorrências "Em aberto" podem ser editadas.');
    }
    if (!report.authorId || report.authorId !== uid) {
      throw new Error('Somente quem publicou esta ocorrência pode editá-la.');
    }

    const cleanAddress = input.address.trim().slice(0, 160);
    const cleanNeighborhood = input.neighborhood.trim().slice(0, 80);
    if (cleanAddress.length < 2) {
      throw new Error('Informe a rua ou ponto de referência antes de salvar.');
    }
    if (cleanNeighborhood.length < 1) {
      throw new Error('Informe o bairro onde está o problema antes de salvar.');
    }
    if (
      !Number.isFinite(input.lat) ||
      !Number.isFinite(input.lng) ||
      input.lat < -90 ||
      input.lat > 90 ||
      input.lng < -180 ||
      input.lng > 180
    ) {
      throw new Error('Coordenadas inválidas. Marque novamente o local no mapa.');
    }

    const effectiveCategory =
      report.confirmations > 1 ? report.category : input.category;
    const rawTitle = input.title.trim().slice(0, 100);
    const safeTitle = (
      rawTitle.length >= 3 ? rawTitle : `${effectiveCategory} — ${cleanNeighborhood}`
    ).slice(0, 100);
    const safeDescription = (input.description.trim() || safeTitle).slice(0, 1000);
    const cleanUrgencyReason = input.urgencyReason?.trim().slice(0, 160) || undefined;
    const isUtilityOutage = isUtilityOutageCategory(effectiveCategory);
    const nextOutageCoverage = isUtilityOutage
      ? input.outageCoverage ?? report.outageCoverage ?? 'partial_street'
      : undefined;

    let nextPhotoUrl = report.photoUrl;
    if (input.removePhoto) {
      nextPhotoUrl = undefined;
    } else if (input.photoUrl !== undefined) {
      nextPhotoUrl = input.photoUrl.trim() || undefined;
    }

    if (nextPhotoUrl && nextPhotoUrl.length > 320000) {
      throw new Error('A foto selecionada excede o tamanho máximo permitido.');
    }

    const nextGeohash = encodeGeohash(input.lat, input.lng, 9);
    const nowIso = new Date().toISOString();
    const updatedReport: CivicReport = {
      ...report,
      title: safeTitle,
      description: safeDescription,
      category: effectiveCategory,
      urgency: input.urgency,
      urgencyReason: cleanUrgencyReason,
      address: cleanAddress,
      neighborhood: cleanNeighborhood,
      lat: input.lat,
      lng: input.lng,
      geohash: nextGeohash || report.geohash,
      photoUrl: nextPhotoUrl,
      outageCoverage: nextOutageCoverage,
      editedAt: nowIso,
    };

    if (report.isSeed) {
      const seedReports = this.getSeedReports().map((r) =>
        r.id === report.id ? updatedReport : r
      );
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, seedReports);
      return { updatedReport, seedReports };
    }

    const patch: Record<string, unknown> = {
      title: safeTitle,
      description: safeDescription,
      category: effectiveCategory,
      urgency: input.urgency,
      address: cleanAddress,
      neighborhood: cleanNeighborhood,
      lat: input.lat,
      lng: input.lng,
      ...(nextGeohash ? { geohash: nextGeohash } : {}),
      editedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (cleanUrgencyReason) {
      patch.urgencyReason = cleanUrgencyReason;
    } else if (report.urgencyReason) {
      patch.urgencyReason = deleteField();
    }

    if (nextPhotoUrl) {
      patch.photoUrl = nextPhotoUrl;
    } else if (report.photoUrl) {
      patch.photoUrl = deleteField();
    }

    if (nextOutageCoverage) {
      patch.outageCoverage = nextOutageCoverage;
    } else if (report.outageCoverage) {
      patch.outageCoverage = deleteField();
    }

    const path = `reports/${report.id}`;
    try {
      await updateDoc(doc(db, 'reports', report.id), patch);
      if (report.photoUrl && report.photoUrl !== nextPhotoUrl) {
        void deleteStorageAssetByUrl(report.photoUrl);
      }
      return { updatedReport };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteOwnReport(
    report: CivicReport,
    uid: string
  ): Promise<{ seedReports?: CivicReport[] }> {
    if (!report.authorId || report.authorId !== uid) {
      throw new Error('Somente quem publicou esta ocorrência pode excluí-la.');
    }

    if (report.isSeed) {
      const seedReports = this.getSeedReports().filter((r) => r.id !== report.id);
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, seedReports);
      const seedConfirmed = this.getSeedConfirmedIds().filter((id) => id !== report.id);
      safeWriteJson(STORAGE_KEYS.SEED_CONFIRMED_REPORTS, seedConfirmed);
      const seedConfirmedRes = this.getSeedConfirmedResolutionIds().filter(
        (id) => id !== report.id
      );
      safeWriteJson(STORAGE_KEYS.SEED_CONFIRMED_RESOLUTIONS, seedConfirmedRes);
      return { seedReports };
    }

    const path = `reports/${report.id}`;
    try {
      await deleteDoc(doc(db, 'reports', report.id));
      void deleteDoc(doc(db, 'users_private', uid, 'confirmations', report.id)).catch(
        () => undefined
      );
      void deleteStorageAssetByUrl(report.photoUrl);
      void deleteStorageAssetByUrl(report.resolution?.photoUrl);
      return {};
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async toggleConfirmReport(
    report: CivicReport,
    uid: string,
    currentlyConfirmed: boolean
  ): Promise<{
    seedReports?: CivicReport[];
    seedConfirmedIds?: string[];
    confirmed?: boolean;
    confirmations?: number;
  }> {
    if (report.isSeed) {
      const seedReports = this.getSeedReports();
      const confirmedIds = this.getSeedConfirmedIds();
      const already = confirmedIds.includes(report.id);
      const nextConfirmedIds = already
        ? confirmedIds.filter((id) => id !== report.id)
        : [...confirmedIds, report.id];

      let updatedCount = report.confirmations;
      const nextSeedReports = seedReports.map((r) => {
        if (r.id !== report.id) return r;
        updatedCount = Math.max(0, r.confirmations + (already ? -1 : 1));
        return {
          ...r,
          confirmations: updatedCount,
        };
      });

      safeWriteJson(STORAGE_KEYS.SEED_CONFIRMED_REPORTS, nextConfirmedIds);
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, nextSeedReports);
      return {
        seedReports: nextSeedReports,
        seedConfirmedIds: nextConfirmedIds,
        confirmed: !already,
        confirmations: updatedCount,
      };
    }

    if (report.status === 'Resolvido') {
      return { confirmed: currentlyConfirmed, confirmations: report.confirmations };
    }

    const reportRef = doc(db, 'reports', report.id);
    const confirmationRef = doc(db, 'reports', report.id, 'confirmations', uid);
    const userMirrorRef = doc(db, 'users_private', uid, 'confirmations', report.id);

    try {
      const result = await runTransaction(db, async (tx) => {
        const [reportSnap, confSnap, mirrorSnap] = await Promise.all([
          tx.get(reportRef),
          tx.get(confirmationRef),
          tx.get(userMirrorRef),
        ]);

        if (!reportSnap.exists()) {
          throw new Error('Esta ocorrência não está mais disponível.');
        }

        const fresh = reportSnap.data() as Record<string, unknown>;
        const alreadyConfirmed = confSnap.exists();
        const currentConfirmations = Math.max(
          0,
          Math.trunc(Number(fresh.confirmations ?? 0))
        );

        if (fresh.status === 'Resolvido') {
          return { confirmed: alreadyConfirmed, confirmations: currentConfirmations };
        }

        if (alreadyConfirmed) {
          if (currentConfirmations <= 0) {
            if (!mirrorSnap.exists()) {
              tx.set(userMirrorRef, {
                uid,
                reportId: report.id,
                createdAt: serverTimestamp(),
              });
            }
            return { confirmed: true, confirmations: currentConfirmations };
          }
          tx.delete(confirmationRef);
          if (mirrorSnap.exists()) {
            tx.delete(userMirrorRef);
          }
          const nextConfirmations = currentConfirmations - 1;
          tx.update(reportRef, {
            confirmations: nextConfirmations,
            updatedAt: serverTimestamp(),
          });
          return { confirmed: false, confirmations: nextConfirmations };
        }

        tx.set(confirmationRef, {
          uid,
          reportId: report.id,
          createdAt: serverTimestamp(),
        });
        if (!mirrorSnap.exists()) {
          tx.set(userMirrorRef, {
            uid,
            reportId: report.id,
            createdAt: serverTimestamp(),
          });
        }
        const nextConfirmations = currentConfirmations + 1;
        tx.update(reportRef, {
          confirmations: nextConfirmations,
          updatedAt: serverTimestamp(),
        });
        return { confirmed: true, confirmations: nextConfirmations };
      });

      return result;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('Esta ocorrência não está mais disponível')
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, `reports/${report.id}`);
    }
  },

  async addComment(
    report: CivicReport,
    user: UserProfile,
    text: string,
    options?: { isOperator?: boolean; replyTo?: CommentReplyTarget }
  ): Promise<CivicReport[] | void> {
    const isOperator = Boolean(options?.isOperator);
    const cleanReply = sanitizeReplyToTarget(options?.replyTo);

    if (report.isSeed) {
      this.checkAndRecordLocalRateLimit(user.uid, 'comments', user.email, isOperator);
      const seedReports = this.getSeedReports();
      const comment: ReportComment = {
        id: `cmt-${Date.now()}`,
        author: user.displayName,
        authorId: user.uid,
        authorPhotoUrl: user.photoUrl,
        text: text.trim().slice(0, 500),
        ...cleanReply,
        createdAt: new Date().toISOString(),
      };
      const next = seedReports.map((r) =>
        r.id === report.id
          ? {
              ...r,
              comments: [...r.comments, comment],
              commentsCount: (r.commentsCount ?? r.comments.length) + 1,
            }
          : r
      );
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
      return next;
    }

    const rateStep = await this.prepareCloudRateLimitStep(
      user.uid,
      'comments',
      user.email,
      isOperator
    );

    const reportRef = doc(db, 'reports', report.id);
    const commentRef = doc(collection(db, 'reports', report.id, 'comments'));
    const rateLimitRef = doc(db, 'users_private', user.uid, 'rate_limits', 'comments');

    const verifiedInfo = await fetchVerifiedAccountPayload(user.uid, report.cityId).catch(() => null);

    const baseCommentPayload: Record<string, unknown> = {
      reportId: report.id,
      authorId: user.uid,
      authorName: user.displayName.trim().slice(0, 80) || 'Morador(a)',
      text: text.trim().slice(0, 500),
      ...cleanReply,
      createdAt: serverTimestamp(),
    };
    if (user.photoUrl && user.photoUrl.length <= 45000) {
      baseCommentPayload.authorPhotoUrl = user.photoUrl;
    }

    const buildCommentPayload = (includeVerifiedBadge: boolean): Record<string, unknown> => {
      if (!includeVerifiedBadge || !verifiedInfo) return baseCommentPayload;
      return {
        ...baseCommentPayload,
        isOfficial: true,
        officialRole: verifiedInfo.officialRole,
        badgeType: verifiedInfo.badgeType,
      };
    };

    const runCommentTx = (includeRateLimit: boolean, includeVerifiedBadge: boolean) =>
      runTransaction(db, async (tx) => {
        const reportSnap = await tx.get(reportRef);
        if (!reportSnap.exists()) {
          throw new Error('Esta ocorrência não está mais disponível.');
        }
        const fresh = reportSnap.data() as Record<string, unknown>;
        const currentCommentsCount = Math.max(
          0,
          Math.trunc(Number(fresh.commentsCount ?? 0))
        );

        if (includeRateLimit) {
          tx.set(rateLimitRef, rateStep.payload);
        }
        tx.set(commentRef, buildCommentPayload(includeVerifiedBadge));
        tx.update(reportRef, {
          commentsCount: currentCommentsCount + 1,
          lastCommentId: commentRef.id,
          updatedAt: serverTimestamp(),
        });
      });

    const isAdminUser =
      isOperator || user.email?.toLowerCase() === ADMIN_EMAIL_LOWER;
    const getCode = (err: unknown): string =>
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';

    try {
      await runCommentTx(true, Boolean(verifiedInfo));
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('Esta ocorrência não está mais disponível')
      ) {
        throw error;
      }
      if (getCode(error) === 'permission-denied') {
        if (isAdminUser) {
          try {
            await runCommentTx(false, Boolean(verifiedInfo));
            return;
          } catch (adminErr) {
            if (getCode(adminErr) !== 'permission-denied') {
              handleFirestoreError(adminErr, OperationType.CREATE, `reports/${report.id}/comments`);
            }
          }
        }
        if (verifiedInfo) {
          try {
            await runCommentTx(!isAdminUser, false);
            return;
          } catch (badgeErr) {
            handleFirestoreError(badgeErr, OperationType.CREATE, `reports/${report.id}/comments`);
          }
        }
      }
      handleFirestoreError(error, OperationType.CREATE, `reports/${report.id}/comments`);
    }
  },

  async submitResolution(
    report: CivicReport,
    user: UserProfile,
    payload: { note: string; photoUrl?: string; markDirectlyAsResolved?: boolean }
  ): Promise<CivicReport[] | void> {
    if (report.isSeed) {
      const seedReports = this.getSeedReports();
      const nowIso = new Date().toISOString();
      const isDirect = Boolean(payload.markDirectlyAsResolved);
      const next = seedReports.map((r) => {
        if (r.id !== report.id) return r;
        return {
          ...r,
          status: isDirect ? ('Resolvido' as const) : ('Aguardando confirmação' as const),
          resolution: {
            note: payload.note.trim(),
            photoUrl: payload.photoUrl,
            submittedAt: nowIso,
            submittedBy: user.displayName,
            submittedById: user.uid,
            confirmationsCount: 1,
            resolvedAt: isDirect ? nowIso : undefined,
          },
        };
      });
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
      return next;
    }

    const reportRef = doc(db, 'reports', report.id);
    const isDirect = Boolean(payload.markDirectlyAsResolved);

    const basePayload: Record<string, unknown> = {
      status: isDirect ? 'Resolvido' : 'Aguardando confirmação',
      resolutionNote: payload.note.trim().slice(0, 600),
      resolutionSubmittedAt: serverTimestamp(),
      resolutionSubmittedBy: user.displayName.trim().slice(0, 80) || 'Morador(a)',
      resolutionSubmittedById: user.uid,
      resolutionConfirmationsCount: 1,
      updatedAt: serverTimestamp(),
    };

    if (payload.photoUrl && payload.photoUrl.length <= 320000) {
      basePayload.resolutionPhotoUrl = payload.photoUrl;
    }
    if (isDirect) {
      basePayload.resolvedAt = serverTimestamp();
    }

    try {
      await runTransaction(db, async (tx) => {
        const reportSnap = await tx.get(reportRef);
        if (!reportSnap.exists()) {
          throw new Error('Esta ocorrência não está mais disponível.');
        }
        const fresh = reportSnap.data() as Record<string, unknown>;
        if (fresh.status !== 'Em aberto') {
          throw new Error(
            fresh.status === 'Resolvido'
              ? 'Esta ocorrência já foi marcada como resolvida.'
              : 'Esta ocorrência já possui um registro de solução aguardando confirmação.'
          );
        }

        const updatePayload = { ...basePayload };
        if (!isDirect && 'resolvedAt' in fresh) {
          updatePayload.resolvedAt = deleteField();
        }
        tx.update(reportRef, updatePayload);
      });
      void this.syncCityStatsOnResolutionSubmit(report, isDirect);
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Esta ocorrência não está mais disponível') ||
          error.message.includes('Esta ocorrência já'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, `reports/${report.id}`);
    }
  },

  async confirmResolution(
    report: CivicReport,
    uid: string
  ): Promise<{ seedReports?: CivicReport[]; seedConfirmedResIds?: string[] }> {
    if (report.isSeed) {
      const seedReports = this.getSeedReports();
      const confirmedResIds = this.getSeedConfirmedResolutionIds();
      const already = confirmedResIds.includes(report.id);
      const nextConfirmedResIds = already ? confirmedResIds : [...confirmedResIds, report.id];
      const nowIso = new Date().toISOString();

      const next = seedReports.map((r) => {
        if (r.id !== report.id || !r.resolution) return r;
        return {
          ...r,
          status: 'Resolvido' as const,
          resolution: {
            ...r.resolution,
            confirmationsCount: already
              ? r.resolution.confirmationsCount
              : r.resolution.confirmationsCount + 1,
            resolvedAt: r.resolution.resolvedAt || nowIso,
          },
        };
      });

      safeWriteJson(STORAGE_KEYS.SEED_CONFIRMED_RESOLUTIONS, nextConfirmedResIds);
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
      return { seedReports: next, seedConfirmedResIds: nextConfirmedResIds };
    }

    const reportRef = doc(db, 'reports', report.id);
    const resConfirmRef = doc(db, 'reports', report.id, 'resolution_confirmations', uid);

    try {
      const transitioned = await runTransaction(db, async (tx) => {
        const [reportSnap, resConfirmSnap] = await Promise.all([
          tx.get(reportRef),
          tx.get(resConfirmRef),
        ]);

        if (!reportSnap.exists()) {
          throw new Error('Esta ocorrência não está mais disponível.');
        }

        const fresh = reportSnap.data() as Record<string, unknown>;
        if (fresh.status === 'Resolvido' || resConfirmSnap.exists()) {
          return false;
        }
        if (fresh.status !== 'Aguardando confirmação') {
          throw new Error('Esta ocorrência não está aguardando confirmação de solução.');
        }

        const prevCount = Math.max(
          0,
          Math.trunc(Number(fresh.resolutionConfirmationsCount ?? 1))
        );

        tx.set(resConfirmRef, {
          uid,
          reportId: report.id,
          createdAt: serverTimestamp(),
        });
        tx.update(reportRef, {
          status: 'Resolvido',
          resolutionConfirmationsCount: prevCount + 1,
          resolvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      });

      if (transitioned) {
        void this.syncCityStatsOnResolutionConfirm(report);
      }
      return {};
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Esta ocorrência não está mais disponível') ||
          error.message.includes('aguardando confirmação'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.UPDATE, `reports/${report.id}`);
    }
  },

  async hasUserConfirmedResolution(
    reportId: string,
    uid: string,
    isSeed = false
  ): Promise<boolean> {
    if (isSeed) {
      return this.getSeedConfirmedResolutionIds().includes(reportId);
    }
    const path = `reports/${reportId}/resolution_confirmations/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'reports', reportId, 'resolution_confirmations', uid));
      return snap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async fetchUserAuthoredReports(uid: string, maxItems = 40): Promise<CivicReport[]> {
    const cached = firestoreCache.readAuthoredReports(uid, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('storageService.fetchUserAuthoredReports');
      return cached.slice(0, maxItems);
    }
    if (isFirestoreBlocked()) return [];

    const path = 'reports';
    return dedupeInFlight(
      `authored_reports:${uid}:${maxItems}`,
      'storageService.fetchUserAuthoredReports',
      async () => {
        try {
          const q = query(
            collection(db, 'reports'),
            where('authorId', '==', uid),
            orderBy('createdAt', 'desc'),
            limit(maxItems)
          );
          const snap = await executeWithResilience('storageService.fetchUserAuthoredReports', () =>
            getDocs(q)
          );
          trackFirestoreDocsRead('storageService.fetchUserAuthoredReports', snap.size);
          const list = mapReportDocs(snap.docs)
            .filter((r) => !r.retentionArchived)
            .sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
          firestoreCache.writeAuthoredReports(uid, list);
          return list;
        } catch (error) {
          const code =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code)
              : '';
          if (code === 'failed-precondition') {
            try {
              const fallbackSnap = await executeWithResilience(
                'storageService.fetchUserAuthoredReports.fallback',
                () =>
                  getDocs(
                    query(collection(db, 'reports'), where('authorId', '==', uid), limit(maxItems))
                  )
              );
              trackFirestoreDocsRead(
                'storageService.fetchUserAuthoredReports.fallback',
                fallbackSnap.size
              );
              const list = mapReportDocs(fallbackSnap.docs)
                .filter((r) => !r.retentionArchived)
                .sort(
                  (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
                );
              firestoreCache.writeAuthoredReports(uid, list);
              return list;
            } catch {
              return [];
            }
          }
          if (isQuotaResourceError(error)) return [];
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  getSponsorsForCity(cityId: string, allowDemoSponsors = IS_SEED_DATA_ENABLED): LocalSponsor[] {
    if (allowDemoSponsors) {
      const citySponsors = LOCAL_SPONSORS.filter((s) => s.cityId === cityId);
      if (citySponsors.length > 0) return citySponsors;
    }
    return [
      {
        id: 'generic-sponsor',
        cityId,
        businessName: 'Espaço para Comércio Local',
        segment: 'Apoiador do Bairro',
        neighborhood: 'Centro e Bairros',
        message:
          'Sua empresa pode aparecer aqui para moradores da cidade e ajudar a fortalecer o Olho na Rua.',
        offerText:
          'Interessado em divulgar sua marca ou apoiar melhorias no bairro? Fale com nossa equipe.',
        contactLabel: 'olhonaruasuport@gmail.com',
        actionUrl:
          'mailto:olhonaruasuport@gmail.com?subject=Parceria%20Apoiador%20Local%20-%20Olho%20na%20Rua',
      },
    ];
  },

  computeCityStatsFromReports(reports: CivicReport[]): CityStats {
    const total = reports.length;
    const openCount = reports.filter((r) => r.status === 'Em aberto').length;
    const awaitingCount = reports.filter((r) => r.status === 'Aguardando confirmação').length;
    const resolvedReports = reports.filter((r) => r.status === 'Resolvido');
    const resolvedCount = resolvedReports.length;
    const resolutionRate = total > 0 ? Math.round((resolvedCount / total) * 100) : 0;

    let avgResolutionDays: number | null = null;
    if (resolvedReports.length > 0) {
      const totalDays = resolvedReports.reduce((sum, rep) => {
        return sum + getDaysOpen(rep.createdAt, rep.resolution?.resolvedAt);
      }, 0);
      avgResolutionDays = Math.round((totalDays / resolvedReports.length) * 10) / 10;
    }

    const neighborhoodCounts = new Map<string, number>();
    for (const r of reports) {
      const n = r.neighborhood || 'Centro';
      neighborhoodCounts.set(n, (neighborhoodCounts.get(n) ?? 0) + 1);
    }

    let topNeighborhood: { name: string; count: number } | null = null;
    for (const [name, count] of neighborhoodCounts.entries()) {
      if (!topNeighborhood || count > topNeighborhood.count) {
        topNeighborhood = { name, count };
      }
    }

    const categoryBreakdown = REPORT_CATEGORIES.map((cat) => {
      const matching = reports.filter((r) => r.category === cat.id);
      const count = matching.length;
      const catOpen = matching.filter((r) => r.status !== 'Resolvido').length;
      return {
        category: cat.id,
        count,
        openCount: catOpen,
        percentage: total > 0 ? Math.round((count / total) * 100) : 0,
      };
    })
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count);

    return {
      total,
      openCount,
      awaitingCount,
      resolvedCount,
      resolutionRate,
      avgResolutionDays,
      topNeighborhood,
      categoryBreakdown,
    };
  },

  async fetchCityStatsOnce(
    cityId: string,
    forceRefresh = false
  ): Promise<CityStatsDocument | null> {
    const cleanCityId = cityId.trim();
    if (!cleanCityId) return null;

    if (!forceRefresh) {
      const cached = firestoreCache.readCityStats(cleanCityId, isFirestoreBlocked());
      if (cached) {
        trackFirestoreCacheHit('storageService.fetchCityStatsOnce');
        return cached;
      }
    }

    if (isFirestoreBlocked()) {
      return firestoreCache.readCityStats(cleanCityId, true);
    }

    return dedupeInFlight(`city_stats:${cleanCityId}`, 'storageService.fetchCityStatsOnce', async () => {
      try {
        const snap = await executeWithResilience('storageService.fetchCityStatsOnce', () =>
          getDoc(doc(db, 'city_stats', cleanCityId))
        );
        trackFirestoreDocsRead('storageService.fetchCityStatsOnce', 1);
        if (!snap.exists()) return null;
        const d = snap.data();
        const mapped: CityStatsDocument = {
          cityId: String(d.cityId || cleanCityId),
          stateUF:
            typeof d.stateUF === 'string' && d.stateUF
              ? d.stateUF
              : extractStateUfFromCityId(cleanCityId),
          cityName: typeof d.cityName === 'string' && d.cityName ? d.cityName : undefined,
          total: Number(d.total || 0),
          openCount: Number(d.openCount || 0),
          awaitingCount: Number(d.awaitingCount || 0),
          resolvedCount: Number(d.resolvedCount || 0),
          totalResolutionDays: Number(d.totalResolutionDays || 0),
          topNeighborhoodName:
            typeof d.topNeighborhoodName === 'string' ? d.topNeighborhoodName : undefined,
          topNeighborhoodCount:
            typeof d.topNeighborhoodCount === 'number' ? d.topNeighborhoodCount : undefined,
          categoryTotalCounts: sanitizeNumberMap(d.categoryTotalCounts),
          categoryOpenCounts: sanitizeNumberMap(d.categoryOpenCounts),
          categoryResolvedCounts: sanitizeNumberMap(d.categoryResolvedCounts),
          categoryResolutionDays: sanitizeDecimalNumberMap(d.categoryResolutionDays),
          resolutionBuckets: d.resolutionBuckets
            ? sanitizeResolutionBuckets(d.resolutionBuckets)
            : undefined,
          neighborhoodCounts: sanitizeNumberMap(d.neighborhoodCounts),
          archivedStats:
            d.archivedStats && typeof d.archivedStats === 'object'
              ? {
                  total: Number((d.archivedStats as Record<string, unknown>).total || 0),
                  resolvedCount: Number(
                    (d.archivedStats as Record<string, unknown>).resolvedCount || 0
                  ),
                  totalResolutionDays: Number(
                    (d.archivedStats as Record<string, unknown>).totalResolutionDays || 0
                  ),
                  categoryTotalCounts: sanitizeNumberMap(
                    (d.archivedStats as Record<string, unknown>).categoryTotalCounts
                  ),
                  categoryResolvedCounts: (d.archivedStats as Record<string, unknown>)
                    .categoryResolvedCounts
                    ? sanitizeNumberMap(
                        (d.archivedStats as Record<string, unknown>).categoryResolvedCounts
                      )
                    : undefined,
                  categoryResolutionDays: (d.archivedStats as Record<string, unknown>)
                    .categoryResolutionDays
                    ? sanitizeDecimalNumberMap(
                        (d.archivedStats as Record<string, unknown>).categoryResolutionDays
                      )
                    : undefined,
                  resolutionBuckets: (d.archivedStats as Record<string, unknown>).resolutionBuckets
                    ? sanitizeResolutionBuckets(
                        (d.archivedStats as Record<string, unknown>).resolutionBuckets
                      )
                    : undefined,
                  neighborhoodCounts: sanitizeNumberMap(
                    (d.archivedStats as Record<string, unknown>).neighborhoodCounts
                  ),
                  lastArchivedAt: (d.archivedStats as Record<string, unknown>).lastArchivedAt
                    ? timestampToIso((d.archivedStats as Record<string, unknown>).lastArchivedAt)
                    : undefined,
                }
              : undefined,
          updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
        };
        firestoreCache.writeCityStats(cleanCityId, mapped);
        return mapped;
      } catch {
        return firestoreCache.readCityStats(cleanCityId, true);
      }
    });
  },

  subscribeToCityStats(
    cityId: string,
    onUpdate: (statsDoc: CityStatsDocument | null) => void
  ): Unsubscribe {
    const path = `city_stats/${cityId}`;
    const cached = firestoreCache.readCityStats(cityId, true);
    if (cached) {
      onUpdate(cached);
    }

    return acquireSharedListener<CityStatsDocument | null>(
      `city_stats:${cityId}`,
      'storageService.subscribeToCityStats',
      (emit, emitError) => {
        const statsRef = doc(db, 'city_stats', cityId);
        return onSnapshot(
          statsRef,
          (snap) => {
            trackFirestoreDocsRead('storageService.subscribeToCityStats', 1);
            if (!snap.exists()) {
              emit(null);
              return;
            }
            const d = snap.data();
            const mapped: CityStatsDocument = {
              cityId: String(d.cityId || cityId),
              stateUF:
                typeof d.stateUF === 'string' && d.stateUF
                  ? d.stateUF
                  : extractStateUfFromCityId(cityId),
              cityName: typeof d.cityName === 'string' && d.cityName ? d.cityName : undefined,
              total: Number(d.total || 0),
              openCount: Number(d.openCount || 0),
              awaitingCount: Number(d.awaitingCount || 0),
              resolvedCount: Number(d.resolvedCount || 0),
              totalResolutionDays: Number(d.totalResolutionDays || 0),
              topNeighborhoodName:
                typeof d.topNeighborhoodName === 'string' ? d.topNeighborhoodName : undefined,
              topNeighborhoodCount:
                typeof d.topNeighborhoodCount === 'number' ? d.topNeighborhoodCount : undefined,
              categoryTotalCounts: sanitizeNumberMap(d.categoryTotalCounts),
              categoryOpenCounts: sanitizeNumberMap(d.categoryOpenCounts),
              categoryResolvedCounts: sanitizeNumberMap(d.categoryResolvedCounts),
              categoryResolutionDays: sanitizeDecimalNumberMap(d.categoryResolutionDays),
              resolutionBuckets: d.resolutionBuckets
                ? sanitizeResolutionBuckets(d.resolutionBuckets)
                : undefined,
              neighborhoodCounts: sanitizeNumberMap(d.neighborhoodCounts),
              archivedStats:
                d.archivedStats && typeof d.archivedStats === 'object'
                  ? {
                      total: Number((d.archivedStats as Record<string, unknown>).total || 0),
                      resolvedCount: Number(
                        (d.archivedStats as Record<string, unknown>).resolvedCount || 0
                      ),
                      totalResolutionDays: Number(
                        (d.archivedStats as Record<string, unknown>).totalResolutionDays || 0
                      ),
                      categoryTotalCounts: sanitizeNumberMap(
                        (d.archivedStats as Record<string, unknown>).categoryTotalCounts
                      ),
                      categoryResolvedCounts: (d.archivedStats as Record<string, unknown>)
                        .categoryResolvedCounts
                        ? sanitizeNumberMap(
                            (d.archivedStats as Record<string, unknown>).categoryResolvedCounts
                          )
                        : undefined,
                      categoryResolutionDays: (d.archivedStats as Record<string, unknown>)
                        .categoryResolutionDays
                        ? sanitizeDecimalNumberMap(
                            (d.archivedStats as Record<string, unknown>).categoryResolutionDays
                          )
                        : undefined,
                      resolutionBuckets: (d.archivedStats as Record<string, unknown>)
                        .resolutionBuckets
                        ? sanitizeResolutionBuckets(
                            (d.archivedStats as Record<string, unknown>).resolutionBuckets
                          )
                        : undefined,
                      neighborhoodCounts: sanitizeNumberMap(
                        (d.archivedStats as Record<string, unknown>).neighborhoodCounts
                      ),
                      lastArchivedAt: (d.archivedStats as Record<string, unknown>).lastArchivedAt
                        ? timestampToIso((d.archivedStats as Record<string, unknown>).lastArchivedAt)
                        : undefined,
                    }
                  : undefined,
              updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
            };
            firestoreCache.writeCityStats(cityId, mapped);
            emit(mapped);
          },
          emitError
        );
      },
      onUpdate,
      (error) => {
        if (isQuotaResourceError(error)) {
          onUpdate(firestoreCache.readCityStats(cityId, true));
          return;
        }
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
  },

  async syncCityStatsOnCreate(
    cityId: string,
    category: ReportCategory,
    neighborhood: string,
    cityName?: string
  ): Promise<void> {
    if (IS_CLOUD_FUNCTIONS_ENABLED) return;
    const statsRef = doc(db, 'city_stats', cityId);
    const cleanNeighborhood = (neighborhood.trim() || 'Centro').slice(0, 80);
    const resolvedCityName = (cityName?.trim() || formatCityNameFallback(cityId)).slice(0, 80);

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        if (!snap.exists()) {
          const countSnap = await getCountFromServer(
            query(collection(db, 'reports'), where('cityId', '==', cityId))
          );
          if (countSnap.data().count > 1) {
            return;
          }
          tx.set(statsRef, {
            cityId,
            stateUF: extractStateUfFromCityId(cityId),
            ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
            total: 1,
            openCount: 1,
            awaitingCount: 0,
            resolvedCount: 0,
            totalResolutionDays: 0,
            topNeighborhoodName: cleanNeighborhood,
            topNeighborhoodCount: 1,
            categoryTotalCounts: { [category]: 1 },
            categoryOpenCounts: { [category]: 1 },
            categoryResolvedCounts: {},
            categoryResolutionDays: {},
            resolutionBuckets: { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 },
            neighborhoodCounts: { [cleanNeighborhood]: 1 },
            updatedAt: serverTimestamp(),
          });
          return;
        }

        const prev = snap.data();
        const nextTotal = Number(prev.total || 0) + 1;
        const nextOpen = Number(prev.openCount || 0) + 1;
        const nextAwaiting = Number(prev.awaitingCount || 0);
        const nextResolved = Number(prev.resolvedCount || 0);
        const catTotals = sanitizeNumberMap(prev.categoryTotalCounts);
        const catOpens = sanitizeNumberMap(prev.categoryOpenCounts);
        const catResolved = sanitizeNumberMap(prev.categoryResolvedCounts);
        const catResDays = sanitizeDecimalNumberMap(prev.categoryResolutionDays);
        const buckets = sanitizeResolutionBuckets(prev.resolutionBuckets);
        const nCounts = sanitizeNumberMap(prev.neighborhoodCounts);

        catTotals[category] = (catTotals[category] ?? 0) + 1;
        catOpens[category] = (catOpens[category] ?? 0) + 1;
        if (cleanNeighborhood in nCounts || Object.keys(nCounts).length < 480) {
          nCounts[cleanNeighborhood] = (nCounts[cleanNeighborhood] ?? 0) + 1;
        }

        const top = pickTopNeighborhood(nCounts, nextTotal);
        const prevCityName =
          typeof prev.cityName === 'string' && prev.cityName.trim().length >= 2
            ? prev.cityName.trim()
            : resolvedCityName;
        const payload: Record<string, unknown> = {
          cityId,
          stateUF: extractStateUfFromCityId(cityId),
          ...(prevCityName.length >= 2 ? { cityName: prevCityName } : {}),
          total: nextTotal,
          openCount: nextOpen,
          awaitingCount: nextAwaiting,
          resolvedCount: nextResolved,
          totalResolutionDays: Number(prev.totalResolutionDays || 0),
          categoryTotalCounts: catTotals,
          categoryOpenCounts: catOpens,
          categoryResolvedCounts: catResolved,
          categoryResolutionDays: catResDays,
          resolutionBuckets: buckets,
          neighborhoodCounts: nCounts,
          updatedAt: serverTimestamp(),
        };
        if (prev.archivedStats && typeof prev.archivedStats === 'object') {
          payload.archivedStats = prev.archivedStats;
        }
        if (top) {
          payload.topNeighborhoodName = top.name;
          payload.topNeighborhoodCount = top.count;
        }
        tx.update(statsRef, payload);
      });
    } catch {
      // Non-blocking aggregation sync; core report creation already committed
    }
  },

  async syncCityStatsOnResolutionSubmit(
    report: CivicReport,
    isDirect: boolean
  ): Promise<void> {
    if (IS_CLOUD_FUNCTIONS_ENABLED || report.status !== 'Em aberto') return;
    const statsRef = doc(db, 'city_stats', report.cityId);

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        if (!snap.exists()) return;

        const prev = snap.data();
        const prevOpen = Number(prev.openCount || 0);
        if (prevOpen <= 0) return;

        const nextOpen = prevOpen - 1;
        const prevAwaiting = Number(prev.awaitingCount || 0);
        const prevResolved = Number(prev.resolvedCount || 0);
        const nextAwaiting = isDirect ? prevAwaiting : prevAwaiting + 1;
        const nextResolved = isDirect ? prevResolved + 1 : prevResolved;
        const addedDays = isDirect
          ? Math.min(3650, Math.max(0, getDaysOpen(report.createdAt, new Date().toISOString())))
          : 0;
        const catTotals = sanitizeNumberMap(prev.categoryTotalCounts);
        const catOpens = sanitizeNumberMap(prev.categoryOpenCounts);
        const catResolved = sanitizeNumberMap(prev.categoryResolvedCounts);
        const catResDays = sanitizeDecimalNumberMap(prev.categoryResolutionDays);
        const buckets = sanitizeResolutionBuckets(prev.resolutionBuckets);
        const nCounts = sanitizeNumberMap(prev.neighborhoodCounts);

        if (isDirect) {
          const nextCatOpen = Math.max(0, (catOpens[report.category] ?? 1) - 1);
          if (nextCatOpen > 0) {
            catOpens[report.category] = nextCatOpen;
          } else {
            delete catOpens[report.category];
          }
          catResolved[report.category] = (catResolved[report.category] ?? 0) + 1;
          catResDays[report.category] =
            Math.round(((catResDays[report.category] ?? 0) + addedDays) * 10) / 10;
          const bucketKey = getResolutionBucketKey(addedDays);
          buckets[bucketKey] += 1;
        }

        const total = nextOpen + nextAwaiting + nextResolved;
        const top = pickTopNeighborhood(nCounts, total);
        const payload: Record<string, unknown> = {
          cityId: report.cityId,
          stateUF: extractStateUfFromCityId(report.cityId),
          total,
          openCount: nextOpen,
          awaitingCount: nextAwaiting,
          resolvedCount: nextResolved,
          totalResolutionDays: Math.round((Number(prev.totalResolutionDays || 0) + addedDays) * 10) / 10,
          categoryTotalCounts: catTotals,
          categoryOpenCounts: catOpens,
          categoryResolvedCounts: catResolved,
          categoryResolutionDays: catResDays,
          resolutionBuckets: buckets,
          neighborhoodCounts: nCounts,
          updatedAt: serverTimestamp(),
        };
        if (typeof prev.cityName === 'string' && prev.cityName.trim().length >= 2) {
          payload.cityName = prev.cityName.trim().slice(0, 80);
        } else if (report.cityName?.trim().length >= 2) {
          payload.cityName = report.cityName.trim().slice(0, 80);
        }
        if (prev.archivedStats && typeof prev.archivedStats === 'object') {
          payload.archivedStats = prev.archivedStats;
        }
        if (top) {
          payload.topNeighborhoodName = top.name;
          payload.topNeighborhoodCount = top.count;
        }
        tx.update(statsRef, payload);
      });
    } catch {
      // Non-blocking aggregation sync
    }
  },

  async syncCityStatsOnResolutionConfirm(report: CivicReport): Promise<void> {
    if (IS_CLOUD_FUNCTIONS_ENABLED || report.status !== 'Aguardando confirmação') return;
    const statsRef = doc(db, 'city_stats', report.cityId);

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(statsRef);
        if (!snap.exists()) return;

        const prev = snap.data();
        const prevAwaiting = Number(prev.awaitingCount || 0);
        if (prevAwaiting <= 0) return;

        const nextOpen = Number(prev.openCount || 0);
        const nextAwaiting = prevAwaiting - 1;
        const nextResolved = Number(prev.resolvedCount || 0) + 1;
        const addedDays = Math.min(
          3650,
          Math.max(0, getDaysOpen(report.createdAt, new Date().toISOString()))
        );
        const catTotals = sanitizeNumberMap(prev.categoryTotalCounts);
        const catOpens = sanitizeNumberMap(prev.categoryOpenCounts);
        const catResolved = sanitizeNumberMap(prev.categoryResolvedCounts);
        const catResDays = sanitizeDecimalNumberMap(prev.categoryResolutionDays);
        const buckets = sanitizeResolutionBuckets(prev.resolutionBuckets);
        const nCounts = sanitizeNumberMap(prev.neighborhoodCounts);

        const nextCatOpen = Math.max(0, (catOpens[report.category] ?? 1) - 1);
        if (nextCatOpen > 0) {
          catOpens[report.category] = nextCatOpen;
        } else {
          delete catOpens[report.category];
        }
        catResolved[report.category] = (catResolved[report.category] ?? 0) + 1;
        catResDays[report.category] =
          Math.round(((catResDays[report.category] ?? 0) + addedDays) * 10) / 10;
        const bucketKey = getResolutionBucketKey(addedDays);
        buckets[bucketKey] += 1;

        const total = nextOpen + nextAwaiting + nextResolved;
        const top = pickTopNeighborhood(nCounts, total);
        const payload: Record<string, unknown> = {
          cityId: report.cityId,
          stateUF: extractStateUfFromCityId(report.cityId),
          total,
          openCount: nextOpen,
          awaitingCount: nextAwaiting,
          resolvedCount: nextResolved,
          totalResolutionDays: Math.round((Number(prev.totalResolutionDays || 0) + addedDays) * 10) / 10,
          categoryTotalCounts: catTotals,
          categoryOpenCounts: catOpens,
          categoryResolvedCounts: catResolved,
          categoryResolutionDays: catResDays,
          resolutionBuckets: buckets,
          neighborhoodCounts: nCounts,
          updatedAt: serverTimestamp(),
        };
        if (typeof prev.cityName === 'string' && prev.cityName.trim().length >= 2) {
          payload.cityName = prev.cityName.trim().slice(0, 80);
        } else if (report.cityName?.trim().length >= 2) {
          payload.cityName = report.cityName.trim().slice(0, 80);
        }
        if (prev.archivedStats && typeof prev.archivedStats === 'object') {
          payload.archivedStats = prev.archivedStats;
        }
        if (top) {
          payload.topNeighborhoodName = top.name;
          payload.topNeighborhoodCount = top.count;
        }
        tx.update(statsRef, payload);
      });
    } catch {
      // Non-blocking aggregation sync
    }
  },

  async rebuildCityStatsFromCloud(cityId: string): Promise<CityStatsDocument> {
    const path = `city_stats/${cityId}`;
    try {
      if (IS_CLOUD_FUNCTIONS_ENABLED) {
        try {
          const callRebuild = httpsCallable<{ cityId: string }, CityStatsDocument>(
            functions,
            'rebuildCityStats'
          );
          const response = await callRebuild({ cityId });
          if (response.data && response.data.cityId === cityId) {
            return response.data;
          }
        } catch {
          // Fallback para recálculo paginado local caso a Cloud Function ainda não tenha sido publicada
        }
      }

      const statsRef = doc(db, 'city_stats', cityId);
      const existingStatsSnap = await getDoc(statsRef);
      const rawArchived =
        existingStatsSnap.exists() &&
        existingStatsSnap.data().archivedStats &&
        typeof existingStatsSnap.data().archivedStats === 'object'
          ? (existingStatsSnap.data().archivedStats as Record<string, unknown>)
          : null;

      const allDocs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
      let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

      try {
        while (true) {
          const q: Query<DocumentData> = cursor
            ? query(
                collection(db, 'reports'),
                where('cityId', '==', cityId),
                orderBy('createdAt', 'desc'),
                startAfter(cursor),
                limit(500)
              )
            : query(
                collection(db, 'reports'),
                where('cityId', '==', cityId),
                orderBy('createdAt', 'desc'),
                limit(500)
              );
          const snap: QuerySnapshot<DocumentData> = await getDocs(q);
          if (snap.empty) break;
          allDocs.push(...snap.docs);
          if (snap.docs.length < 500) break;
          cursor = snap.docs[snap.docs.length - 1];
        }
      } catch (queryErr) {
        const code =
          typeof queryErr === 'object' && queryErr !== null && 'code' in queryErr
            ? String((queryErr as { code?: unknown }).code)
            : '';
        if (code === 'failed-precondition') {
          allDocs.length = 0;
          let fallbackCursor: QueryDocumentSnapshot<DocumentData> | null = null;
          while (true) {
            const fallbackQ: Query<DocumentData> = fallbackCursor
              ? query(
                  collection(db, 'reports'),
                  where('cityId', '==', cityId),
                  startAfter(fallbackCursor),
                  limit(500)
                )
              : query(
                  collection(db, 'reports'),
                  where('cityId', '==', cityId),
                  limit(500)
                );
            const fallbackSnap: QuerySnapshot<DocumentData> = await getDocs(fallbackQ);
            if (fallbackSnap.empty) break;
            allDocs.push(...fallbackSnap.docs);
            if (fallbackSnap.docs.length < 500) break;
            fallbackCursor = fallbackSnap.docs[fallbackSnap.docs.length - 1];
          }
        } else {
          throw queryErr;
        }
      }

      const mapped = mapReportDocs(allDocs).filter((r) => !r.retentionArchived);
      const archivedTotal = rawArchived ? Math.max(0, Math.round(Number(rawArchived.total || 0))) : 0;
      const archivedResolved = rawArchived
        ? Math.max(0, Math.round(Number(rawArchived.resolvedCount || 0)))
        : 0;
      const archivedDays = rawArchived
        ? Math.max(0, Number(rawArchived.totalResolutionDays || 0))
        : 0;
      const archivedCatTotals = rawArchived
        ? sanitizeNumberMap(rawArchived.categoryTotalCounts)
        : {};
      const archivedCatResolved = rawArchived
        ? sanitizeNumberMap(rawArchived.categoryResolvedCounts)
        : {};
      const archivedCatResDays = rawArchived
        ? sanitizeDecimalNumberMap(rawArchived.categoryResolutionDays)
        : {};
      const archivedBuckets = rawArchived
        ? sanitizeResolutionBuckets(rawArchived.resolutionBuckets)
        : { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 };
      const archivedNeighborhoods = rawArchived
        ? sanitizeNumberMap(rawArchived.neighborhoodCounts)
        : {};

      const openCount = mapped.filter((r) => r.status === 'Em aberto').length;
      const awaitingCount = mapped.filter((r) => r.status === 'Aguardando confirmação').length;
      const resolvedReports = mapped.filter((r) => r.status === 'Resolvido');
      const resolvedCount = resolvedReports.length + archivedResolved;
      const total = openCount + awaitingCount + resolvedCount;

      const liveResolutionDays = resolvedReports.reduce(
        (sum, rep) => sum + Math.max(0, getDaysOpen(rep.createdAt, rep.resolution?.resolvedAt)),
        0
      );
      const totalResolutionDays =
        Math.round((liveResolutionDays + archivedDays) * 10) / 10;

      const categoryTotalCounts: Record<string, number> = { ...archivedCatTotals };
      const categoryOpenCounts: Record<string, number> = {};
      const categoryResolvedCounts: Record<string, number> = { ...archivedCatResolved };
      const categoryResolutionDays: Record<string, number> = { ...archivedCatResDays };
      const resolutionBuckets: ResolutionBuckets = { ...archivedBuckets };
      const neighborhoodCounts: Record<string, number> = { ...archivedNeighborhoods };

      let resolvedCityName =
        mapped.find((r) => typeof r.cityName === 'string' && r.cityName.trim().length >= 2)
          ?.cityName?.trim() ||
        (existingStatsSnap.exists() && typeof existingStatsSnap.data().cityName === 'string'
          ? String(existingStatsSnap.data().cityName).trim()
          : '') ||
        formatCityNameFallback(cityId);
      resolvedCityName = resolvedCityName.slice(0, 80);

      for (const r of mapped) {
        categoryTotalCounts[r.category] = (categoryTotalCounts[r.category] ?? 0) + 1;
        if (r.status === 'Resolvido') {
          const daysOpen = Math.max(0, getDaysOpen(r.createdAt, r.resolution?.resolvedAt));
          categoryResolvedCounts[r.category] = (categoryResolvedCounts[r.category] ?? 0) + 1;
          categoryResolutionDays[r.category] =
            Math.round(((categoryResolutionDays[r.category] ?? 0) + daysOpen) * 10) / 10;
          const bucketKey = getResolutionBucketKey(daysOpen);
          resolutionBuckets[bucketKey] += 1;
        } else {
          categoryOpenCounts[r.category] = (categoryOpenCounts[r.category] ?? 0) + 1;
        }
        const n = (r.neighborhood || 'Centro').trim().slice(0, 80);
        if (n in neighborhoodCounts || Object.keys(neighborhoodCounts).length < 480) {
          neighborhoodCounts[n] = (neighborhoodCounts[n] ?? 0) + 1;
        }
      }

      const top = pickTopNeighborhood(neighborhoodCounts, total);
      const stateUF = extractStateUfFromCityId(cityId);
      const writePayload: Record<string, unknown> = {
        cityId,
        stateUF,
        ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
        total,
        openCount,
        awaitingCount,
        resolvedCount,
        totalResolutionDays,
        categoryTotalCounts,
        categoryOpenCounts,
        categoryResolvedCounts,
        categoryResolutionDays,
        resolutionBuckets,
        neighborhoodCounts,
        updatedAt: serverTimestamp(),
      };
      if (rawArchived) {
        writePayload.archivedStats = rawArchived;
      }
      if (top) {
        writePayload.topNeighborhoodName = top.name;
        writePayload.topNeighborhoodCount = top.count;
      }

      await setDoc(statsRef, writePayload);

      const archivedStatsObj: ArchivedCityStats | undefined = rawArchived
        ? {
            total: archivedTotal,
            resolvedCount: archivedResolved,
            totalResolutionDays: Math.round(archivedDays * 10) / 10,
            categoryTotalCounts: archivedCatTotals,
            categoryResolvedCounts: archivedCatResolved,
            categoryResolutionDays: archivedCatResDays,
            resolutionBuckets: archivedBuckets,
            neighborhoodCounts: archivedNeighborhoods,
            lastArchivedAt: rawArchived.lastArchivedAt
              ? timestampToIso(rawArchived.lastArchivedAt)
              : undefined,
          }
        : undefined;

      return {
        cityId,
        stateUF,
        cityName: resolvedCityName.length >= 2 ? resolvedCityName : undefined,
        total,
        openCount,
        awaitingCount,
        resolvedCount,
        totalResolutionDays,
        topNeighborhoodName: top?.name,
        topNeighborhoodCount: top?.count,
        categoryTotalCounts,
        categoryOpenCounts,
        categoryResolvedCounts,
        categoryResolutionDays,
        resolutionBuckets,
        neighborhoodCounts,
        archivedStats: archivedStatsObj,
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  findActivePowerOutage(
    cityId: string,
    neighborhood: string,
    allReports: CivicReport[],
    coords?: { lat: number; lng: number } | null,
    targetCategory: ReportCategory = 'Sem Energia'
  ): CivicReport | null {
    if (!isUtilityOutageCategory(targetCategory)) return null;
    const cleanNeighborhood = normalizeNeighborhoodKey(neighborhood);
    const hasCoords = Boolean(
      coords &&
        Number.isFinite(coords.lat) &&
        Number.isFinite(coords.lng) &&
        (Math.abs(coords.lat) > 0.0001 || Math.abs(coords.lng) > 0.0001)
    );

    const scored: Array<{ report: CivicReport; distanceMeters: number; score: number }> = [];

    for (const r of allReports) {
      if (r.retentionArchived) continue;
      if (r.cityId !== cityId) continue;
      if (r.category !== targetCategory) continue;
      if (r.status === 'Resolvido') continue;

      const rNeigh = normalizeNeighborhoodKey(r.neighborhood || 'Centro');
      const neighborhoodMatch =
        Boolean(cleanNeighborhood) && rNeigh === cleanNeighborhood;

      let distanceMeters = Number.POSITIVE_INFINITY;
      if (
        hasCoords &&
        coords &&
        Number.isFinite(r.lat) &&
        Number.isFinite(r.lng) &&
        (Math.abs(r.lat) > 0.0001 || Math.abs(r.lng) > 0.0001)
      ) {
        distanceMeters = calculateHaversineMeters(coords.lat, coords.lng, r.lat, r.lng);
      }

      const proximityMatch = distanceMeters <= 950;
      const sameNeighborhoodReasonable =
        neighborhoodMatch &&
        (!Number.isFinite(distanceMeters) || distanceMeters <= 4500);

      if (!proximityMatch && !sameNeighborhoodReasonable) {
        continue;
      }

      const rankScore =
        (proximityMatch ? 1000 : 0) +
        (neighborhoodMatch ? 400 : 0) +
        r.confirmations * 10 -
        (Number.isFinite(distanceMeters) ? distanceMeters / 50 : 0);

      scored.push({ report: r, distanceMeters, score: rankScore });
    }

    if (scored.length === 0) return null;
    scored.sort((a, b) => b.score - a.score);
    return scored[0].report;
  },

  async findActivePowerOutageCloud(
    cityId: string,
    neighborhood: string,
    allReports: CivicReport[],
    coords?: { lat: number; lng: number } | null,
    targetCategory: ReportCategory = 'Sem Energia'
  ): Promise<CivicReport | null> {
    if (!isUtilityOutageCategory(targetCategory)) return null;
    const localHit = this.findActivePowerOutage(
      cityId,
      neighborhood,
      allReports,
      coords,
      targetCategory
    );
    if (localHit) return localHit;

    try {
      let snap;
      try {
        snap = await getDocs(
          query(
            collection(db, 'reports'),
            where('cityId', '==', cityId),
            where('category', '==', targetCategory),
            orderBy('createdAt', 'desc'),
            limit(25)
          )
        );
      } catch {
        snap = await getDocs(
          query(
            collection(db, 'reports'),
            where('cityId', '==', cityId),
            where('category', '==', targetCategory),
            limit(25)
          )
        );
      }

      const cloudOutages = mapReportDocs(snap.docs);
      return this.findActivePowerOutage(
        cityId,
        neighborhood,
        cloudOutages,
        coords,
        targetCategory
      );
    } catch {
      return null;
    }
  },

  subscribeToAffectedStreets(
    reportId: string,
    onUpdate: (streets: AffectedStreetEntry[]) => void,
    maxStreets = 120
  ): Unsubscribe {
    const path = `reports/${reportId}/affected_streets`;
    const cached = firestoreCache.readAffectedStreets(reportId, true);
    if (cached && cached.length > 0) {
      onUpdate(cached);
    }

    return acquireSharedListener<AffectedStreetEntry[]>(
      `affected_streets:${reportId}:${maxStreets}`,
      'storageService.subscribeToAffectedStreets',
      (emit, emitError) => {
        const streetsQuery = query(
          collection(db, 'reports', reportId, 'affected_streets'),
          orderBy('createdAt', 'desc'),
          limit(maxStreets)
        );
        return onSnapshot(
          streetsQuery,
          (snapshot) => {
            trackFirestoreDocsRead('storageService.subscribeToAffectedStreets', snapshot.size);
            const list: AffectedStreetEntry[] = snapshot.docs.map((docSnap) =>
              mapAffectedStreetDoc(docSnap, reportId)
            );
            firestoreCache.writeAffectedStreets(reportId, list);
            emit(list);
          },
          emitError
        );
      },
      onUpdate,
      (error) => {
        if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  async fetchAffectedStreetsForReport(
    reportId: string,
    maxStreets = 120
  ): Promise<AffectedStreetEntry[]> {
    const cached = firestoreCache.readAffectedStreets(reportId, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('storageService.fetchAffectedStreetsForReport');
      return cached.slice(0, maxStreets);
    }
    if (isFirestoreBlocked()) return [];

    const path = `reports/${reportId}/affected_streets`;
    return dedupeInFlight(
      `affected_streets:${reportId}:${maxStreets}`,
      'storageService.fetchAffectedStreetsForReport',
      async () => {
        try {
          const streetsQuery = query(
            collection(db, 'reports', reportId, 'affected_streets'),
            orderBy('createdAt', 'desc'),
            limit(maxStreets)
          );
          const snapshot = await executeWithResilience(
            'storageService.fetchAffectedStreetsForReport',
            () => getDocs(streetsQuery)
          );
          trackFirestoreDocsRead('storageService.fetchAffectedStreetsForReport', snapshot.size);
          const list = snapshot.docs.map((docSnap) => mapAffectedStreetDoc(docSnap, reportId));
          firestoreCache.writeAffectedStreets(reportId, list);
          return list;
        } catch (error) {
          if (isQuotaResourceError(error)) {
            return firestoreCache.readAffectedStreets(reportId, true) || [];
          }
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  async hasUserJoinedOutageStreet(
    reportId: string,
    uid: string,
    addressOrStreetKey: string,
    neighborhood?: string,
    isSeed = false
  ): Promise<StreetParticipantEntry | null> {
    const cleanInput = addressOrStreetKey.trim();
    if (!uid || cleanInput.length < 2) return null;

    const compoundStreetId = buildOutageStreetKey(cleanInput, neighborhood);
    const legacyStreetId = normalizeStreetKey(cleanInput);
    const candidateKeys = Array.from(
      new Set([
        ...(cleanInput.includes('--') ? [cleanInput] : []),
        compoundStreetId,
        legacyStreetId,
      ])
    ).filter((k) => k.length >= 2 && `${k}__${uid}`.length <= 128);

    if (isSeed) {
      const seedParticipants = safeReadJson<Record<string, OutageCoverageScope>>(
        STORAGE_KEYS.SEED_STREET_PARTICIPANTS,
        {}
      );
      for (const key of candidateKeys) {
        const storedScope = seedParticipants[`${reportId}:${key}:${uid}`];
        if (storedScope) {
          return {
            id: `${key}__${uid}`,
            reportId,
            streetKey: key,
            uid,
            coverageScope: storedScope,
            createdAt: new Date().toISOString(),
          };
        }
      }
      return null;
    }

    for (const key of candidateKeys) {
      const participantId = `${key}__${uid}`;
      try {
        const snap = await getDoc(
          doc(db, 'reports', reportId, 'street_participants', participantId)
        );
        if (snap.exists()) {
          const d = snap.data();
          return {
            id: snap.id,
            reportId: String(d.reportId || reportId),
            streetKey: String(d.streetKey || key),
            uid: String(d.uid || uid),
            coverageScope: parseOutageCoverage(d.coverageScope) ?? 'partial_street',
            createdAt: timestampToIso(d.createdAt),
            updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
          };
        }
      } catch {
        // Non-blocking lookup
      }
    }
    return null;
  },

  async joinPowerOutage(
    report: CivicReport,
    streetInput:
      | string
      | {
          address: string;
          neighborhood?: string;
          lat?: number;
          lng?: number;
          coverageScope?: OutageCoverageScope;
        },
    user: UserProfile,
    _alreadyConfirmed = false
  ): Promise<JoinOutageOutcome> {
    const rawAddress = typeof streetInput === 'string' ? streetInput : streetInput.address;
    const cleanStreet = rawAddress.trim().slice(0, 160);
    const rawNeighborhood =
      typeof streetInput === 'object' && streetInput.neighborhood?.trim()
        ? streetInput.neighborhood.trim()
        : report.neighborhood || 'Centro';
    const incomingNeighborhoodKey = normalizeNeighborhoodSlug(rawNeighborhood);
    const parentNeighborhoodKey = normalizeNeighborhoodSlug(report.neighborhood || 'Centro');
    const incomingScope: OutageCoverageScope =
      typeof streetInput === 'object' && streetInput.coverageScope
        ? streetInput.coverageScope
        : 'partial_street';
    const inputLat =
      typeof streetInput === 'object' &&
      typeof streetInput.lat === 'number' &&
      Number.isFinite(streetInput.lat)
        ? streetInput.lat
        : undefined;
    const inputLng =
      typeof streetInput === 'object' &&
      typeof streetInput.lng === 'number' &&
      Number.isFinite(streetInput.lng)
        ? streetInput.lng
        : undefined;
    const coordStr =
      inputLat !== undefined && inputLng !== undefined
        ? `${inputLat.toFixed(5)},${inputLng.toFixed(5)}`
        : null;

    if (cleanStreet.length < 2) {
      return { status: 'unavailable' };
    }

    const compoundStreetId = buildOutageStreetKey(cleanStreet, rawNeighborhood);
    const legacyStreetId = normalizeStreetKey(cleanStreet);

    if (report.isSeed) {
      const seedReports = this.getSeedReports();
      const confirmedIds = this.getSeedConfirmedIds();
      const alreadyConfirmedReport = confirmedIds.includes(report.id);
      const nextConfirmed = alreadyConfirmedReport
        ? confirmedIds
        : [...confirmedIds, report.id];

      const seedParticipants = safeReadJson<Record<string, OutageCoverageScope>>(
        STORAGE_KEYS.SEED_STREET_PARTICIPANTS,
        {}
      );
      const seedParticipantKey = `${report.id}:${compoundStreetId}:${user.uid}`;
      const legacyParticipantKey = `${report.id}:${legacyStreetId}:${user.uid}`;
      const prevScope =
        seedParticipants[seedParticipantKey] ?? seedParticipants[legacyParticipantKey];

      const targetReport = seedReports.find((r) => r.id === report.id);
      const currentStreets = targetReport?.affectedStreets || (targetReport ? [targetReport.address] : []);
      const streetExists = currentStreets.some(
        (s) => normalizeStreetKey(s) === legacyStreetId
      );

      if (prevScope) {
        const promoted =
          getOutageCoverageRank(incomingScope) > getOutageCoverageRank(prevScope);
        if (!promoted) {
          return {
            status: 'already_joined',
            streetKey: compoundStreetId,
            streetAddress: cleanStreet,
            coverageScope: prevScope,
          };
        }
        seedParticipants[seedParticipantKey] = incomingScope;
        safeWriteJson(STORAGE_KEYS.SEED_STREET_PARTICIPANTS, seedParticipants);
        const next = seedReports.map((r) =>
          r.id !== report.id
            ? r
            : {
                ...r,
                outageCoverage: promoteOutageCoverage(r.outageCoverage, incomingScope),
              }
        );
        safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
        return {
          status: 'updated_scope',
          streetKey: compoundStreetId,
          streetAddress: cleanStreet,
          coverageScope: incomingScope,
          seedReports: next,
        };
      }

      const next = seedReports.map((r) => {
        if (r.id !== report.id) return r;
        const updatedStreets = streetExists ? currentStreets : [...currentStreets, cleanStreet];
        const currentCoords = r.affectedCoords || [`${r.lat.toFixed(5)},${r.lng.toFixed(5)}`];
        const updatedCoords =
          coordStr && !currentCoords.includes(coordStr)
            ? [...currentCoords, coordStr]
            : currentCoords;

        return {
          ...r,
          confirmations: alreadyConfirmedReport ? r.confirmations : r.confirmations + 1,
          outageCoverage: promoteOutageCoverage(r.outageCoverage, incomingScope),
          affectedStreets: updatedStreets,
          affectedCoords: updatedCoords,
          affectedStreetsCount: updatedStreets.length,
        };
      });

      seedParticipants[seedParticipantKey] = incomingScope;
      safeWriteJson(STORAGE_KEYS.SEED_STREET_PARTICIPANTS, seedParticipants);
      safeWriteJson(STORAGE_KEYS.SEED_CONFIRMED_REPORTS, nextConfirmed);
      safeWriteJson(STORAGE_KEYS.SEED_REPORTS, next);
      return {
        status: streetExists ? 'reinforced_street' : 'added_street',
        streetKey: compoundStreetId,
        streetAddress: cleanStreet,
        coverageScope: incomingScope,
        seedReports: next,
      };
    }

    const checkLegacyDoc =
      legacyStreetId !== compoundStreetId &&
      incomingNeighborhoodKey === parentNeighborhoodKey;

    const reportRef = doc(db, 'reports', report.id);
    const compoundStreetRef = doc(
      db,
      'reports',
      report.id,
      'affected_streets',
      compoundStreetId
    );
    const legacyStreetRef = checkLegacyDoc
      ? doc(db, 'reports', report.id, 'affected_streets', legacyStreetId)
      : null;
    const compoundParticipantRef = doc(
      db,
      'reports',
      report.id,
      'street_participants',
      `${compoundStreetId}__${user.uid}`
    );
    const legacyParticipantRef = checkLegacyDoc
      ? doc(
          db,
          'reports',
          report.id,
          'street_participants',
          `${legacyStreetId}__${user.uid}`
        )
      : null;
    const confirmationRef = doc(db, 'reports', report.id, 'confirmations', user.uid);
    const userMirrorRef = doc(db, 'users_private', user.uid, 'confirmations', report.id);

    try {
      return await runTransaction(db, async (tx): Promise<JoinOutageOutcome> => {
        const [
          reportSnap,
          compoundStreetSnap,
          legacyStreetSnap,
          compoundParticipantSnap,
          legacyParticipantSnap,
          confSnap,
          userMirrorSnap,
        ] = await Promise.all([
          tx.get(reportRef),
          tx.get(compoundStreetRef),
          legacyStreetRef ? tx.get(legacyStreetRef) : Promise.resolve(null),
          tx.get(compoundParticipantRef),
          legacyParticipantRef ? tx.get(legacyParticipantRef) : Promise.resolve(null),
          tx.get(confirmationRef),
          tx.get(userMirrorRef),
        ]);

        if (!reportSnap.exists()) {
          return { status: 'unavailable' };
        }
        const freshReportData = reportSnap.data() as Record<string, unknown>;
        if (
          freshReportData.status === 'Resolvido' ||
          !isUtilityOutageCategory(freshReportData.category as ReportCategory)
        ) {
          return { status: 'unavailable' };
        }

        const matchedLegacy = Boolean(
          !compoundStreetSnap.exists() && legacyStreetSnap && legacyStreetSnap.exists()
        );
        const streetId = matchedLegacy ? legacyStreetId : compoundStreetId;
        const streetRef =
          matchedLegacy && legacyStreetRef ? legacyStreetRef : compoundStreetRef;
        const streetSnap =
          matchedLegacy && legacyStreetSnap ? legacyStreetSnap : compoundStreetSnap;
        const participantRef =
          matchedLegacy && legacyParticipantRef
            ? legacyParticipantRef
            : compoundParticipantRef;
        const participantSnap =
          matchedLegacy && legacyParticipantSnap
            ? legacyParticipantSnap
            : compoundParticipantSnap;

        const hasReportConfirmation = confSnap.exists();
        const hasUserMirror = userMirrorSnap.exists();
        const freshConfirmations = Math.max(
          0,
          Math.trunc(Number(freshReportData.confirmations || 0))
        );
        const existingParentScope = parseOutageCoverage(freshReportData.outageCoverage);

        // Case A: Canonical street already mapped — allow +1 once per UID, or scope refinement only
        if (streetSnap.exists()) {
          const existingStreetData = streetSnap.data() as Record<string, unknown>;
          const existingStreetScope = parseOutageCoverage(existingStreetData.coverageScope);
          const nextStreetScope = promoteOutageCoverage(existingStreetScope, incomingScope);
          const scopePromoted =
            getOutageCoverageRank(nextStreetScope) >
            getOutageCoverageRank(existingStreetScope);
          const existingPoints = Array.isArray(existingStreetData.points)
            ? existingStreetData.points.map(String)
            : [];
          const nextPoints = mergeStreetPointStrings(
            existingStreetData.points,
            typeof existingStreetData.lat === 'number' ? existingStreetData.lat : undefined,
            typeof existingStreetData.lng === 'number' ? existingStreetData.lng : undefined,
            coordStr
          );
          const addedNewPoint = nextPoints.length > existingPoints.length;
          const hasAlreadyParticipated =
            participantSnap.exists() || existingStreetData.authorId === user.uid;
          const streetAddress = String(existingStreetData.address || cleanStreet);

          if (hasAlreadyParticipated) {
            if (!scopePromoted && !addedNewPoint) {
              return {
                status: 'already_joined',
                streetKey: streetId,
                streetAddress,
                coverageScope: existingStreetScope ?? nextStreetScope,
              };
            }

            tx.update(streetRef, {
              coverageScope: nextStreetScope,
              points: nextPoints,
              updatedAt: serverTimestamp(),
            });

            if (participantSnap.exists()) {
              if (scopePromoted) {
                tx.update(participantRef, {
                  coverageScope: nextStreetScope,
                  updatedAt: serverTimestamp(),
                });
              }
            } else {
              tx.set(participantRef, {
                reportId: report.id,
                streetKey: streetId,
                uid: user.uid,
                coverageScope: nextStreetScope,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }

            const nextParentScope = promoteOutageCoverage(
              existingParentScope,
              nextStreetScope
            );
            const parentPatch: Record<string, unknown> = {
              updatedAt: serverTimestamp(),
            };
            if (!existingParentScope || nextParentScope !== existingParentScope) {
              parentPatch.outageCoverage = nextParentScope;
            }
            if (!hasReportConfirmation) {
              parentPatch.confirmations = freshConfirmations + 1;
              tx.set(confirmationRef, {
                uid: user.uid,
                reportId: report.id,
                createdAt: serverTimestamp(),
              });
              if (!hasUserMirror) {
                tx.set(userMirrorRef, {
                  uid: user.uid,
                  reportId: report.id,
                  createdAt: serverTimestamp(),
                });
              }
            }

            tx.update(reportRef, parentPatch);
            return {
              status: scopePromoted ? 'updated_scope' : 'already_joined',
              streetKey: streetId,
              streetAddress,
              coverageScope: nextStreetScope,
            };
          }

          const prevReportsCount =
            typeof existingStreetData.reportsCount === 'number' &&
            existingStreetData.reportsCount >= 1
              ? Math.trunc(existingStreetData.reportsCount)
              : 1;
          const nextReportsCount = Math.min(10000, prevReportsCount + 1);

          tx.update(streetRef, {
            coverageScope: nextStreetScope,
            reportsCount: nextReportsCount,
            points: nextPoints,
            updatedAt: serverTimestamp(),
          });
          tx.set(participantRef, {
            reportId: report.id,
            streetKey: streetId,
            uid: user.uid,
            coverageScope: nextStreetScope,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const nextParentScope = promoteOutageCoverage(
            existingParentScope,
            nextStreetScope
          );
          const parentPatch: Record<string, unknown> = {
            updatedAt: serverTimestamp(),
          };
          if (!existingParentScope || nextParentScope !== existingParentScope) {
            parentPatch.outageCoverage = nextParentScope;
          }
          if (!hasReportConfirmation) {
            parentPatch.confirmations = freshConfirmations + 1;
            tx.set(confirmationRef, {
              uid: user.uid,
              reportId: report.id,
              createdAt: serverTimestamp(),
            });
            if (!hasUserMirror) {
              tx.set(userMirrorRef, {
                uid: user.uid,
                reportId: report.id,
                createdAt: serverTimestamp(),
              });
            }
          }

          tx.update(reportRef, parentPatch);
          return {
            status: 'reinforced_street',
            streetKey: streetId,
            streetAddress,
            coverageScope: nextStreetScope,
          };
        }

        // Case B: New canonical street — create doc + participant and increment affectedStreetsCount
        const freshAffectedCount =
          typeof freshReportData.affectedStreetsCount === 'number' &&
          Number.isFinite(freshReportData.affectedStreetsCount)
            ? Math.trunc(freshReportData.affectedStreetsCount)
            : Array.isArray(freshReportData.affectedStreets) &&
                freshReportData.affectedStreets.length > 0
              ? freshReportData.affectedStreets.length
              : 1;

        const streetPoints = mergeStreetPointStrings(undefined, inputLat, inputLng, coordStr);
        const streetPayload: Record<string, unknown> = {
          reportId: report.id,
          address: cleanStreet,
          streetKey: streetId,
          neighborhoodKey: incomingNeighborhoodKey,
          coverageScope: incomingScope,
          reportsCount: 1,
          authorId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (inputLat !== undefined && inputLng !== undefined) {
          streetPayload.lat = inputLat;
          streetPayload.lng = inputLng;
        }
        if (streetPoints.length > 0) {
          streetPayload.points = streetPoints;
        }

        tx.set(streetRef, streetPayload);
        tx.set(participantRef, {
          reportId: report.id,
          streetKey: streetId,
          uid: user.uid,
          coverageScope: incomingScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const nextParentScope = promoteOutageCoverage(existingParentScope, incomingScope);
        const updatePayload: Record<string, unknown> = {
          affectedStreetsCount: freshAffectedCount + 1,
          lastStreetId: streetId,
          updatedAt: serverTimestamp(),
        };
        if (!existingParentScope || nextParentScope !== existingParentScope) {
          updatePayload.outageCoverage = nextParentScope;
        }

        if (!hasReportConfirmation) {
          updatePayload.confirmations = freshConfirmations + 1;
          tx.set(confirmationRef, {
            uid: user.uid,
            reportId: report.id,
            createdAt: serverTimestamp(),
          });
          if (!hasUserMirror) {
            tx.set(userMirrorRef, {
              uid: user.uid,
              reportId: report.id,
              createdAt: serverTimestamp(),
            });
          }
        }

        tx.update(reportRef, updatePayload);
        return {
          status: 'added_street',
          streetKey: streetId,
          streetAddress: cleanStreet,
          coverageScope: incomingScope,
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `reports/${report.id}`);
    }
  },

  async hasUserFlaggedReport(
    reportId: string,
    uid: string,
    isSeed = false
  ): Promise<boolean> {
    if (isSeed) {
      const seedFlags = safeReadJson<Record<string, string[]>>(STORAGE_KEYS.SEED_ABUSE_FLAGS, {});
      return Boolean(seedFlags[reportId]?.includes(uid));
    }
    const path = `reports/${reportId}/abuse_reports/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'reports', reportId, 'abuse_reports', uid));
      return snap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async reportAbuseOrSpam(
    report: CivicReport,
    user: UserProfile,
    reason: AbuseReason,
    details?: string
  ): Promise<void> {
    const cleanDetails = (details || '').trim().slice(0, 300);

    if (report.isSeed) {
      const seedFlags = safeReadJson<Record<string, string[]>>(STORAGE_KEYS.SEED_ABUSE_FLAGS, {});
      const list = seedFlags[report.id] || [];
      if (list.includes(user.uid)) {
        throw new Error('Você já enviou uma denúncia para esta ocorrência.');
      }
      seedFlags[report.id] = [...list, user.uid];
      safeWriteJson(STORAGE_KEYS.SEED_ABUSE_FLAGS, seedFlags);
      return;
    }

    const abuseRef = doc(db, 'reports', report.id, 'abuse_reports', user.uid);
    const queueRef = doc(db, 'moderation_queue', report.id);

    let abuseSnap;
    let queueSnap;
    try {
      [abuseSnap, queueSnap] = await Promise.all([getDoc(abuseRef), getDoc(queueRef)]);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `reports/${report.id}/abuse_reports/${user.uid}`);
    }

    if (abuseSnap.exists()) {
      throw new Error('Você já enviou uma denúncia para esta ocorrência.');
    }

    const batch = writeBatch(db);
    const abusePayload: Record<string, unknown> = {
      reportId: report.id,
      reporterId: user.uid,
      reporterName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
      reason,
      createdAt: serverTimestamp(),
    };
    if (cleanDetails) {
      abusePayload.details = cleanDetails;
    }
    batch.set(abuseRef, abusePayload);

    const moderationStateUf = extractStateUfFromCityId(report.cityId);

    if (!queueSnap.exists()) {
      batch.set(queueRef, {
        reportId: report.id,
        cityId: report.cityId.slice(0, 100),
        stateUF: moderationStateUf,
        reportTitle: report.title.trim().slice(0, 100) || 'Ocorrência sem título',
        reportCategory: report.category,
        reportNeighborhood: (report.neighborhood || 'Centro').trim().slice(0, 80),
        flagsCount: 1,
        lastReason: reason,
        lastDetails: cleanDetails,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prevCount = Number(queueSnap.data().flagsCount || 0);
      batch.update(queueRef, {
        stateUF: moderationStateUf,
        flagsCount: Math.max(1, prevCount + 1),
        lastReason: reason,
        lastDetails: cleanDetails,
        status: 'pending',
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `moderation_queue/${report.id}`);
    }
  },

  async fetchDiscoveryReports(options: {
    excludeCityId: string;
    stateUF?: string;
    statusScope: 'open' | 'resolved';
    maxItems?: number;
  }): Promise<{ reports: CivicReport[]; hasSameStateMatches: boolean }> {
    const excludeCityId = options.excludeCityId.trim();
    const stateUF = (options.stateUF || '').trim().toUpperCase();
    const maxItems = Math.max(1, Math.min(options.maxItems ?? 6, 12));
    const cacheKey = `${excludeCityId}|${stateUF}|${options.statusScope}|${maxItems}`;
    const now = Date.now();
    const cached = discoveryReportsCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < DISCOVERY_REPORTS_CACHE_TTL_MS) {
      trackFirestoreCacheHit('storageService.fetchDiscoveryReports');
      return {
        reports: cached.reports,
        hasSameStateMatches: cached.hasSameStateMatches,
      };
    }

    if (isFirestoreBlocked()) {
      return { reports: [], hasSameStateMatches: false };
    }

    return dedupeInFlight(`discovery_reports:${cacheKey}`, 'storageService.fetchDiscoveryReports', async () => {
      try {
        const merged = new Map<string, CivicReport>();

        if (options.statusScope === 'resolved') {
          const resolvedSnap = await executeWithResilience('storageService.fetchDiscoveryReports.resolved', () =>
            getDocs(
              query(
                collection(db, 'reports'),
                where('status', '==', 'Resolvido'),
                orderBy('createdAt', 'desc'),
                limit(16)
              )
            )
          );
          trackFirestoreDocsRead('storageService.fetchDiscoveryReports.resolved', resolvedSnap.size);
          for (const report of mapReportDocs(resolvedSnap.docs)) {
            if (report.retentionArchived || report.cityId === excludeCityId) continue;
            if (!merged.has(report.id)) merged.set(report.id, report);
          }

          const sorted = Array.from(merged.values()).sort((a, b) => {
            const aSame = /^[A-Z]{2}$/.test(stateUF) && a.cityState.toUpperCase() === stateUF ? 1 : 0;
            const bSame = /^[A-Z]{2}$/.test(stateUF) && b.cityState.toUpperCase() === stateUF ? 1 : 0;
            if (aSame !== bSame) return bSame - aSame;
            const aTime = Date.parse(a.resolution?.resolvedAt || a.createdAt) || 0;
            const bTime = Date.parse(b.resolution?.resolvedAt || b.createdAt) || 0;
            return bTime - aTime;
          });

          const finalReports = sorted.slice(0, maxItems);
          const hasSameStateMatches =
            /^[A-Z]{2}$/.test(stateUF) &&
            finalReports.some((r) => r.cityState.toUpperCase() === stateUF);

          discoveryReportsCache.set(cacheKey, {
            fetchedAt: now,
            reports: finalReports,
            hasSameStateMatches,
          });
          return { reports: finalReports, hasSameStateMatches };
        }

        if (/^[A-Z]{2}$/.test(stateUF)) {
          try {
            const stateSnap = await executeWithResilience('storageService.fetchDiscoveryReports.state', () =>
              getDocs(
                query(
                  collection(db, 'reports'),
                  where('cityState', '==', stateUF),
                  orderBy('createdAt', 'desc'),
                  limit(14)
                )
              )
            );
            trackFirestoreDocsRead('storageService.fetchDiscoveryReports.state', stateSnap.size);
            for (const report of mapReportDocs(stateSnap.docs)) {
              if (
                report.retentionArchived ||
                report.cityId === excludeCityId ||
                report.status === 'Resolvido'
              ) {
                continue;
              }
              if (!merged.has(report.id)) merged.set(report.id, report);
            }
          } catch {
            // Fallback cleanly to national recent query
          }
        }

        if (merged.size < maxItems && !isFirestoreBlocked()) {
          const nationalSnap = await executeWithResilience('storageService.fetchDiscoveryReports.national', () =>
            getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(16)))
          );
          trackFirestoreDocsRead('storageService.fetchDiscoveryReports.national', nationalSnap.size);
          for (const report of mapReportDocs(nationalSnap.docs)) {
            if (
              report.retentionArchived ||
              report.cityId === excludeCityId ||
              report.status === 'Resolvido'
            ) {
              continue;
            }
            if (!merged.has(report.id)) merged.set(report.id, report);
          }
        }

        const sorted = Array.from(merged.values()).sort((a, b) => {
          const aSame = /^[A-Z]{2}$/.test(stateUF) && a.cityState.toUpperCase() === stateUF ? 1 : 0;
          const bSame = /^[A-Z]{2}$/.test(stateUF) && b.cityState.toUpperCase() === stateUF ? 1 : 0;
          if (aSame !== bSame) return bSame - aSame;
          return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
        });

        const finalReports = sorted.slice(0, maxItems);
        const hasSameStateMatches =
          /^[A-Z]{2}$/.test(stateUF) &&
          finalReports.some((r) => r.cityState.toUpperCase() === stateUF);

        discoveryReportsCache.set(cacheKey, {
          fetchedAt: now,
          reports: finalReports,
          hasSameStateMatches,
        });
        return { reports: finalReports, hasSameStateMatches };
      } catch {
        return { reports: [], hasSameStateMatches: false };
      }
    });
  },
};
