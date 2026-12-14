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

function safeReadEnvelope<T>(key: string, ignoreExpiry = false): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEnvelope<T> | null;
    if (!parsed || parsed.v !== CACHE_VERSION || parsed.data === undefined) {
      return null;
    }
    if (!ignoreExpiry && parsed.expiresAt > 0 && parsed.expiresAt < Date.now()) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function safeWriteEnvelope<T>(key: string, data: T, ttlMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const envelope: CacheEnvelope<T> = {
      v: CACHE_VERSION,
      cachedAt: now,
      expiresAt: ttlMs > 0 ? now + ttlMs : 0,
      data,
    };
    window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    // Ignore localStorage quota exceeded or private browsing restrictions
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

function compactReportForStorage(report: CivicReport): CivicReport {
  return {
    ...report,
    // Keep only non-huge URLs in persistent cache to protect 5MB localStorage budget
    photoUrl:
      report.photoUrl && !report.photoUrl.startsWith('data:')
        ? report.photoUrl
        : undefined,
    authorPhotoUrl:
      report.authorPhotoUrl && !report.authorPhotoUrl.startsWith('data:')
        ? report.authorPhotoUrl
        : undefined,
    comments: Array.isArray(report.comments) ? report.comments.slice(0, 5) : [],
    resolution: report.resolution
      ? {
          ...report.resolution,
          photoUrl:
            report.resolution.photoUrl && !report.resolution.photoUrl.startsWith('data:')
              ? report.resolution.photoUrl
              : undefined,
        }
      : undefined,
  };
}

function compactPetForStorage(post: PetPost): PetPost {
  return {
    ...post,
    photoUrl:
      post.photoUrl && !post.photoUrl.startsWith('data:') ? post.photoUrl : '',
    authorPhotoUrl:
      post.authorPhotoUrl && !post.authorPhotoUrl.startsWith('data:')
        ? post.authorPhotoUrl
        : undefined,
    comments: Array.isArray(post.comments) ? post.comments.slice(0, 5) : [],
  };
}

export const CACHE_TTLS = {
  CITY_REPORTS_MS: 3 * 60_000,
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
      realOnly.map(compactReportForStorage),
      CACHE_TTLS.CITY_REPORTS_MS
    );
  },

  // Viewport map reports cache
  readViewportReports(cacheKey: string, allowStale = false): CivicReport[] | null {
    const list = safeReadEnvelope<CivicReport[]>(`viewport_${cacheKey}`, allowStale);
    return Array.isArray(list) ? list : null;
  },

  writeViewportReports(cacheKey: string, reports: CivicReport[]): void {
    const compact = reports.filter((r) => !r.isSeed).slice(0, 80).map(compactReportForStorage);
    safeWriteEnvelope(`viewport_${cacheKey}`, compact, CACHE_TTLS.MAP_VIEWPORT_MS);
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
    safeWriteEnvelope(
      `authored_reports_${uid}`,
      reports.slice(0, 40).map(compactReportForStorage),
      CACHE_TTLS.PROFILE_ACTIVITY_MS
    );
  },

  readAuthoredPets(uid: string, allowStale = false): PetPost[] | null {
    const items = safeReadEnvelope<PetPost[]>(`authored_pets_${uid}`, allowStale);
    return Array.isArray(items) ? items : null;
  },

  writeAuthoredPets(uid: string, posts: PetPost[]): void {
    safeWriteEnvelope(
      `authored_pets_${uid}`,
      posts.slice(0, 40).map(compactPetForStorage),
      CACHE_TTLS.PROFILE_ACTIVITY_MS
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
