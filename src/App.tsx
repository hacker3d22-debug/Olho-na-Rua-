import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { DocumentData, QueryDocumentSnapshot, Unsubscribe } from 'firebase/firestore';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  Flame,
  Loader2,
  LocateFixed,
  LogIn,
  Map as MapIcon,
  MapPin,
  MessageSquarePlus,
  PawPrint,
  Plus,
  Share2,
  Shield,
  User,
  X,
} from 'lucide-react';
import { AdminDashboardModal, AdminTab } from './components/AdminDashboardModal';
import { AffiliateReferralModal } from './components/AffiliateReferralModal';
import { AuthPromptModal } from './components/AuthPromptModal';
import { BetaFeedbackModal } from './components/BetaFeedbackModal';
import { CitizenMedalToast } from './components/CitizenMedalToast';
import { CitySelectorModal } from './components/CitySelectorModal';
import { CreatePetPostModal } from './components/CreatePetPostModal';
import { CreateReportModal } from './components/CreateReportModal';
import { FeedView } from './components/FeedView';
import { LegalModal, LegalTab } from './components/LegalModal';
import { MapView } from './components/MapView';
import { NotificationsModal } from './components/NotificationsModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OlhoNaRuaLogo } from './components/OlhoNaRuaLogo';
import { PetPostDetailModal } from './components/PetPostDetailModal';
import { PetsView } from './components/PetsView';
import { ProfileModal } from './components/ProfileModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportDetailModal } from './components/ReportDetailModal';
import { StatsView } from './components/StatsView';
import { adminService } from './services/adminService';
import {
  affiliateService,
  clearPendingReferralCode,
  hasCompletedReferralPrompt,
  isValidAffiliateCodeFormat,
  markReferralPromptCompleted,
  normalizeAffiliateCode,
  readPendingReferralCode,
  savePendingReferralCode,
} from './services/affiliateService';
import {
  buildInstantUserProfile,
  cacheUserProfileSnapshot,
  clearCachedUserProfile,
  repairAuthoredIdentityDrift,
  signOutUser,
  syncUserDocuments,
} from './services/authService';
import {
  AppLaunchConfig,
  feedbackService,
  IS_BETA_FEEDBACK_ENABLED,
  readCachedLaunchBannerEnabled,
} from './services/feedbackService';
import {
  auth,
  getAppCheckFailureReason,
  getFriendlyErrorMessage,
  hasPushVapidKey,
} from './services/firebase';
import { firestoreCache } from './services/firestoreCache';
import {
  isFirestoreBlocked,
  resetFirestoreCircuitBreaker,
  subscribeFirestoreGuardStatus,
} from './services/firestoreGuard';
import {
  detectCurrentLocation,
  getBrowserCoordinates,
  isCoarseCoordinates,
  reverseGeocodeCoordinates,
  startHighAccuracyPositionRefinement,
} from './services/geocodingService';
import { findIbgeCityById } from './services/ibgeCitiesService';
import {
  clearReadNotifications,
  deleteNotification,
  fetchMoreUserNotifications,
  hasRegisteredLocalPushDevice,
  listenForegroundPushMessages,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_PAGE_SIZE,
  playAdminNotificationSound,
  showLocalNotification,
  subscribeUserNotificationsPaged,
} from './services/notificationService';
import { isClosedPetStatus } from './constants/pets';
import { CreatePetPostInput, petService, UpdatePetPostInput } from './services/petService';
import {
  computeEffectiveSponsorStatus,
  getNextSponsorTransitionMs,
  sponsorService,
} from './services/sponsorService';
import {
  cityStatsDocToCityStats,
  CreateReportInput,
  IS_SEED_DATA_ENABLED,
  storageService,
  UpdateReportInput,
} from './services/storageService';
import {
  CITIZEN_BADGE_TEST_EVENT,
  computeCitizenBadgeProgress,
  getCitizenBadgeTestBaseline,
  getSeenCitizenTier,
  setSeenCitizenTier,
} from './utils/citizenBadges';
import { shareAppWithNeighbors } from './utils/shareApp';
import {
  AdminAccessInfo,
  AppNotification,
  AppTab,
  CitizenTierNumber,
  CityInfo,
  CityStatsDocument,
  CivicReport,
  CommentReplyTarget,
  FeedSortTab,
  JoinOutageOutcome,
  LocalSponsor,
  OutageCoverageScope,
  PetCityStatsDocument,
  PetPost,
  PetPostType,
  ReportCategory,
  UserProfile,
} from './types/report';

const SESSION_MANUAL_CITY_KEY = 'olhonarua_manual_city_override_v1';
const SESSION_LOCATION_BANNER_DISMISSED_KEY = 'olhonarua_location_banner_dismissed_v1';
const SESSION_BETA_BANNER_DISMISSED_KEY = 'olhonarua_beta_banner_dismissed_v1';
const SESSION_USER_COORDS_KEY = 'olhonarua_user_coords_v1';
const SESSION_DETECTED_NEIGHBORHOOD_KEY = 'olhonarua_detected_neighborhood_v1';
const LOCAL_SEEN_FEED_KEY = 'olhonarua_last_seen_feed_v2';
const LOCAL_SEEN_PETS_KEY = 'olhonarua_last_seen_pets_v2';
const LOCAL_PET_DISCOVERY_SEEN_KEY = 'olhonarua_pet_tab_discovered_v1';
const LOCAL_WELCOME_CARD_DISMISSED_KEY = 'olhonarua_welcome_card_dismissed_v1';
const BETA_BANNER_DURATION_MS = 150_000;

export interface UserCoordinates {
  lat: number;
  lng: number;
  accuracyMeters?: number;
}

interface DetectedNeighborhoodInfo {
  cityId: string;
  neighborhood: string;
  street?: string;
  coordKey?: string;
}

function readSessionDetectedNeighborhood(): DetectedNeighborhoodInfo | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(SESSION_DETECTED_NEIGHBORHOOD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DetectedNeighborhoodInfo>;
    if (
      typeof parsed?.cityId === 'string' &&
      parsed.cityId &&
      typeof parsed?.neighborhood === 'string' &&
      parsed.neighborhood
    ) {
      return {
        cityId: parsed.cityId,
        neighborhood: parsed.neighborhood,
        ...(typeof parsed.street === 'string' && parsed.street
          ? { street: parsed.street }
          : {}),
        ...(typeof parsed.coordKey === 'string' ? { coordKey: parsed.coordKey } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSessionDetectedNeighborhood(info: DetectedNeighborhoodInfo | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (info) {
      window.sessionStorage.setItem(SESSION_DETECTED_NEIGHBORHOOD_KEY, JSON.stringify(info));
    } else {
      window.sessionStorage.removeItem(SESSION_DETECTED_NEIGHBORHOOD_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

function readSessionUserCoords(): UserCoordinates | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(SESSION_USER_COORDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserCoordinates>;
    if (
      typeof parsed?.lat === 'number' &&
      Number.isFinite(parsed.lat) &&
      typeof parsed?.lng === 'number' &&
      Number.isFinite(parsed.lng)
    ) {
      return {
        lat: parsed.lat,
        lng: parsed.lng,
        ...(typeof parsed.accuracyMeters === 'number' && Number.isFinite(parsed.accuracyMeters)
          ? { accuracyMeters: parsed.accuracyMeters }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeSessionUserCoords(coords: UserCoordinates | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (coords) {
      window.sessionStorage.setItem(SESSION_USER_COORDS_KEY, JSON.stringify(coords));
    } else {
      window.sessionStorage.removeItem(SESSION_USER_COORDS_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
}

function readSeenTimestampMap(storageKey: string): Record<string, number> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeSeenTimestampMap(storageKey: string, next: Record<string, number>): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Ignore localStorage restrictions
  }
}

function readSessionFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeSessionFlag(key: string, enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (enabled) {
      window.sessionStorage.setItem(key, '1');
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore sessionStorage restriction errors
  }
}

function readLocalFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeLocalFlag(key: string, enabled: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (enabled) {
      window.localStorage.setItem(key, '1');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore localStorage restriction errors
  }
}

export default function App() {
  const [selectedCity, setSelectedCity] = useState<CityInfo>(() =>
    storageService.getSelectedCity()
  );
  const [savedCities, setSavedCities] = useState<CityInfo[]>(() =>
    storageService.getCities()
  );

  // Cloud reports split by status scope:
  // 1) Open/awaiting reports (real-time page 1 + cursor pagination)
  // 2) Resolved reports (lazy on-demand real-time page 1 + independent cursor pagination)
  const CLOUD_FEED_PAGE_SIZE = 20;
  const [cloudReports, setCloudReports] = useState<CivicReport[]>([]);
  const [extraCloudReports, setExtraCloudReports] = useState<CivicReport[]>([]);
  const [pendingNewReports, setPendingNewReports] = useState<CivicReport[]>([]);
  const [pinnedNewReportIds, setPinnedNewReportIds] = useState<string[]>([]);
  const [lastReportCursor, setLastReportCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreCloudReports, setHasMoreCloudReports] = useState(false);
  const [isLoadingMoreReports, setIsLoadingMoreReports] = useState(false);
  const [isCloudInitialLoaded, setIsCloudInitialLoaded] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasCloudOpenError, setHasCloudOpenError] = useState(false);
  const [hasCloudResolvedError, setHasCloudResolvedError] = useState(false);
  const [firestoreRetryTick, setFirestoreRetryTick] = useState(0);
  const [isFirestoreQuotaBlocked, setIsFirestoreQuotaBlocked] = useState<boolean>(() =>
    isFirestoreBlocked()
  );

  const [hasActivatedResolvedForCity, setHasActivatedResolvedForCity] = useState(false);
  const [resolvedCloudReports, setResolvedCloudReports] = useState<CivicReport[]>([]);
  const [extraResolvedCloudReports, setExtraResolvedCloudReports] = useState<CivicReport[]>([]);
  const [lastResolvedCursor, setLastResolvedCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreResolvedReports, setHasMoreResolvedReports] = useState(false);
  const [isLoadingMoreResolved, setIsLoadingMoreResolved] = useState(false);
  const [isResolvedInitialLoaded, setIsResolvedInitialLoaded] = useState(false);
  const [resolvedLoadMoreError, setResolvedLoadMoreError] = useState<string | null>(null);

  // Causa Animal (Pets) state (cache-first + delta listener + cursor pagination)
  const [hasActivatedPetsForCity, setHasActivatedPetsForCity] = useState(false);
  const [petPosts, setPetPosts] = useState<PetPost[]>([]);
  const [extraPetPosts, setExtraPetPosts] = useState<PetPost[]>([]);
  const [pendingNewPetPosts, setPendingNewPetPosts] = useState<PetPost[]>([]);
  const [lastPetCursor, setLastPetCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMorePetPosts, setHasMorePetPosts] = useState(false);
  const [isLoadingMorePets, setIsLoadingMorePets] = useState(false);
  const [isPetsInitialLoaded, setIsPetsInitialLoaded] = useState(false);
  const [petsLoadMoreError, setPetsLoadMoreError] = useState<string | null>(null);
  const [petTypeFilter, setPetTypeFilter] = useState<PetPostType | 'all'>('all');

  // Cross-city discovery fallback state (only loaded when active city has < 3 records)
  const [discoveryReports, setDiscoveryReports] = useState<CivicReport[]>([]);
  const [discoveryReportsSameState, setDiscoveryReportsSameState] = useState(false);
  const [isLoadingDiscoveryReports, setIsLoadingDiscoveryReports] = useState(false);
  const [discoveryPetPosts, setDiscoveryPetPosts] = useState<PetPost[]>([]);
  const [discoveryPetsSameState, setDiscoveryPetsSameState] = useState(false);
  const [isLoadingDiscoveryPets, setIsLoadingDiscoveryPets] = useState(false);

  const [seedReports, setSeedReports] = useState<CivicReport[]>(() =>
    storageService.getSeedReports()
  );
  const [cloudConfirmedIds, setCloudConfirmedIds] = useState<string[]>([]);
  const [seedConfirmedIds, setSeedConfirmedIds] = useState<string[]>(() =>
    storageService.getSeedConfirmedIds()
  );
  const [seedConfirmedResolutionIds, setSeedConfirmedResolutionIds] = useState<string[]>(() =>
    storageService.getSeedConfirmedResolutionIds()
  );
  const [cloudConfirmedResolutionIds, setCloudConfirmedResolutionIds] = useState<string[]>([]);
  const [supportedPetIds, setSupportedPetIds] = useState<string[]>([]);

  // Auth & profile state
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [adminAccess, setAdminAccess] = useState<AdminAccessInfo | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  // Navigation & filters
  const [activeTab, setActiveTab] = useState<AppTab>('feed');
  const [feedSortTab, setFeedSortTab] = useState<FeedSortTab>('nearby');
  const lastNonResolvedFeedSortRef = useRef<FeedSortTab>('nearby');
  const [selectedCategory, setSelectedCategory] = useState<ReportCategory | 'Todos'>('Todos');
  const [feedNeighborhood, setFeedNeighborhood] = useState<string>('Todos');
  const [isBottomNavVisible, setIsBottomNavVisible] = useState(true);

  // Modals
  const [isCityModalOpen, setIsCityModalOpen] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingReport, setEditingReport] = useState<CivicReport | null>(null);
  const [isCreatePetModalOpen, setIsCreatePetModalOpen] = useState(false);
  const [editingPetPost, setEditingPetPost] = useState<PetPost | null>(null);
  const [createPetInitialMode, setCreatePetInitialMode] = useState<PetPostType>('adoption');
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileInitialSection, setProfileInitialSection] = useState<'main' | 'notifications'>('main');
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [launchConfig, setLaunchConfig] = useState<AppLaunchConfig>(() => ({
    showLaunchTestBanner: readCachedLaunchBannerEnabled(),
  }));
  const [isLaunchConfigReady, setIsLaunchConfigReady] = useState(false);
  const [isBetaBannerDismissedInSession, setIsBetaBannerDismissedInSession] = useState<boolean>(
    () => readSessionFlag(SESSION_BETA_BANNER_DISMISSED_KEY)
  );
  const [isWelcomeCardDismissed, setIsWelcomeCardDismissed] = useState<boolean>(() =>
    readLocalFlag(LOCAL_WELCOME_CARD_DISMISSED_KEY)
  );
  const showBetaBanner =
    IS_BETA_FEEDBACK_ENABLED &&
    isLaunchConfigReady &&
    launchConfig.showLaunchTestBanner &&
    !isBetaBannerDismissedInSession;
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [accountDeletedNotice, setAccountDeletedNotice] = useState(false);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [deepLinkReport, setDeepLinkReport] = useState<CivicReport | null>(null);
  const [selectedPetPostId, setSelectedPetPostId] = useState<string | null>(null);
  const [deepLinkPetPost, setDeepLinkPetPost] = useState<PetPost | null>(null);
  const [cloudSponsors, setCloudSponsors] = useState<LocalSponsor[]>([]);
  const [adminCloudSponsors, setAdminCloudSponsors] = useState<LocalSponsor[]>([]);
  const [sponsorClockNowMs, setSponsorClockNowMs] = useState(() => Date.now());
  const [cloudCityStatsDoc, setCloudCityStatsDoc] = useState<CityStatsDocument | null | undefined>(
    undefined
  );
  const [petCityStatsDoc, setPetCityStatsDoc] = useState<PetCityStatsDocument | null | undefined>(
    undefined
  );
  const autoRebuiltCitiesRef = useRef<Set<string>>(new Set());
  const confirmingReportIdsRef = useRef<Set<string>>(new Set());
  const [confirmingReportIds, setConfirmingReportIds] = useState<string[]>([]);
  const [optimisticConfirmById, setOptimisticConfirmById] = useState<
    Record<string, { confirmed: boolean; confirmations: number }>
  >({});
  const [confirmErrorNotice, setConfirmErrorNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmErrorNotice) return;
    const timer = window.setTimeout(() => setConfirmErrorNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [confirmErrorNotice]);
  const [badgeTestTick, setBadgeTestTick] = useState(0);
  const [pendingMedalTier, setPendingMedalTier] = useState<CitizenTierNumber | null>(null);
  const [celebratingMedalTier, setCelebratingMedalTier] = useState<CitizenTierNumber | null>(null);
  const badgeHydratedUidRef = useRef<string | null>(null);
  const selectedCityRef = useRef<CityInfo>(selectedCity);
  selectedCityRef.current = selectedCity;
  const initialDeepLinkRef = useRef<{
    cityId: string;
    reportId: string;
    petPostId: string;
    refCode: string;
  } | null>(null);
  if (initialDeepLinkRef.current === null) {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const pathMatch = window.location.pathname.match(/^\/(r|p)\/([^/?#]+)/);
      const pathReportId = pathMatch?.[1] === 'r' ? decodeURIComponent(pathMatch[2]).trim() : '';
      const pathPetId = pathMatch?.[1] === 'p' ? decodeURIComponent(pathMatch[2]).trim() : '';
      const rawRef = normalizeAffiliateCode(params.get('ref') || '');
      const validRef = isValidAffiliateCodeFormat(rawRef) ? savePendingReferralCode(rawRef) : '';
      initialDeepLinkRef.current = {
        cityId: (params.get('city') || '').trim(),
        reportId: (params.get('report') || pathReportId).trim(),
        petPostId: (params.get('pet') || pathPetId).trim(),
        refCode: validRef,
      };
    } else {
      initialDeepLinkRef.current = { cityId: '', reportId: '', petPostId: '', refCode: '' };
    }
  }
  const hasInitialDeepLinkRef = useRef<boolean>(
    Boolean(
      initialDeepLinkRef.current.cityId ||
        initialDeepLinkRef.current.reportId ||
        initialDeepLinkRef.current.petPostId
    )
  );
  const manualCityOverrideRef = useRef<boolean>(readSessionFlag(SESSION_MANUAL_CITY_KEY));
  const [showLocationPromptBanner, setShowLocationPromptBanner] = useState(false);
  const [isDetectingInitialCity, setIsDetectingInitialCity] = useState(false);
  const [initialLocationError, setInitialLocationError] = useState<string | null>(null);
  const [userCoords, setUserCoords] = useState<UserCoordinates | null>(() =>
    readSessionUserCoords()
  );
  const [detectedNeighborhood, setDetectedNeighborhood] = useState<DetectedNeighborhoodInfo | null>(
    () => readSessionDetectedNeighborhood()
  );
  const lastReverseGeoKeyRef = useRef<string | null>(null);

  const updateUserCoords = (coords: UserCoordinates) => {
    setUserCoords(coords);
    writeSessionUserCoords(coords);
  };

  const updateDetectedNeighborhood = (info: DetectedNeighborhoodInfo | null) => {
    setDetectedNeighborhood(info);
    writeSessionDetectedNeighborhood(info);
  };

  // Just-in-Time Auth prompt state
  const [authPromptReason, setAuthPromptReason] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const pendingAuthCallbackRef = useRef<((user: UserProfile) => void) | null>(null);

  // Launch Affiliate post-signup referral prompt & bottom nav activity indicators
  const [shouldShowReferralPrompt, setShouldShowReferralPrompt] = useState(false);
  const [isReferralModalOpen, setIsReferralModalOpen] = useState(false);
  const [referralPrefillCode, setReferralPrefillCode] = useState<string>(() =>
    readPendingReferralCode()
  );
  const checkedReferralUidsRef = useRef<Set<string>>(new Set());

  const [lastSeenFeedMsByCity, setLastSeenFeedMsByCity] = useState<Record<string, number>>(() =>
    readSeenTimestampMap(LOCAL_SEEN_FEED_KEY)
  );
  const [lastSeenPetsMsByCity, setLastSeenPetsMsByCity] = useState<Record<string, number>>(() =>
    readSeenTimestampMap(LOCAL_SEEN_PETS_KEY)
  );
  const [hasDiscoveredPetsTab, setHasDiscoveredPetsTab] = useState<boolean>(() =>
    readLocalFlag(LOCAL_PET_DISCOVERY_SEEN_KEY)
  );

  useEffect(() => {
    if (activeTab === 'pets' && !hasDiscoveredPetsTab) {
      setHasDiscoveredPetsTab(true);
      writeLocalFlag(LOCAL_PET_DISCOVERY_SEEN_KEY, true);
    }
  }, [activeTab, hasDiscoveredPetsTab]);

  const evaluateReferralEligibility = async (profile: UserProfile) => {
    if (!profile?.uid || checkedReferralUidsRef.current.has(profile.uid)) return;
    checkedReferralUidsRef.current.add(profile.uid);

    if (hasCompletedReferralPrompt(profile.uid)) {
      return;
    }

    const creationMs = auth.currentUser?.metadata?.creationTime
      ? Date.parse(auth.currentUser.metadata.creationTime)
      : NaN;
    const isRecentAuthAccount =
      Number.isFinite(creationMs) && Date.now() - creationMs < 48 * 60 * 60 * 1000;
    const pendingRef = readPendingReferralCode();

    if (!profile.isNewlyCreated && !isRecentAuthAccount) {
      markReferralPromptCompleted(profile.uid);
      return;
    }

    try {
      const existingRef = await affiliateService.getMyReferralRecord(profile.uid);
      if (existingRef) {
        markReferralPromptCompleted(profile.uid);
        clearPendingReferralCode();
        setShouldShowReferralPrompt(false);
        return;
      }
      setReferralPrefillCode(pendingRef);
      setShouldShowReferralPrompt(true);
    } catch {
      // Do not block login if referral check fails
    }
  };

  // Subscribe to Firebase Auth session
  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!isMounted) return;

      if (!firebaseUser) {
        clearCachedUserProfile();
        setCurrentUser(null);
        setPendingVerificationEmail(null);
        setAdminAccess(null);
        setCloudConfirmedIds([]);
        setCloudConfirmedResolutionIds([]);
        setSupportedPetIds([]);
        setIsAuthReady(true);
        return;
      }

      if (!firebaseUser.emailVerified) {
        setCurrentUser(null);
        setPendingVerificationEmail(firebaseUser.email || null);
        setAdminAccess(null);
        setCloudConfirmedIds([]);
        setCloudConfirmedResolutionIds([]);
        setSupportedPetIds([]);
        setIsAuthReady(true);
        return;
      }

      setPendingVerificationEmail(null);

      const activeCity = selectedCityRef.current;
      const instantProfile = buildInstantUserProfile(firebaseUser, {
        id: activeCity.id,
        state: activeCity.state,
      });
      setCurrentUser(instantProfile);
      setIsAuthReady(true);

      try {
        const [profile, confirmed, petSupports] = await Promise.all([
          syncUserDocuments(firebaseUser, {
            id: activeCity.id,
            state: activeCity.state,
          }),
          storageService.loadUserCloudConfirmedIds(firebaseUser.uid).catch(() => []),
          petService.loadUserSupportedPetIds(firebaseUser.uid).catch(() => []),
        ]);

        if (!isMounted || auth.currentUser?.uid !== firebaseUser.uid) return;

        setCurrentUser(profile);
        setCloudConfirmedIds(confirmed);
        setSupportedPetIds(petSupports);

        void repairAuthoredIdentityDrift(profile);
        void evaluateReferralEligibility(profile);

        const access = await adminService.resolveAdminAccess(profile);
        if (!isMounted || auth.currentUser?.uid !== firebaseUser.uid) return;
        setAdminAccess(access);
      } catch (err) {
        console.error('Erro ao carregar perfil autenticado:', err);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // Notifications state & real-time subscription (paged, limit 20 + startAfter)
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsCursor, setNotificationsCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreNotifications, setHasMoreNotifications] = useState(false);
  const [isLoadingMoreNotifications, setIsLoadingMoreNotifications] = useState(false);
  const extraNotificationsRef = useRef<AppNotification[]>([]);
  const [isNotificationsModalOpen, setIsNotificationsModalOpen] = useState(false);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab | undefined>(undefined);
  const hasLoadedInitialNotifsRef = useRef<boolean>(false);
  const seenNotificationIdsRef = useRef<Set<string>>(new Set());
  const notifPrefsRef = useRef(currentUser?.notificationPrefs);
  const allReportsRef = useRef<CivicReport[]>([]);
  const cloudReportsRef = useRef<CivicReport[]>([]);
  cloudReportsRef.current = cloudReports;
  const extraCloudReportsListRef = useRef<CivicReport[]>([]);
  extraCloudReportsListRef.current = extraCloudReports;
  const petPostsRef = useRef<PetPost[]>([]);
  petPostsRef.current = petPosts;
  const extraPetPostsListRef = useRef<PetPost[]>([]);
  extraPetPostsListRef.current = extraPetPosts;
  const isAdminModalOpenRef = useRef<boolean>(false);
  isAdminModalOpenRef.current = isAdminModalOpen;
  const recentlySelfCreatedReportIdsRef = useRef<Map<string, number>>(new Map());
  const recentlySelfCreatedPetIdsRef = useRef<Map<string, number>>(new Map());
  const recentlySelfResolvedReportIdsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    return subscribeFirestoreGuardStatus((status) => {
      setIsFirestoreQuotaBlocked(status.blocked);
    });
  }, []);

  const handleRetryFirestore = () => {
    resetFirestoreCircuitBreaker();
    setHasCloudOpenError(false);
    setHasCloudResolvedError(false);
    setFirestoreRetryTick((prev) => prev + 1);
  };

  useEffect(() => {
    notifPrefsRef.current = currentUser?.notificationPrefs;
  }, [currentUser?.notificationPrefs]);

  useEffect(() => {
    if (!currentUser?.uid) {
      setNotifications([]);
      setNotificationsCursor(null);
      setHasMoreNotifications(false);
      setIsLoadingMoreNotifications(false);
      extraNotificationsRef.current = [];
      hasLoadedInitialNotifsRef.current = false;
      seenNotificationIdsRef.current = new Set();
      return;
    }

    hasLoadedInitialNotifsRef.current = false;
    seenNotificationIdsRef.current = new Set();
    extraNotificationsRef.current = [];
    setNotificationsCursor(null);
    setHasMoreNotifications(false);

    const uid = currentUser.uid;
    const isSelfTriggeredNotification = (item: AppNotification): boolean => {
      const reportId = item.reportId;
      if (!reportId) return false;
      const now = Date.now();
      const matchingReport = allReportsRef.current.find((r) => r.id === reportId);

      if (item.type === 'admin_urgent_report') {
        const createdAtExpiry = recentlySelfCreatedReportIdsRef.current.get(reportId);
        if (createdAtExpiry && createdAtExpiry > now) return true;
        if (matchingReport?.authorId === uid) return true;
      }

      if (item.type === 'report_resolution') {
        const resolvedAtExpiry = recentlySelfResolvedReportIdsRef.current.get(reportId);
        if (resolvedAtExpiry && resolvedAtExpiry > now) return true;
        if (matchingReport?.resolution?.submittedById === uid) return true;
        if (isAdminModalOpenRef.current && matchingReport?.authorId === uid) return true;
      }

      return false;
    };

    const unsubscribeNotifs = subscribeUserNotificationsPaged(
      uid,
      (page) => {
        const rawItems = page.items;
        const selfTriggered = rawItems.filter(isSelfTriggeredNotification);
        if (selfTriggered.length > 0) {
          selfTriggered.forEach((item) => {
            seenNotificationIdsRef.current.add(item.id);
            void deleteNotification(uid, item.id).catch(() => undefined);
          });
        }
        const pageOneItems = rawItems.filter((item) => !isSelfTriggeredNotification(item));

        if (!hasLoadedInitialNotifsRef.current) {
          hasLoadedInitialNotifsRef.current = true;
          seenNotificationIdsRef.current = new Set(pageOneItems.map((item) => item.id));
        } else {
          const newlyArrived = pageOneItems.filter(
            (item) => !item.isRead && !seenNotificationIdsRef.current.has(item.id)
          );
          pageOneItems.forEach((item) => seenNotificationIdsRef.current.add(item.id));

          if (newlyArrived.length > 0) {
            const latest = newlyArrived[0];
            const prefs = notifPrefsRef.current;
            const soundEnabled = prefs?.adminSoundEnabled !== false;
            if (latest.isAdminAlert && soundEnabled) {
              playAdminNotificationSound();
            }

            const shouldShowOnScreen =
              prefs?.pushEnabled === true &&
              (!hasPushVapidKey ||
                !hasRegisteredLocalPushDevice() ||
                (typeof document !== 'undefined' && document.visibilityState === 'visible'));

            if (shouldShowOnScreen) {
              const linkParams = new URLSearchParams();
              if (latest.cityId) linkParams.set('city', latest.cityId);
              if (latest.reportId) {
                linkParams.set('report', latest.reportId);
              } else if (latest.petPostId) {
                linkParams.set('pet', latest.petPostId);
              }
              const targetUrl = linkParams.toString() ? `/?${linkParams.toString()}` : '/';

              void showLocalNotification({
                title: latest.title,
                body: latest.body,
                tag: latest.id,
                url: targetUrl,
              });
            }
          }
        }

        const mergedById = new Map<string, AppNotification>();
        for (const item of pageOneItems) {
          mergedById.set(item.id, item);
        }
        for (const extraItem of extraNotificationsRef.current) {
          if (!mergedById.has(extraItem.id)) {
            mergedById.set(extraItem.id, extraItem);
          }
        }

        setNotifications(
          Array.from(mergedById.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
        );
        if (extraNotificationsRef.current.length === 0) {
          setNotificationsCursor(page.lastDoc);
          setHasMoreNotifications(page.hasMore);
        }
      },
      NOTIFICATIONS_PAGE_SIZE
    );

    const unsubscribePushMsg = listenForegroundPushMessages((payload) => {
      const notif = payload.notification;
      if (notif?.title && notif?.body) {
        void showLocalNotification({
          title: notif.title,
          body: notif.body,
          tag:
            payload.data?.notificationId ||
            payload.data?.tag ||
            payload.data?.reportId ||
            'olhonarua-alert',
          url: payload.data?.url || '/',
        });
      }
    });

    return () => {
      unsubscribeNotifs();
      unsubscribePushMsg();
    };
  }, [currentUser?.uid, firestoreRetryTick]);

  const handleLoadMoreNotifications = async () => {
    if (
      !currentUser?.uid ||
      !notificationsCursor ||
      isLoadingMoreNotifications ||
      !hasMoreNotifications
    ) {
      return;
    }
    setIsLoadingMoreNotifications(true);
    try {
      const nextPage = await fetchMoreUserNotifications(
        currentUser.uid,
        notificationsCursor,
        NOTIFICATIONS_PAGE_SIZE
      );
      const nextExtra = [...extraNotificationsRef.current];
      const seenExtra = new Set(nextExtra.map((n) => n.id));
      for (const item of nextPage.items) {
        if (!seenExtra.has(item.id)) {
          seenExtra.add(item.id);
          nextExtra.push(item);
        }
      }
      extraNotificationsRef.current = nextExtra;

      setNotifications((prev) => {
        const merged = new Map<string, AppNotification>();
        for (const item of prev) merged.set(item.id, item);
        for (const item of nextPage.items) {
          if (!merged.has(item.id)) merged.set(item.id, item);
        }
        return Array.from(merged.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      });
      setNotificationsCursor(nextPage.lastDoc);
      setHasMoreNotifications(nextPage.hasMore);
    } finally {
      setIsLoadingMoreNotifications(false);
    }
  };

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const handleSelectNotification = async (item: AppNotification) => {
    if (!currentUser) return;
    if (!item.isRead) {
      void markNotificationRead(currentUser.uid, item.id);
    }
    setIsNotificationsModalOpen(false);

    if (item.cityId && item.cityId !== selectedCity.id) {
      const matchedCity =
        savedCities.find((c) => c.id === item.cityId) ?? (await findIbgeCityById(item.cityId));
      if (matchedCity) {
        handleSelectCity(matchedCity, { source: 'manual' });
      }
    }

    if (item.reportId) {
      const found = allReports.find((r) => r.id === item.reportId);
      if (found) {
        setDeepLinkReport(found);
        setSelectedReportId(found.id);
      } else {
        const cloudFound = await storageService.getCloudReportById(item.reportId);
        if (cloudFound) {
          setDeepLinkReport(cloudFound);
          setSelectedReportId(cloudFound.id);
        }
      }
      return;
    }

    if (item.petPostId || item.targetArea === 'pet_post') {
      setActiveTab('pets');
      setHasActivatedPetsForCity(true);
      if (item.petPostId) {
        const localMatch = [...petPosts, ...extraPetPosts].find((p) => p.id === item.petPostId);
        if (localMatch) {
          setDeepLinkPetPost(localMatch);
          setSelectedPetPostId(localMatch.id);
        } else {
          const cloudPet = await petService.getPetPostById(item.petPostId).catch(() => null);
          if (cloudPet) {
            setDeepLinkPetPost(cloudPet);
            setSelectedPetPostId(cloudPet.id);
          }
        }
      }
      return;
    }

    if (item.targetArea === 'admin_moderation') {
      if (isAdmin) {
        setAdminInitialTab('reports');
        setIsAdminModalOpen(true);
      }
      return;
    }

    if (item.targetArea === 'admin_team') {
      if (isAdmin) {
        setAdminInitialTab('team');
        setIsAdminModalOpen(true);
      }
      return;
    }

    if (item.targetArea === 'admin_feedback' || item.feedbackId) {
      if (isSuperAdmin) {
        setAdminInitialTab('feedback');
        setIsAdminModalOpen(true);
      }
      return;
    }

    if (item.targetArea === 'feedback' && IS_BETA_FEEDBACK_ENABLED) {
      setIsFeedbackModalOpen(true);
    }
  };

  const [appShareNotice, setAppShareNotice] = useState<string | null>(null);
  const appShareTimerRef = useRef<number | null>(null);

  const handleShareApp = async () => {
    const res = await shareAppWithNeighbors({
      cityId: selectedCity.id,
      cityName: selectedCity.name,
      cityState: selectedCity.state,
    });

    if (res.outcome === 'cancelled') return;

    if (appShareTimerRef.current) {
      window.clearTimeout(appShareTimerRef.current);
    }

    if (res.outcome === 'shared') {
      setAppShareNotice('Link do Olho na Rua compartilhado!');
    } else if (res.outcome === 'copied') {
      setAppShareNotice('Link do Olho na Rua copiado! Cole no WhatsApp para convidar vizinhos.');
    } else {
      setAppShareNotice(`Copie e compartilhe este link: ${res.url}`);
    }

    appShareTimerRef.current = window.setTimeout(() => {
      setAppShareNotice(null);
      appShareTimerRef.current = null;
    }, 3500);
  };

  const extraCloudReportsRef = useRef(false);
  useEffect(() => {
    extraCloudReportsRef.current = extraCloudReports.length > 0;
  }, [extraCloudReports.length]);

  const extraResolvedReportsRef = useRef(false);
  useEffect(() => {
    extraResolvedReportsRef.current = extraResolvedCloudReports.length > 0;
  }, [extraResolvedCloudReports.length]);

  const isResolvedModeActiveRef = useRef(false);
  isResolvedModeActiveRef.current = activeTab === 'resolved' || feedSortTab === 'resolved';

  const isPetsModeActiveRef = useRef(false);
  isPetsModeActiveRef.current = activeTab === 'pets';

  const extraPetPostsRef = useRef(false);
  useEffect(() => {
    extraPetPostsRef.current = extraPetPosts.length > 0;
  }, [extraPetPosts.length]);

  // Latch lazy resolved subscription whenever the user enters the Resolved tab
  useEffect(() => {
    if (activeTab === 'resolved' || feedSortTab === 'resolved') {
      setHasActivatedResolvedForCity(true);
    }
  }, [activeTab, feedSortTab]);

  // Latch lazy pets subscription whenever the user enters the Pets tab or opens Stats without aggregated pet_city_stats
  useEffect(() => {
    if (
      activeTab === 'pets' ||
      (activeTab === 'stats' && petCityStatsDoc === null && !isFirestoreBlocked())
    ) {
      setHasActivatedPetsForCity(true);
    }
  }, [activeTab, petCityStatsDoc, firestoreRetryTick]);

  const prevCityForFeedRef = useRef<string | null>(null);

  const getNewestCreatedAtIso = (items: Array<{ createdAt: string }>): string => {
    let bestMs = 0;
    let bestIso = '';
    for (const item of items) {
      const ms = Date.parse(item.createdAt);
      if (Number.isFinite(ms) && ms > bestMs) {
        bestMs = ms;
        bestIso = item.createdAt;
      }
    }
    return bestIso || new Date().toISOString();
  };

  // Cache-first OPEN reports loader + delta-only new-post listener (avoids re-downloading 20 docs on re-entry)
  useEffect(() => {
    const targetCityId = selectedCity.id;
    const isCityChanged = prevCityForFeedRef.current !== targetCityId;
    prevCityForFeedRef.current = targetCityId;

    if (isCityChanged) {
      extraCloudReportsRef.current = false;
      setCloudReports([]);
      setExtraCloudReports([]);
      setPendingNewReports([]);
      setPinnedNewReportIds([]);
      setLastReportCursor(null);
      setHasMoreCloudReports(false);
      setIsLoadingMoreReports(false);
      setIsCloudInitialLoaded(false);
      setLoadMoreError(null);
      setHasCloudOpenError(false);

      extraResolvedReportsRef.current = false;
      setResolvedCloudReports([]);
      setExtraResolvedCloudReports([]);
      setLastResolvedCursor(null);
      setHasMoreResolvedReports(false);
      setIsLoadingMoreResolved(false);
      setIsResolvedInitialLoaded(false);
      setResolvedLoadMoreError(null);
      setHasCloudResolvedError(false);
      setHasActivatedResolvedForCity(isResolvedModeActiveRef.current);

      extraPetPostsRef.current = false;
      setPetPosts([]);
      setExtraPetPosts([]);
      setPendingNewPetPosts([]);
      setLastPetCursor(null);
      setHasMorePetPosts(false);
      setIsLoadingMorePets(false);
      setIsPetsInitialLoaded(false);
      setPetsLoadMoreError(null);
      setHasActivatedPetsForCity(isPetsModeActiveRef.current);
    }

    let cancelled = false;
    let deltaUnsub: Unsubscribe = () => undefined;

    const handleIncomingDeltaReports = (incoming: CivicReport[]) => {
      if (cancelled || selectedCityRef.current.id !== targetCityId) return;
      const now = Date.now();
      const existingIds = new Set<string>([
        ...cloudReportsRef.current.map((r) => r.id),
        ...extraCloudReportsListRef.current.map((r) => r.id),
      ]);

      const selfCreated: CivicReport[] = [];
      const othersNew: CivicReport[] = [];

      for (const report of incoming) {
        if (report.cityId !== targetCityId || existingIds.has(report.id)) continue;
        const selfExpiry = recentlySelfCreatedReportIdsRef.current.get(report.id);
        if (selfExpiry && selfExpiry > now) {
          selfCreated.push(report);
        } else {
          othersNew.push(report);
        }
      }

      if (selfCreated.length > 0) {
        setCloudReports((prev) => {
          const map = new Map<string, CivicReport>();
          for (const item of [...selfCreated, ...prev]) {
            if (!map.has(item.id)) map.set(item.id, item);
          }
          const next = Array.from(map.values());
          firestoreCache.writeCityReports(targetCityId, 'open', next);
          return next;
        });
        setPinnedNewReportIds((prev) => {
          const merged = new Set([...selfCreated.map((r) => r.id), ...prev]);
          return Array.from(merged);
        });
      }

      if (othersNew.length > 0) {
        setPendingNewReports((prev) => {
          const map = new Map<string, CivicReport>();
          for (const item of [...othersNew, ...prev]) {
            if (!existingIds.has(item.id) && !map.has(item.id)) {
              map.set(item.id, item);
            }
          }
          return Array.from(map.values()).sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          );
        });
      }
    };

    const cachedEntry = storageService.getCachedCityReports(targetCityId, 'open');

    if (cachedEntry && cachedEntry.reports.length > 0) {
      setCloudReports(cachedEntry.reports);
      setIsCloudInitialLoaded(true);
      setHasCloudOpenError(false);
      setHasMoreCloudReports((prev) =>
        extraCloudReportsRef.current ? prev : cachedEntry.reports.length >= CLOUD_FEED_PAGE_SIZE
      );

      const latestCachedIso = getNewestCreatedAtIso(cachedEntry.reports);
      const latestCachedMs = Date.parse(latestCachedIso);
      const cachedIds = new Set(cachedEntry.reports.map((r) => r.id));

      if (cachedEntry.isFresh && firestoreRetryTick === 0) {
        // Fresh cache: do 0 initial list reads; only listen for posts newer than cache!
        deltaUnsub = storageService.subscribeToNewCloudReportsSince(
          targetCityId,
          latestCachedIso,
          'open',
          handleIncomingDeltaReports
        );
      } else {
        // Stale cache (>= 5 min): show cached feed immediately while silently revalidating existing docs
        void storageService
          .fetchInitialCloudReportsPage(targetCityId, CLOUD_FEED_PAGE_SIZE, 'open')
          .then((pageUpdate) => {
            if (cancelled || selectedCityRef.current.id !== targetCityId) return;
            setHasCloudOpenError(Boolean(pageUpdate.hasError));

            if (!pageUpdate.hasError && pageUpdate.reports.length > 0) {
              const now = Date.now();
              const brandNewOthers: CivicReport[] = [];
              const refreshedExisting: CivicReport[] = [];

              for (const item of pageUpdate.reports) {
                const itemMs = Date.parse(item.createdAt);
                const selfExpiry = recentlySelfCreatedReportIdsRef.current.get(item.id);
                const isSelf = Boolean(selfExpiry && selfExpiry > now);
                if (
                  !cachedIds.has(item.id) &&
                  Number.isFinite(itemMs) &&
                  Number.isFinite(latestCachedMs) &&
                  itemMs > latestCachedMs &&
                  !isSelf
                ) {
                  brandNewOthers.push(item);
                } else {
                  refreshedExisting.push(item);
                }
              }

              if (refreshedExisting.length > 0) {
                setCloudReports(refreshedExisting);
                firestoreCache.writeCityReports(targetCityId, 'open', refreshedExisting);
              }
              setLastReportCursor((prev) =>
                extraCloudReportsRef.current ? prev : pageUpdate.lastDoc
              );
              setHasMoreCloudReports((prev) =>
                extraCloudReportsRef.current ? prev : pageUpdate.hasMore
              );

              if (brandNewOthers.length > 0) {
                setPendingNewReports((prev) => {
                  const map = new Map<string, CivicReport>();
                  for (const item of [...brandNewOthers, ...prev]) {
                    if (!map.has(item.id)) map.set(item.id, item);
                  }
                  return Array.from(map.values()).sort(
                    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
                  );
                });
              }

              const nextDeltaSince = getNewestCreatedAtIso([
                ...brandNewOthers,
                ...refreshedExisting,
              ]);
              deltaUnsub = storageService.subscribeToNewCloudReportsSince(
                targetCityId,
                nextDeltaSince,
                'open',
                handleIncomingDeltaReports
              );
            } else {
              deltaUnsub = storageService.subscribeToNewCloudReportsSince(
                targetCityId,
                latestCachedIso,
                'open',
                handleIncomingDeltaReports
              );
            }
          });
      }
    } else {
      // Cold start for this city (no cache yet): run single bounded getDocs + attach delta-only listener
      void storageService
        .fetchInitialCloudReportsPage(targetCityId, CLOUD_FEED_PAGE_SIZE, 'open')
        .then((pageUpdate) => {
          if (cancelled || selectedCityRef.current.id !== targetCityId) return;
          setCloudReports(pageUpdate.reports);
          setIsCloudInitialLoaded(true);
          setHasCloudOpenError(Boolean(pageUpdate.hasError));
          setLastReportCursor((prev) =>
            extraCloudReportsRef.current ? prev : pageUpdate.lastDoc
          );
          setHasMoreCloudReports((prev) =>
            extraCloudReportsRef.current ? prev : pageUpdate.hasMore
          );

          const sinceIso =
            pageUpdate.reports.length > 0
              ? getNewestCreatedAtIso(pageUpdate.reports)
              : new Date().toISOString();
          deltaUnsub = storageService.subscribeToNewCloudReportsSince(
            targetCityId,
            sinceIso,
            'open',
            handleIncomingDeltaReports
          );
        });
    }

    return () => {
      cancelled = true;
      deltaUnsub();
    };
  }, [selectedCity.id, firestoreRetryTick]);

  // Cached one-time fetch for global launch test banner visibility (controlled by Super Admin)
  useEffect(() => {
    if (!IS_BETA_FEEDBACK_ENABLED) {
      setIsLaunchConfigReady(true);
      return;
    }
    let cancelled = false;
    void feedbackService
      .getLaunchConfig()
      .then((nextConfig) => {
        if (cancelled) return;
        setLaunchConfig(nextConfig);
        setIsLaunchConfigReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setIsLaunchConfigReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [firestoreRetryTick]);

  // Lazy real-time subscription for RESOLVED reports (only activated when user opens Resolved tab or toggles it in MapView)
  useEffect(() => {
    if (!hasActivatedResolvedForCity) return;

    const unsubscribe = storageService.subscribeToCloudReports(
      selectedCity.id,
      (pageUpdate) => {
        setResolvedCloudReports(pageUpdate.reports);
        setIsResolvedInitialLoaded(true);
        setHasCloudResolvedError(Boolean(pageUpdate.hasError));
        setLastResolvedCursor((prev) =>
          extraResolvedReportsRef.current ? prev : pageUpdate.lastDoc
        );
        setHasMoreResolvedReports((prev) =>
          extraResolvedReportsRef.current ? prev : pageUpdate.hasMore
        );
      },
      CLOUD_FEED_PAGE_SIZE,
      'resolved'
    );
    return () => unsubscribe();
  }, [selectedCity.id, hasActivatedResolvedForCity, firestoreRetryTick]);

  // Lazy cache-first loader + delta-only listener for Causa Animal (Pets)
  useEffect(() => {
    if (!hasActivatedPetsForCity) return;

    const targetCityId = selectedCity.id;
    let cancelled = false;
    let deltaUnsub: Unsubscribe = () => undefined;

    const handleIncomingDeltaPets = (incoming: PetPost[]) => {
      if (cancelled || selectedCityRef.current.id !== targetCityId) return;
      const now = Date.now();
      const existingIds = new Set<string>([
        ...petPostsRef.current.map((p) => p.id),
        ...extraPetPostsListRef.current.map((p) => p.id),
      ]);

      const selfCreated: PetPost[] = [];
      const othersNew: PetPost[] = [];

      for (const post of incoming) {
        if (post.cityId !== targetCityId || existingIds.has(post.id)) continue;
        const selfExpiry = recentlySelfCreatedPetIdsRef.current.get(post.id);
        if (selfExpiry && selfExpiry > now) {
          selfCreated.push(post);
        } else {
          othersNew.push(post);
        }
      }

      if (selfCreated.length > 0) {
        setPetPosts((prev) => {
          const map = new Map<string, PetPost>();
          for (const item of [...selfCreated, ...prev]) {
            if (!map.has(item.id)) map.set(item.id, item);
          }
          const next = Array.from(map.values());
          firestoreCache.writeCityPetPosts(targetCityId, next);
          return next;
        });
      }

      if (othersNew.length > 0) {
        setPendingNewPetPosts((prev) => {
          const map = new Map<string, PetPost>();
          for (const item of [...othersNew, ...prev]) {
            if (!existingIds.has(item.id) && !map.has(item.id)) {
              map.set(item.id, item);
            }
          }
          return Array.from(map.values()).sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          );
        });
      }
    };

    const cachedEntry = petService.getCachedCityPetPosts(targetCityId);
    if (cachedEntry && cachedEntry.posts.length > 0) {
      setPetPosts(cachedEntry.posts);
      setIsPetsInitialLoaded(true);
      setHasMorePetPosts((prev) =>
        extraPetPostsRef.current ? prev : cachedEntry.posts.length >= CLOUD_FEED_PAGE_SIZE
      );

      const latestCachedIso = getNewestCreatedAtIso(cachedEntry.posts);
      const latestCachedMs = Date.parse(latestCachedIso);
      const cachedIds = new Set(cachedEntry.posts.map((p) => p.id));

      if (cachedEntry.isFresh && firestoreRetryTick === 0) {
        deltaUnsub = petService.subscribeToNewPetPostsSince(
          targetCityId,
          latestCachedIso,
          handleIncomingDeltaPets
        );
      } else {
        void petService
          .fetchInitialCityPetPostsPage(targetCityId, {
            postType: 'all',
            status: 'all',
            pageSize: CLOUD_FEED_PAGE_SIZE,
          })
          .then((pageUpdate) => {
            if (cancelled || selectedCityRef.current.id !== targetCityId) return;
            if (pageUpdate.posts.length > 0) {
              const now = Date.now();
              const brandNewOthers: PetPost[] = [];
              const refreshedExisting: PetPost[] = [];

              for (const item of pageUpdate.posts) {
                const itemMs = Date.parse(item.createdAt);
                const selfExpiry = recentlySelfCreatedPetIdsRef.current.get(item.id);
                const isSelf = Boolean(selfExpiry && selfExpiry > now);
                if (
                  !cachedIds.has(item.id) &&
                  Number.isFinite(itemMs) &&
                  Number.isFinite(latestCachedMs) &&
                  itemMs > latestCachedMs &&
                  !isSelf
                ) {
                  brandNewOthers.push(item);
                } else {
                  refreshedExisting.push(item);
                }
              }

              if (refreshedExisting.length > 0) {
                setPetPosts(refreshedExisting);
                firestoreCache.writeCityPetPosts(targetCityId, refreshedExisting);
              }
              setLastPetCursor((prev) =>
                extraPetPostsRef.current ? prev : pageUpdate.lastDoc
              );
              setHasMorePetPosts((prev) =>
                extraPetPostsRef.current ? prev : pageUpdate.hasMore
              );

              if (brandNewOthers.length > 0) {
                setPendingNewPetPosts((prev) => {
                  const map = new Map<string, PetPost>();
                  for (const item of [...brandNewOthers, ...prev]) {
                    if (!map.has(item.id)) map.set(item.id, item);
                  }
                  return Array.from(map.values()).sort(
                    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
                  );
                });
              }

              const nextDeltaSince = getNewestCreatedAtIso([
                ...brandNewOthers,
                ...refreshedExisting,
              ]);
              deltaUnsub = petService.subscribeToNewPetPostsSince(
                targetCityId,
                nextDeltaSince,
                handleIncomingDeltaPets
              );
            } else {
              deltaUnsub = petService.subscribeToNewPetPostsSince(
                targetCityId,
                latestCachedIso,
                handleIncomingDeltaPets
              );
            }
          })
          .catch(() => {
            deltaUnsub = petService.subscribeToNewPetPostsSince(
              targetCityId,
              latestCachedIso,
              handleIncomingDeltaPets
            );
          });
      }
    } else {
      void petService
        .fetchInitialCityPetPostsPage(targetCityId, {
          postType: 'all',
          status: 'all',
          pageSize: CLOUD_FEED_PAGE_SIZE,
        })
        .then((pageUpdate) => {
          if (cancelled || selectedCityRef.current.id !== targetCityId) return;
          setPetPosts(pageUpdate.posts);
          setIsPetsInitialLoaded(true);
          setLastPetCursor((prev) =>
            extraPetPostsRef.current ? prev : pageUpdate.lastDoc
          );
          setHasMorePetPosts((prev) =>
            extraPetPostsRef.current ? prev : pageUpdate.hasMore
          );

          const sinceIso =
            pageUpdate.posts.length > 0
              ? getNewestCreatedAtIso(pageUpdate.posts)
              : new Date().toISOString();
          deltaUnsub = petService.subscribeToNewPetPostsSince(
            targetCityId,
            sinceIso,
            handleIncomingDeltaPets
          );
        })
        .catch(() => {
          if (!cancelled) {
            setIsPetsInitialLoaded(true);
          }
        });
    }

    return () => {
      cancelled = true;
      deltaUnsub();
    };
  }, [selectedCity.id, hasActivatedPetsForCity, firestoreRetryTick]);

  const handleRevealNewReports = () => {
    if (pendingNewReports.length === 0) return;
    const cityId = selectedCity.id;
    const incomingForCity = pendingNewReports.filter((r) => r.cityId === cityId);
    if (incomingForCity.length === 0) {
      setPendingNewReports([]);
      return;
    }

    setCloudReports((prev) => {
      const map = new Map<string, CivicReport>();
      for (const item of [...incomingForCity, ...prev]) {
        if (!map.has(item.id)) map.set(item.id, item);
      }
      const merged = Array.from(map.values());
      firestoreCache.writeCityReports(cityId, 'open', merged);
      return merged;
    });
    setPinnedNewReportIds((prev) => {
      const next = new Set([...incomingForCity.map((r) => r.id), ...prev]);
      return Array.from(next);
    });
    setPendingNewReports([]);
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  const handleRevealNewPetPosts = () => {
    if (pendingNewPetPosts.length === 0) return;
    const cityId = selectedCity.id;
    const incomingForCity = pendingNewPetPosts.filter((p) => p.cityId === cityId);
    if (incomingForCity.length === 0) {
      setPendingNewPetPosts([]);
      return;
    }

    setPetPosts((prev) => {
      const map = new Map<string, PetPost>();
      for (const item of [...incomingForCity, ...prev]) {
        if (!map.has(item.id)) map.set(item.id, item);
      }
      const merged = Array.from(map.values());
      firestoreCache.writeCityPetPosts(cityId, merged);
      return merged;
    });
    setPendingNewPetPosts([]);
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
  };

  const handleLoadMoreReports = async () => {
    if (isLoadingMoreReports || !hasMoreCloudReports) return;
    const targetCityId = selectedCity.id;

    let cursor: QueryDocumentSnapshot<DocumentData> | Date | null = lastReportCursor;
    if (!cursor) {
      const openVisible = [...cloudReports, ...extraCloudReports].filter(
        (r) => r.cityId === targetCityId && r.status !== 'Resolvido'
      );
      if (openVisible.length === 0) return;
      let oldestMs = Infinity;
      for (const r of openVisible) {
        const ms = Date.parse(r.createdAt);
        if (Number.isFinite(ms) && ms < oldestMs) oldestMs = ms;
      }
      if (!Number.isFinite(oldestMs)) return;
      cursor = new Date(oldestMs);
    }

    setIsLoadingMoreReports(true);
    setLoadMoreError(null);

    try {
      const nextPage = await storageService.fetchMoreCloudReports(
        targetCityId,
        cursor,
        CLOUD_FEED_PAGE_SIZE,
        'open'
      );
      if (targetCityId !== selectedCity.id) return;

      setExtraCloudReports((prev) => {
        const seen = new Set([
          ...cloudReportsRef.current.map((r) => r.id),
          ...prev.map((r) => r.id),
        ]);
        const appended = nextPage.reports.filter((r) => !seen.has(r.id));
        return [...prev, ...appended];
      });
      setLastReportCursor(nextPage.lastDoc);
      setHasMoreCloudReports(nextPage.hasMore);
    } catch (err) {
      setLoadMoreError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar mais ocorrências agora.')
      );
    } finally {
      setIsLoadingMoreReports(false);
    }
  };

  const handleLoadMoreResolvedReports = async () => {
    if (!lastResolvedCursor || isLoadingMoreResolved || !hasMoreResolvedReports) return;
    const targetCityId = selectedCity.id;
    setIsLoadingMoreResolved(true);
    setResolvedLoadMoreError(null);

    try {
      const nextPage = await storageService.fetchMoreCloudReports(
        targetCityId,
        lastResolvedCursor,
        CLOUD_FEED_PAGE_SIZE,
        'resolved'
      );
      if (targetCityId !== selectedCity.id) return;

      setExtraResolvedCloudReports((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const appended = nextPage.reports.filter((r) => !seen.has(r.id));
        return [...prev, ...appended];
      });
      setLastResolvedCursor(nextPage.lastDoc);
      setHasMoreResolvedReports(nextPage.hasMore);
    } catch (err) {
      setResolvedLoadMoreError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar mais chamados resolvidos.')
      );
    } finally {
      setIsLoadingMoreResolved(false);
    }
  };

  const handleLoadMorePetPosts = async () => {
    if (isLoadingMorePets || !hasMorePetPosts) return;
    const targetCityId = selectedCity.id;

    let cursor: QueryDocumentSnapshot<DocumentData> | Date | null = lastPetCursor;
    if (!cursor) {
      const cityPets = [...petPosts, ...extraPetPosts].filter(
        (p) => p.cityId === targetCityId
      );
      if (cityPets.length === 0) return;
      let oldestMs = Infinity;
      for (const p of cityPets) {
        const ms = Date.parse(p.createdAt);
        if (Number.isFinite(ms) && ms < oldestMs) oldestMs = ms;
      }
      if (!Number.isFinite(oldestMs)) return;
      cursor = new Date(oldestMs);
    }

    setIsLoadingMorePets(true);
    setPetsLoadMoreError(null);

    try {
      const nextPage = await petService.fetchMoreCityPetPosts(
        targetCityId,
        { postType: 'all', status: 'all', pageSize: CLOUD_FEED_PAGE_SIZE },
        cursor
      );
      if (targetCityId !== selectedCity.id) return;

      setExtraPetPosts((prev) => {
        const seen = new Set([
          ...petPostsRef.current.map((p) => p.id),
          ...prev.map((p) => p.id),
        ]);
        const appended = nextPage.posts.filter((p) => !seen.has(p.id));
        return [...prev, ...appended];
      });
      setLastPetCursor(nextPage.lastDoc);
      setHasMorePetPosts(nextPage.hasMore);
    } catch (err) {
      setPetsLoadMoreError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar mais publicações pet agora.')
      );
    } finally {
      setIsLoadingMorePets(false);
    }
  };

  const allCityPetPosts = useMemo(() => {
    const merged = new Map<string, PetPost>();
    for (const p of [...petPosts, ...extraPetPosts]) {
      if (p.cityId === selectedCity.id && !merged.has(p.id)) {
        merged.set(p.id, p);
      }
    }
    return Array.from(merged.values());
  }, [petPosts, extraPetPosts, selectedCity.id]);

  const selectedPetPost = useMemo(
    () =>
      allCityPetPosts.find((p) => p.id === selectedPetPostId) ??
      discoveryPetPosts.find((p) => p.id === selectedPetPostId) ??
      (deepLinkPetPost && deepLinkPetPost.id === selectedPetPostId ? deepLinkPetPost : null),
    [allCityPetPosts, discoveryPetPosts, selectedPetPostId, deepLinkPetPost]
  );

  const loadCloudSponsors = async (
    cityId = selectedCity.id,
    cityState = selectedCity.state
  ) => {
    try {
      const list = await sponsorService.getEligibleSponsorsForCity({
        cityId,
        cityState,
      });
      setCloudSponsors(list);
    } catch (err) {
      console.error('Erro ao carregar anunciantes:', err);
    }
  };

  const loadAdminSponsors = async (
    cityId = selectedCity.id,
    access = adminAccess
  ) => {
    if (!access) {
      setAdminCloudSponsors([]);
      return;
    }
    try {
      const list = await sponsorService.getAdminSponsorsForScope(cityId, access);
      setAdminCloudSponsors(list);
    } catch (err) {
      console.error('Erro ao carregar campanhas administrativas:', err);
    }
  };

  useEffect(() => {
    void loadCloudSponsors(selectedCity.id, selectedCity.state);
  }, [selectedCity.id, selectedCity.state, firestoreRetryTick]);

  useEffect(() => {
    if (!isAdminModalOpen || !adminAccess) return;
    void loadAdminSponsors(selectedCity.id, adminAccess);
  }, [isAdminModalOpen, adminAccess, selectedCity.id, firestoreRetryTick]);

  // Automatically evict expired ads on the exact second without requiring page reload
  useEffect(() => {
    const nextTransitionMs = getNextSponsorTransitionMs(cloudSponsors, sponsorClockNowMs);
    if (nextTransitionMs === null) return;
    const delayMs = Math.min(Math.max(250, nextTransitionMs - Date.now() + 250), 2147483000);
    const timer = window.setTimeout(() => {
      setSponsorClockNowMs(Date.now());
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [cloudSponsors, sponsorClockNowMs]);

  // Cached one-time fetch for /city_stats/{cityId} (10-min TTL, avoids continuous onSnapshot)
  useEffect(() => {
    let cancelled = false;
    setCloudCityStatsDoc(undefined);
    void storageService.fetchCityStatsOnce(selectedCity.id).then((statsDoc) => {
      if (!cancelled) {
        setCloudCityStatsDoc(statsDoc);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCity.id, firestoreRetryTick]);

  // Cached one-time fetch for /pet_city_stats/{cityId} (10-min TTL, avoids continuous onSnapshot)
  useEffect(() => {
    let cancelled = false;
    setPetCityStatsDoc(undefined);
    void petService.fetchPetCityStatsOnce(selectedCity.id).then((statsDoc) => {
      if (!cancelled) {
        setPetCityStatsDoc(statsDoc);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedCity.id, firestoreRetryTick]);

  const hasRealCloudReportsInCity = useMemo(
    () =>
      cloudReports.some((r) => r.cityId === selectedCity.id) ||
      extraCloudReports.some((r) => r.cityId === selectedCity.id) ||
      resolvedCloudReports.some((r) => r.cityId === selectedCity.id) ||
      extraResolvedCloudReports.some((r) => r.cityId === selectedCity.id) ||
      Boolean(cloudCityStatsDoc && cloudCityStatsDoc.total > 0),
    [
      cloudReports,
      extraCloudReports,
      resolvedCloudReports,
      extraResolvedCloudReports,
      cloudCityStatsDoc,
      selectedCity.id,
    ]
  );

  const allReports = useMemo(() => {
    const mergedMap = new Map<string, CivicReport>();
    // Prefer live real-time snapshots (open + resolved) over older cursor-cached pages
    for (const r of [
      ...cloudReports,
      ...resolvedCloudReports,
      ...extraCloudReports,
      ...extraResolvedCloudReports,
    ]) {
      if (!mergedMap.has(r.id)) {
        mergedMap.set(r.id, r);
      }
    }
    const mergedCloud = Array.from(mergedMap.values());
    const allowSeedFallback =
      IS_SEED_DATA_ENABLED &&
      import.meta.env.DEV &&
      !hasCloudOpenError &&
      !isFirestoreQuotaBlocked;
    const baseReports =
      !allowSeedFallback || !isCloudInitialLoaded || hasRealCloudReportsInCity
        ? mergedCloud
        : [...mergedCloud, ...seedReports];

    if (Object.keys(optimisticConfirmById).length === 0) {
      return baseReports;
    }

    return baseReports.map((r) => {
      const opt = optimisticConfirmById[r.id];
      return opt ? { ...r, confirmations: opt.confirmations } : r;
    });
  }, [
    cloudReports,
    resolvedCloudReports,
    extraCloudReports,
    extraResolvedCloudReports,
    seedReports,
    isCloudInitialLoaded,
    hasRealCloudReportsInCity,
    hasCloudOpenError,
    isFirestoreQuotaBlocked,
    optimisticConfirmById,
  ]);
  allReportsRef.current = allReports;

  const effectiveDiscoveryReports = useMemo(() => {
    if (Object.keys(optimisticConfirmById).length === 0) return discoveryReports;
    return discoveryReports.map((r) => {
      const opt = optimisticConfirmById[r.id];
      return opt ? { ...r, confirmations: opt.confirmations } : r;
    });
  }, [discoveryReports, optimisticConfirmById]);

  const confirmedIds = useMemo(() => {
    const base = new Set([...cloudConfirmedIds, ...seedConfirmedIds]);
    for (const [reportId, opt] of Object.entries(optimisticConfirmById)) {
      if (opt.confirmed) {
        base.add(reportId);
      } else {
        base.delete(reportId);
      }
    }
    return Array.from(base);
  }, [cloudConfirmedIds, seedConfirmedIds, optimisticConfirmById]);

  const confirmedResolutionIds = useMemo(
    () => [...cloudConfirmedResolutionIds, ...seedConfirmedResolutionIds],
    [cloudConfirmedResolutionIds, seedConfirmedResolutionIds]
  );

  const cityReports = useMemo(
    () => allReports.filter((r) => r.cityId === selectedCity.id),
    [allReports, selectedCity.id]
  );

  const userReports = useMemo(() => {
    if (!currentUser) return [];
    return allReports.filter((r) => r.authorId === currentUser.uid);
  }, [allReports, currentUser]);

  const userPetPosts = useMemo(() => {
    if (!currentUser) return [];
    const seen = new Map<string, PetPost>();
    for (const p of [...petPosts, ...extraPetPosts]) {
      if (p.authorId === currentUser.uid) {
        seen.set(p.id, p);
      }
    }
    return Array.from(seen.values());
  }, [petPosts, extraPetPosts, currentUser]);

  const totalSupportsGivenCount = confirmedIds.length + supportedPetIds.length;

  useEffect(() => {
    const onBadgeTestChange = () => setBadgeTestTick((v) => v + 1);
    window.addEventListener(CITIZEN_BADGE_TEST_EVENT, onBadgeTestChange);
    return () => window.removeEventListener(CITIZEN_BADGE_TEST_EVENT, onBadgeTestChange);
  }, []);

  const currentUserCitizenTier = useMemo<CitizenTierNumber>(() => {
    if (!currentUser) return 0;
    return computeCitizenBadgeProgress({
      uid: currentUser.uid,
      serverBadge: currentUser.citizenBadge,
      userReports,
      userPetPosts,
      supportsGivenCount: totalSupportsGivenCount,
      createdAt: currentUser.createdAt,
    }).currentTier;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, userReports, userPetPosts, totalSupportsGivenCount, badgeTestTick]);

  useEffect(() => {
    if (!currentUser?.uid) {
      badgeHydratedUidRef.current = null;
      setPendingMedalTier(null);
      setCelebratingMedalTier(null);
      return;
    }

    if (!isCloudInitialLoaded) return;

    const uid = currentUser.uid;
    const storedSeen = getSeenCitizenTier(uid);
    const hasTestBaseline = Boolean(getCitizenBadgeTestBaseline(uid));

    if (badgeHydratedUidRef.current !== uid) {
      badgeHydratedUidRef.current = uid;
      if (storedSeen === null) {
        setSeenCitizenTier(uid, hasTestBaseline ? 0 : currentUserCitizenTier);
        return;
      }
    }

    const effectiveSeen = storedSeen ?? 0;
    if (currentUserCitizenTier > effectiveSeen && currentUserCitizenTier >= 1) {
      setSeenCitizenTier(uid, currentUserCitizenTier);
      setPendingMedalTier(currentUserCitizenTier);
    }
  }, [currentUser?.uid, currentUserCitizenTier, isCloudInitialLoaded, badgeTestTick]);

  const isAnyModalOpen = Boolean(
    isCityModalOpen ||
      isCreateModalOpen ||
      isCreatePetModalOpen ||
      isProfileModalOpen ||
      isAdminModalOpen ||
      isAuthModalOpen ||
      isNotificationsModalOpen ||
      isFeedbackModalOpen ||
      isReferralModalOpen ||
      legalModalTab !== null ||
      selectedReportId !== null ||
      selectedPetPostId !== null
  );

  useEffect(() => {
    if (!pendingMedalTier || isAnyModalOpen) return;
    if (activeTab !== 'feed' && activeTab !== 'pets' && activeTab !== 'resolved') return;
    setCelebratingMedalTier(pendingMedalTier);
    setPendingMedalTier(null);
  }, [pendingMedalTier, isAnyModalOpen, activeTab]);

  const reportCountsByCity = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of allReports) {
      counts[r.cityId] = (counts[r.cityId] ?? 0) + 1;
    }
    if (cloudCityStatsDoc) {
      counts[selectedCity.id] = Math.max(
        counts[selectedCity.id] ?? 0,
        cloudCityStatsDoc.total
      );
    }
    return counts;
  }, [allReports, cloudCityStatsDoc, selectedCity.id]);

  const isAdmin = Boolean(isAuthReady && adminAccess);
  const isSuperAdmin = Boolean(isAuthReady && adminAccess?.role === 'super_admin');
  const canModerateCurrentCity = adminService.canOperatorAccessCity(
    adminAccess,
    selectedCity.id
  );

  // Backfill /city_stats/{cityId} automatically once when an authorized operator visits an existing populated city
  useEffect(() => {
    if (
      !isAuthReady ||
      !canModerateCurrentCity ||
      !isCloudInitialLoaded ||
      !hasRealCloudReportsInCity ||
      cloudCityStatsDoc !== null
    ) {
      return;
    }
    if (autoRebuiltCitiesRef.current.has(selectedCity.id)) return;
    autoRebuiltCitiesRef.current.add(selectedCity.id);
    void adminService.rebuildCityStats(selectedCity.id, adminAccess?.role).catch(() => {
      // Non-blocking background backfill
    });
  }, [
    isAuthReady,
    canModerateCurrentCity,
    adminAccess?.role,
    isCloudInitialLoaded,
    hasRealCloudReportsInCity,
    cloudCityStatsDoc,
    selectedCity.id,
  ]);

  const isUsingAggregatedStats = Boolean(cloudCityStatsDoc);

  const cityStats = useMemo(() => {
    if (cloudCityStatsDoc) {
      return cityStatsDocToCityStats(cloudCityStatsDoc);
    }
    return storageService.computeCityStatsFromReports(cityReports);
  }, [cloudCityStatsDoc, cityReports]);

  const isUsingAggregatedPetStats = Boolean(petCityStatsDoc);

  const petCityStats = useMemo(() => {
    if (petCityStatsDoc) {
      return petService.petCityStatsDocToPetCityStats(petCityStatsDoc);
    }
    return petService.computePetCityStatsFromPosts(allCityPetPosts);
  }, [petCityStatsDoc, allCityPetPosts]);

  const effectiveUserNeighborhood = useMemo(() => {
    if (feedNeighborhood !== 'Todos') {
      return feedNeighborhood;
    }
    if (
      detectedNeighborhood &&
      detectedNeighborhood.cityId === selectedCity.id &&
      detectedNeighborhood.neighborhood
    ) {
      return detectedNeighborhood.neighborhood;
    }
    if (
      currentUser?.neighborhood &&
      (!currentUser.homeCityId || currentUser.homeCityId === selectedCity.id)
    ) {
      return currentUser.neighborhood;
    }
    return undefined;
  }, [
    feedNeighborhood,
    detectedNeighborhood,
    selectedCity.id,
    currentUser?.neighborhood,
    currentUser?.homeCityId,
  ]);

  const effectiveUserStreet = useMemo(() => {
    if (
      detectedNeighborhood &&
      detectedNeighborhood.cityId === selectedCity.id &&
      detectedNeighborhood.street
    ) {
      return detectedNeighborhood.street;
    }
    return undefined;
  }, [detectedNeighborhood, selectedCity.id]);

  const citySponsors = useMemo(() => {
    const activeCloud = cloudSponsors.filter(
      (s) => computeEffectiveSponsorStatus(s, sponsorClockNowMs) === 'active'
    );
    const allowSeedSponsors =
      IS_SEED_DATA_ENABLED &&
      import.meta.env.DEV &&
      isCloudInitialLoaded &&
      !hasRealCloudReportsInCity &&
      !hasCloudOpenError &&
      !isFirestoreQuotaBlocked;
    const baseSponsors =
      activeCloud.length > 0
        ? activeCloud
        : storageService.getSponsorsForCity(selectedCity.id, allowSeedSponsors);

    return sponsorService.rankSponsorsWithBoost(baseSponsors, {
      cityId: selectedCity.id,
      cityState: selectedCity.state,
      userNeighborhood: effectiveUserNeighborhood,
      dominantNeighborhood: cityStats.topNeighborhood?.name,
      activeCategory: selectedCategory,
    });
  }, [
    cloudSponsors,
    sponsorClockNowMs,
    selectedCity.id,
    selectedCity.state,
    isCloudInitialLoaded,
    hasRealCloudReportsInCity,
    hasCloudOpenError,
    isFirestoreQuotaBlocked,
    effectiveUserNeighborhood,
    cityStats.topNeighborhood?.name,
    selectedCategory,
  ]);

  const selectedReport = useMemo(() => {
    const base =
      allReports.find((r) => r.id === selectedReportId) ??
      effectiveDiscoveryReports.find((r) => r.id === selectedReportId) ??
      (deepLinkReport && deepLinkReport.id === selectedReportId ? deepLinkReport : null);
    if (!base) return null;
    const opt = optimisticConfirmById[base.id];
    return opt ? { ...base, confirmations: opt.confirmations } : base;
  }, [
    allReports,
    effectiveDiscoveryReports,
    selectedReportId,
    deepLinkReport,
    optimisticConfirmById,
  ]);

  const discoveryReportScope: 'open' | 'resolved' =
    feedSortTab === 'resolved' ? 'resolved' : 'open';

  const cityScopedReportsCount = useMemo(
    () =>
      cityReports.filter((r) =>
        discoveryReportScope === 'resolved'
          ? r.status === 'Resolvido'
          : r.status !== 'Resolvido'
      ).length,
    [cityReports, discoveryReportScope]
  );

  const isCurrentReportScopeLoaded =
    discoveryReportScope === 'resolved' ? isResolvedInitialLoaded : isCloudInitialLoaded;
  const hasCurrentReportScopeError =
    discoveryReportScope === 'resolved' ? hasCloudResolvedError : hasCloudOpenError;

  useEffect(() => {
    const isFeedOrResolvedTab = activeTab === 'feed' || activeTab === 'resolved';
    if (
      !isFeedOrResolvedTab ||
      !isCurrentReportScopeLoaded ||
      hasCurrentReportScopeError ||
      isFirestoreQuotaBlocked ||
      cityScopedReportsCount >= 3
    ) {
      setIsLoadingDiscoveryReports(false);
      if (cityScopedReportsCount >= 3) {
        setDiscoveryReports([]);
        setDiscoveryReportsSameState(false);
      }
      return;
    }

    let cancelled = false;
    setIsLoadingDiscoveryReports(true);
    void storageService
      .fetchDiscoveryReports({
        excludeCityId: selectedCity.id,
        stateUF: selectedCity.state,
        statusScope: discoveryReportScope,
        maxItems: 6,
      })
      .then((res) => {
        if (cancelled) return;
        setDiscoveryReports(res.reports);
        setDiscoveryReportsSameState(res.hasSameStateMatches);
      })
      .catch(() => {
        if (cancelled) return;
        setDiscoveryReports([]);
        setDiscoveryReportsSameState(false);
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingDiscoveryReports(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    isCurrentReportScopeLoaded,
    hasCurrentReportScopeError,
    isFirestoreQuotaBlocked,
    cityScopedReportsCount,
    selectedCity.id,
    selectedCity.state,
    discoveryReportScope,
  ]);

  const activeCityPetPostsCount = useMemo(
    () => allCityPetPosts.filter((p) => !isClosedPetStatus(p.status)).length,
    [allCityPetPosts]
  );

  useEffect(() => {
    if (
      activeTab !== 'pets' ||
      !hasActivatedPetsForCity ||
      !isPetsInitialLoaded ||
      isFirestoreQuotaBlocked ||
      activeCityPetPostsCount >= 3
    ) {
      setIsLoadingDiscoveryPets(false);
      if (activeCityPetPostsCount >= 3) {
        setDiscoveryPetPosts([]);
        setDiscoveryPetsSameState(false);
      }
      return;
    }

    let cancelled = false;
    setIsLoadingDiscoveryPets(true);
    void petService
      .fetchDiscoveryPetPosts({
        excludeCityId: selectedCity.id,
        stateUF: selectedCity.state,
        statusScope: 'active',
        maxItems: 6,
      })
      .then((res) => {
        if (cancelled) return;
        setDiscoveryPetPosts(res.posts);
        setDiscoveryPetsSameState(res.hasSameStateMatches);
      })
      .catch(() => {
        if (cancelled) return;
        setDiscoveryPetPosts([]);
        setDiscoveryPetsSameState(false);
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingDiscoveryPets(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    hasActivatedPetsForCity,
    isPetsInitialLoaded,
    isFirestoreQuotaBlocked,
    activeCityPetPostsCount,
    selectedCity.id,
    selectedCity.state,
  ]);

  const refreshDeepLinkReportIfNeeded = async (reportId: string) => {
    const isInDeepLink = Boolean(deepLinkReport && deepLinkReport.id === reportId);
    const isInDiscovery = discoveryReports.some((r) => r.id === reportId);
    if (!isInDeepLink && !isInDiscovery) return;
    if (allReports.some((r) => r.id === reportId)) return;
    const updated = await storageService.getCloudReportById(reportId);
    if (updated) {
      if (isInDeepLink) {
        setDeepLinkReport(updated);
      }
      if (isInDiscovery) {
        setDiscoveryReports((prev) =>
          prev.map((r) => (r.id === reportId ? updated : r))
        );
      }
    }
  };

  const requireAuth = (reason: string, onAuthenticated: (user: UserProfile) => void) => {
    if (currentUser) {
      onAuthenticated(currentUser);
      return;
    }
    pendingAuthCallbackRef.current = onAuthenticated;
    setAuthPromptReason(reason);
    setIsAuthModalOpen(true);
  };

  const handleAuthSuccess = async (profile: UserProfile) => {
    cacheUserProfileSnapshot(profile);
    setCurrentUser(profile);
    setIsAuthReady(true);
    setPendingVerificationEmail(null);
    setIsAuthModalOpen(false);
    setAuthPromptReason(null);
    void evaluateReferralEligibility(profile);

    try {
      const [confirmed, petSupports, access] = await Promise.all([
        storageService.loadUserCloudConfirmedIds(profile.uid),
        petService.loadUserSupportedPetIds(profile.uid).catch(() => []),
        adminService.resolveAdminAccess(profile),
      ]);
      setCloudConfirmedIds(confirmed);
      setSupportedPetIds(petSupports);
      setAdminAccess(access);
    } catch {
      // Safe fallback
    }

    const pending = pendingAuthCallbackRef.current;
    pendingAuthCallbackRef.current = null;
    if (pending) {
      pending(profile);
    }
  };

  useEffect(() => {
    if (
      !currentUser ||
      !shouldShowReferralPrompt ||
      isReferralModalOpen ||
      isAuthModalOpen ||
      isCreateModalOpen ||
      isCreatePetModalOpen ||
      isProfileModalOpen ||
      isAdminModalOpen ||
      isCityModalOpen ||
      Boolean(selectedReportId) ||
      Boolean(selectedPetPostId)
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      setIsReferralModalOpen(true);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    currentUser,
    shouldShowReferralPrompt,
    isReferralModalOpen,
    isAuthModalOpen,
    isCreateModalOpen,
    isCreatePetModalOpen,
    isProfileModalOpen,
    isAdminModalOpen,
    isCityModalOpen,
    selectedReportId,
    selectedPetPostId,
  ]);

  const applyDetectedCity = (city: CityInfo) => {
    const previousId = selectedCityRef.current.id;
    storageService.setSelectedCity(city);
    setSelectedCity(city);
    setSavedCities(storageService.getCities());
    if (previousId !== city.id) {
      setSelectedCategory('Todos');
      setFeedNeighborhood('Todos');
    }
  };

  useEffect(() => {
    const { cityId, reportId, petPostId, refCode } = initialDeepLinkRef.current ?? {
      cityId: '',
      reportId: '',
      petPostId: '',
      refCode: '',
    };
    if (!cityId && !reportId && !petPostId && !refCode) return;

    try {
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${window.location.hash}`
      );
    } catch {
      // Ignore history restriction
    }

    if (!cityId && !reportId && !petPostId) return;

    let cancelled = false;

    const resolveDeepLink = async () => {
      if (cityId) {
        const matchedCity =
          storageService.getCities().find((c) => c.id === cityId) ??
          (await findIbgeCityById(cityId));
        if (matchedCity && !cancelled) {
          applyDetectedCity(matchedCity);
          setShowLocationPromptBanner(false);
        }
      }

      if (reportId) {
        const cloudFound = await storageService.getCloudReportById(reportId);
        const found =
          cloudFound ??
          (IS_SEED_DATA_ENABLED && import.meta.env.DEV && !isFirestoreBlocked()
            ? seedReports.find((r) => r.id === reportId) ?? null
            : null);

        if (cancelled || !found) return;

        const existingCity = storageService.getCities().find((c) => c.id === found.cityId);
        const targetCity: CityInfo = existingCity ?? {
          id: found.cityId,
          name: found.cityName,
          state: found.cityState,
          lat: found.lat || selectedCityRef.current.lat,
          lng: found.lng || selectedCityRef.current.lng,
        };

        applyDetectedCity(targetCity);
        setShowLocationPromptBanner(false);
        setDeepLinkReport(found);
        setSelectedReportId(found.id);
        return;
      }

      if (petPostId) {
        const foundPet = await petService.getPetPostById(petPostId).catch(() => null);
        if (cancelled) return;

        setActiveTab('pets');
        setHasActivatedPetsForCity(true);

        if (!foundPet) return;

        const existingCity = storageService.getCities().find((c) => c.id === foundPet.cityId);
        const targetCity: CityInfo = existingCity ?? {
          id: foundPet.cityId,
          name: foundPet.cityName,
          state: foundPet.cityState,
          lat: foundPet.lat || selectedCityRef.current.lat,
          lng: foundPet.lng || selectedCityRef.current.lng,
        };

        applyDetectedCity(targetCity);
        setShowLocationPromptBanner(false);
        setDeepLinkPetPost(foundPet);
        setSelectedPetPostId(foundPet.id);
      }
    };

    void resolveDeepLink();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount for URL deep links
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return;
    }

    let cancelled = false;
    let permissionStatusRef: PermissionStatus | null = null;
    let stopRefinement: (() => void) | null = null;

    const syncGrantedLocation = async () => {
      if (cancelled) return;
      const shouldAutoSelectCity =
        !manualCityOverrideRef.current && !hasInitialDeepLinkRef.current;

      if (!shouldAutoSelectCity) {
        try {
          const coords = await getBrowserCoordinates();
          if (!cancelled) {
            updateUserCoords(coords);
            if (isCoarseCoordinates(coords.accuracyMeters)) {
              stopRefinement?.();
              stopRefinement = startHighAccuracyPositionRefinement(
                (refined) => {
                  if (!cancelled) updateUserCoords(refined);
                },
                { currentAccuracyMeters: coords.accuracyMeters }
              );
            }
          }
        } catch {
          // Silent background fallback
        }
        return;
      }

      setIsDetectingInitialCity(true);
      try {
        const detected = await detectCurrentLocation();
        if (!cancelled) {
          const coordKey = `${detected.lat.toFixed(4)},${detected.lng.toFixed(4)}`;
          lastReverseGeoKeyRef.current = coordKey;
          updateUserCoords({
            lat: detected.lat,
            lng: detected.lng,
            accuracyMeters: detected.accuracyMeters,
          });
          if (detected.neighborhood) {
            updateDetectedNeighborhood({
              cityId: detected.city.id,
              neighborhood: detected.neighborhood,
              ...(detected.street ? { street: detected.street } : {}),
              coordKey,
            });
          }
          if (!manualCityOverrideRef.current) {
            applyDetectedCity(detected.city);
            setShowLocationPromptBanner(false);
          }
          if (isCoarseCoordinates(detected.accuracyMeters)) {
            stopRefinement?.();
            stopRefinement = startHighAccuracyPositionRefinement(
              (refined) => {
                if (!cancelled) {
                  updateUserCoords(refined);
                }
              },
              { currentAccuracyMeters: detected.accuracyMeters }
            );
          }
        }
      } catch {
        // Keep stored fallback silently if background GPS fails
      } finally {
        if (!cancelled) {
          setIsDetectingInitialCity(false);
        }
      }
    };

    const handlePermissionState = (permState: PermissionState | 'unknown') => {
      if (cancelled) return;
      if (permState === 'granted') {
        setShowLocationPromptBanner(false);
        void syncGrantedLocation();
        return;
      }

      if (
        permState === 'prompt' &&
        !manualCityOverrideRef.current &&
        !hasInitialDeepLinkRef.current &&
        !readSessionFlag(SESSION_LOCATION_BANNER_DISMISSED_KEY)
      ) {
        setShowLocationPromptBanner(true);
      }
    };

    const handlePermissionChange = () => {
      if (permissionStatusRef) {
        handlePermissionState(permissionStatusRef.state);
      }
    };

    const evaluateLocationOnboarding = async () => {
      let permState: PermissionState | 'unknown' = 'prompt';

      if (typeof navigator.permissions?.query === 'function') {
        try {
          const status = await navigator.permissions.query({
            name: 'geolocation' as PermissionName,
          });
          permissionStatusRef = status;
          permState = status.state;
          if (typeof status.addEventListener === 'function') {
            status.addEventListener('change', handlePermissionChange);
          } else {
            status.onchange = handlePermissionChange;
          }
        } catch {
          permState = 'prompt';
        }
      }

      handlePermissionState(permState);
    };

    void evaluateLocationOnboarding();
    return () => {
      cancelled = true;
      stopRefinement?.();
      if (permissionStatusRef) {
        if (typeof permissionStatusRef.removeEventListener === 'function') {
          permissionStatusRef.removeEventListener('change', handlePermissionChange);
        } else if (permissionStatusRef.onchange === handlePermissionChange) {
          permissionStatusRef.onchange = null;
        }
      }
    };
  }, []);

  useEffect(() => {
    if (!userCoords) return;
    const coordKey = `${userCoords.lat.toFixed(4)},${userCoords.lng.toFixed(4)}`;
    if (
      lastReverseGeoKeyRef.current === coordKey ||
      (detectedNeighborhood?.coordKey === coordKey && detectedNeighborhood.neighborhood)
    ) {
      lastReverseGeoKeyRef.current = coordKey;
      return;
    }
    lastReverseGeoKeyRef.current = coordKey;
    let cancelled = false;

    void reverseGeocodeCoordinates(userCoords.lat, userCoords.lng, userCoords.accuracyMeters)
      .then((res) => {
        if (!cancelled && res.neighborhood) {
          updateDetectedNeighborhood({
            cityId: res.city.id,
            neighborhood: res.neighborhood,
            ...(res.street ? { street: res.street } : {}),
            coordKey,
          });
        }
      })
      .catch(() => {
        // Silent non-blocking fallback
      });

    return () => {
      cancelled = true;
    };
  }, [userCoords?.lat, userCoords?.lng, userCoords?.accuracyMeters, detectedNeighborhood?.coordKey, detectedNeighborhood?.neighborhood]);

  const handleSelectCity = (city: CityInfo, meta?: { source?: 'gps' | 'manual' }) => {
    if (meta?.source === 'gps') {
      manualCityOverrideRef.current = false;
      writeSessionFlag(SESSION_MANUAL_CITY_KEY, false);
      writeSessionFlag(SESSION_LOCATION_BANNER_DISMISSED_KEY, true);
    } else {
      manualCityOverrideRef.current = true;
      writeSessionFlag(SESSION_MANUAL_CITY_KEY, true);
    }
    setShowLocationPromptBanner(false);
    setInitialLocationError(null);
    storageService.setSelectedCity(city);
    setSelectedCity(city);
    setSavedCities(storageService.getCities());
    setSelectedCategory('Todos');
    setFeedNeighborhood('Todos');
  };

  const handleActivateLocationFromBanner = async () => {
    setIsDetectingInitialCity(true);
    setInitialLocationError(null);
    try {
      const detected = await detectCurrentLocation();
      const coordKey = `${detected.lat.toFixed(4)},${detected.lng.toFixed(4)}`;
      lastReverseGeoKeyRef.current = coordKey;
      updateUserCoords({
        lat: detected.lat,
        lng: detected.lng,
        accuracyMeters: detected.accuracyMeters,
      });
      if (detected.neighborhood) {
        updateDetectedNeighborhood({
          cityId: detected.city.id,
          neighborhood: detected.neighborhood,
          ...(detected.street ? { street: detected.street } : {}),
          coordKey,
        });
      }
      handleSelectCity(detected.city, { source: 'gps' });
      if (isCoarseCoordinates(detected.accuracyMeters)) {
        startHighAccuracyPositionRefinement(
          (refined) => {
            updateUserCoords(refined);
          },
          { currentAccuracyMeters: detected.accuracyMeters }
        );
      }
    } catch (err) {
      setInitialLocationError(
        err instanceof Error
          ? err.message
          : 'Não foi possível detectar sua localização. Escolha sua cidade manualmente.'
      );
    } finally {
      setIsDetectingInitialCity(false);
    }
  };

  const handleDismissLocationBanner = () => {
    writeSessionFlag(SESSION_LOCATION_BANNER_DISMISSED_KEY, true);
    setShowLocationPromptBanner(false);
    setInitialLocationError(null);
  };

  useEffect(() => {
    if (!showBetaBanner) return;
    const timer = window.setTimeout(() => {
      writeSessionFlag(SESSION_BETA_BANNER_DISMISSED_KEY, true);
      setIsBetaBannerDismissedInSession(true);
    }, BETA_BANNER_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [showBetaBanner]);

  const handleDismissBetaBanner = () => {
    writeSessionFlag(SESSION_BETA_BANNER_DISMISSED_KEY, true);
    setIsBetaBannerDismissedInSession(true);
  };

  const handleOpenFeedbackFromBanner = () => {
    writeSessionFlag(SESSION_BETA_BANNER_DISMISSED_KEY, true);
    setIsBetaBannerDismissedInSession(true);
    setIsFeedbackModalOpen(true);
  };

  const handleDismissWelcomeCard = () => {
    writeLocalFlag(LOCAL_WELCOME_CARD_DISMISSED_KEY, true);
    setIsWelcomeCardDismissed(true);
  };

  const handleOpenAuthFromWelcomeCard = () => {
    handleDismissWelcomeCard();
    pendingAuthCallbackRef.current = null;
    setAuthPromptReason(null);
    setIsAuthModalOpen(true);
  };

  const showFirstVisitWelcomeCard =
    isAuthReady &&
    !currentUser &&
    !isWelcomeCardDismissed &&
    activeTab === 'feed' &&
    !initialDeepLinkRef.current?.reportId &&
    !initialDeepLinkRef.current?.petPostId;

  const handleOpenCreateReport = () => {
    requireAuth('Para publicar um novo problema urbano, entre com sua conta Google', () => {
      setEditingReport(null);
      setIsCreateModalOpen(true);
    });
  };

  const handleOpenEditReport = (report: CivicReport) => {
    requireAuth('Para editar sua ocorrência, entre com sua conta Google', () => {
      setSelectedReportId(null);
      setEditingReport(report);
      setIsCreateModalOpen(true);
    });
  };

  const handleCreateReport = async (input: CreateReportInput) => {
    if (!currentUser) return;
    const newId = await storageService.createCloudReport(input, currentUser, {
      isOperator: Boolean(adminAccess),
    });
    recentlySelfCreatedReportIdsRef.current.set(newId, Date.now() + 60_000);
    setCloudConfirmedIds((prev) => (prev.includes(newId) ? prev : [...prev, newId]));
    void affiliateService.markReferralQualifiedIfPending(currentUser.uid, 'report_created');
    if (input.city.id !== selectedCity.id) {
      handleSelectCity(input.city, { source: 'manual' });
    } else {
      void storageService.getCloudReportById(newId).then((created) => {
        if (!created || selectedCityRef.current.id !== input.city.id) return;
        setCloudReports((prev) => {
          const map = new Map<string, CivicReport>();
          for (const item of [created, ...prev]) {
            if (!map.has(item.id)) map.set(item.id, item);
          }
          const next = Array.from(map.values());
          firestoreCache.writeCityReports(input.city.id, 'open', next);
          return next;
        });
        setPinnedNewReportIds((prev) => (prev.includes(created.id) ? prev : [created.id, ...prev]));
      });
    }
    setActiveTab('feed');
    setFeedSortTab('recent');
  };

  const handleUpdateReport = async (report: CivicReport, input: UpdateReportInput) => {
    if (!currentUser) return;
    const { updatedReport, seedReports: nextSeed } = await storageService.updateOwnReport(
      report,
      input,
      currentUser.uid
    );
    if (nextSeed) setSeedReports(nextSeed);
    const patchUpdated = (list: CivicReport[]) =>
      list.some((r) => r.id === updatedReport.id)
        ? list.map((r) => (r.id === updatedReport.id ? updatedReport : r))
        : list;
    setCloudReports((prev) => {
      const next = patchUpdated(prev);
      firestoreCache.writeCityReports(selectedCity.id, 'open', next);
      return next;
    });
    setResolvedCloudReports(patchUpdated);
    setExtraCloudReports(patchUpdated);
    setExtraResolvedCloudReports(patchUpdated);
    setPendingNewReports(patchUpdated);
    setDiscoveryReports(patchUpdated);
    setDeepLinkReport((prev) =>
      prev && prev.id === updatedReport.id ? updatedReport : prev
    );
    setEditingReport(null);
    setSelectedReportId(updatedReport.id);
  };

  const handleDeleteReport = async (report: CivicReport) => {
    if (!currentUser) return;
    const { seedReports: nextSeed } = await storageService.deleteOwnReport(
      report,
      currentUser.uid
    );
    if (nextSeed) {
      setSeedReports(nextSeed);
      setSeedConfirmedIds((prev) => prev.filter((id) => id !== report.id));
    } else {
      setCloudConfirmedIds((prev) => prev.filter((id) => id !== report.id));
      setCloudConfirmedResolutionIds((prev) => prev.filter((id) => id !== report.id));
    }
    const filterDeleted = (list: CivicReport[]) => list.filter((r) => r.id !== report.id);
    setCloudReports((prev) => {
      const next = filterDeleted(prev);
      firestoreCache.writeCityReports(selectedCity.id, 'open', next);
      return next;
    });
    setResolvedCloudReports(filterDeleted);
    setExtraCloudReports(filterDeleted);
    setExtraResolvedCloudReports(filterDeleted);
    setPendingNewReports(filterDeleted);
    setDiscoveryReports(filterDeleted);
    setDeepLinkReport((prev) => (prev && prev.id === report.id ? null : prev));
    setSelectedReportId((prev) => (prev === report.id ? null : prev));
  };

  const handleOpenCreatePetPost = (initialMode: PetPostType = 'adoption') => {
    requireAuth('Para publicar na Causa Animal, entre com sua conta Google', () => {
      setEditingPetPost(null);
      setCreatePetInitialMode(initialMode);
      setIsCreatePetModalOpen(true);
    });
  };

  const handleOpenEditPetPost = (post: PetPost) => {
    requireAuth('Para editar sua publicação da Causa Animal, entre com sua conta Google', () => {
      setSelectedPetPostId(null);
      setEditingPetPost(post);
      setIsCreatePetModalOpen(true);
    });
  };

  const handleCreatePetPost = async (input: CreatePetPostInput) => {
    if (!currentUser) return;
    const newPetId = await petService.createPetPost(input, currentUser, {
      isOperator: Boolean(adminAccess),
    });
    recentlySelfCreatedPetIdsRef.current.set(newPetId, Date.now() + 60_000);
    void affiliateService.markReferralQualifiedIfPending(currentUser.uid, 'pet_created');
    if (input.city.id !== selectedCity.id) {
      handleSelectCity(input.city, { source: 'manual' });
    } else {
      void petService.getPetPostById(newPetId).then((created) => {
        if (!created || selectedCityRef.current.id !== input.city.id) return;
        setPetPosts((prev) => {
          const map = new Map<string, PetPost>();
          for (const item of [created, ...prev]) {
            if (!map.has(item.id)) map.set(item.id, item);
          }
          const next = Array.from(map.values());
          firestoreCache.writeCityPetPosts(input.city.id, next);
          return next;
        });
      });
    }
    setActiveTab('pets');
    setHasActivatedPetsForCity(true);
  };

  const handleUpdatePetPost = async (post: PetPost, input: UpdatePetPostInput) => {
    if (!currentUser) return;
    const updated = await petService.updateOwnPetPost(post, input, currentUser.uid);
    const patchUpdated = (list: PetPost[]) =>
      list.some((p) => p.id === updated.id)
        ? list.map((p) => (p.id === updated.id ? updated : p))
        : list;
    setPetPosts((prev) => {
      const next = patchUpdated(prev);
      firestoreCache.writeCityPetPosts(selectedCity.id, next);
      return next;
    });
    setExtraPetPosts(patchUpdated);
    setPendingNewPetPosts(patchUpdated);
    setDiscoveryPetPosts(patchUpdated);
    setDeepLinkPetPost((prev) => (prev && prev.id === updated.id ? updated : prev));
    setEditingPetPost(null);
    setSelectedPetPostId(updated.id);
  };

  const handleSelectPetPostById = async (postId: string, cachedPost?: PetPost) => {
    if (cachedPost) {
      setDeepLinkPetPost(cachedPost);
      setSelectedPetPostId(cachedPost.id);
      return;
    }
    const localMatch = allCityPetPosts.find((p) => p.id === postId);
    if (localMatch) {
      setDeepLinkPetPost(localMatch);
      setSelectedPetPostId(localMatch.id);
      return;
    }
    const loaded = await petService.getPetPostById(postId).catch(() => null);
    if (loaded) {
      setDeepLinkPetPost(loaded);
      setSelectedPetPostId(loaded.id);
    }
  };

  const executeToggleSupportPet = async (post: PetPost, user: UserProfile) => {
    const currentlySupported = supportedPetIds.includes(post.id);
    try {
      const res = await petService.toggleSupportPetPost(post, user.uid, currentlySupported);
      setSupportedPetIds((prev) =>
        res.supported
          ? prev.includes(post.id)
            ? prev
            : [...prev, post.id]
          : prev.filter((id) => id !== post.id)
      );
      if (res.supported) {
        void affiliateService.markReferralQualifiedIfPending(user.uid, 'pet_supported');
      }
      setDeepLinkPetPost((prev) =>
        prev && prev.id === post.id ? { ...prev, supportCount: res.supportCount } : prev
      );
      setPetPosts((prev) => {
        const next = prev.map((p) =>
          p.id === post.id ? { ...p, supportCount: res.supportCount } : p
        );
        firestoreCache.writeCityPetPosts(selectedCity.id, next);
        return next;
      });
      setExtraPetPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, supportCount: res.supportCount } : p))
      );
      setDiscoveryPetPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, supportCount: res.supportCount } : p))
      );
    } catch (err) {
      console.error('Erro ao registrar apoio na Causa Animal:', err);
    }
  };

  const handleToggleSupportPet = (post: PetPost) => {
    if (isClosedPetStatus(post.status)) return;
    requireAuth(
      post.postType === 'adoption'
        ? 'Para apoiar esta divulgação e ampliar o alcance, entre com sua conta Google'
        : 'Para reforçar este alerta de resgate na região, entre com sua conta Google',
      (user) => {
        void executeToggleSupportPet(post, user);
      }
    );
  };

  const executeToggleConfirm = async (report: CivicReport, user: UserProfile) => {
    if (confirmingReportIdsRef.current.has(report.id)) return;
    confirmingReportIdsRef.current.add(report.id);
    setConfirmingReportIds((prev) => (prev.includes(report.id) ? prev : [...prev, report.id]));
    setConfirmErrorNotice(null);

    const currentlyConfirmed = report.isSeed
      ? seedConfirmedIds.includes(report.id)
      : cloudConfirmedIds.includes(report.id);

    if (!report.isSeed && report.status !== 'Resolvido') {
      const optimisticConfirmed = !currentlyConfirmed;
      const optimisticCount = Math.max(
        0,
        report.confirmations + (optimisticConfirmed ? 1 : -1)
      );
      setOptimisticConfirmById((prev) => ({
        ...prev,
        [report.id]: {
          confirmed: optimisticConfirmed,
          confirmations: optimisticCount,
        },
      }));
    }

    try {
      const res = await storageService.toggleConfirmReport(report, user.uid, currentlyConfirmed);
      if (res.seedReports) setSeedReports(res.seedReports);
      if (res.seedConfirmedIds) setSeedConfirmedIds(res.seedConfirmedIds);

      if (!report.isSeed) {
        const nextConfirmed =
          typeof res.confirmed === 'boolean' ? res.confirmed : !currentlyConfirmed;
        setCloudConfirmedIds((prev) =>
          nextConfirmed
            ? prev.includes(report.id)
              ? prev
              : [...prev, report.id]
            : prev.filter((id) => id !== report.id)
        );

        if (typeof res.confirmations === 'number') {
          const serverCount = res.confirmations;
          const patchReportCount = (list: CivicReport[]) =>
            list.some((r) => r.id === report.id)
              ? list.map((r) => (r.id === report.id ? { ...r, confirmations: serverCount } : r))
              : list;

          setCloudReports((prev) => {
            const next = patchReportCount(prev);
            firestoreCache.writeCityReports(selectedCity.id, 'open', next);
            return next;
          });
          setResolvedCloudReports(patchReportCount);
          setExtraCloudReports(patchReportCount);
          setExtraResolvedCloudReports(patchReportCount);
          setDiscoveryReports(patchReportCount);
          setDeepLinkReport((prev) =>
            prev && prev.id === report.id ? { ...prev, confirmations: serverCount } : prev
          );
        }

        setOptimisticConfirmById((prev) => {
          if (!(report.id in prev)) return prev;
          const next = { ...prev };
          delete next[report.id];
          return next;
        });

        if (nextConfirmed) {
          void affiliateService.markReferralQualifiedIfPending(user.uid, 'report_confirmed');
        }
        void refreshDeepLinkReportIfNeeded(report.id);
      }
    } catch (err) {
      setOptimisticConfirmById((prev) => {
        if (!(report.id in prev)) return prev;
        const next = { ...prev };
        delete next[report.id];
        return next;
      });
      setConfirmErrorNotice(
        getFriendlyErrorMessage(err, 'Não foi possível registrar seu apoio agora. Tente novamente.')
      );
      console.error('Erro ao registrar confirmação na ocorrência:', err);
    } finally {
      confirmingReportIdsRef.current.delete(report.id);
      setConfirmingReportIds((prev) => prev.filter((id) => id !== report.id));
    }
  };

  const handleToggleConfirmById = (reportId: string) => {
    const report =
      allReports.find((r) => r.id === reportId) ??
      discoveryReports.find((r) => r.id === reportId);
    if (!report) return;
    handleToggleConfirmReport(report);
  };

  const handleToggleConfirmReport = (report: CivicReport) => {
    if (report.status === 'Resolvido' && !report.isSeed) return;
    requireAuth('Para confirmar que este problema também te afeta, escolha seu e-mail', (user) => {
      void executeToggleConfirm(report, user);
    });
  };

  const handleAddComment = async (
    report: CivicReport,
    text: string,
    userOverride?: UserProfile,
    replyTo?: CommentReplyTarget
  ) => {
    const user = userOverride ?? currentUser;
    if (!user) return;
    const nextSeed = await storageService.addComment(report, user, text, {
      isOperator: Boolean(adminAccess),
      replyTo,
    });
    if (nextSeed) setSeedReports(nextSeed);
    if (!report.isSeed) {
      void affiliateService.markReferralQualifiedIfPending(user.uid, 'comment_added');
      void refreshDeepLinkReportIfNeeded(report.id);
    }
  };

  const handleSubmitResolution = async (
    report: CivicReport,
    payload: {
      note: string;
      photoUrl?: string;
      markDirectlyAsResolved?: boolean;
    },
    userOverride?: UserProfile
  ) => {
    const user = userOverride ?? currentUser;
    if (!user) return;
    if (!report.isSeed && payload.markDirectlyAsResolved) {
      recentlySelfResolvedReportIdsRef.current.set(report.id, Date.now() + 60_000);
    }
    const nextSeed = await storageService.submitResolution(report, user, payload);
    if (nextSeed) setSeedReports(nextSeed);
    if (!report.isSeed) {
      void refreshDeepLinkReportIfNeeded(report.id);
    }
  };

  const handleConfirmResolution = async (
    report: CivicReport,
    userOverride?: UserProfile
  ) => {
    const user = userOverride ?? currentUser;
    if (!user) return;
    if (!report.isSeed) {
      recentlySelfResolvedReportIdsRef.current.set(report.id, Date.now() + 60_000);
    }
    const res = await storageService.confirmResolution(report, user.uid);
    if (res.seedReports) setSeedReports(res.seedReports);
    if (res.seedConfirmedResIds) setSeedConfirmedResolutionIds(res.seedConfirmedResIds);
    if (!report.isSeed) {
      setCloudConfirmedResolutionIds((prev) =>
        prev.includes(report.id) ? prev : [...prev, report.id]
      );
      void refreshDeepLinkReportIfNeeded(report.id);
    }
  };

  const handleJoinPowerOutage = async (
    report: CivicReport,
    payload: {
      address: string;
      neighborhood?: string;
      lat?: number;
      lng?: number;
      coverageScope?: OutageCoverageScope;
    },
    userOverride?: UserProfile
  ): Promise<JoinOutageOutcome> => {
    const executeJoin = async (user: UserProfile): Promise<JoinOutageOutcome> => {
      const currentlyConfirmed = report.isSeed
        ? seedConfirmedIds.includes(report.id)
        : cloudConfirmedIds.includes(report.id);

      let outcome: JoinOutageOutcome;
      if (report.isSeed) {
        outcome = await storageService.joinPowerOutage(
          report,
          payload,
          user,
          currentlyConfirmed
        );
      } else {
        const firebaseUser = auth.currentUser;
        if (!firebaseUser || firebaseUser.uid !== user.uid) {
          throw new Error('Sua sessão expirou. Entre novamente com sua conta para continuar.');
        }

        try {
          outcome = await storageService.joinPowerOutage(
            report,
            payload,
            user,
            currentlyConfirmed
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          if (msg.includes('permission') || msg.includes('insufficient permissions')) {
            await firebaseUser.reload();
            if (!firebaseUser.emailVerified) {
              throw new Error('Confirme seu e-mail antes de participar ou enviar registros.');
            }
            await firebaseUser.getIdToken(true);
            try {
              outcome = await storageService.joinPowerOutage(
                report,
                payload,
                user,
                currentlyConfirmed
              );
            } catch (retryErr) {
              const appCheckIssue = await getAppCheckFailureReason(true);
              if (appCheckIssue) {
                throw new Error(
                  `Verificação de segurança (App Check / reCAPTCHA) bloqueada neste navegador (${appCheckIssue}). Desative bloqueadores ou confira os domínios autorizados no Console.`
                );
              }
              throw retryErr;
            }
          } else {
            throw err;
          }
        }
      }

      if (outcome.seedReports) setSeedReports(outcome.seedReports);

      if (
        !report.isSeed &&
        outcome.status !== 'unavailable' &&
        outcome.status !== 'requires_auth'
      ) {
        if (!currentlyConfirmed) {
          setCloudConfirmedIds((prev) =>
            prev.includes(report.id) ? prev : [...prev, report.id]
          );
        }
        void refreshDeepLinkReportIfNeeded(report.id);
      }

      return outcome;
    };

    const effectiveUser = userOverride ?? currentUser;
    if (
      effectiveUser &&
      (report.isSeed || (auth.currentUser && auth.currentUser.uid === effectiveUser.uid))
    ) {
      return await executeJoin(effectiveUser);
    }

    const alertNoun =
      report.category === 'Sem Água'
        ? 'alerta de falta de água'
        : report.category === 'Alagamento'
          ? 'alerta de alagamento'
          : 'alerta de falta de energia';

    requireAuth(
      `Para juntar sua rua ao ${alertNoun}, entre com sua conta Google`,
      (user) => {
        void executeJoin(user);
      }
    );
    return { status: 'requires_auth' };
  };

  const handleTrackSponsorClick = (sponsor: LocalSponsor) => {
    if (sponsor.id === 'generic-sponsor' || sponsor.id.startsWith('sp-')) return;
    void adminService.trackSponsorClick(sponsor.id, sponsor.clicks ?? 0);
  };

  const handleTrackSponsorImpression = (sponsor: LocalSponsor) => {
    if (sponsor.id === 'generic-sponsor' || sponsor.id.startsWith('sp-')) return;
    sponsorService.queueSponsorImpression(sponsor.id);
  };

  const handleSignOut = async () => {
    await signOutUser();
    setCurrentUser(null);
    setPendingVerificationEmail(null);
    setAdminAccess(null);
    setCloudConfirmedIds([]);
    setCloudConfirmedResolutionIds([]);
    setIsProfileModalOpen(false);
  };

  useEffect(() => {
    if (!accountDeletedNotice) return;
    const timer = window.setTimeout(() => setAccountDeletedNotice(false), 7000);
    return () => window.clearTimeout(timer);
  }, [accountDeletedNotice]);

  useEffect(() => {
    setIsBottomNavVisible(true);
    if (activeTab === 'map') {
      return;
    }

    let lastScrollY = Math.max(window.scrollY || 0, 0);
    let ticking = false;

    const updateNavVisibility = () => {
      const currentScrollY = Math.max(window.scrollY || 0, 0);
      const maxScroll = Math.max(
        document.documentElement.scrollHeight - window.innerHeight,
        0
      );

      if (currentScrollY <= 48) {
        setIsBottomNavVisible(true);
        lastScrollY = currentScrollY;
        ticking = false;
        return;
      }

      if (maxScroll > 0 && currentScrollY >= maxScroll - 4) {
        lastScrollY = currentScrollY;
        ticking = false;
        return;
      }

      const delta = currentScrollY - lastScrollY;
      if (delta > 12 && currentScrollY > 72) {
        setIsBottomNavVisible(false);
        lastScrollY = currentScrollY;
      } else if (delta < -10) {
        setIsBottomNavVisible(true);
        lastScrollY = currentScrollY;
      }
      ticking = false;
    };

    const handleScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateNavVisibility);
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [activeTab, selectedCity.id]);

  const prevActiveTabRef = useRef<AppTab>(activeTab);
  useLayoutEffect(() => {
    if (prevActiveTabRef.current === activeTab) return;
    prevActiveTabRef.current = activeTab;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    const rafId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTab]);

  const handleSelectBottomOrTopTab = (tab: AppTab) => {
    setIsBottomNavVisible(true);
    if (tab === activeTab) {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
    setActiveTab(tab);
    if (tab === 'pets' && !hasDiscoveredPetsTab) {
      setHasDiscoveredPetsTab(true);
      writeLocalFlag(LOCAL_PET_DISCOVERY_SEEN_KEY, true);
    }
    if (tab === 'resolved') {
      setFeedSortTab('resolved');
    } else if (tab === 'feed' && feedSortTab === 'resolved') {
      setFeedSortTab(lastNonResolvedFeedSortRef.current);
    }
  };

  const handleChangeFeedSort = (sortTab: FeedSortTab) => {
    setIsBottomNavVisible(true);
    if (sortTab !== 'resolved') {
      lastNonResolvedFeedSortRef.current = sortTab;
    }
    setPinnedNewReportIds([]);
    setFeedSortTab(sortTab);
    setActiveTab('feed');
  };

  const handleProfileUpdated = (updated: UserProfile) => {
    cacheUserProfileSnapshot(updated);
    setCurrentUser(updated);
    storageService.syncSeedAuthorIdentity(updated);
    const applyIdentityPatch = (rep: CivicReport): CivicReport => {
      let nextRep = rep;
      if (rep.authorId === updated.uid) {
        nextRep = {
          ...nextRep,
          authorName: updated.displayName,
          authorPhotoUrl: updated.photoUrl,
        };
      }
      if (rep.comments.some((c) => c.authorId === updated.uid)) {
        nextRep = {
          ...nextRep,
          comments: rep.comments.map((c) =>
            c.authorId === updated.uid
              ? { ...c, author: updated.displayName, authorPhotoUrl: updated.photoUrl }
              : c
          ),
        };
      }
      return nextRep;
    };

    setCloudReports((prev) => prev.map(applyIdentityPatch));
    setExtraCloudReports((prev) => prev.map(applyIdentityPatch));
    setResolvedCloudReports((prev) => prev.map(applyIdentityPatch));
    setExtraResolvedCloudReports((prev) => prev.map(applyIdentityPatch));
    setSeedReports((prev) => prev.map(applyIdentityPatch));
    setDeepLinkReport((prev) => (prev ? applyIdentityPatch(prev) : prev));

    const applyPetIdentityPatch = (pet: PetPost): PetPost =>
      pet.authorId === updated.uid
        ? { ...pet, authorName: updated.displayName, authorPhotoUrl: updated.photoUrl }
        : pet;

    setPetPosts((prev) => prev.map(applyPetIdentityPatch));
    setExtraPetPosts((prev) => prev.map(applyPetIdentityPatch));
    setDeepLinkPetPost((prev) => (prev ? applyPetIdentityPatch(prev) : prev));
  };

  // Dynamic bottom-dock new-post color indicators (Feed = Red, Pets = Amber)
  const { latestCloudReportMs, latestOtherCloudReportMs } = useMemo(() => {
    let maxAllMs = 0;
    let maxOthersMs = 0;
    const myUid = currentUser?.uid;
    for (const r of cloudReports) {
      if (r.cityId !== selectedCity.id || r.isSeed) continue;
      const ms = Date.parse(r.createdAt);
      if (!Number.isFinite(ms)) continue;
      if (ms > maxAllMs) maxAllMs = ms;
      if ((!myUid || r.authorId !== myUid) && ms > maxOthersMs) {
        maxOthersMs = ms;
      }
    }
    return { latestCloudReportMs: maxAllMs, latestOtherCloudReportMs: maxOthersMs };
  }, [cloudReports, selectedCity.id, currentUser?.uid]);

  const { latestPetCreatedMs, latestOtherPetCreatedMs } = useMemo(() => {
    let maxAllMs = 0;
    let maxOthersMs = 0;
    const myUid = currentUser?.uid;
    for (const p of allCityPetPosts) {
      if (p.cityId !== selectedCity.id || isClosedPetStatus(p.status)) continue;
      const ms = Date.parse(p.createdAt);
      if (!Number.isFinite(ms)) continue;
      if (ms > maxAllMs) maxAllMs = ms;
      if ((!myUid || p.authorId !== myUid) && ms > maxOthersMs) {
        maxOthersMs = ms;
      }
    }
    return { latestPetCreatedMs: maxAllMs, latestOtherPetCreatedMs: maxOthersMs };
  }, [allCityPetPosts, selectedCity.id, currentUser?.uid]);

  useEffect(() => {
    if (!isCloudInitialLoaded) return;

    setLastSeenFeedMsByCity((prev) => {
      const prevMs = prev[selectedCity.id];
      if (prevMs === undefined) {
        const next = { ...prev, [selectedCity.id]: latestCloudReportMs };
        writeSeenTimestampMap(LOCAL_SEEN_FEED_KEY, next);
        return next;
      }
      if (activeTab !== 'feed' || feedSortTab === 'resolved') return prev;
      if (latestCloudReportMs <= prevMs) return prev;
      const next = { ...prev, [selectedCity.id]: latestCloudReportMs };
      writeSeenTimestampMap(LOCAL_SEEN_FEED_KEY, next);
      return next;
    });
  }, [isCloudInitialLoaded, activeTab, feedSortTab, latestCloudReportMs, selectedCity.id]);

  useEffect(() => {
    const petStatsUpdatedMs = petCityStatsDoc?.updatedAt
      ? Date.parse(petCityStatsDoc.updatedAt)
      : NaN;
    const referenceMs = isPetsInitialLoaded
      ? latestPetCreatedMs
      : Number.isFinite(petStatsUpdatedMs)
        ? petStatsUpdatedMs
        : null;

    if (referenceMs === null) return;

    setLastSeenPetsMsByCity((prev) => {
      const prevMs = prev[selectedCity.id];
      if (prevMs === undefined) {
        const next = { ...prev, [selectedCity.id]: referenceMs };
        writeSeenTimestampMap(LOCAL_SEEN_PETS_KEY, next);
        return next;
      }
      if (activeTab !== 'pets') return prev;
      if (referenceMs <= prevMs) return prev;
      const next = { ...prev, [selectedCity.id]: referenceMs };
      writeSeenTimestampMap(LOCAL_SEEN_PETS_KEY, next);
      return next;
    });
  }, [
    isPetsInitialLoaded,
    petCityStatsDoc?.updatedAt,
    activeTab,
    latestPetCreatedMs,
    selectedCity.id,
  ]);

  const hasNewFeedActivity = useMemo(() => {
    if (activeTab === 'feed' && feedSortTab !== 'resolved') return false;
    if (pendingNewReports.length > 0) return true;
    if (!isCloudInitialLoaded || latestOtherCloudReportMs <= 0) return false;
    const seenMs = lastSeenFeedMsByCity[selectedCity.id];
    if (seenMs === undefined) return false;
    return latestOtherCloudReportMs > seenMs;
  }, [
    pendingNewReports.length,
    isCloudInitialLoaded,
    latestOtherCloudReportMs,
    activeTab,
    feedSortTab,
    lastSeenFeedMsByCity,
    selectedCity.id,
  ]);

  const hasNewPetActivity = useMemo(() => {
    if (activeTab === 'pets') return false;
    if (pendingNewPetPosts.length > 0) return true;
    const seenMs = lastSeenPetsMsByCity[selectedCity.id];
    if (seenMs === undefined) return false;
    if (isPetsInitialLoaded) {
      return latestOtherPetCreatedMs > seenMs;
    }
    if (!petCityStatsDoc?.updatedAt) return false;
    const activePetsCount =
      (petCityStatsDoc.adoptionAvailable ?? 0) + (petCityStatsDoc.rescueActive ?? 0);
    if (activePetsCount <= 0) return false;
    const statsUpdatedMs = Date.parse(petCityStatsDoc.updatedAt);
    return Number.isFinite(statsUpdatedMs) && statsUpdatedMs > seenMs;
  }, [
    pendingNewPetPosts.length,
    isPetsInitialLoaded,
    activeTab,
    latestOtherPetCreatedMs,
    lastSeenPetsMsByCity,
    selectedCity.id,
    petCityStatsDoc?.updatedAt,
    petCityStatsDoc?.adoptionAvailable,
    petCityStatsDoc?.rescueActive,
  ]);

  const shouldPulsePetsOnboarding = !hasDiscoveredPetsTab && activeTab !== 'pets';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col">
      {/* Compact Sticky Top Header (52px on mobile) — Deep Teal Frame */}
      <header className="sticky top-0 z-30 h-[52px] lg:h-16 bg-teal-950/95 backdrop-blur-md border-b border-teal-900 text-white shadow-xs">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          {/* Brand */}
          <button
            type="button"
            onClick={() => handleSelectBottomOrTopTab('feed')}
            className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-lg"
          >
            <OlhoNaRuaLogo variant="onDark" className="w-8 h-8 shrink-0" />
            <span className="text-base sm:text-lg font-bold tracking-tight text-white">
              Olho <span className="text-emerald-300">na Rua</span>
            </span>
          </button>

          {/* City Selector + Account/Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsCityModalOpen(true)}
              aria-label="Trocar cidade"
              className="hidden sm:flex min-h-[38px] min-w-0 max-w-[240px] px-3 py-1.5 rounded-xl bg-teal-900/80 hover:bg-teal-900 border border-teal-800/80 text-teal-50 text-xs font-semibold items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <MapPin
                size={14}
                className={`text-emerald-300 shrink-0 ${isDetectingInitialCity ? 'animate-pulse' : ''}`}
              />
              <span className="truncate">
                {selectedCity.name} - {selectedCity.state}
              </span>
              <ChevronDown size={14} className="text-teal-300 shrink-0" />
            </button>

            <PWAInstallButton variant="onDark" />

            <button
              type="button"
              onClick={() => void handleShareApp()}
              aria-label="Compartilhar o Olho na Rua"
              title="Compartilhar link do aplicativo"
              className={`w-[38px] h-[38px] rounded-xl border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                appShareNotice
                  ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                  : 'border-teal-800/80 bg-teal-900/70 hover:bg-teal-900 text-teal-100'
              }`}
            >
              {appShareNotice ? <Check size={16} /> : <Share2 size={16} />}
            </button>

            {currentUser && (
              <button
                type="button"
                onClick={() => setIsNotificationsModalOpen(true)}
                aria-label={`Central de alertas (${unreadNotificationsCount} não lidos)`}
                title="Central de Alertas"
                className="relative w-[38px] h-[38px] rounded-xl border border-teal-800/80 bg-teal-900/70 hover:bg-teal-900 text-teal-100 flex items-center justify-center transition-colors shrink-0"
              >
                <Bell size={16} />
                {unreadNotificationsCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-500 ring-2 ring-teal-950 text-white text-[10px] font-bold tabular-nums flex items-center justify-center shadow-xs">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => setIsAdminModalOpen(true)}
                aria-label="Abrir Painel Administrativo"
                title="Painel Administrativo"
                className="w-[38px] h-[38px] rounded-xl border border-teal-700/80 bg-teal-900 hover:bg-teal-800 text-white flex items-center justify-center transition-colors shrink-0 shadow-xs"
              >
                <Shield size={15} className="text-emerald-300 shrink-0" />
              </button>
            )}

            {currentUser ? (
              <button
                type="button"
                onClick={() => {
                  setProfileInitialSection('main');
                  setIsProfileModalOpen(true);
                }}
                aria-label="Abrir meu perfil"
                className="min-h-[38px] px-2 sm:px-2.5 py-1 rounded-xl border border-teal-800/80 bg-teal-900/70 hover:bg-teal-900 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                {currentUser.photoUrl ? (
                  <img
                    src={currentUser.photoUrl}
                    alt={currentUser.displayName}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-full object-cover ring-1 ring-emerald-300/60 shrink-0"
                  />
                ) : (
                  <span className="w-6 h-6 rounded-full bg-teal-600 text-white flex items-center justify-center shrink-0">
                    <User size={13} />
                  </span>
                )}
                <span className="hidden sm:inline text-xs font-semibold text-white max-w-[110px] truncate">
                  {currentUser.displayName.split(' ')[0]}
                </span>
              </button>
            ) : !isAuthReady ? (
              <div
                role="status"
                aria-label="Verificando sessão"
                className="min-h-[38px] w-[38px] sm:w-[96px] px-2 sm:px-2.5 py-1 rounded-xl border border-teal-800/80 bg-teal-900/70 flex items-center justify-center sm:justify-start gap-1.5 shrink-0 animate-pulse"
              >
                <span className="w-6 h-6 rounded-full bg-teal-800 shrink-0" />
                <span className="hidden sm:inline-block h-2.5 w-12 rounded bg-teal-800" />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  pendingAuthCallbackRef.current = null;
                  setAuthPromptReason(null);
                  setIsAuthModalOpen(true);
                }}
                className="min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-teal-700/80 bg-teal-900/80 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn size={14} className="text-emerald-300 shrink-0" />
                <span>Entrar</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Dedicated Mobile City Selector Strip (light contrast bridge below deep teal header) */}
      <div className="sm:hidden bg-white/95 border-b border-slate-200/90 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setIsCityModalOpen(true)}
          aria-label="Trocar cidade"
          className="w-full min-h-[34px] px-2.5 py-1 rounded-xl bg-teal-50/75 hover:bg-teal-100/75 border border-teal-200/70 text-slate-900 text-xs font-semibold flex items-center justify-between gap-2 transition-colors"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <MapPin
              size={14}
              className={`text-teal-700 shrink-0 ${isDetectingInitialCity ? 'animate-pulse' : ''}`}
            />
            <span className="truncate">
              {selectedCity.name} - {selectedCity.state}
            </span>
          </span>
          <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-teal-800 shrink-0">
            <span>Trocar</span>
            <ChevronDown size={13} className="text-teal-700" />
          </span>
        </button>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 sm:pt-4 pb-28">
        {appShareNotice && (
          <div
            role="status"
            className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-emerald-950 shadow-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />
              <span>{appShareNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setAppShareNotice(null)}
              aria-label="Fechar aviso de compartilhamento"
              className="min-h-[32px] min-w-[32px] rounded-lg text-emerald-800 hover:bg-emerald-100 flex items-center justify-center shrink-0"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {accountDeletedNotice && (
          <div
            role="status"
            className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-emerald-950 shadow-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 size={17} className="text-emerald-700 shrink-0" />
              <span>
                Sua conta, seu perfil, suas ocorrências e suas publicações na Causa Animal foram excluídos permanentemente.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAccountDeletedNotice(false)}
              aria-label="Fechar aviso"
              className="min-h-[36px] min-w-[36px] rounded-lg text-emerald-800 hover:bg-emerald-100 flex items-center justify-center shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {showBetaBanner && (
          <section
            aria-label="Aviso de testes de lançamento e feedback"
            className="mb-4 rounded-2xl border border-amber-300 bg-amber-50/95 px-4 py-3.5 shadow-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <button
                type="button"
                onClick={handleOpenFeedbackFromBanner}
                className="flex items-start gap-2.5 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 rounded-xl cursor-pointer"
              >
                <span className="w-8 h-8 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <MessageSquarePlus size={16} />
                </span>
                <span className="min-w-0 block">
                  <span className="block text-xs sm:text-sm font-bold text-amber-950">
                    Versão inicial em testes · Sua opinião ajuda a ajustar o app
                  </span>
                  <span className="block text-[11px] sm:text-xs text-amber-900/90 mt-0.5 leading-relaxed">
                    Encontrou algum erro, quer sugerir melhorias ou avaliar se recomendaria o
                    Olho na Rua? Toque aqui para enviar em segundos.
                  </span>
                </span>
              </button>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={handleOpenFeedbackFromBanner}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <MessageSquarePlus size={14} />
                  <span>Avaliar e reportar</span>
                </button>

                <button
                  type="button"
                  onClick={handleDismissBetaBanner}
                  aria-label="Fechar aviso de testes"
                  className="min-h-[44px] min-w-[44px] rounded-xl text-amber-900 hover:bg-amber-200/70 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          </section>
        )}

        {showFirstVisitWelcomeCard && (
          <section
            aria-label="Boas-vindas ao Olho na Rua"
            className="mb-4 rounded-2xl border border-teal-800/30 bg-gradient-to-r from-teal-950 via-teal-900 to-teal-950 text-white px-4 py-3.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <OlhoNaRuaLogo variant="onDark" className="w-9 h-9 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white leading-snug">
                    Bem-vindo(a) ao Olho na Rua · {selectedCity.name}
                  </p>
                  <p className="text-xs text-teal-100/90 mt-0.5 leading-relaxed">
                    Acompanhe problemas da sua rua, ajude a priorizar com a vizinhança e apoie a Causa Animal sem precisar criar conta para olhar.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOpenAuthFromWelcomeCard}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-teal-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <LogIn size={14} className="shrink-0" />
                      <span>Entrar / Participar</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDismissWelcomeCard}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-teal-800/80 hover:bg-teal-800 border border-teal-700/80 text-teal-50 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Continuar explorando
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDismissWelcomeCard}
                aria-label="Fechar boas-vindas"
                className="min-h-[38px] min-w-[38px] -mr-1 -mt-1 rounded-xl text-teal-200 hover:text-white hover:bg-teal-800/70 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </section>
        )}

        {showLocationPromptBanner && (
          <section
            aria-label="Detectar localização da cidade"
            className="mb-4 rounded-2xl border border-teal-200 bg-teal-50/80 px-4 py-3.5 shadow-xs"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <LocateFixed size={16} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-slate-900">
                    Definir sua cidade pela localização atual?
                  </p>
                  <p className="text-[11px] sm:text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Exibindo{' '}
                    <strong className="text-slate-800">
                      {selectedCity.name} - {selectedCity.state}
                    </strong>
                    . Você sempre poderá trocar de cidade manualmente no topo.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleActivateLocationFromBanner}
                  disabled={isDetectingInitialCity}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-70 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isDetectingInitialCity ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Localizando...</span>
                    </>
                  ) : (
                    <>
                      <LocateFixed size={14} />
                      <span>Usar localização</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsCityModalOpen(true)}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  Escolher cidade
                </button>

                <button
                  type="button"
                  onClick={handleDismissLocationBanner}
                  aria-label="Fechar aviso de localização"
                  className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 hover:bg-teal-100/70 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {initialLocationError && (
              <p className="mt-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                {initialLocationError}
              </p>
            )}
          </section>
        )}

        {(activeTab === 'feed' || activeTab === 'resolved') && (
          <FeedView
            city={selectedCity}
            reports={cityReports}
            sponsors={citySponsors}
            confirmedIds={confirmedIds}
            confirmingReportIds={confirmingReportIds}
            currentUserId={currentUser?.uid}
            activeSortTab={feedSortTab}
            selectedCategory={selectedCategory}
            selectedNeighborhood={feedNeighborhood}
            userCoords={userCoords}
            userNeighborhood={effectiveUserNeighborhood}
            userStreet={effectiveUserStreet}
            isDetectingLocation={isDetectingInitialCity}
            onRequestLocation={() => void handleActivateLocationFromBanner()}
            isLoadingInitial={
              feedSortTab === 'resolved'
                ? !isResolvedInitialLoaded
                : !isCloudInitialLoaded
            }
            hasMoreReports={
              feedSortTab === 'resolved'
                ? hasMoreResolvedReports
                : hasMoreCloudReports
            }
            isLoadingMore={
              feedSortTab === 'resolved'
                ? isLoadingMoreResolved
                : isLoadingMoreReports
            }
            loadMoreError={
              feedSortTab === 'resolved' ? resolvedLoadMoreError : loadMoreError
            }
            totalOpenCount={
              cloudCityStatsDoc
                ? cloudCityStatsDoc.openCount + cloudCityStatsDoc.awaitingCount
                : undefined
            }
            totalResolvedCount={
              cloudCityStatsDoc ? cloudCityStatsDoc.resolvedCount : undefined
            }
            neighborhoodCounts={cloudCityStatsDoc?.neighborhoodCounts}
            discoveryReports={effectiveDiscoveryReports}
            discoveryHasSameState={discoveryReportsSameState}
            isLoadingDiscovery={isLoadingDiscoveryReports}
            onOpenCitySelector={() => setIsCityModalOpen(true)}
            onLoadMoreReports={
              feedSortTab === 'resolved'
                ? handleLoadMoreResolvedReports
                : handleLoadMoreReports
            }
            onChangeSortTab={handleChangeFeedSort}
            onChangeCategory={setSelectedCategory}
            onChangeNeighborhood={setFeedNeighborhood}
            onToggleConfirm={handleToggleConfirmById}
            onOpenDetail={(report) => {
              if (!allReports.some((r) => r.id === report.id)) {
                setDeepLinkReport(report);
              }
              setSelectedReportId(report.id);
            }}
            onOpenCreate={handleOpenCreateReport}
            onTrackSponsorClick={handleTrackSponsorClick}
            onTrackSponsorImpression={handleTrackSponsorImpression}
            isCachedFallback={
              isFirestoreQuotaBlocked ||
              (feedSortTab === 'resolved' ? hasCloudResolvedError : hasCloudOpenError)
            }
            onRetryFirestore={handleRetryFirestore}
            pendingNewReports={pendingNewReports}
            pinnedNewReportIds={pinnedNewReportIds}
            onRevealNewReports={handleRevealNewReports}
          />
        )}

        {activeTab === 'map' && (
          <MapView
            city={selectedCity}
            reports={cityReports}
            userCoords={userCoords}
            isLoadingResolved={hasActivatedResolvedForCity && !isResolvedInitialLoaded}
            onUserCoordsDetected={updateUserCoords}
            onRequestResolvedReports={() => setHasActivatedResolvedForCity(true)}
            onSelectReport={(report) => setSelectedReportId(report.id)}
          />
        )}

        {activeTab === 'pets' && (
          <PetsView
            city={selectedCity}
            posts={allCityPetPosts}
            supportedPetIds={supportedPetIds}
            isLoadingInitial={!isPetsInitialLoaded}
            hasMorePosts={hasMorePetPosts}
            isLoadingMore={isLoadingMorePets}
            loadMoreError={petsLoadMoreError}
            discoveryPosts={discoveryPetPosts}
            discoveryHasSameState={discoveryPetsSameState}
            isLoadingDiscovery={isLoadingDiscoveryPets}
            onOpenCitySelector={() => setIsCityModalOpen(true)}
            typeFilter={petTypeFilter}
            onChangeTypeFilter={setPetTypeFilter}
            onLoadMore={() => void handleLoadMorePetPosts()}
            onToggleSupport={handleToggleSupportPet}
            onOpenDetail={(post) => {
              setDeepLinkPetPost(post);
              setSelectedPetPostId(post.id);
            }}
            onOpenCreate={handleOpenCreatePetPost}
            pendingNewPosts={pendingNewPetPosts}
            onRevealNewPosts={handleRevealNewPetPosts}
          />
        )}

        {activeTab === 'stats' && (
          <StatsView
            city={selectedCity}
            stats={cityStats}
            isAggregatedFromCloud={isUsingAggregatedStats}
            petStats={petCityStats}
            isPetStatsAggregated={isUsingAggregatedPetStats}
            officialSponsors={citySponsors.filter((s) => s.isOfficialSponsor === true)}
            onTrackSponsorClick={handleTrackSponsorClick}
            onTrackSponsorImpression={handleTrackSponsorImpression}
          />
        )}
      </main>

      {/* Responsive Auto-Hiding Bottom Dock — Deep Teal Frame */}
      <nav
        aria-label="Navegação inferior"
        className={`fixed bottom-0 left-0 right-0 z-40 bg-teal-950/95 backdrop-blur-md border-t border-teal-900 pb-safe md:bottom-4 md:left-1/2 md:-translate-x-1/2 md:right-auto md:w-[min(520px,calc(100vw-2rem))] md:rounded-2xl md:border md:border-teal-800/80 md:shadow-xl md:shadow-slate-950/25 md:pb-0 transition-all duration-250 ease-out ${
          isBottomNavVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-[calc(100%+2rem)] opacity-0 pointer-events-none'
        }`}
      >
        <div className="grid grid-cols-5 items-center h-[60px] max-w-xl mx-auto px-1 md:px-2">
          <button
            type="button"
            onClick={() => handleSelectBottomOrTopTab('feed')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
              activeTab === 'feed'
                ? 'text-emerald-300 font-semibold'
                : hasNewFeedActivity
                  ? 'text-rose-300 font-semibold hover:text-rose-200'
                  : 'text-teal-200/75 hover:text-white'
            }`}
          >
            <span className="relative inline-flex items-center justify-center">
              <Flame size={19} className={hasNewFeedActivity && activeTab !== 'feed' ? 'text-rose-400' : undefined} />
              {hasNewFeedActivity && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-teal-950"
                />
              )}
            </span>
            <span>Feed</span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectBottomOrTopTab('map')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
              activeTab === 'map'
                ? 'text-emerald-300 font-semibold'
                : 'text-teal-200/75 hover:text-white'
            }`}
          >
            <MapIcon size={19} />
            <span>Mapa</span>
          </button>

          {/* Central Prominent "+" CTA (adaptive when on Causa Animal tab) */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() =>
                activeTab === 'pets'
                  ? handleOpenCreatePetPost(petTypeFilter === 'rescue' ? 'rescue' : 'adoption')
                  : handleOpenCreateReport()
              }
              aria-label={
                activeTab === 'pets' ? 'Publicar na Causa Animal' : 'Reportar novo problema'
              }
              title={activeTab === 'pets' ? 'Publicar pet' : 'Reportar problema'}
              className={`-mt-4 w-12 h-12 sm:w-13 sm:h-13 rounded-2xl active:scale-95 text-white ring-4 ring-teal-950 shadow-lg flex items-center justify-center transition-all cursor-pointer ${
                activeTab === 'pets'
                  ? 'bg-teal-600 hover:bg-teal-500 shadow-teal-950/50'
                  : 'bg-orange-600 hover:bg-orange-500 shadow-orange-950/40'
              }`}
            >
              <Plus size={25} strokeWidth={2.5} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleSelectBottomOrTopTab('pets')}
            className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
              activeTab === 'pets'
                ? 'text-emerald-300 font-semibold'
                : shouldPulsePetsOnboarding
                  ? 'text-emerald-300 font-semibold'
                  : hasNewPetActivity
                    ? 'text-amber-300 font-semibold hover:text-amber-200'
                    : 'text-teal-200/75 hover:text-white'
            }`}
          >
            {shouldPulsePetsOnboarding && (
              <>
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1 inset-y-1 rounded-xl bg-emerald-400/20 motion-safe:animate-ping pointer-events-none"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-x-1 inset-y-1 rounded-xl bg-teal-900/90 ring-1 ring-emerald-400/60 motion-safe:animate-pulse pointer-events-none"
                />
              </>
            )}
            <span
              className={`relative inline-flex items-center justify-center ${
                shouldPulsePetsOnboarding ? 'motion-safe:animate-pulse' : ''
              }`}
            >
              <PawPrint
                size={19}
                className={
                  shouldPulsePetsOnboarding
                    ? 'text-emerald-300'
                    : hasNewPetActivity && activeTab !== 'pets'
                      ? 'text-amber-300'
                      : undefined
                }
              />
              {!shouldPulsePetsOnboarding && hasNewPetActivity && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-teal-950"
                />
              )}
            </span>
            <span className={`relative ${shouldPulsePetsOnboarding ? 'motion-safe:animate-pulse' : ''}`}>
              Pets
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectBottomOrTopTab('stats')}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
              activeTab === 'stats'
                ? 'text-emerald-300 font-semibold'
                : 'text-teal-200/75 hover:text-white'
            }`}
          >
            <BarChart3 size={19} />
            <span className="truncate max-w-full px-0.5">Dados</span>
          </button>
        </div>
      </nav>

      {/* Collapsed Right-Edge Beta Feedback Tab */}
      {IS_BETA_FEEDBACK_ENABLED && !showBetaBanner && !isFeedbackModalOpen && (
        <button
          type="button"
          onClick={() => setIsFeedbackModalOpen(true)}
          aria-label="Abrir formulário de feedback e relato de erros"
          title="Reportar erro, sugerir melhorias ou avaliar o app"
          className="fixed right-0 top-1/3 z-30 min-w-[36px] sm:min-w-[40px] py-3 px-1.5 rounded-l-xl bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white shadow-lg shadow-amber-900/20 border border-r-0 border-amber-500 flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-1"
        >
          <MessageSquarePlus size={15} className="shrink-0" />
          <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-bold tracking-wide whitespace-nowrap leading-none">
            Feedback
          </span>
        </button>
      )}

      {/* Modals */}
      <CitySelectorModal
        isOpen={isCityModalOpen}
        currentCity={selectedCity}
        savedCities={savedCities}
        reportCountsByCity={reportCountsByCity}
        onSelectCity={handleSelectCity}
        onUserCoordsDetected={updateUserCoords}
        onClose={() => setIsCityModalOpen(false)}
      />

      <CreateReportModal
        isOpen={isCreateModalOpen}
        currentCity={selectedCity}
        userCoords={userCoords}
        authorName={currentUser?.displayName}
        currentUserId={currentUser?.uid}
        allReports={allReports}
        confirmedIds={confirmedIds}
        onUserCoordsDetected={updateUserCoords}
        onClose={() => {
          setIsCreateModalOpen(false);
          setEditingReport(null);
        }}
        onSubmit={handleCreateReport}
        editingReport={editingReport}
        onUpdate={handleUpdateReport}
        onJoinPowerOutage={handleJoinPowerOutage}
        onOpenExistingReport={(report) => {
          setIsCreateModalOpen(false);
          setEditingReport(null);
          setSelectedReportId(report.id);
        }}
      />

      <ReportDetailModal
        key={selectedReport?.id ?? 'closed'}
        report={selectedReport}
        currentUser={currentUser}
        currentUserTier={currentUserCitizenTier}
        canModerateReport={
          selectedReport
            ? adminService.canOperatorAccessCity(adminAccess, selectedReport.cityId)
            : canModerateCurrentCity
        }
        isConfirmed={selectedReport ? confirmedIds.includes(selectedReport.id) : false}
        isConfirming={selectedReport ? confirmingReportIds.includes(selectedReport.id) : false}
        isResolutionConfirmed={
          selectedReport ? confirmedResolutionIds.includes(selectedReport.id) : false
        }
        onClose={() => setSelectedReportId(null)}
        onRequireAuth={requireAuth}
        onToggleConfirm={handleToggleConfirmReport}
        onAddComment={handleAddComment}
        onSubmitResolution={handleSubmitResolution}
        onConfirmResolution={handleConfirmResolution}
        onJoinPowerOutage={handleJoinPowerOutage}
        onEditReport={handleOpenEditReport}
        onDeleteReport={handleDeleteReport}
      />

      <AuthPromptModal
        isOpen={isAuthModalOpen}
        currentCity={selectedCity}
        actionReason={authPromptReason}
        pendingVerificationEmail={pendingVerificationEmail}
        onClearPendingVerification={() => setPendingVerificationEmail(null)}
        onOpenLegal={setLegalModalTab}
        onClose={() => {
          setIsAuthModalOpen(false);
          setAuthPromptReason(null);
          pendingAuthCallbackRef.current = null;
        }}
        onSuccess={handleAuthSuccess}
      />

      <ProfileModal
        key={currentUser?.uid ?? 'signed-out'}
        isOpen={isProfileModalOpen}
        initialSection={profileInitialSection}
        profile={currentUser}
        currentCity={selectedCity}
        userReports={userReports}
        confirmedCount={confirmedIds.length}
        supportsGivenCount={totalSupportsGivenCount}
        isAdmin={isAdmin}
        isSuperAdmin={isSuperAdmin}
        onOpenAdmin={() => setIsAdminModalOpen(true)}
        onOpenFeedback={
          IS_BETA_FEEDBACK_ENABLED ? () => setIsFeedbackModalOpen(true) : undefined
        }
        onOpenLegal={setLegalModalTab}
        onClose={() => {
          setIsProfileModalOpen(false);
          setProfileInitialSection('main');
        }}
        onProfileUpdated={handleProfileUpdated}
        onSelectReport={(rep) => {
          setDeepLinkReport(rep);
          setSelectedReportId(rep.id);
        }}
        onSelectPetPost={(postId, cachedPost) => {
          void handleSelectPetPostById(postId, cachedPost);
        }}
        onPreviewMedalToast={(tier) => {
          setIsProfileModalOpen(false);
          setActiveTab('feed');
          setCelebratingMedalTier(tier);
        }}
        onSignOut={handleSignOut}
        onAccountDeleted={() => {
          setIsProfileModalOpen(false);
          setIsAdminModalOpen(false);
          setCurrentUser(null);
          setPendingVerificationEmail(null);
          setAdminAccess(null);
          setCloudConfirmedIds([]);
          setCloudConfirmedResolutionIds([]);
          setSupportedPetIds([]);
          pendingAuthCallbackRef.current = null;
          setAccountDeletedNotice(true);
        }}
      />

      <CreatePetPostModal
        isOpen={isCreatePetModalOpen}
        initialMode={createPetInitialMode}
        currentCity={selectedCity}
        userCoords={userCoords}
        userId={currentUser?.uid}
        authorName={currentUser?.displayName}
        onUserCoordsDetected={updateUserCoords}
        onClose={() => {
          setIsCreatePetModalOpen(false);
          setEditingPetPost(null);
        }}
        onSubmit={handleCreatePetPost}
        editingPost={editingPetPost}
        onUpdate={handleUpdatePetPost}
      />

      <PetPostDetailModal
        key={selectedPetPost?.id ?? 'pet-closed'}
        post={selectedPetPost}
        currentUser={currentUser}
        currentUserTier={currentUserCitizenTier}
        isOperator={Boolean(adminAccess)}
        isSupported={selectedPetPost ? supportedPetIds.includes(selectedPetPost.id) : false}
        onClose={() => setSelectedPetPostId(null)}
        onRequireAuth={requireAuth}
        onToggleSupport={handleToggleSupportPet}
        onEditPost={handleOpenEditPetPost}
        onShareTracked={(postId, nextShareCount) => {
          setDeepLinkPetPost((prev) =>
            prev && prev.id === postId ? { ...prev, shareCount: nextShareCount } : prev
          );
          setPetPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, shareCount: nextShareCount } : p))
          );
          setExtraPetPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, shareCount: nextShareCount } : p))
          );
          setDiscoveryPetPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, shareCount: nextShareCount } : p))
          );
        }}
        onPostUpdated={(updated) => {
          setDeepLinkPetPost((prev) => (prev && prev.id === updated.id ? updated : prev));
          setPetPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          setExtraPetPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          setDiscoveryPetPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        }}
        onPostDeleted={(postId) => {
          setDeepLinkPetPost((prev) => (prev && prev.id === postId ? null : prev));
          setPetPosts((prev) => prev.filter((p) => p.id !== postId));
          setExtraPetPosts((prev) => prev.filter((p) => p.id !== postId));
          setDiscoveryPetPosts((prev) => prev.filter((p) => p.id !== postId));
          setSupportedPetIds((prev) => prev.filter((id) => id !== postId));
          setSelectedPetPostId(null);
        }}
      />

      <AdminDashboardModal
        isOpen={isAdmin && isAdminModalOpen}
        initialTab={adminInitialTab}
        currentCity={selectedCity}
        currentUser={currentUser}
        adminAccess={adminAccess}
        allReports={allReports}
        cityStatsDoc={cloudCityStatsDoc}
        sponsors={adminCloudSponsors}
        launchConfig={launchConfig}
        onClose={() => {
          setIsAdminModalOpen(false);
          setAdminInitialTab(undefined);
        }}
        onSponsorsChanged={() => {
          void loadCloudSponsors(selectedCity.id, selectedCity.state);
          void loadAdminSponsors(selectedCity.id, adminAccess);
        }}
        onOpenReportDetail={(report) => {
          setDeepLinkReport(report);
          setSelectedReportId(report.id);
        }}
      />

      <NotificationsModal
        isOpen={isNotificationsModalOpen}
        notifications={notifications}
        hasMore={hasMoreNotifications}
        isLoadingMore={isLoadingMoreNotifications}
        onLoadMore={() => void handleLoadMoreNotifications()}
        onClose={() => setIsNotificationsModalOpen(false)}
        onSelectNotification={handleSelectNotification}
        onMarkAllRead={() =>
          currentUser ? markAllNotificationsRead(currentUser.uid, notifications) : Promise.resolve()
        }
        onDeleteNotification={(id) =>
          currentUser ? deleteNotification(currentUser.uid, id) : Promise.resolve()
        }
        onClearRead={() =>
          currentUser ? clearReadNotifications(currentUser.uid, notifications) : Promise.resolve()
        }
        onOpenSettings={() => {
          setIsNotificationsModalOpen(false);
          setProfileInitialSection('notifications');
          setIsProfileModalOpen(true);
        }}
      />

      <LegalModal
        isOpen={legalModalTab !== null}
        initialTab={legalModalTab ?? 'terms'}
        onClose={() => setLegalModalTab(null)}
      />

      <BetaFeedbackModal
        isOpen={isFeedbackModalOpen}
        currentUser={currentUser}
        currentCity={selectedCity}
        activeTab={activeTab}
        isLaunchBannerEnabled={launchConfig.showLaunchTestBanner}
        onClose={() => setIsFeedbackModalOpen(false)}
        onRequireAuth={requireAuth}
      />

      <AffiliateReferralModal
        isOpen={isReferralModalOpen}
        currentUser={currentUser}
        currentCity={selectedCity}
        prefilledCode={referralPrefillCode}
        onSuccess={() => {
          if (currentUser) {
            markReferralPromptCompleted(currentUser.uid);
          }
          clearPendingReferralCode();
          setShouldShowReferralPrompt(false);
          setIsReferralModalOpen(false);
        }}
        onDismiss={() => {
          if (currentUser) {
            markReferralPromptCompleted(currentUser.uid);
          }
          clearPendingReferralCode();
          setShouldShowReferralPrompt(false);
          setIsReferralModalOpen(false);
        }}
      />

      <CitizenMedalToast
        tier={celebratingMedalTier}
        onDismiss={() => setCelebratingMedalTier(null)}
        onViewProfile={() => {
          setCelebratingMedalTier(null);
          setProfileInitialSection('main');
          setIsProfileModalOpen(true);
        }}
      />

      {confirmErrorNotice && (
        <div
          role="alert"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-2rem)] sm:max-w-md rounded-2xl bg-red-50 border border-red-300 px-4 py-2.5 shadow-lg flex items-center gap-2.5 text-xs font-semibold text-red-950"
        >
          <AlertTriangle size={15} className="text-red-700 shrink-0" />
          <span className="leading-snug">{confirmErrorNotice}</span>
          <button
            type="button"
            onClick={() => setConfirmErrorNotice(null)}
            aria-label="Fechar aviso"
            className="min-h-[28px] min-w-[28px] rounded-lg text-red-800 hover:bg-red-100 flex items-center justify-center shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <OfflineIndicator onRetryFirestore={handleRetryFirestore} />
    </div>
  );
}
