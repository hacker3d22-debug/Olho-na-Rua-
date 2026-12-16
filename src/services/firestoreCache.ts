import {
  AffectedStreetEntry,
  AppNotification,
  CitizenBadgeStats,
  CityStatsDocument,
  CivicReport,
  LocalSponsor,
  PetCityStatsDocument,
  PetInterest,
  PetPost,
  VerifiedAccount,
} from '../types/report';
import { AppLaunchConfig } from './feedbackService';

interface CacheEnvelope<T> {
  v: number;
  cachedAt: number;
  expiresAt: number;
  data: T;
}

const CACHE_VERSION = 1;
const PREFIX = 'olhonarua_cache_v1_';

function safeReadEnvelopeWithMeta<T>(
  key: string,
  allowStale = false
): { data: T; cachedAt: number; isFresh: boolean } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T> | null;
    if (!parsed || parsed.v !== CACHE_VERSION || parsed.data === undefined) {
      return null;
    }
    const isFresh = !(parsed.expiresAt > 0 && parsed.expiresAt < Date.now());
    if (!allowStale && !isFresh) {
      return null;
    }
    return {
      data: parsed.data,
      cachedAt: typeof parsed.cachedAt === 'number' ? parsed.cachedAt : 0,
      isFresh,
    };
  } catch {
    return null;
  }
}

function safeReadEnvelope<T>(key: string, ignoreExpiry = false): T | null {
  const result = safeReadEnvelopeWithMeta<T>(key, ignoreExpiry);
  return result ? result.data : null;
}

const MAX_CACHED_DATA_URL_BYTES = 1_800_000;

function safeWriteEnvelope<T>(
  key: string,
  data: T,
  ttlMs: number,
  getQuotaFallbackData?: () => T
): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  const expiresAt = ttlMs > 0 ? now + ttlMs : 0;
  try {
    const envelope: CacheEnvelope<T> = {
      v: CACHE_VERSION,
      cachedAt: now,
      expiresAt,
      data,
    };
    window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    if (!getQuotaFallbackData) return;
    try {
      const fallbackEnvelope: CacheEnvelope<T> = {
        v: CACHE_VERSION,
        cachedAt: now,
        expiresAt,
        data: getQuotaFallbackData(),
      };
      window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(fallbackEnvelope));
    } catch {
      // Ignore persistent localStorage quota exceeded or private browsing restrictions
    }
  }
}

function safeRemove(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${PREFIX}${key}`);
  } catch {
    // Ignore storage errors
  }
}

function getDataUrlBytes(url?: string): number {
  return url && url.startsWith('data:') ? url.length : 0;
}

function compactReportForStorage(
  report: CivicReport,
  allowDataUrls = false
): CivicReport {
  const keepUrl = (url?: string): string | undefined => {
    if (!url) return undefined;
    if (!url.startsWith('data:') || allowDataUrls) return url;
    return undefined;
  };

  return {
    ...report,
    photoUrl: keepUrl(report.photoUrl),
    authorPhotoUrl: keepUrl(report.authorPhotoUrl),
    comments: Array.isArray(report.comments) ? report.comments.slice(0, 5) : [],
    resolution: report.resolution
      ? {
          ...report.resolution,
          photoUrl: keepUrl(report.resolution.photoUrl),
        }
      : undefined,
  };
}

function compactReportsListForStorage(
  reports: CivicReport[],
  maxItems: number,
  maxDataBytes = MAX_CACHED_DATA_URL_BYTES
): CivicReport[] {
  let usedDataBytes = 0;
  return reports.slice(0, maxItems).map((report) => {
    const itemDataBytes =
      getDataUrlBytes(report.photoUrl) +
      getDataUrlBytes(report.authorPhotoUrl) +
      getDataUrlBytes(report.resolution?.photoUrl);

    const allowDataUrls =
      itemDataBytes === 0 || usedDataBytes + itemDataBytes <= maxDataBytes;
    if (allowDataUrls) {
      usedDataBytes += itemDataBytes;
    }
    return compactReportForStorage(report, allowDataUrls);
  });
}

function compactPetForStorage(post: PetPost, allowDataUrls = false): PetPost {
  const keepPhoto =
    post.photoUrl && (!post.photoUrl.startsWith('data:') || allowDataUrls)
      ? post.photoUrl
      : '';
  const keepAuthor =
    post.authorPhotoUrl &&
    (!post.authorPhotoUrl.startsWith('data:') || allowDataUrls)
      ? post.authorPhotoUrl
      : undefined;

  return {
    ...post,
    photoUrl: keepPhoto,
    authorPhotoUrl: keepAuthor,
    comments: Array.isArray(post.comments) ? post.comments.slice(0, 5) : [],
  };
}

function compactPetPostsListForStorage(
  posts: PetPost[],
  maxItems: number,
  maxDataBytes = MAX_CACHED_DATA_URL_BYTES
): PetPost[] {
  let usedDataBytes = 0;
  return posts.slice(0, maxItems).map((post) => {
    const itemDataBytes =
      getDataUrlBytes(post.photoUrl) + getDataUrlBytes(post.authorPhotoUrl);
    const allowDataUrls =
      itemDataBytes === 0 || usedDataBytes + itemDataBytes <= maxDataBytes;
    if (allowDataUrls) {
      usedDataBytes += itemDataBytes;
    }
    return compactPetForStorage(post, allowDataUrls);
  });
}

export const CACHE_TTLS = {
  CITY_REPORTS_MS: 5 * 60_000,
  CITY_PETS_MS: 5 * 60_000,
  MAP_VIEWPORT_MS: 3 * 60_000,
  USER_PROFILE_SYNC_MS: 20 * 60_000,
  USER_CONFIRMED_IDS_MS: 10 * 60_000,
  LAUNCH_CONFIG_MS: 30 * 60_000,
  CITY_STATS_MS: 10 * 60_000,
  SPONSORS_MS: 10 * 60_000,
  NOTIFICATIONS_MS: 5 * 60_000,
  PROFILE_ACTIVITY_MS: 5 * 60_000,
  AFFECTED_STREETS_MS: 5 * 60_000,
  FCM_VERIFY_MS: 6 * 60 * 60_000,
};

export const firestoreCache = {
  // Real city reports (NEVER store seed reports here!)
  readCityReportsWithMeta(
    cityId: string,
    scope: 'open' | 'resolved',
    allowStale = true
  ): { reports: CivicReport[]; cachedAt: number; isFresh: boolean } | null {
    const res = safeReadEnvelopeWithMeta<CivicReport[]>(
      `reports_${cityId}_${scope}`,
      allowStale
    );
    if (!res || !Array.isArray(res.data)) return null;
    return {
      reports: res.data.filter((r) => !r.isSeed),
      cachedAt: res.cachedAt,
      isFresh: res.isFresh,
    };
  },

  readCityReports(
    cityId: string,
    scope: 'open' | 'resolved',
    allowStale = true
  ): CivicReport[] | null {
    const list = safeReadEnvelope<CivicReport[]>(`reports_${cityId}_${scope}`, allowStale);
    if (!Array.isArray(list)) return null;
    return list.filter((r) => !r.isSeed);
  },

  writeCityReports(
    cityId: string,
    scope: 'open' | 'resolved',
    reports: CivicReport[]
  ): void {
    const realOnly = reports.filter((r) => !r.isSeed).slice(0, 60);
    if (realOnly.length === 0) return;
    safeWriteEnvelope(
      `reports_${cityId}_${scope}`,
      compactReportsListForStorage(realOnly, 60),
      CACHE_TTLS.CITY_REPORTS_MS,
      () => compactReportsListForStorage(realOnly, 60, 0)
    );
  },

  // Real city pet posts (Causa Animal)
  readCityPetPostsWithMeta(
    cityId: string,
    allowStale = true
  ): { posts: PetPost[]; cachedAt: number; isFresh: boolean } | null {
    const res = safeReadEnvelopeWithMeta<PetPost[]>(`pets_${cityId}`, allowStale);
    if (!res || !Array.isArray(res.data)) return null;
    return {
      posts: res.data.filter((p) => !p.retentionArchived),
      cachedAt: res.cachedAt,
      isFresh: res.isFresh,
    };
  },

  readCityPetPosts(cityId: string, allowStale = true): PetPost[] | null {
    const list = safeReadEnvelope<PetPost[]>(`pets_${cityId}`, allowStale);
    if (!Array.isArray(list)) return null;
    return list.filter((p) => !p.retentionArchived);
  },

  writeCityPetPosts(cityId: string, posts: PetPost[]): void {
    const clean = posts.filter((p) => !p.retentionArchived).slice(0, 60);
    if (clean.length === 0) return;
    safeWriteEnvelope(
      `pets_${cityId}`,
      compactPetPostsListForStorage(clean, 60),
      CACHE_TTLS.CITY_PETS_MS,
      () => compactPetPostsListForStorage(clean, 60, 0)
    );
  },

  // Viewport map reports cache
  readViewportReports(cacheKey: string, allowStale = false): CivicReport[] | null {
    const list = safeReadEnvelope<CivicReport[]>(`viewport_${cacheKey}`, allowStale);
    return Array.isArray(list) ? list : null;
  },

  writeViewportReports(cacheKey: string, reports: CivicReport[]): void {
    const realOnly = reports.filter((r) => !r.isSeed).slice(0, 80);
    safeWriteEnvelope(
      `viewport_${cacheKey}`,
      compactReportsListForStorage(realOnly, 80, 600_000),
      CACHE_TTLS.MAP_VIEWPORT_MS,
      () => compactReportsListForStorage(realOnly, 80, 0)
    );
  },

  // User confirmations & pet supports
  readConfirmedIds(uid: string, allowStale = false): string[] | null {
    return safeReadEnvelope<string[]>(`confirmed_${uid}`, allowStale);
  },

  writeConfirmedIds(uid: string, ids: string[]): void {
    safeWriteEnvelope(`confirmed_${uid}`, ids.slice(0, 500), CACHE_TTLS.USER_CONFIRMED_IDS_MS);
  },

  readSupportedPetIds(uid: string, allowStale = false): string[] | null {
    return safeReadEnvelope<string[]>(`pet_supported_${uid}`, allowStale);
  },

  writeSupportedPetIds(uid: string, ids: string[]): void {
    safeWriteEnvelope(
      `pet_supported_${uid}`,
      ids.slice(0, 500),
      CACHE_TTLS.USER_CONFIRMED_IDS_MS
    );
  },

  // User profile sync recency + identity drift signature
  wasProfileSyncedRecently(uid: string): boolean {
    const marker = safeReadEnvelope<{ uid: string }>(`profile_sync_ttl_${uid}`, false);
    return Boolean(marker && marker.uid === uid);
  },

  markProfileSyncedRecently(uid: string): void {
    safeWriteEnvelope(`profile_sync_ttl_${uid}`, { uid }, CACHE_TTLS.USER_PROFILE_SYNC_MS);
  },

  clearProfileSyncedRecently(uid: string): void {
    safeRemove(`profile_sync_ttl_${uid}`);
  },

  readIdentityDriftSignature(uid: string): string | null {
    return safeReadEnvelope<string>(`identity_sig_${uid}`, true);
  },

  writeIdentityDriftSignature(uid: string, signature: string): void {
    safeWriteEnvelope(`identity_sig_${uid}`, signature, 0);
  },

  // Launch config
  readLaunchConfig(allowStale = false): AppLaunchConfig | null {
    return safeReadEnvelope<AppLaunchConfig>('launch_config', allowStale);
  },

  writeLaunchConfig(config: AppLaunchConfig): void {
    safeWriteEnvelope('launch_config', config, CACHE_TTLS.LAUNCH_CONFIG_MS);
  },

  // City stats & pet city stats
  readCityStats(cityId: string, allowStale = false): CityStatsDocument | null {
    return safeReadEnvelope<CityStatsDocument>(`city_stats_${cityId}`, allowStale);
  },

  writeCityStats(cityId: string, docData: CityStatsDocument): void {
    safeWriteEnvelope(`city_stats_${cityId}`, docData, CACHE_TTLS.CITY_STATS_MS);
  },

  readPetCityStats(cityId: string, allowStale = false): PetCityStatsDocument | null {
    return safeReadEnvelope<PetCityStatsDocument>(`pet_city_stats_${cityId}`, allowStale);
  },

  writePetCityStats(cityId: string, docData: PetCityStatsDocument): void {
    safeWriteEnvelope(`pet_city_stats_${cityId}`, docData, CACHE_TTLS.CITY_STATS_MS);
  },

  // Sponsors
  readSponsors(cacheKey: string, allowStale = false): LocalSponsor[] | null {
    return safeReadEnvelope<LocalSponsor[]>(`sponsors_${cacheKey}`, allowStale);
  },

  writeSponsors(cacheKey: string, sponsors: LocalSponsor[]): void {
    safeWriteEnvelope(`sponsors_${cacheKey}`, sponsors.slice(0, 40), CACHE_TTLS.SPONSORS_MS);
  },

  invalidateSponsorsPrefix(): void {
    if (typeof window === 'undefined') return;
    try {
      const targetPrefix = `${PREFIX}sponsors_`;
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(targetPrefix)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // Ignore storage errors
    }
  },

  // Notifications
  readNotifications(uid: string, allowStale = true): AppNotification[] | null {
    return safeReadEnvelope<AppNotification[]>(`notifications_${uid}`, allowStale);
  },

  writeNotifications(uid: string, items: AppNotification[]): void {
    safeWriteEnvelope(`notifications_${uid}`, items.slice(0, 40), CACHE_TTLS.NOTIFICATIONS_MS);
  },

  // Affected streets
  readAffectedStreets(reportId: string, allowStale = false): AffectedStreetEntry[] | null {
    return safeReadEnvelope<AffectedStreetEntry[]>(`streets_${reportId}`, allowStale);
  },

  writeAffectedStreets(reportId: string, entries: AffectedStreetEntry[]): void {
    safeWriteEnvelope(
      `streets_${reportId}`,
      entries.slice(0, 60),
      CACHE_TTLS.AFFECTED_STREETS_MS
    );
  },

  // Profile activity caches (avoid re-reading 5 collections every modal open)
  readAuthoredReports(uid: string, allowStale = false): CivicReport[] | null {
    const items = safeReadEnvelope<CivicReport[]>(`authored_reports_${uid}`, allowStale);
    return Array.isArray(items) ? items : null;
  },

  writeAuthoredReports(uid: string, reports: CivicReport[]): void {
    const clean = reports.filter((r) => !r.isSeed).slice(0, 40);
    safeWriteEnvelope(
      `authored_reports_${uid}`,
      compactReportsListForStorage(clean, 40, 600_000),
      CACHE_TTLS.PROFILE_ACTIVITY_MS,
      () => compactReportsListForStorage(clean, 40, 0)
    );
  },

  readAuthoredPets(uid: string, allowStale = false): PetPost[] | null {
    const items = safeReadEnvelope<PetPost[]>(`authored_pets_${uid}`, allowStale);
    return Array.isArray(items) ? items : null;
  },

  writeAuthoredPets(uid: string, posts: PetPost[]): void {
    const clean = posts.slice(0, 40);
    safeWriteEnvelope(
      `authored_pets_${uid}`,
      compactPetPostsListForStorage(clean, 40, 600_000),
      CACHE_TTLS.PROFILE_ACTIVITY_MS,
      () => compactPetPostsListForStorage(clean, 40, 0)
    );
  },

  readSubmittedPetInterests(uid: string, allowStale = false): PetInterest[] | null {
    return safeReadEnvelope<PetInterest[]>(`pet_interests_${uid}`, allowStale);
  },

  writeSubmittedPetInterests(uid: string, interests: PetInterest[]): void {
    safeWriteEnvelope(
      `pet_interests_${uid}`,
      interests.slice(0, 40),
      CACHE_TTLS.PROFILE_ACTIVITY_MS
    );
  },

  readVerifiedAccountSelf(
    uid: string,
    allowStale = false
  ): { hit: boolean; value: VerifiedAccount | null } {
    const box = safeReadEnvelope<{ value: VerifiedAccount | null }>(
      `verified_self_${uid}`,
      allowStale
    );
    if (!box) return { hit: false, value: null };
    return { hit: true, value: box.value };
  },

  writeVerifiedAccountSelf(uid: string, value: VerifiedAccount | null): void {
    safeWriteEnvelope(`verified_self_${uid}`, { value }, CACHE_TTLS.PROFILE_ACTIVITY_MS);
  },

  // FCM verification TTL check
  wasFcmTokenVerifiedRecently(uid: string, tokenId: string): boolean {
    const rec = safeReadEnvelope<{ uid: string; tokenId: string }>(
      `fcm_verified_${uid}`,
      false
    );
    return Boolean(rec && rec.uid === uid && rec.tokenId === tokenId);
  },

  markFcmTokenVerifiedRecently(uid: string, tokenId: string): void {
    safeWriteEnvelope(`fcm_verified_${uid}`, { uid, tokenId }, CACHE_TTLS.FCM_VERIFY_MS);
  },

  clearFcmTokenVerified(uid: string): void {
    safeRemove(`fcm_verified_${uid}`);
  },

  // Badge cache helper
  readCitizenBadge(uid: string): CitizenBadgeStats | null {
    return safeReadEnvelope<CitizenBadgeStats>(`badge_${uid}`, true);
  },
};
