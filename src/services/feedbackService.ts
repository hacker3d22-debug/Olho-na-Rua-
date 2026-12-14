import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AppTab,
  BetaFeedbackEntry,
  BetaFeedbackStatus,
  BetaFeedbackType,
  BetaRecommendation,
  UserProfile,
} from '../types/report';
import { db, handleFirestoreError, OperationType } from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  dedupeInFlight,
  executeWithResilience,
  isFirestoreBlocked,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';

export const IS_BETA_FEEDBACK_ENABLED =
  import.meta.env.VITE_ENABLE_BETA_FEEDBACK !== 'false';

const FEEDBACK_COLLECTION = 'app_feedback';
const APP_CONFIG_COLLECTION = 'app_config';
const LAUNCH_CONFIG_DOC_ID = 'launch';
const LOCAL_LAUNCH_BANNER_CACHE_KEY = 'olhonarua_launch_banner_enabled_v1';

export interface AppLaunchConfig {
  showLaunchTestBanner: boolean;
  updatedByName?: string;
  updatedAt?: string;
}

export function readCachedLaunchBannerEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    const raw = window.localStorage.getItem(LOCAL_LAUNCH_BANNER_CACHE_KEY);
    if (raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

function writeCachedLaunchBannerEnabled(enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(LOCAL_LAUNCH_BANNER_CACHE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore localStorage restrictions
  }
}

export interface SubmitBetaFeedbackInput {
  type: BetaFeedbackType;
  rating: number;
  wouldRecommend: BetaRecommendation;
  message: string;
  cityId: string;
  cityName: string;
  activeTab: AppTab;
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  return new Date().toISOString();
}

function sanitizeCitySlug(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return clean.length >= 2 ? clean : 'cidade-br';
}

function detectDeviceType(): 'mobile' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

export const feedbackService = {
  async submitBetaFeedback(
    input: SubmitBetaFeedbackInput,
    user: UserProfile
  ): Promise<string> {
    const cleanMessage = input.message.trim().slice(0, 800);
    if (cleanMessage.length < 5) {
      throw new Error('Escreva pelo menos 5 caracteres explicando sua experiência.');
    }

    const safeRating = Math.min(5, Math.max(1, Math.round(input.rating)));
    const safeAuthorName =
      (user.displayName || 'Morador(a)').trim().slice(0, 80) || 'Morador(a)';
    const safeCityId = sanitizeCitySlug(input.cityId);
    const rawCityName = input.cityName.trim().slice(0, 80);
    const safeCityName = rawCityName.length >= 2 ? rawCityName : 'Cidade';

    const payload = {
      type: input.type,
      rating: safeRating,
      wouldRecommend: input.wouldRecommend,
      message: cleanMessage,
      authorId: user.uid,
      authorName: safeAuthorName,
      cityId: safeCityId,
      cityName: safeCityName,
      activeTab: input.activeTab,
      deviceType: detectDeviceType(),
      status: 'new' as BetaFeedbackStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      const ref = await addDoc(collection(db, FEEDBACK_COLLECTION), payload);
      return ref.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, FEEDBACK_COLLECTION);
    }
  },

  async listBetaFeedback(maxItems = 100): Promise<BetaFeedbackEntry[]> {
    const bounded = Math.max(10, Math.min(150, maxItems));
    try {
      const snap = await executeWithResilience('feedbackService.listBetaFeedback', () =>
        getDocs(
          query(
            collection(db, FEEDBACK_COLLECTION),
            orderBy('createdAt', 'desc'),
            limit(bounded)
          )
        )
      );
      trackFirestoreDocsRead('feedbackService.listBetaFeedback', snap.size);

      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          type: (d.type as BetaFeedbackType) || 'suggestion',
          rating: typeof d.rating === 'number' ? d.rating : 5,
          wouldRecommend: (d.wouldRecommend as BetaRecommendation) || 'yes',
          message: typeof d.message === 'string' ? d.message : '',
          authorId: typeof d.authorId === 'string' ? d.authorId : '',
          authorName: typeof d.authorName === 'string' ? d.authorName : 'Morador(a)',
          cityId: typeof d.cityId === 'string' ? d.cityId : '',
          cityName: typeof d.cityName === 'string' ? d.cityName : '',
          activeTab: (d.activeTab as AppTab) || 'feed',
          deviceType: d.deviceType === 'mobile' ? 'mobile' : 'desktop',
          status: (d.status as BetaFeedbackStatus) || 'new',
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, FEEDBACK_COLLECTION);
    }
  },

  async updateBetaFeedbackStatus(
    feedbackId: string,
    status: BetaFeedbackStatus
  ): Promise<void> {
    const path = `${FEEDBACK_COLLECTION}/${feedbackId}`;
    try {
      await updateDoc(doc(db, FEEDBACK_COLLECTION, feedbackId), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteBetaFeedback(feedbackId: string): Promise<void> {
    const path = `${FEEDBACK_COLLECTION}/${feedbackId}`;
    try {
      await deleteDoc(doc(db, FEEDBACK_COLLECTION, feedbackId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async getLaunchConfig(forceRefresh = false): Promise<AppLaunchConfig> {
    if (!forceRefresh) {
      const cached = firestoreCache.readLaunchConfig(isFirestoreBlocked());
      if (cached) {
        trackFirestoreCacheHit('feedbackService.getLaunchConfig');
        return cached;
      }
    }

    if (isFirestoreBlocked()) {
      return (
        firestoreCache.readLaunchConfig(true) || {
          showLaunchTestBanner: readCachedLaunchBannerEnabled(),
        }
      );
    }

    return dedupeInFlight('app_config:launch', 'feedbackService.getLaunchConfig', async () => {
      const configRef = doc(db, APP_CONFIG_COLLECTION, LAUNCH_CONFIG_DOC_ID);
      try {
        const snap = await executeWithResilience('feedbackService.getLaunchConfig', () =>
          getDoc(configRef)
        );
        trackFirestoreDocsRead('feedbackService.getLaunchConfig', 1);

        if (!snap.exists()) {
          const fallbackCfg: AppLaunchConfig = { showLaunchTestBanner: true };
          writeCachedLaunchBannerEnabled(true);
          firestoreCache.writeLaunchConfig(fallbackCfg);
          return fallbackCfg;
        }

        const data = snap.data();
        const showLaunchTestBanner = data.showLaunchTestBanner !== false;
        const cfg: AppLaunchConfig = {
          showLaunchTestBanner,
          updatedByName:
            typeof data.updatedByName === 'string' ? data.updatedByName : undefined,
          updatedAt:
            data.updatedAt instanceof Timestamp
              ? data.updatedAt.toDate().toISOString()
              : undefined,
        };
        writeCachedLaunchBannerEnabled(showLaunchTestBanner);
        firestoreCache.writeLaunchConfig(cfg);
        return cfg;
      } catch (error) {
        console.warn('Não foi possível sincronizar configuração de lançamento:', error);
        return (
          firestoreCache.readLaunchConfig(true) || {
            showLaunchTestBanner: readCachedLaunchBannerEnabled(),
          }
        );
      }
    });
  },

  /**
   * Pontual one-time fetch with persistent TTL cache (avoids permanent onSnapshot listener).
   */
  subscribeLaunchConfig(onChange: (config: AppLaunchConfig) => void): () => void {
    let cancelled = false;
    const cachedImmediate = firestoreCache.readLaunchConfig(true);
    if (cachedImmediate) {
      onChange(cachedImmediate);
    }

    void this.getLaunchConfig(false).then((cfg) => {
      if (!cancelled) {
        onChange(cfg);
      }
    });

    return () => {
      cancelled = true;
    };
  },

  async setLaunchTestBannerEnabled(
    enabled: boolean,
    user: UserProfile
  ): Promise<AppLaunchConfig> {
    const path = `${APP_CONFIG_COLLECTION}/${LAUNCH_CONFIG_DOC_ID}`;
    const safeName =
      (user.displayName || 'Admin').trim().slice(0, 80) || 'Admin';

    try {
      await setDoc(doc(db, APP_CONFIG_COLLECTION, LAUNCH_CONFIG_DOC_ID), {
        showLaunchTestBanner: Boolean(enabled),
        updatedBy: user.uid,
        updatedByName: safeName,
        updatedAt: serverTimestamp(),
      });
      const cfg: AppLaunchConfig = {
        showLaunchTestBanner: Boolean(enabled),
        updatedByName: safeName,
        updatedAt: new Date().toISOString(),
      };
      writeCachedLaunchBannerEnabled(Boolean(enabled));
      firestoreCache.writeLaunchConfig(cfg);
      return cfg;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },
};
