import { doc, getDoc, Timestamp } from 'firebase/firestore';
import { VerifiedAccount, VerifiedAccountType } from '../types/report';
import { db } from './firebase';
import {
  executeWithResilience,
  isFirestoreBlocked,
  trackFirestoreCacheHit,
  trackFirestoreDeduped,
  trackFirestoreDocsRead,
} from './firestoreGuard';

export interface LiveVerifiedAccountRecord {
  uid: string;
  type: VerifiedAccountType;
  badgeLabel: string;
  cityId: string;
  validUntilMs: number | null;
}

export interface VerifiedBadgeFallback {
  isOfficial?: boolean;
  badgeType?: VerifiedAccountType;
  label?: string;
}

export interface ResolvedVerifiedBadge {
  isOfficial: boolean;
  badgeType?: VerifiedAccountType;
  label?: string;
}

interface CacheEntry {
  record: LiveVerifiedAccountRecord | null;
  fetchedAt: number;
}

const CACHE_TTL_MS = 10 * 60_000;

const verifiedAccountCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<LiveVerifiedAccountRecord | null>>();
const uidListeners = new Map<string, Set<() => void>>();

function notifyUidListeners(uid: string): void {
  const listeners = uidListeners.get(uid);
  if (!listeners || listeners.size === 0) return;
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore individual subscriber errors
    }
  });
}

function isVerifiedAccountType(value: unknown): value is VerifiedAccountType {
  return (
    value === 'municipal' ||
    value === 'ngo' ||
    value === 'expert' ||
    value === 'mandate'
  );
}

function parseValidUntilMs(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (raw instanceof Timestamp) {
    return raw.toMillis();
  }
  if (typeof raw === 'object' && raw !== null && 'toMillis' in raw) {
    const maybeFn = (raw as { toMillis?: unknown }).toMillis;
    if (typeof maybeFn === 'function') {
      const ms = (maybeFn as () => number)();
      return Number.isFinite(ms) ? ms : null;
    }
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseSnapshotRecord(
  uid: string,
  data: Record<string, unknown>
): LiveVerifiedAccountRecord | null {
  if (!isVerifiedAccountType(data.type)) return null;
  const badgeLabel = typeof data.badgeLabel === 'string' ? data.badgeLabel.trim() : '';
  if (badgeLabel.length < 2 || badgeLabel.length > 60) return null;
  const cityId = typeof data.cityId === 'string' ? data.cityId.trim() : '';
  const validUntilMs = parseValidUntilMs(data.validUntil);
  return {
    uid,
    type: data.type,
    badgeLabel,
    cityId,
    validUntilMs,
  };
}

function toLiveRecord(
  account: VerifiedAccount | LiveVerifiedAccountRecord
): LiveVerifiedAccountRecord | null {
  if (!isVerifiedAccountType(account.type)) return null;
  const badgeLabel = (account.badgeLabel || '').trim();
  if (badgeLabel.length < 2) return null;
  const validUntilMs =
    'validUntilMs' in account
      ? account.validUntilMs
      : parseValidUntilMs(account.validUntil);
  return {
    uid: account.uid.trim(),
    type: account.type,
    badgeLabel,
    cityId: (account.cityId || '').trim(),
    validUntilMs,
  };
}

export function subscribeVerifiedAccountUids(
  uids: string[],
  listener: () => void
): () => void {
  const cleanUids = Array.from(
    new Set(uids.map((u) => u.trim()).filter(Boolean))
  );
  if (cleanUids.length === 0) {
    return () => undefined;
  }

  for (const uid of cleanUids) {
    let set = uidListeners.get(uid);
    if (!set) {
      set = new Set();
      uidListeners.set(uid, set);
    }
    set.add(listener);
  }

  return () => {
    for (const uid of cleanUids) {
      const set = uidListeners.get(uid);
      if (!set) continue;
      set.delete(listener);
      if (set.size === 0) {
        uidListeners.delete(uid);
      }
    }
  };
}

export function getCachedVerifiedAccount(uid?: string): {
  hit: boolean;
  record: LiveVerifiedAccountRecord | null;
} {
  const cleanUid = (uid || '').trim();
  if (!cleanUid) {
    return { hit: false, record: null };
  }
  const entry = verifiedAccountCache.get(cleanUid);
  if (!entry) {
    return { hit: false, record: null };
  }
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    verifiedAccountCache.delete(cleanUid);
    return { hit: false, record: null };
  }
  return { hit: true, record: entry.record };
}

export function primeVerifiedAccountCache(
  uid: string,
  account: VerifiedAccount | LiveVerifiedAccountRecord | null
): void {
  const cleanUid = uid.trim();
  if (!cleanUid) return;
  const record = account ? toLiveRecord(account) : null;
  verifiedAccountCache.set(cleanUid, {
    record,
    fetchedAt: Date.now(),
  });
  notifyUidListeners(cleanUid);
}

export function primeVerifiedAccountsCache(accounts: VerifiedAccount[]): void {
  const now = Date.now();
  const updatedUids: string[] = [];
  for (const account of accounts) {
    const cleanUid = (account.uid || '').trim();
    if (!cleanUid) continue;
    const record = toLiveRecord(account);
    verifiedAccountCache.set(cleanUid, {
      record,
      fetchedAt: now,
    });
    updatedUids.push(cleanUid);
  }
  for (const uid of updatedUids) {
    notifyUidListeners(uid);
  }
}

export function invalidateVerifiedAccountCache(uid: string): void {
  const cleanUid = uid.trim();
  if (!cleanUid) return;
  verifiedAccountCache.delete(cleanUid);
  inFlightRequests.delete(cleanUid);
  notifyUidListeners(cleanUid);
}

export async function fetchLiveVerifiedAccount(
  uid: string,
  forceRefresh = false
): Promise<LiveVerifiedAccountRecord | null> {
  const cleanUid = uid.trim();
  if (!cleanUid) return null;

  if (!forceRefresh) {
    const cached = getCachedVerifiedAccount(cleanUid);
    if (cached.hit) {
      trackFirestoreCacheHit('verifiedAccountCacheService');
      return cached.record;
    }
  }

  if (isFirestoreBlocked()) {
    return verifiedAccountCache.get(cleanUid)?.record ?? null;
  }

  const existingPromise = inFlightRequests.get(cleanUid);
  if (existingPromise) {
    trackFirestoreDeduped('verifiedAccountCacheService');
    return existingPromise;
  }

  const requestPromise = (async (): Promise<LiveVerifiedAccountRecord | null> => {
    try {
      const snap = await executeWithResilience('verifiedAccountCacheService.getDoc', () =>
        getDoc(doc(db, 'verified_accounts', cleanUid))
      );
      trackFirestoreDocsRead('verifiedAccountCacheService', 1);
      const record = snap.exists()
        ? parseSnapshotRecord(cleanUid, snap.data() as Record<string, unknown>)
        : null;
      verifiedAccountCache.set(cleanUid, {
        record,
        fetchedAt: Date.now(),
      });
      notifyUidListeners(cleanUid);
      return record;
    } catch {
      // Preserve fallback badge on transient/offline read errors without caching null
      return null;
    } finally {
      inFlightRequests.delete(cleanUid);
    }
  })();

  inFlightRequests.set(cleanUid, requestPromise);
  return requestPromise;
}

export function resolveVerifiedBadge(params: {
  uid?: string;
  cityId?: string;
  isSeed?: boolean;
  fallback: VerifiedBadgeFallback;
}): ResolvedVerifiedBadge {
  const { uid, cityId, isSeed, fallback } = params;
  const fallbackResult: ResolvedVerifiedBadge = {
    isOfficial: Boolean(fallback.isOfficial),
    badgeType: fallback.badgeType,
    label: fallback.label,
  };

  if (isSeed) {
    return fallbackResult;
  }

  const cleanUid = (uid || '').trim();
  if (!cleanUid) {
    return fallbackResult;
  }

  const { hit, record } = getCachedVerifiedAccount(cleanUid);
  if (!hit) {
    return fallbackResult;
  }

  if (!record) {
    return { isOfficial: false };
  }

  if (record.validUntilMs !== null && record.validUntilMs <= Date.now()) {
    return { isOfficial: false };
  }

  if (record.type === 'municipal' && cityId && record.cityId !== cityId) {
    return { isOfficial: false };
  }

  return {
    isOfficial: true,
    badgeType: record.type,
    label: record.badgeLabel,
  };
}
