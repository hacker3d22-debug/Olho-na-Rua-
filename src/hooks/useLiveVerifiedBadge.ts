import { useEffect, useMemo, useState } from 'react';
import {
  fetchLiveVerifiedAccount,
  getCachedVerifiedAccount,
  ResolvedVerifiedBadge,
  resolveVerifiedBadge,
  subscribeVerifiedAccountUids,
  VerifiedBadgeFallback,
} from '../services/verifiedAccountCacheService';
import { VerifiedAccountType } from '../types/report';

export interface LiveVerifiedBadgeTarget {
  uid?: string;
  isOfficial?: boolean;
  isSeed?: boolean;
}

export function useLiveVerifiedBadge(params: {
  uid?: string;
  cityId?: string;
  isOfficial?: boolean;
  badgeType?: VerifiedAccountType;
  label?: string;
  isSeed?: boolean;
}): ResolvedVerifiedBadge {
  const { uid, cityId, isOfficial, badgeType, label, isSeed } = params;
  const cleanUid = (uid || '').trim();
  const shouldTrack = !isSeed && Boolean(cleanUid) && Boolean(isOfficial);
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!shouldTrack) return;

    const unsubscribe = subscribeVerifiedAccountUids([cleanUid], () => {
      setVersion((prev) => prev + 1);
    });

    const cached = getCachedVerifiedAccount(cleanUid);
    if (!cached.hit) {
      void fetchLiveVerifiedAccount(cleanUid);
    }

    return unsubscribe;
  }, [shouldTrack, cleanUid]);

  return resolveVerifiedBadge({
    uid: cleanUid,
    cityId,
    isSeed,
    fallback: {
      isOfficial,
      badgeType,
      label,
    },
  });
}

export function useLiveVerifiedBadges(
  targets: LiveVerifiedBadgeTarget[]
): (
  uid: string | undefined,
  cityId: string | undefined,
  fallback: VerifiedBadgeFallback,
  isSeed?: boolean
) => ResolvedVerifiedBadge {
  const [, setVersion] = useState(0);

  const trackedUidsKey = useMemo(() => {
    const uniqueUids = Array.from(
      new Set(
        targets
          .filter((t) => !t.isSeed && Boolean(t.isOfficial) && Boolean((t.uid || '').trim()))
          .map((t) => (t.uid || '').trim())
      )
    ).sort();
    return uniqueUids.join('|');
  }, [targets]);

  const trackedUids = useMemo(
    () => (trackedUidsKey ? trackedUidsKey.split('|') : []),
    [trackedUidsKey]
  );

  useEffect(() => {
    if (trackedUids.length === 0) return;

    const unsubscribe = subscribeVerifiedAccountUids(trackedUids, () => {
      setVersion((prev) => prev + 1);
    });

    const missingUids = trackedUids.filter((uid) => !getCachedVerifiedAccount(uid).hit);
    if (missingUids.length > 0) {
      void Promise.all(missingUids.map((uid) => fetchLiveVerifiedAccount(uid)));
    }

    return unsubscribe;
  }, [trackedUids]);

  return (uid, cityId, fallback, isSeed) =>
    resolveVerifiedBadge({
      uid,
      cityId,
      isSeed,
      fallback,
    });
}
