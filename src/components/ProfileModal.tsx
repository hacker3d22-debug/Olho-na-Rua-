import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  Info,
  Landmark,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageSquarePlus,
  PawPrint,
  RefreshCw,
  RotateCcw,
  Save,
  Share2,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { formatDateBR } from '../constants/categories';
import { PET_INTEREST_STATUS_META, PET_STATUS_META } from '../constants/pets';
import {
  adminService,
  generateVerificationChallengeCode,
  isVerifiedAccountExpired,
} from '../services/adminService';
import {
  deleteCurrentUserAccountAndData,
  getCurrentUserAuthProviders,
  updateUserProfile,
} from '../services/authService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { BRAZIL_STATES, getIbgeCitiesByState } from '../services/ibgeCitiesService';
import {
  disableDevicePushNotifications,
  getNotificationDeviceStatus,
  LocalPushDeviceState,
  mergeNotificationPrefs,
  playAdminNotificationSound,
  registerDeviceForPushNotifications,
  saveUserNotificationPreferences,
  showLocalNotification,
  verifyLocalPushDeviceRegistered,
} from '../services/notificationService';
import { uploadImageAsset, validateImageFile } from '../services/imageService';
import { petService } from '../services/petService';
import { storageService } from '../services/storageService';
import {
  CITIZEN_BADGE_TEST_EVENT,
  CITIZEN_TIER_DEFINITIONS,
  clearCitizenBadgeTestReset,
  computeCitizenBadgeProgress,
  getCitizenBadgeTestBaseline,
  resetCitizenBadgeForTest,
} from '../utils/citizenBadges';
import {
  buildAppShareUrl,
  copyAppShareLink,
  shareAppWithNeighbors,
} from '../utils/shareApp';
import {
  CitizenTierNumber,
  CityInfo,
  CivicReport,
  NeighborhoodAlertMode,
  PetInterest,
  PetPost,
  UserNotificationPreferences,
  UserProfile,
  VerificationRequest,
  VerifiedAccount,
  VerifiedAccountType,
} from '../types/report';
import { CitizenTierCrestSvg, CitizenTierEmblem } from './CitizenTierEmblem';
import { LegalTab, OFFICIAL_SUPPORT_EMAIL } from './LegalModal';
import { UserAvatar } from './UserAvatar';
import { VerifiedBadgePill } from './VerifiedBadgePill';

interface ProfileModalProps {
  isOpen: boolean;
  initialSection?: 'main' | 'notifications';
  profile: UserProfile | null;
  currentCity: CityInfo;
  userReports: CivicReport[];
  confirmedCount: number;
  supportsGivenCount?: number;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  onOpenAdmin?: () => void;
  onOpenFeedback?: () => void;
  onOpenLegal?: (tab: LegalTab) => void;
  onClose: () => void;
  onProfileUpdated: (updated: UserProfile) => void;
  onSelectReport: (report: CivicReport) => void;
  onSelectPetPost?: (postId: string, cachedPost?: PetPost) => void;
  onPreviewMedalToast?: (tier: CitizenTierNumber) => void;
  onSignOut: () => void | Promise<void>;
  onAccountDeleted?: () => void;
}

const ToggleSwitchVisual: React.FC<{
  checked: boolean;
  disabled?: boolean;
  loading?: boolean;
}> = ({ checked, disabled = false, loading = false }) => (
  <span
    aria-hidden="true"
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ${
      checked ? 'bg-teal-600' : 'bg-slate-300'
    } ${disabled ? 'opacity-55' : ''}`}
  >
    <span
      className={`inline-flex h-5 w-5 transform items-center justify-center rounded-full bg-white shadow-xs transition-transform duration-200 ${
        checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
      }`}
    >
      {loading && <Loader2 size={11} className="animate-spin text-teal-700" />}
    </span>
  </span>
);

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  initialSection = 'main',
  profile,
  currentCity,
  userReports,
  confirmedCount,
  supportsGivenCount,
  isAdmin = false,
  isSuperAdmin = false,
  onOpenAdmin,
  onOpenFeedback,
  onOpenLegal,
  onClose,
  onProfileUpdated,
  onSelectReport,
  onSelectPetPost,
  onPreviewMedalToast,
  onSignOut,
  onAccountDeleted,
}) => {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [neighborhood, setNeighborhood] = useState(profile?.neighborhood ?? '');
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState<string | undefined>(
    profile?.photoUrl
  );
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);
  const [cloudAuthoredReports, setCloudAuthoredReports] = useState<CivicReport[] | null>(null);
  const [isLoadingAuthoredReports, setIsLoadingAuthoredReports] = useState(false);
  const [cloudAuthoredPets, setCloudAuthoredPets] = useState<PetPost[]>([]);
  const [mySubmittedPetInterests, setMySubmittedPetInterests] = useState<PetInterest[]>([]);
  const [isLoadingPetActivity, setIsLoadingPetActivity] = useState(false);
  const [showAllCitizenTiers, setShowAllCitizenTiers] = useState(false);
  const [badgeTestTick, setBadgeTestTick] = useState(0);

  const [showDeleteZone, setShowDeleteZone] = useState(false);
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [showSignOutConfirm, setShowSignOutConfirm] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [activeSection, setActiveSection] = useState<'main' | 'notifications'>(initialSection);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);

  const [notifPrefs, setNotifPrefs] = useState<UserNotificationPreferences>(() =>
    mergeNotificationPrefs(profile?.notificationPrefs)
  );
  const [isSavingPrefs, setIsSavingPrefs] = useState(false);
  const [prefsSavedNotice, setPrefsSavedNotice] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [isConfiguringPush, setIsConfiguringPush] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [soundTestNotice, setSoundTestNotice] = useState(false);
  const [deviceStatusTick, setDeviceStatusTick] = useState(0);
  const [localDevicePushState, setLocalDevicePushState] = useState<
    LocalPushDeviceState | 'checking'
  >('checking');
  const [isTestingScreenNotif, setIsTestingScreenNotif] = useState(false);
  const [appShareFeedback, setAppShareFeedback] = useState<'shared' | 'copied' | 'error' | null>(
    null
  );

  // Institutional Verification state
  const [verifiedAccount, setVerifiedAccount] = useState<VerifiedAccount | null>(null);
  const [verificationRequest, setVerificationRequest] = useState<VerificationRequest | null>(null);
  const [isLoadingVerification, setIsLoadingVerification] = useState(false);
  const [showVerificationForm, setShowVerificationForm] = useState(false);
  const [verifType, setVerifType] = useState<VerifiedAccountType>('municipal');
  const [verifEntityName, setVerifEntityName] = useState('');
  const [verifBadgeLabel, setVerifBadgeLabel] = useState('Prefeitura Municipal');
  const [verifStateUf, setVerifStateUf] = useState(currentCity.state || 'SP');
  const [verifCityId, setVerifCityId] = useState(currentCity.id);
  const [verifCitiesList, setVerifCitiesList] = useState<CityInfo[]>([]);
  const [verifDocumentInfo, setVerifDocumentInfo] = useState('');
  const [verifRequestedValidUntil, setVerifRequestedValidUntil] = useState('2028-12-31');
  const [verifEvidenceLink, setVerifEvidenceLink] = useState('');
  const [verifJustification, setVerifJustification] = useState('');
  const [verifChallengeCode, setVerifChallengeCode] = useState<string>(() =>
    generateVerificationChallengeCode()
  );
  const [copiedVerifCode, setCopiedVerifCode] = useState(false);
  const [verifDocFiles, setVerifDocFiles] = useState<File[]>([]);
  const [verifDocPreviews, setVerifDocPreviews] = useState<string[]>([]);
  const verifDocPreviewsRef = useRef<string[]>([]);
  const [isSubmittingVerif, setIsSubmittingVerif] = useState(false);
  const [verifError, setVerifError] = useState<string | null>(null);
  const [verifSuccess, setVerifSuccess] = useState<string | null>(null);

  useEffect(() => {
    verifDocPreviewsRef.current = verifDocPreviews;
  }, [verifDocPreviews]);

  useEffect(() => {
    return () => {
      verifDocPreviewsRef.current.forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
    };
  }, []);

  useEffect(() => {
    setNotifPrefs(mergeNotificationPrefs(profile?.notificationPrefs));
  }, [profile?.uid, profile?.notificationPrefs]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveSection(initialSection);
    setPushFeedback(null);
    setPrefsError(null);
    setDeviceStatusTick((t) => t + 1);

    const refreshStatus = () => setDeviceStatusTick((t) => t + 1);
    window.addEventListener('focus', refreshStatus);
    document.addEventListener('visibilitychange', refreshStatus);

    let permStatus: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          permStatus = status;
          status.addEventListener('change', refreshStatus);
        })
        .catch(() => undefined);
    }

    return () => {
      window.removeEventListener('focus', refreshStatus);
      document.removeEventListener('visibilitychange', refreshStatus);
      permStatus?.removeEventListener('change', refreshStatus);
    };
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (!isOpen || !profile?.uid) return;
    let cancelled = false;
    setLocalDevicePushState('checking');
    void verifyLocalPushDeviceRegistered(profile.uid).then((state) => {
      if (!cancelled) {
        setLocalDevicePushState(state);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, profile?.uid, deviceStatusTick, isConfiguringPush]);

  useEffect(() => {
    modalBodyRef.current?.scrollTo({ top: 0 });
  }, [activeSection]);

  useEffect(() => {
    if (!isOpen || !profile) return;
    setDisplayName(profile.displayName ?? '');
    setNeighborhood(profile.neighborhood ?? '');
    setPendingPhotoFile(null);
    setPendingPhotoPreview(profile.photoUrl);
    setPhotoRemoved(false);
    setPhotoError(null);
    setSaveError(null);
    setVerifError(null);
    setVerifSuccess(null);
    setShowSignOutConfirm(false);
    setIsSigningOut(false);
  }, [isOpen, profile?.uid, profile?.displayName, profile?.neighborhood, profile?.photoUrl]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void getIbgeCitiesByState(verifStateUf).then((list) => {
      if (cancelled) return;
      setVerifCitiesList(list);
      if (list.length > 0 && !list.some((c) => c.id === verifCityId)) {
        const currentMatch = list.find((c) => c.id === currentCity.id);
        setVerifCityId(currentMatch ? currentMatch.id : list[0].id);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, verifStateUf, currentCity.id, verifCityId]);

  useEffect(() => {
    return () => {
      if (pendingPhotoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(pendingPhotoPreview);
      }
    };
  }, [pendingPhotoPreview]);

  useEffect(() => {
    if (!isOpen || !profile?.uid) {
      return;
    }
    let cancelled = false;
    setIsLoadingAuthoredReports(true);
    setIsLoadingPetActivity(true);
    setIsLoadingVerification(true);

    storageService
      .fetchUserAuthoredReports(profile.uid, 50)
      .then((list) => {
        if (!cancelled) {
          setCloudAuthoredReports(list);
        }
      })
      .catch(() => {
        // Fallback silently to in-memory userReports
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingAuthoredReports(false);
        }
      });

    Promise.all([
      petService.fetchUserAuthoredPetPosts(profile.uid, 30).catch(() => []),
      petService.fetchMySubmittedPetInterests(profile.uid, 30).catch(() => []),
    ])
      .then(([authoredPets, interests]) => {
        if (!cancelled) {
          setCloudAuthoredPets(authoredPets);
          setMySubmittedPetInterests(interests);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingPetActivity(false);
        }
      });

    Promise.all([
      adminService.getMyVerifiedAccount(profile.uid),
      adminService.getMyVerificationRequest(profile.uid),
    ])
      .then(([acc, req]) => {
        if (cancelled) return;
        setVerifiedAccount(acc);
        setVerificationRequest(req);
        if (req && req.status === 'rejected') {
          setVerifType(req.type);
          setVerifEntityName(req.entityName);
          setVerifBadgeLabel(req.badgeLabel);
          setVerifStateUf(req.cityState || currentCity.state);
          setVerifCityId(req.cityId);
          setVerifDocumentInfo(req.documentInfo);
          setVerifRequestedValidUntil(req.requestedValidUntil || '2028-12-31');
          setVerifEvidenceLink(req.evidenceLink || '');
          setVerifJustification(req.justification);
        } else if (!req) {
          setVerifStateUf(currentCity.state || 'SP');
          setVerifCityId(currentCity.id);
          setVerifRequestedValidUntil('2028-12-31');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingVerification(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, profile?.uid, currentCity.id, currentCity.state]);

  const displayedUserReports = useMemo(() => {
    const merged = new Map<string, CivicReport>();
    userReports.forEach((rep) => merged.set(rep.id, rep));
    (cloudAuthoredReports ?? []).forEach((rep) => merged.set(rep.id, rep));
    return Array.from(merged.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [userReports, cloudAuthoredReports]);

  useEffect(() => {
    const onBadgeTestChange = () => setBadgeTestTick((v) => v + 1);
    window.addEventListener(CITIZEN_BADGE_TEST_EVENT, onBadgeTestChange);
    return () => window.removeEventListener(CITIZEN_BADGE_TEST_EVENT, onBadgeTestChange);
  }, []);

  const isBadgeTestResetActive = useMemo(
    () => Boolean(isSuperAdmin && profile?.uid && getCitizenBadgeTestBaseline(profile.uid)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isSuperAdmin, profile?.uid, badgeTestTick]
  );

  const citizenBadgeProgress = useMemo(
    () =>
      computeCitizenBadgeProgress({
        uid: profile?.uid,
        serverBadge: profile?.citizenBadge,
        userReports: displayedUserReports,
        userPetPosts: cloudAuthoredPets,
        supportsGivenCount: supportsGivenCount ?? confirmedCount,
        createdAt: profile?.createdAt,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      profile?.uid,
      profile?.citizenBadge,
      profile?.createdAt,
      displayedUserReports,
      cloudAuthoredPets,
      supportsGivenCount,
      confirmedCount,
      badgeTestTick,
    ]
  );

  const deviceStatus = useMemo(
    () => getNotificationDeviceStatus(),
    // Re-evaluate browser permission when modal reopens, tab regains focus, or user retries
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deviceStatusTick, isOpen, isConfiguringPush]
  );

  if (!isOpen || !profile) return null;

  const { hasPasswordProvider, hasGoogleProvider } = getCurrentUserAuthProviders();
  const requiresPasswordForDelete = hasPasswordProvider && !hasGoogleProvider;

  const getFriendlyDeleteError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';

    switch (code) {
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Senha atual incorreta. Confira e tente novamente.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Confirmação com Google cancelada. Nenhum dado foi removido.';
      case 'auth/popup-blocked':
        return 'O navegador bloqueou o pop-up do Google para confirmar sua identidade.';
      case 'auth/user-mismatch':
        return 'Você selecionou outra conta Google. Selecione a mesma conta conectada para confirmar.';
      case 'auth/requires-recent-login':
        return 'Por segurança, entre novamente na conta antes de concluir a exclusão.';
      case 'auth/too-many-requests':
        return 'Muitas tentativas seguidas. Aguarde alguns instantes antes de tentar novamente.';
      default:
        return getFriendlyErrorMessage(
          err,
          'Não foi possível concluir a exclusão agora. Tente novamente em instantes.'
        );
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (!confirmDeleteChecked) {
      setDeleteError('Marque a caixa de confirmação para continuar.');
      return;
    }
    if ((requiresPasswordForDelete || (hasPasswordProvider && deletePassword.trim())) && !deletePassword.trim()) {
      setDeleteError('Informe sua senha atual para confirmar a exclusão.');
      return;
    }

    setIsDeletingAccount(true);
    setDeleteError(null);
    try {
      await deleteCurrentUserAccountAndData({
        password: deletePassword.trim() ? deletePassword : undefined,
      });
      if (onAccountDeleted) {
        onAccountDeleted();
      } else {
        onClose();
      }
    } catch (err) {
      setDeleteError(getFriendlyDeleteError(err));
    } finally {
      setIsDeletingAccount(false);
    }
  };

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(profile.uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleSelectAvatarPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    setSaveError(null);
    try {
      validateImageFile(file);
      if (pendingPhotoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(pendingPhotoPreview);
      }
      setPendingPhotoFile(file);
      setPendingPhotoPreview(URL.createObjectURL(file));
      setPhotoRemoved(false);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Não foi possível selecionar a foto.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveAvatarPhoto = () => {
    setPhotoError(null);
    setSaveError(null);
    if (pendingPhotoPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(pendingPhotoPreview);
    }
    setPendingPhotoFile(null);
    setPendingPhotoPreview(undefined);
    setPhotoRemoved(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      setSaveError('Informe um nome de exibição válido.');
      return;
    }
    setIsSaving(true);
    setSavedNotice(false);
    setSaveError(null);
    setPhotoError(null);
    try {
      const cleanName = displayName.trim();
      const cleanNeighborhood = neighborhood.trim();

      let photoUrlUpdate: string | null | undefined = undefined;
      let resolvedPhotoUrl = profile.photoUrl;

      if (pendingPhotoFile) {
        const uploaded = await uploadImageAsset(pendingPhotoFile, {
          folder: 'avatars',
          userId: profile.uid,
        });
        photoUrlUpdate = uploaded.url;
        resolvedPhotoUrl = uploaded.url;
      } else if (photoRemoved) {
        photoUrlUpdate = null;
        resolvedPhotoUrl = undefined;
      }

      const syncRes = await updateUserProfile(profile.uid, {
        displayName: cleanName,
        photoUrl: photoUrlUpdate,
        neighborhood: cleanNeighborhood,
        homeCityId: currentCity.id,
        homeState: currentCity.state,
      });

      setPendingPhotoFile(null);
      setPhotoRemoved(false);
      setPendingPhotoPreview(resolvedPhotoUrl);

      setCloudAuthoredReports((prev) =>
        prev
          ? prev.map((rep) =>
              rep.authorId === profile.uid
                ? { ...rep, authorName: cleanName, authorPhotoUrl: resolvedPhotoUrl }
                : rep
            )
          : prev
      );
      setCloudAuthoredPets((prev) =>
        prev.map((pet) =>
          pet.authorId === profile.uid
            ? { ...pet, authorName: cleanName, authorPhotoUrl: resolvedPhotoUrl }
            : pet
        )
      );

      onProfileUpdated({
        ...profile,
        displayName: cleanName,
        photoUrl: resolvedPhotoUrl,
        neighborhood: cleanNeighborhood || undefined,
        homeCityId: currentCity.id,
        homeState: currentCity.state,
      });
      if (syncRes.reportsFailedCount > 0) {
        setSaveError(
          `Perfil salvo, mas ${syncRes.reportsFailedCount} ${
            syncRes.reportsFailedCount === 1 ? 'publicação antiga não pôde' : 'publicações antigas não puderam'
          } ser sincronizada(s) agora. Tente novamente ao recarregar.`
        );
      } else {
        setSavedNotice(true);
        window.setTimeout(() => setSavedNotice(false), 2500);
      }
    } catch (err) {
      setSaveError(
        getFriendlyErrorMessage(err, 'Não foi possível salvar as alterações do perfil.')
      );
    } finally {
      setIsSaving(false);
    }
  };

  const applyNotificationPrefsUpdate = async (next: UserNotificationPreferences) => {
    const previous = notifPrefs;
    setNotifPrefs(next);
    setPrefsError(null);
    setPrefsSavedNotice(false);
    setIsSavingPrefs(true);
    try {
      const saved = await saveUserNotificationPreferences(profile.uid, next);
      setNotifPrefs(saved);
      onProfileUpdated({
        ...profile,
        notificationPrefs: saved,
      });
      setPrefsSavedNotice(true);
      window.setTimeout(() => setPrefsSavedNotice(false), 2000);
    } catch (err) {
      setNotifPrefs(previous);
      setPrefsError(
        getFriendlyErrorMessage(err, 'Não foi possível salvar suas preferências de alerta.')
      );
    } finally {
      setIsSavingPrefs(false);
    }
  };

  const handleTogglePref = (
    key: keyof Omit<UserNotificationPreferences, 'neighborhoodAlerts' | 'pushEnabled'>
  ) => {
    void applyNotificationPrefsUpdate({
      ...notifPrefs,
      [key]: !notifPrefs[key],
    });
  };

  const handleSelectNeighborhoodMode = (mode: NeighborhoodAlertMode) => {
    if (notifPrefs.neighborhoodAlerts === mode) return;
    void applyNotificationPrefsUpdate({
      ...notifPrefs,
      neighborhoodAlerts: mode,
    });
  };

  const handleActivateThisDevicePush = async () => {
    if (isConfiguringPush) return;
    setIsConfiguringPush(true);
    setPrefsError(null);
    setPushFeedback(null);

    try {
      const result = await registerDeviceForPushNotifications(profile.uid, notifPrefs);
      if (
        (result.status === 'active' ||
          result.status === 'pending_vapid_key' ||
          result.status === 'local_only' ||
          result.status === 'denied') &&
        result.prefs
      ) {
        setNotifPrefs(result.prefs);
        onProfileUpdated({ ...profile, notificationPrefs: result.prefs });
      }
      setLocalDevicePushState(
        result.status === 'active'
          ? 'registered'
          : result.status === 'local_only' || result.status === 'pending_vapid_key'
            ? 'local_only'
            : 'unregistered'
      );
      setPushFeedback(result.message);
    } catch (err) {
      setPrefsError(
        getFriendlyErrorMessage(err, 'Não foi possível ativar notificações neste dispositivo.')
      );
    } finally {
      setIsConfiguringPush(false);
      setDeviceStatusTick((t) => t + 1);
    }
  };

  const handleToggleDevicePush = async () => {
    if (isConfiguringPush) return;
    const latestStatus = getNotificationDeviceStatus();
    if (
      notifPrefs.pushEnabled &&
      latestStatus.permission === 'granted' &&
      localDevicePushState !== 'unregistered'
    ) {
      setIsConfiguringPush(true);
      setPrefsError(null);
      setPushFeedback(null);
      try {
        const updated = await disableDevicePushNotifications(profile.uid, notifPrefs);
        setNotifPrefs(updated);
        onProfileUpdated({ ...profile, notificationPrefs: updated });
        setLocalDevicePushState('unregistered');
        setPushFeedback('Notificações na tela deste dispositivo foram desativadas.');
      } catch (err) {
        setPrefsError(
          getFriendlyErrorMessage(err, 'Não foi possível desativar notificações neste dispositivo.')
        );
      } finally {
        setIsConfiguringPush(false);
        setDeviceStatusTick((t) => t + 1);
      }
      return;
    }

    await handleActivateThisDevicePush();
  };

  const handleTestScreenNotification = async () => {
    if (isTestingScreenNotif) return;
    setIsTestingScreenNotif(true);
    setPrefsError(null);
    setPushFeedback(null);
    try {
      const shown = await showLocalNotification({
        title: 'Teste de alerta · Olho na Rua',
        body: 'Se você está vendo este aviso, as notificações na tela deste aparelho estão funcionando.',
        tag: `olhonarua-test-${Date.now()}`,
        renotify: true,
      });
      if (shown) {
        setPushFeedback(
          'Aviso de teste disparado! Confira a barra de notificações do seu aparelho.'
        );
      } else {
        setPrefsError(
          'O navegador bloqueou ou não exibiu o aviso de teste. Confira as permissões do site e do celular.'
        );
      }
    } finally {
      setIsTestingScreenNotif(false);
    }
  };

  const handleTestAdminSound = () => {
    const played = playAdminNotificationSound();
    if (played) {
      setSoundTestNotice(true);
      window.setTimeout(() => setSoundTestNotice(false), 2000);
    } else {
      setPrefsError('Seu navegador bloqueou o áudio automático nesta aba.');
    }
  };

  const DEFAULT_BADGE_BY_TYPE: Record<VerifiedAccountType, string> = {
    municipal: 'Prefeitura Municipal',
    mandate: 'Vereador(a) · Mandato 2025–2028',
    ngo: 'ONG Parceira',
    expert: 'Especialista',
  };

  const VERIF_TYPE_GUIDANCE: Record<
    VerifiedAccountType,
    {
      entityLabel: string;
      entityPlaceholder: string;
      docLabel: string;
      docPlaceholder: string;
      photoInstruction: string;
      challengeTip: string;
    }
  > = {
    municipal: {
      entityLabel: 'Nome da Prefeitura ou Secretaria',
      entityPlaceholder: 'Ex: Prefeitura Municipal / Secretaria de Obras',
      docLabel: 'CNPJ do órgão + matrícula ou portaria',
      docPlaceholder: 'Ex: CNPJ 00.000.000/0001-00 · Matrícula 12345',
      photoInstruction:
        'Envie 1 a 2 fotos nítidas: crachá funcional, portaria/diário oficial de nomeação ou ofício timbrado ao lado do código.',
      challengeTip:
        'Escreva o código à mão em um papel ao lado do crachá/portaria ou inclua no ofício timbrado.',
    },
    mandate: {
      entityLabel: 'Nome parlamentar e cargo (sem partido/slogan)',
      entityPlaceholder: 'Ex: Vereador(a) Carlos Silva · Câmara Municipal',
      docLabel: 'Diploma do TRE / Crachá da Câmara',
      docPlaceholder: 'Ex: Diploma TRE 2024 · Câmara Municipal',
      photoInstruction:
        'Envie 1 a 2 fotos nítidas do Diploma do TRE, carteira parlamentar ou crachá da Câmara/Assembleia ao lado de um papel com o código abaixo.',
      challengeTip:
        'Escreva o código à mão em um papel ao lado do Diploma do TRE ou crachá legislativo (cubra CPF/RG se desejar).',
    },
    ngo: {
      entityLabel: 'Nome da ONG ou Grupo Protetor',
      entityPlaceholder: 'Ex: ONG Patas Unidas / Instituto Vida',
      docLabel: 'CNPJ ou Estatuto Social + responsável',
      docPlaceholder: 'Ex: CNPJ 00.000.000/0001-00 · Diretoria',
      photoInstruction:
        'Envie 1 a 2 fotos: Cartão CNPJ/Ata de posse ou tela da conta oficial da ONG junto a um papel com o código abaixo.',
      challengeTip:
        'Fotografe o documento ou o painel oficial da ONG ao lado de um papel manuscrito com este código para provar posse real.',
    },
    expert: {
      entityLabel: 'Nome Completo ou Título Profissional',
      entityPlaceholder: 'Ex: Dra. Ana Costa · Médica Veterinária',
      docLabel: 'Registro profissional (CRMV, CREA, OAB, etc.)',
      docPlaceholder: 'Ex: CRMV-SP 12345 / CREA-MG 98765',
      photoInstruction:
        'Envie 1 a 2 fotos da carteira do conselho profissional (CRMV, OAB, CREA) ao lado de um papel com o código abaixo.',
      challengeTip:
        'Escreva o código em um papel e fotografe junto à sua carteira funcional (cubra dados sensíveis como CPF/RG se desejar).',
    },
  };

  const activeVerifGuidance = VERIF_TYPE_GUIDANCE[verifType];
  const normalizedProfileEmail = profile.email?.trim().toLowerCase() ?? '';
  const isGovBrAccountEmail = normalizedProfileEmail.endsWith('.gov.br');
  const isLegBrAccountEmail = normalizedProfileEmail.endsWith('.leg.br');
  const isVerifiedExpired = isVerifiedAccountExpired(verifiedAccount);

  const handleSelectVerifType = (nextType: VerifiedAccountType) => {
    setVerifType(nextType);
    const currentIsDefault = Object.values(DEFAULT_BADGE_BY_TYPE).includes(verifBadgeLabel.trim());
    if (!verifBadgeLabel.trim() || currentIsDefault) {
      setVerifBadgeLabel(DEFAULT_BADGE_BY_TYPE[nextType]);
    }
  };

  const handleCopyVerifCode = async () => {
    try {
      await navigator.clipboard.writeText(verifChallengeCode);
      setCopiedVerifCode(true);
      window.setTimeout(() => setCopiedVerifCode(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleSelectVerifPhotos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    if (selectedFiles.length === 0) return;
    setVerifError(null);

    const remainingSlots = 2 - verifDocFiles.length;
    if (remainingSlots <= 0) {
      setVerifError('Você já anexou o limite máximo de 2 fotos comprobatórias.');
      e.target.value = '';
      return;
    }

    const acceptedFiles: File[] = [];
    const acceptedPreviews: string[] = [];
    for (const file of selectedFiles.slice(0, remainingSlots)) {
      try {
        validateImageFile(file);
        acceptedFiles.push(file);
        acceptedPreviews.push(URL.createObjectURL(file));
      } catch (err) {
        setVerifError(
          err instanceof Error ? err.message : 'Arquivo inválido. Selecione uma foto (JPG, PNG ou WebP).'
        );
      }
    }

    if (acceptedFiles.length > 0) {
      setVerifDocFiles((prev) => [...prev, ...acceptedFiles].slice(0, 2));
      setVerifDocPreviews((prev) => [...prev, ...acceptedPreviews].slice(0, 2));
    }
    if (selectedFiles.length > remainingSlots) {
      setVerifError('Apenas até 2 fotos podem ser anexadas por solicitação.');
    }
    e.target.value = '';
  };

  const handleRemoveVerifPhoto = (index: number) => {
    const previewToRemove = verifDocPreviews[index];
    if (previewToRemove?.startsWith('blob:')) {
      URL.revokeObjectURL(previewToRemove);
    }
    setVerifDocFiles((prev) => prev.filter((_, idx) => idx !== index));
    setVerifDocPreviews((prev) => prev.filter((_, idx) => idx !== index));
    setVerifError(null);
  };

  const clearVerifDocDrafts = () => {
    verifDocPreviews.forEach((url) => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    });
    setVerifDocFiles([]);
    setVerifDocPreviews([]);
  };

  const handleSubmitVerificationRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setVerifError(null);
    setVerifSuccess(null);

    const selectedCity =
      verifCitiesList.find((c) => c.id === verifCityId) ??
      (verifCityId === currentCity.id ? currentCity : null);

    if (!selectedCity) {
      setVerifError('Selecione o município vinculado à instituição.');
      return;
    }

    if (verifDocFiles.length === 0) {
      setVerifError(
        'Anexe pelo menos 1 foto comprobatória legível junto ao código de verificação.'
      );
      return;
    }

    setIsSubmittingVerif(true);
    try {
      const uploadedPhotos: string[] = [];
      for (const file of verifDocFiles.slice(0, 2)) {
        const result = await uploadImageAsset(file, {
          folder: 'verification_docs',
          userId: profile.uid,
        });
        uploadedPhotos.push(result.url);
      }

      const savedReq = await adminService.submitVerificationRequest(profile, {
        type: verifType,
        entityName: verifEntityName,
        badgeLabel: verifBadgeLabel,
        cityId: selectedCity.id,
        cityName: selectedCity.name,
        cityState: selectedCity.state,
        documentInfo: verifDocumentInfo,
        requestedValidUntil: verifType === 'mandate' ? verifRequestedValidUntil : undefined,
        verificationCode: verifChallengeCode,
        documentPhotos: uploadedPhotos,
        evidenceLink: verifEvidenceLink.trim() || undefined,
        justification: verifJustification,
      });
      clearVerifDocDrafts();
      setVerifChallengeCode(generateVerificationChallengeCode());
      setVerificationRequest(savedReq);
      setShowVerificationForm(false);
      setVerifSuccess(
        'Solicitação e documentos enviados com sigilo! O Super Admin Nacional irá analisar seus dados.'
      );
    } catch (err) {
      setVerifError(
        getFriendlyErrorMessage(err, 'Não foi possível enviar sua solicitação de verificação agora.')
      );
    } finally {
      setIsSubmittingVerif(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          {activeSection === 'notifications' ? (
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setActiveSection('main')}
                aria-label="Voltar ao perfil"
                className="min-h-[40px] min-w-[40px] -ml-1.5 rounded-xl text-slate-600 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-colors"
              >
                <ArrowLeft size={19} />
              </button>
              <div className="min-w-0">
                <h2 id="profile-modal-title" className="text-base font-bold text-slate-900 truncate">
                  Notificações
                </h2>
              </div>
            </div>
          ) : (
            <h2 id="profile-modal-title" className="text-base font-bold text-slate-900">
              Meu Perfil de Morador
            </h2>
          )}
          <button
            type="button"
            onClick={onClose}
            disabled={isDeletingAccount}
            aria-label="Fechar perfil"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50 flex items-center justify-center shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div ref={modalBodyRef} className="p-5 space-y-5 overflow-y-auto flex-1">
          {activeSection === 'notifications' ? (
            <div className="space-y-4">
              {/* Top sync status bar */}
              {(isSavingPrefs || prefsSavedNotice) && (
                <div className="flex justify-end">
                  {isSavingPrefs ? (
                    <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                      <Loader2 size={12} className="animate-spin" />
                      Salvando...
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-emerald-700 inline-flex items-center gap-1">
                      <Check size={12} />
                      Salvo
                    </span>
                  )}
                </div>
              )}

              {/* Primary Switches: App Alerts Master + Device Push */}
              <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                <button
                  type="button"
                  role="switch"
                  aria-checked={notifPrefs.enabled}
                  onClick={() => handleTogglePref('enabled')}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                        notifPrefs.enabled
                          ? 'bg-teal-50 border-teal-200 text-teal-700'
                          : 'bg-slate-100 border-slate-200 text-slate-500'
                      }`}
                    >
                      {notifPrefs.enabled ? <Bell size={16} /> : <BellOff size={16} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-slate-900">
                        Receber notificações
                      </span>
                      <span className="block text-[11px] text-slate-500 leading-snug">
                        {notifPrefs.enabled
                          ? 'Escolha abaixo o que deseja acompanhar'
                          : 'Ligue para escolher quais avisos receber'}
                      </span>
                    </span>
                  </span>
                  <ToggleSwitchVisual checked={notifPrefs.enabled} />
                </button>

                {notifPrefs.enabled && (
                  <div className="bg-slate-50/50">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={
                        notifPrefs.pushEnabled &&
                        deviceStatus.permission === 'granted' &&
                        localDevicePushState !== 'unregistered'
                      }
                      disabled={isConfiguringPush}
                      onClick={handleToggleDevicePush}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-100/60 disabled:opacity-70 transition-colors"
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                            notifPrefs.pushEnabled &&
                            deviceStatus.permission === 'granted' &&
                            localDevicePushState === 'registered'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          <Smartphone size={16} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900">
                            Notificações na tela do aparelho
                          </span>
                          <span className="block text-[11px] text-slate-500 leading-snug mt-0.5">
                            {isConfiguringPush
                              ? 'Configurando este aparelho...'
                              : deviceStatus.permission === 'denied'
                                ? 'Bloqueado no navegador. Libere nas configurações do site.'
                                : notifPrefs.pushEnabled && deviceStatus.permission === 'granted'
                                  ? localDevicePushState === 'checking'
                                    ? 'Verificando registro deste aparelho...'
                                    : localDevicePushState === 'unregistered'
                                      ? 'Ligado na conta, mas este aparelho ainda não foi ativado'
                                      : localDevicePushState === 'local_only'
                                        ? 'Ativo com o app aberto · Segundo plano indisponível aqui'
                                        : deviceStatus.hasVapidKey
                                          ? 'Ativadas na tela mesmo com o app fechado'
                                          : 'Permissão salva · Push em segundo plano pendente'
                                  : 'Mostrar avisos na barra do celular ou PC'}
                          </span>
                        </span>
                      </span>
                      <ToggleSwitchVisual
                        checked={
                          notifPrefs.pushEnabled &&
                          deviceStatus.permission === 'granted' &&
                          localDevicePushState !== 'unregistered'
                        }
                        disabled={deviceStatus.permission === 'denied'}
                        loading={isConfiguringPush}
                      />
                    </button>

                    {notifPrefs.pushEnabled &&
                      deviceStatus.permission === 'granted' &&
                      localDevicePushState === 'unregistered' && (
                        <div className="px-4 pb-3">
                          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 space-y-2">
                            <p className="text-[11px] text-amber-950 leading-relaxed">
                              Este navegador ou endereço ainda não registrou um token de push neste aparelho.
                            </p>
                            <button
                              type="button"
                              disabled={isConfiguringPush}
                              onClick={handleActivateThisDevicePush}
                              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-[11px] font-semibold text-white transition-colors"
                            >
                              <RefreshCw size={12} className={isConfiguringPush ? 'animate-spin' : ''} />
                              <span>Ativar neste aparelho agora</span>
                            </button>
                          </div>
                        </div>
                      )}

                    {deviceStatus.permission === 'granted' && notifPrefs.pushEnabled && (
                      <div className="px-4 pb-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isTestingScreenNotif}
                          onClick={handleTestScreenNotification}
                          className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 text-[11px] font-semibold text-slate-700 transition-colors"
                        >
                          <Bell size={12} className="text-teal-700" />
                          <span>
                            {isTestingScreenNotif ? 'Enviando teste...' : 'Testar aviso na tela'}
                          </span>
                        </button>
                        {localDevicePushState === 'local_only' && (
                          <button
                            type="button"
                            disabled={isConfiguringPush}
                            onClick={handleActivateThisDevicePush}
                            className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-white border border-teal-200 hover:bg-teal-50 disabled:opacity-60 text-[11px] font-semibold text-teal-800 transition-colors"
                          >
                            <RefreshCw size={12} className={isConfiguringPush ? 'animate-spin' : ''} />
                            <span>Tentar ativar em 2º plano</span>
                          </button>
                        )}
                      </div>
                    )}

                    {deviceStatus.isIos && !deviceStatus.isStandalonePwa && (
                      <div className="px-4 pb-3">
                        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
                          No iPhone/iPad, toque em <strong>Compartilhar → Adicionar à Tela de Início</strong> no Safari para ativar avisos na tela.
                        </p>
                      </div>
                    )}

                    {deviceStatus.isEmbeddedIframe && deviceStatus.permission !== 'granted' && (
                      <div className="px-4 pb-3">
                        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 space-y-2">
                          <p className="text-[11px] text-amber-950 leading-relaxed">
                            O app está em uma janela incorporada (preview), onde o navegador bloqueia a permissão de notificações.
                          </p>
                          <a
                            href={typeof window !== 'undefined' ? window.location.href : '/'}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-amber-900 hover:bg-amber-950 text-white text-[11px] font-semibold transition-colors"
                          >
                            <ExternalLink size={12} />
                            <span>Abrir app em nova aba para ativar</span>
                          </a>
                        </div>
                      </div>
                    )}

                    {!deviceStatus.isEmbeddedIframe &&
                      deviceStatus.permission === 'denied' &&
                      !(deviceStatus.isIos && !deviceStatus.isStandalonePwa) && (
                        <div className="px-4 pb-3">
                          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 space-y-2">
                            <p className="text-[11px] font-semibold text-amber-950">
                              Permissão bloqueada neste navegador
                            </p>
                            <p className="text-[11px] text-amber-900 leading-relaxed">
                              {deviceStatus.isAndroid
                                ? 'Toque no ícone de cadeado/ajustes ao lado do endereço lá em cima → Permissões → Notificações → Permitir.'
                                : deviceStatus.isIos
                                  ? 'Abra Ajustes do iPhone → Olho na Rua (ou Safari) → Notificações → Permitir.'
                                  : 'Clique no ícone de cadeado ou ajustes ao lado do endereço do site lá em cima → Notificações → Permitir.'}
                            </p>
                            <button
                              type="button"
                              disabled={isConfiguringPush}
                              onClick={handleToggleDevicePush}
                              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-white border border-amber-300 hover:bg-amber-100/70 disabled:opacity-60 text-[11px] font-semibold text-amber-950 transition-colors"
                            >
                              <RefreshCw size={12} className={isConfiguringPush ? 'animate-spin' : ''} />
                              <span>Já liberei, tentar ativar agora</span>
                            </button>
                          </div>
                        </div>
                      )}

                    {pushFeedback && (
                      <div className="px-4 pb-3">
                        <p className="text-[11px] font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 leading-relaxed">
                          {pushFeedback}
                        </p>
                      </div>
                    )}

                    {prefsError && (
                      <div className="px-4 pb-3">
                        <p role="alert" className="text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                          {prefsError}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Granular preferences (collapsed completely when notifications are OFF) */}
              {notifPrefs.enabled && (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                      O que você quer receber
                    </p>
                    <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={notifPrefs.reportActivity}
                        onClick={() => handleTogglePref('reportActivity')}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900">
                            Atividade nas minhas publicações
                          </span>
                          <span className="block text-[11px] text-slate-500 leading-snug">
                            Apoios, confirmações e comentários nos seus relatos
                          </span>
                        </span>
                        <ToggleSwitchVisual checked={notifPrefs.reportActivity} />
                      </button>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={notifPrefs.resolutionUpdates}
                        onClick={() => handleTogglePref('resolutionUpdates')}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900">
                            Problemas resolvidos
                          </span>
                          <span className="block text-[11px] text-slate-500 leading-snug">
                            Quando uma ocorrência sua ou apoiada receber solução
                          </span>
                        </span>
                        <ToggleSwitchVisual checked={notifPrefs.resolutionUpdates} />
                      </button>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={notifPrefs.feedbackUpdates}
                        onClick={() => handleTogglePref('feedbackUpdates')}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900">
                            Retorno de feedback enviado
                          </span>
                          <span className="block text-[11px] text-slate-500 leading-snug">
                            Quando sua sugestão ou relato de erro for respondido
                          </span>
                        </span>
                        <ToggleSwitchVisual checked={notifPrefs.feedbackUpdates} />
                      </button>

                      <div className="px-4 py-3 space-y-2.5">
                        <div>
                          <p className="text-xs font-semibold text-slate-900">
                            Novos problemas no meu bairro
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {neighborhood.trim() || profile.neighborhood
                              ? `Monitorando "${(neighborhood.trim() || profile.neighborhood || '').trim()}"`
                              : 'Informe seu "Bairro principal" no perfil para receber alertas locais.'}
                          </p>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Alertas do bairro">
                          {(
                            [
                              { id: 'off', label: 'Desativado' },
                              { id: 'urgent_only', label: 'Só urgentes' },
                              { id: 'all', label: 'Todos' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleSelectNeighborhoodMode(opt.id)}
                              className={`min-h-[36px] px-2 rounded-xl text-[11px] font-semibold border transition-colors ${
                                notifPrefs.neighborhoodAlerts === opt.id
                                  ? 'bg-teal-700 border-teal-700 text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Admin-only notification controls */}
                  {isAdmin && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 px-1">
                        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          <Shield size={12} className="text-teal-700 shrink-0" />
                          <span>Alertas da Equipe</span>
                        </span>
                        <button
                          type="button"
                          onClick={handleTestAdminSound}
                          className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Volume2 size={12} className="text-teal-700" />
                          <span>{soundTestNotice ? 'Som tocado!' : 'Testar som'}</span>
                        </button>
                      </div>

                      <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={notifPrefs.adminSoundEnabled}
                          onClick={() => handleTogglePref('adminSoundEnabled')}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                        >
                          <span className="text-xs font-medium text-slate-900">
                            Som ao chegar alerta no painel
                          </span>
                          <ToggleSwitchVisual checked={notifPrefs.adminSoundEnabled} />
                        </button>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={notifPrefs.adminModerationAlerts}
                          onClick={() => handleTogglePref('adminModerationAlerts')}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                        >
                          <span className="text-xs font-medium text-slate-900">
                            Novas denúncias na fila de moderação
                          </span>
                          <ToggleSwitchVisual checked={notifPrefs.adminModerationAlerts} />
                        </button>

                        {isSuperAdmin && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={notifPrefs.adminFeedbackAlerts}
                            onClick={() => handleTogglePref('adminFeedbackAlerts')}
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                          >
                            <span className="text-xs font-medium text-slate-900">
                              Novos feedbacks e erros de testes
                            </span>
                            <ToggleSwitchVisual checked={notifPrefs.adminFeedbackAlerts} />
                          </button>
                        )}

                        <button
                          type="button"
                          role="switch"
                          aria-checked={notifPrefs.adminUrgentReportAlerts}
                          onClick={() => handleTogglePref('adminUrgentReportAlerts')}
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
                        >
                          <span className="text-xs font-medium text-slate-900">
                            Ocorrências urgentes na minha área
                          </span>
                          <ToggleSwitchVisual checked={notifPrefs.adminUrgentReportAlerts} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!notifPrefs.enabled && prefsError && (
                <p role="alert" className="text-xs font-medium text-red-700 px-1">
                  {prefsError}
                </p>
              )}
            </div>
          ) : (
            <>
          {/* Header identity */}
          <div className="space-y-2">
            <div className="flex items-center gap-3.5">
              <div className="relative shrink-0">
                <UserAvatar
                  src={pendingPhotoPreview}
                  name={displayName.trim() || profile.displayName}
                  size="md"
                  className="w-16 h-16 text-lg"
                />
                <label
                  className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-slate-900 hover:bg-teal-700 text-white border-2 border-white flex items-center justify-center cursor-pointer shadow-xs transition-colors"
                  title="Alterar foto de perfil"
                >
                  <Camera size={13} />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleSelectAvatarPhoto}
                    className="sr-only"
                    aria-label="Alterar foto de perfil"
                  />
                </label>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="text-base font-bold text-slate-900 truncate">{profile.displayName}</p>
                  {verifiedAccount && !isVerifiedExpired && (
                    <VerifiedBadgePill
                      badgeType={verifiedAccount.type}
                      label={verifiedAccount.badgeLabel}
                      size="xs"
                    />
                  )}
                </div>
                {profile.email && (
                  <p className="text-xs text-slate-500 flex items-center gap-1 truncate">
                    <Lock size={12} className="text-slate-400 shrink-0" />
                    <span className="truncate">{profile.email} (privado)</span>
                  </p>
                )}
                <p className="text-xs text-teal-700 font-medium mt-0.5 flex items-center gap-1">
                  <MapPin size={12} />
                  <span>
                    {profile.neighborhood ? `${profile.neighborhood} · ` : ''}
                    {currentCity.name} - {currentCity.state}
                  </span>
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-3">
                  <label className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer">
                    Alterar foto
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleSelectAvatarPhoto}
                      className="sr-only"
                    />
                  </label>
                  {pendingPhotoPreview && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatarPhoto}
                      className="text-[11px] font-medium text-slate-500 hover:text-red-700 transition-colors"
                    >
                      Remover foto
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyUid}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-teal-700 transition-colors"
                    title="Copiar seu identificador de conta"
                  >
                    {copiedUid ? (
                      <>
                        <Check size={11} className="text-emerald-600" />
                        <span className="text-emerald-700 font-sans font-semibold">UID copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy size={11} />
                        <span>UID: {profile.uid.slice(0, 12)}...</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            {(pendingPhotoFile || photoRemoved) && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5">
                {pendingPhotoFile
                  ? 'Nova foto selecionada. Toque em "Salvar perfil" abaixo para aplicar.'
                  : 'Foto removida. Toque em "Salvar perfil" abaixo para confirmar.'}
              </p>
            )}
            {photoError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {photoError}
              </p>
            )}
          </div>

          {/* Participation counters */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500">Ocorrências publicadas</p>
              <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
                {displayedUserReports.length}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <p className="text-xs text-slate-500">Apoios confirmados</p>
              <p className="text-xl font-bold text-teal-700 tabular-nums mt-0.5">
                {confirmedCount}
              </p>
            </div>
          </div>

          {/* Jornada Cívica — Civic Participation Emblems */}
          <section
            aria-label="Emblema e nível de participação cívica"
            className={`rounded-2xl border p-4 space-y-3.5 ${citizenBadgeProgress.definition.showcaseSurfaceClass} ${citizenBadgeProgress.definition.showcaseBorderClass}`}
          >
            {(() => {
              const isDarkTier = citizenBadgeProgress.currentTier === 5;
              const { definition, nextDefinition, tenureLabel, stats, progressPercent, blockingHint } =
                citizenBadgeProgress;
              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CitizenTierEmblem tier={definition.tier} variant="showcase" />
                      <div className="min-w-0">
                        <p
                          className={`text-[11px] font-semibold uppercase tracking-wide ${
                            isDarkTier ? 'text-amber-300' : 'text-teal-700'
                          }`}
                        >
                          Emblema de Participação · {tenureLabel}
                        </p>
                        <h3
                          className={`text-base font-bold leading-tight truncate ${
                            isDarkTier ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {definition.title}
                        </h3>
                        <p
                          className={`text-xs leading-snug mt-0.5 ${
                            isDarkTier ? 'text-slate-300' : 'text-slate-600'
                          }`}
                        >
                          {definition.subtitle}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums pt-0.5 ${
                      isDarkTier ? 'text-slate-200' : 'text-slate-700'
                    }`}
                  >
                    <span>
                      <strong className="font-semibold">{stats.impactScore}</strong> pts de impacto
                    </span>
                    <span className={isDarkTier ? 'text-slate-400' : 'text-slate-400'}>·</span>
                    <span>
                      <strong className="font-semibold">{stats.validPostsCount}</strong>{' '}
                      {stats.validPostsCount === 1 ? 'publicação' : 'publicações'}
                    </span>
                    <span className={isDarkTier ? 'text-slate-400' : 'text-slate-400'}>·</span>
                    <span>
                      <strong className="font-semibold">{stats.resolvedCount}</strong>{' '}
                      {stats.resolvedCount === 1 ? 'solução' : 'soluções'}
                    </span>
                  </div>

                  {nextDefinition ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            isDarkTier ? 'text-amber-200' : 'text-slate-700'
                          }`}
                        >
                          Próximo nível: {nextDefinition.title}
                        </span>
                        <span
                          className={`font-semibold tabular-nums ${
                            isDarkTier ? 'text-amber-300' : 'text-teal-700'
                          }`}
                        >
                          {progressPercent}%
                        </span>
                      </div>
                      <div
                        className={`h-2 w-full rounded-full overflow-hidden ${
                          isDarkTier ? 'bg-slate-800' : 'bg-slate-200/80'
                        }`}
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${definition.progressBarClass}`}
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                      {blockingHint && (
                        <p
                          className={`text-[11px] leading-relaxed ${
                            isDarkTier ? 'text-slate-300' : 'text-slate-600'
                          }`}
                        >
                          {blockingHint}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs font-medium text-amber-200 flex items-center gap-1.5">
                      <CheckCircle2 size={14} className="text-amber-400 shrink-0" />
                      <span>Nível máximo cívico conquistado na comunidade.</span>
                    </p>
                  )}

                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => setShowAllCitizenTiers((prev) => !prev)}
                      aria-expanded={showAllCitizenTiers}
                      className={`min-h-[44px] w-full px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                        isDarkTier
                          ? 'border-slate-700 bg-slate-800/70 text-slate-100 hover:bg-slate-800'
                          : 'border-slate-200/90 bg-white/85 text-slate-700 hover:bg-white'
                      }`}
                    >
                      <span>Ver todos os níveis e critérios</span>
                      <ChevronDown
                        size={15}
                        className={`transition-transform duration-200 ${
                          showAllCitizenTiers ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {showAllCitizenTiers && (
                      <div
                        className={`mt-2.5 divide-y rounded-xl border overflow-hidden ${
                          isDarkTier
                            ? 'divide-slate-800 border-slate-700 bg-slate-900/70'
                            : 'divide-slate-100 border-slate-200/80 bg-white'
                        }`}
                      >
                        {CITIZEN_TIER_DEFINITIONS.filter((t) => t.tier >= 1).map((tierDef) => {
                          const achieved = citizenBadgeProgress.currentTier >= tierDef.tier;
                          const isCurrent = citizenBadgeProgress.currentTier === tierDef.tier;
                          return (
                            <div
                              key={tierDef.tier}
                              className={`px-3 py-2.5 flex items-start gap-2.5 ${
                                isCurrent
                                  ? isDarkTier
                                    ? 'bg-slate-800/70'
                                    : 'bg-teal-50/55'
                                  : ''
                              }`}
                            >
                              <CitizenTierCrestSvg
                                tier={tierDef.tier}
                                className={`w-6 h-6 shrink-0 mt-0.5 ${
                                  achieved ? '' : 'opacity-45 grayscale'
                                }`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`text-xs font-bold ${
                                      isDarkTier
                                        ? achieved
                                          ? 'text-white'
                                          : 'text-slate-400'
                                        : achieved
                                        ? 'text-slate-900'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {tierDef.title}
                                  </span>
                                  <span
                                    className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                                      achieved
                                        ? isDarkTier
                                          ? 'text-amber-300'
                                          : 'text-emerald-700'
                                        : isDarkTier
                                        ? 'text-slate-400'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {achieved ? 'Conquistado' : tierDef.tenureLabel}
                                  </span>
                                </div>
                                <p
                                  className={`text-[11px] tabular-nums mt-0.5 ${
                                    isDarkTier ? 'text-slate-300' : 'text-slate-500'
                                  }`}
                                >
                                  {tierDef.minPosts} {tierDef.minPosts === 1 ? 'pub.' : 'pubs.'} ·{' '}
                                  {tierDef.minImpactScore} pts
                                  {tierDef.minResolved > 0
                                    ? ` · ${tierDef.minResolved} ${
                                        tierDef.minResolved === 1 ? 'solução' : 'soluções'
                                      }`
                                    : ''}
                                  {tierDef.minAccountDays > 0
                                    ? ` · ${tierDef.tenureLabel}`
                                    : ' · Estreia'}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {isSuperAdmin && (
                    <div
                      className={`pt-3 border-t space-y-2 ${
                        isDarkTier ? 'border-slate-700/80' : 'border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-semibold ${
                            isDarkTier ? 'text-amber-300' : 'text-slate-700'
                          }`}
                        >
                          Teste de exibição da medalha (Super Admin)
                        </span>
                      </div>
                      {isBadgeTestResetActive && (
                        <p
                          className={`text-[11px] leading-snug ${
                            isDarkTier ? 'text-amber-200' : 'text-teal-800'
                          }`}
                        >
                          Contagem zerada para teste neste navegador. Publique uma nova ocorrência
                          ou pet para ver a medalha aparecer no feed, ou restaure quando quiser.
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {isBadgeTestResetActive ? (
                          <button
                            type="button"
                            onClick={() => clearCitizenBadgeTestReset(profile.uid)}
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isDarkTier
                                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                                : 'border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100'
                            }`}
                          >
                            <RotateCcw size={14} />
                            <span>Restaurar contagem real</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              resetCitizenBadgeForTest(
                                profile.uid,
                                supportsGivenCount ?? confirmedCount,
                                [
                                  ...displayedUserReports.map((r) => r.id),
                                  ...cloudAuthoredPets.map((p) => p.id),
                                ]
                              )
                            }
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isDarkTier
                                ? 'border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <RotateCcw size={14} />
                            <span>Zerar contagem para testar</span>
                          </button>
                        )}

                        {onPreviewMedalToast && (
                          <button
                            type="button"
                            onClick={() =>
                              onPreviewMedalToast(
                                citizenBadgeProgress.currentTier > 0
                                  ? citizenBadgeProgress.currentTier
                                  : 1
                              )
                            }
                            className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                              isDarkTier
                                ? 'border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Eye size={14} />
                            <span>Visualizar no feed</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </section>

          {isAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAdmin();
              }}
              className="w-full min-h-[46px] px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-between gap-3 shadow-xs transition-colors"
            >
              <span className="flex items-center gap-2.5">
                <Shield size={16} className="text-teal-400 shrink-0" />
                <span>Abrir Painel Administrativo</span>
              </span>
              <ChevronRight size={16} className="text-slate-400 shrink-0" />
            </button>
          )}

          {/* Edit profile form */}
          <form onSubmit={handleSaveProfile} className="space-y-3 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold text-slate-700">Dados públicos exibidos no feed</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="profile-name" className="block text-[11px] font-medium text-slate-600">
                  Nome de exibição
                </label>
                <input
                  id="profile-name"
                  type="text"
                  maxLength={80}
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="profile-neighborhood"
                  className="block text-[11px] font-medium text-slate-600"
                >
                  Bairro principal (opcional)
                </label>
                <input
                  id="profile-neighborhood"
                  type="text"
                  maxLength={80}
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  placeholder="Ex: Pinheiros"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>

            {saveError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {saveError}
              </p>
            )}

            <div className="flex items-center justify-between gap-2">
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Save size={14} />
                <span>{isSaving ? 'Salvando...' : 'Salvar perfil'}</span>
              </button>

              {savedNotice && (
                <span className="text-xs font-medium text-emerald-700 inline-flex items-center gap-1">
                  <Check size={14} />
                  Perfil atualizado
                </span>
              )}
            </div>
          </form>

          {/* Institutional Verification Section */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck size={15} className="text-teal-700 shrink-0" />
                <h3 className="text-xs font-semibold text-slate-800">
                  Selo Institucional e Verificação
                </h3>
              </div>
              {isLoadingVerification && (
                <Loader2 size={13} className="text-slate-400 animate-spin" />
              )}
            </div>

            {verifSuccess && (
              <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                {verifSuccess}
              </p>
            )}

            {verifiedAccount && !isVerifiedExpired ? (
              <div
                className={`rounded-2xl border p-3.5 space-y-2 ${
                  verifiedAccount.type === 'mandate'
                    ? 'border-violet-200 bg-violet-50/50'
                    : 'border-teal-200 bg-teal-50/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <VerifiedBadgePill
                    badgeType={verifiedAccount.type}
                    label={verifiedAccount.badgeLabel}
                    size="sm"
                  />
                  <span className="text-[11px] text-slate-500">
                    Desde {formatDateBR(verifiedAccount.verifiedAt)}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-900">{verifiedAccount.entityName}</p>
                {verifiedAccount.validUntil && (
                  <p className="text-[11px] font-semibold text-violet-900 flex items-center gap-1.5">
                    <Calendar size={12} className="text-violet-700 shrink-0" />
                    <span>
                      Mandato válido até {formatDateBR(verifiedAccount.validUntil)} — encerra
                      automaticamente ao fim da legislatura.
                    </span>
                  </p>
                )}
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {verifiedAccount.type === 'municipal'
                    ? `Selo municipal ativo para a cidade (${verifiedAccount.cityId}). Seus comentários e publicações nesta cidade recebem destaque oficial automático.`
                    : verifiedAccount.type === 'mandate'
                      ? 'Selo parlamentar ativo exclusivamente para fiscalização e encaminhamentos (sem poder administrativo ou de moderação).'
                      : 'Selo verificado ativo. Seus comentários e publicações recebem identificação verificada automaticamente.'}
                </p>
              </div>
            ) : verificationRequest?.status === 'pending' ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-900">
                    Solicitação de selo em análise
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-bold text-amber-900">
                    Pendente
                  </span>
                </div>
                <p className="text-xs font-semibold text-slate-800">
                  {verificationRequest.entityName} · {verificationRequest.badgeLabel}
                </p>
                <p className="text-[11px] text-slate-600">
                  {verificationRequest.cityName} - {verificationRequest.cityState} · Doc:{' '}
                  {verificationRequest.documentInfo}
                  {verificationRequest.requestedValidUntil
                    ? ` · Término previsto: ${verificationRequest.requestedValidUntil.split('-').reverse().join('/')}`
                    : ''}
                  {verificationRequest.verificationCode
                    ? ` · Código: ${verificationRequest.verificationCode}`
                    : ''}
                </p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Enviada em {formatDateBR(verificationRequest.createdAt)}. Suas fotos comprobatórias
                  estão protegidas para análise exclusiva do Super Admin e serão excluídas após a decisão.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {verifiedAccount && isVerifiedExpired && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                        <Landmark size={14} className="text-amber-700 shrink-0" />
                        <span>Mandato encerrado — selo desativado automaticamente</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-bold text-amber-900">
                        Expirado
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-900 leading-relaxed">
                      O selo <strong>{verifiedAccount.badgeLabel}</strong> expirou em{' '}
                      {verifiedAccount.validUntil ? formatDateBR(verifiedAccount.validUntil) : 'fim do mandato'}.
                      Se você foi reeleito(a) ou assumiu novo mandato, envie nova comprovação abaixo para renovar.
                    </p>
                  </div>
                )}

                {verificationRequest?.status === 'rejected' && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-rose-900">
                        Solicitação anterior recusada
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 border border-rose-300 text-[10px] font-bold text-rose-900">
                        Recusada
                      </span>
                    </div>
                    {verificationRequest.reviewNote && (
                      <p className="text-[11px] text-rose-800">
                        Motivo informado: {verificationRequest.reviewNote}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-600">
                      Você pode corrigir as informações, anexar novas fotos e reenviar para nova análise.
                    </p>
                  </div>
                )}

                {!showVerificationForm ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">
                        Representa Prefeitura, Mandato Eletivo, ONG ou é Especialista?
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        Solicite um selo verificado enviando comprovação documental para destacar respostas oficiais na sua cidade.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (isVerifiedExpired) {
                          setVerifType('mandate');
                          setVerifBadgeLabel(DEFAULT_BADGE_BY_TYPE.mandate);
                        }
                        setVerifChallengeCode(generateVerificationChallengeCode());
                        setShowVerificationForm(true);
                        setVerifError(null);
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      {isVerifiedExpired
                        ? 'Renovar mandato'
                        : verificationRequest?.status === 'rejected'
                          ? 'Corrigir e reenviar'
                          : 'Solicitar selo'}
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={handleSubmitVerificationRequest}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900">
                        Pedido de Selo Verificado
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowVerificationForm(false)}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800"
                      >
                        Cancelar
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Tipo de selo">
                      {(
                        [
                          { id: 'municipal', label: 'Prefeitura / Órgão' },
                          { id: 'mandate', label: 'Vereador / Mandato' },
                          { id: 'ngo', label: 'ONG / Protetora' },
                          { id: 'expert', label: 'Especialista' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectVerifType(opt.id)}
                          className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-semibold transition-colors ${
                            verifType === opt.id
                              ? opt.id === 'mandate'
                                ? 'bg-violet-700 border-violet-700 text-white'
                                : 'bg-teal-700 border-teal-700 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {verifType === 'municipal' && (
                      <div
                        className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-[11px] leading-relaxed ${
                          isGovBrAccountEmail
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {isGovBrAccountEmail ? (
                          <CheckCircle2 size={14} className="text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <Info size={14} className="text-amber-700 shrink-0 mt-0.5" />
                        )}
                        <span>
                          {isGovBrAccountEmail
                            ? `E-mail institucional .gov.br reconhecido (${profile.email}). Isso agiliza a confirmação oficial da prefeitura.`
                            : `Sua conta usa um e-mail comum (${profile.email || 'sem domínio .gov.br'}). Anexe foto legível do crachá, portaria ou ofício com o código abaixo para comprovar o vínculo.`}
                        </span>
                      </div>
                    )}

                    {verifType === 'mandate' && (
                      <div className="space-y-2">
                        <div
                          className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-[11px] leading-relaxed ${
                            isLegBrAccountEmail || isGovBrAccountEmail
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                              : 'border-violet-200 bg-violet-50 text-violet-950'
                          }`}
                        >
                          {isLegBrAccountEmail || isGovBrAccountEmail ? (
                            <CheckCircle2 size={14} className="text-emerald-700 shrink-0 mt-0.5" />
                          ) : (
                            <Landmark size={14} className="text-violet-700 shrink-0 mt-0.5" />
                          )}
                          <span>
                            {isLegBrAccountEmail || isGovBrAccountEmail
                              ? `E-mail legislativo/oficial reconhecido (${profile.email}). Anexe seu Diploma do TRE ou crachá com o código abaixo.`
                              : `Regras do selo parlamentar: proibido sigla partidária, número de urna ou slogan eleitoral no nome/selo. Sem poder de moderação e com expiração automática ao término do mandato.`}
                          </span>
                        </div>

                        <div className="rounded-xl border border-violet-200 bg-white p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label
                              htmlFor="verif-valid-until"
                              className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5"
                            >
                              <Calendar size={12} className="text-violet-700" />
                              <span>Data de término do mandato (expiração automática)</span>
                            </label>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setVerifRequestedValidUntil('2028-12-31')}
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                  verifRequestedValidUntil === '2028-12-31'
                                    ? 'bg-violet-700 border-violet-700 text-white'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                31/12/2028 (Vereador)
                              </button>
                              <button
                                type="button"
                                onClick={() => setVerifRequestedValidUntil('2027-01-31')}
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                  verifRequestedValidUntil === '2027-01-31'
                                    ? 'bg-violet-700 border-violet-700 text-white'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                31/01/2027 (Deputado)
                              </button>
                            </div>
                          </div>
                          <input
                            id="verif-valid-until"
                            type="date"
                            required
                            value={verifRequestedValidUntil}
                            onChange={(e) => setVerifRequestedValidUntil(e.target.value)}
                            className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-600"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="verif-entity-name"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          {activeVerifGuidance.entityLabel}
                        </label>
                        <input
                          id="verif-entity-name"
                          type="text"
                          required
                          minLength={2}
                          maxLength={100}
                          value={verifEntityName}
                          onChange={(e) => setVerifEntityName(e.target.value)}
                          placeholder={activeVerifGuidance.entityPlaceholder}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="verif-badge-label"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Rótulo sugerido no selo
                        </label>
                        <input
                          id="verif-badge-label"
                          type="text"
                          required
                          minLength={2}
                          maxLength={60}
                          value={verifBadgeLabel}
                          onChange={(e) => setVerifBadgeLabel(e.target.value)}
                          placeholder="Ex: Prefeitura Municipal"
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="verif-state"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Estado (UF)
                        </label>
                        <select
                          id="verif-state"
                          value={verifStateUf}
                          onChange={(e) => setVerifStateUf(e.target.value)}
                          className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        >
                          {BRAZIL_STATES.map((st) => (
                            <option key={st.uf} value={st.uf}>
                              {st.uf}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-span-2 space-y-1">
                        <label
                          htmlFor="verif-city"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Município de atuação
                        </label>
                        <select
                          id="verif-city"
                          value={verifCityId}
                          onChange={(e) => setVerifCityId(e.target.value)}
                          className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        >
                          {verifCitiesList.length === 0 ? (
                            <option value={currentCity.id}>
                              {currentCity.name} - {currentCity.state}
                            </option>
                          ) : (
                            verifCitiesList.map((city) => (
                              <option key={city.id} value={city.id}>
                                {city.name}
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="verif-doc-info"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          {activeVerifGuidance.docLabel}
                        </label>
                        <input
                          id="verif-doc-info"
                          type="text"
                          required
                          minLength={3}
                          maxLength={120}
                          value={verifDocumentInfo}
                          onChange={(e) => setVerifDocumentInfo(e.target.value)}
                          placeholder={activeVerifGuidance.docPlaceholder}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="verif-evidence-link"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Site oficial ou rede pública (opcional)
                        </label>
                        <input
                          id="verif-evidence-link"
                          type="url"
                          maxLength={300}
                          value={verifEvidenceLink}
                          onChange={(e) => setVerifEvidenceLink(e.target.value)}
                          placeholder="https://..."
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>

                    {/* Anti-fraud Challenge Code + Required Document Photos */}
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-bold text-indigo-950">
                            Código de Segurança Anti-Fraude
                          </p>
                          <p className="text-[11px] text-indigo-900 leading-snug">
                            {activeVerifGuidance.challengeTip}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5">
                          <span className="font-mono text-xs font-extrabold text-indigo-950 tracking-wider">
                            {verifChallengeCode}
                          </span>
                          <button
                            type="button"
                            onClick={handleCopyVerifCode}
                            className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 inline-flex items-center gap-1"
                            title="Copiar código de verificação"
                          >
                            {copiedVerifCode ? <Check size={12} /> : <Copy size={12} />}
                            <span>{copiedVerifCode ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-800">
                            Fotos comprobatórias obrigatórias ({verifDocFiles.length}/2)
                          </span>
                          {verifDocFiles.length < 2 && (
                            <label className="min-h-[34px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                              <ImagePlus size={13} />
                              <span>Anexar foto</span>
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                onChange={handleSelectVerifPhotos}
                                className="sr-only"
                              />
                            </label>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {activeVerifGuidance.photoInstruction}
                        </p>

                        {verifDocPreviews.length > 0 && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            {verifDocPreviews.map((previewUrl, idx) => (
                              <div
                                key={`${previewUrl}-${idx}`}
                                className="relative rounded-xl overflow-hidden border border-slate-200 bg-white aspect-[4/3]"
                              >
                                <img
                                  src={previewUrl}
                                  alt={`Documento comprobatório ${idx + 1}`}
                                  className="w-full h-full object-cover"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleRemoveVerifPhoto(idx)}
                                  aria-label={`Remover foto ${idx + 1}`}
                                  className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/80 hover:bg-rose-700 text-white flex items-center justify-center"
                                >
                                  <X size={12} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <p className="text-[10px] text-slate-600 flex items-start gap-1.5 leading-snug pt-0.5">
                        <Lock size={11} className="text-slate-500 shrink-0 mt-0.5" />
                        <span>
                          <strong>Sigilo (LGPD):</strong> As fotos ficam visíveis apenas para o
                          Super Admin Nacional e são <strong>apagadas automaticamente</strong> logo
                          após a aprovação ou recusa.
                        </span>
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="verif-justification"
                        className="block text-[11px] font-medium text-slate-600"
                      >
                        Comprovação / vínculo oficial
                      </label>
                      <textarea
                        id="verif-justification"
                        required
                        minLength={10}
                        maxLength={500}
                        rows={2}
                        value={verifJustification}
                        onChange={(e) => setVerifJustification(e.target.value)}
                        placeholder="Explique seu cargo ou atuação institucional e por que a conta deve receber o selo."
                        className="w-full p-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600 resize-y"
                      />
                    </div>

                    {verifError && (
                      <p role="alert" className="text-xs font-medium text-red-700">
                        {verifError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmittingVerif}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {isSubmittingVerif ? (
                        <>
                          <Loader2 size={14} className="animate-spin" />
                          <span>Enviando documentos...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={14} />
                          <span>Enviar para análise</span>
                        </>
                      )}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Notification & Alert Settings Entry Row */}
          <div className="border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => setActiveSection('notifications')}
              className="w-full min-h-[56px] px-3.5 py-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-between gap-3 text-left transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Bell size={16} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-900">
                    Notificações
                  </span>
                  <span className="block text-[11px] text-slate-500 truncate">
                    {!notifPrefs.enabled
                      ? 'Desativadas'
                      : notifPrefs.pushEnabled &&
                          deviceStatus.permission === 'granted' &&
                          localDevicePushState === 'registered'
                        ? 'Ativadas · Avisos na tela ligados'
                        : notifPrefs.pushEnabled &&
                            deviceStatus.permission === 'granted' &&
                            localDevicePushState === 'unregistered'
                          ? 'Ativadas · Falta registrar este aparelho'
                          : 'Ativadas no aplicativo'}
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${
                    notifPrefs.enabled ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                />
                <ChevronRight size={16} className="text-slate-400" />
              </span>
            </button>
          </div>

          {/* My reports list */}
          <div className="space-y-2 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">
                Minhas ocorrências ({displayedUserReports.length})
              </h3>
              {isLoadingAuthoredReports && (
                <Loader2 size={13} className="text-slate-400 animate-spin" />
              )}
            </div>
            {displayedUserReports.length === 0 ? (
              <p className="text-xs text-slate-500">
                Você ainda não publicou ocorrências nesta conta.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {displayedUserReports.slice(0, 6).map((rep) => (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectReport(rep);
                    }}
                    className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{rep.title}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {rep.cityName} · {rep.status} · {rep.confirmations} apoios
                      </p>
                      {rep.status === 'Aguardando confirmação' && (
                        <p className="text-[11px] font-medium text-emerald-700 truncate mt-0.5">
                          Solução enviada · Toque para confirmar e marcar como Resolvido
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {rep.status === 'Aguardando confirmação' && (
                        <span className="text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                          Confirmar
                        </span>
                      )}
                      <ChevronRight size={16} className="text-slate-400 shrink-0" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Causa Animal Activity (My Pet Posts + My Adoption Interests) */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                <PawPrint size={14} className="text-teal-700 shrink-0" />
                <span>Causa Animal ({cloudAuthoredPets.length} anúncios · {mySubmittedPetInterests.length} solicitações)</span>
              </h3>
              {isLoadingPetActivity && (
                <Loader2 size={13} className="text-slate-400 animate-spin" />
              )}
            </div>

            {cloudAuthoredPets.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">Meus anúncios pet</p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                  {cloudAuthoredPets.slice(0, 5).map((pet) => {
                    const stMeta = PET_STATUS_META[pet.status];
                    return (
                      <button
                        key={pet.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectPetPost?.(pet.id, pet);
                        }}
                        className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{pet.title}</p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {pet.cityName} · {stMeta.label}
                            {pet.postType === 'adoption' ? ` · ${pet.interestCount} interessado(s)` : ''}
                          </p>
                        </div>
                        <ChevronRight size={16} className="text-slate-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mySubmittedPetInterests.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-slate-500">Minhas solicitações de adoção</p>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                  {mySubmittedPetInterests.slice(0, 5).map((interest) => {
                    const stMeta = PET_INTEREST_STATUS_META[interest.status];
                    return (
                      <button
                        key={interest.postId}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectPetPost?.(interest.postId);
                        }}
                        className="w-full min-h-[50px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left bg-white hover:bg-slate-50"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {interest.postTitle || 'Anúncio de adoção'}
                            </p>
                            <span
                              className={`shrink-0 px-2 py-0.5 rounded-full border text-[10px] font-bold ${stMeta.badgeClass}`}
                            >
                              {stMeta.label}
                            </span>
                          </div>
                          {interest.status === 'accepted' && interest.donorContact && (
                            <p className="text-[11px] font-semibold text-emerald-800 truncate">
                              Contato liberado: {interest.donorContact}
                            </p>
                          )}
                        </div>
                        <ChevronRight size={16} className="text-slate-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {!isLoadingPetActivity &&
              cloudAuthoredPets.length === 0 &&
              mySubmittedPetInterests.length === 0 && (
                <p className="text-xs text-slate-500">
                  Você ainda não publicou anúncios nem enviou interesses na Causa Animal.
                </p>
              )}
          </div>

          {/* Share App with Neighbors */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <div>
              <h3 className="text-xs font-semibold text-slate-700">
                Convidar vizinhos e conhecidos
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                Compartilhe o Olho na Rua para mais moradores acompanharem e apoiarem melhorias em{' '}
                <strong className="font-semibold text-slate-700">
                  {currentCity.name} - {currentCity.state}
                </strong>
                .
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <p className="text-[11px] font-mono text-slate-600 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 truncate">
                {buildAppShareUrl(currentCity.id)}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await shareAppWithNeighbors({
                      cityId: currentCity.id,
                      cityName: currentCity.name,
                      cityState: currentCity.state,
                    });
                    if (res.outcome === 'shared' || res.outcome === 'copied') {
                      setAppShareFeedback(res.outcome);
                      window.setTimeout(() => setAppShareFeedback(null), 2600);
                    } else if (res.outcome === 'failed') {
                      setAppShareFeedback('error');
                      window.setTimeout(() => setAppShareFeedback(null), 2600);
                    }
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Share2 size={14} />
                  <span>
                    {appShareFeedback === 'shared'
                      ? 'Compartilhado!'
                      : 'Compartilhar aplicativo'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    const res = await copyAppShareLink(currentCity.id);
                    setAppShareFeedback(res.ok ? 'copied' : 'error');
                    window.setTimeout(() => setAppShareFeedback(null), 2600);
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  {appShareFeedback === 'copied' ? (
                    <>
                      <Check size={14} className="text-emerald-700" />
                      <span className="text-emerald-800">Link copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} className="text-teal-700" />
                      <span>Copiar link</span>
                    </>
                  )}
                </button>
              </div>

              {appShareFeedback === 'error' && (
                <p className="text-[11px] text-amber-800">
                  Não foi possível copiar automaticamente. Copie o endereço acima manualmente.
                </p>
              )}
            </div>
          </div>

          {/* Feedback & Support */}
          {onOpenFeedback && (
            <div className="space-y-2 border-t border-slate-100 pt-4">
              <h3 className="text-xs font-semibold text-slate-700">
                Testes de Lançamento e Melhorias
              </h3>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFeedback();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-xs font-semibold text-amber-950 flex items-center justify-between gap-2 transition-colors"
              >
                <span className="flex items-center gap-2">
                  <MessageSquarePlus size={15} className="text-amber-700 shrink-0" />
                  <span>Reportar erro ou avaliar o app</span>
                </span>
                <ChevronRight size={15} className="text-amber-700 shrink-0" />
              </button>
            </div>
          )}

          {/* Legal & Privacy (LGPD) */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-semibold text-slate-700">
              Transparência, Termos e Privacidade (LGPD)
            </h3>

            {onOpenLegal && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onOpenLegal('terms')}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <FileText size={14} className="text-teal-700 shrink-0" />
                  <span>Termos de Uso</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenLegal('privacy')}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ShieldCheck size={14} className="text-teal-700 shrink-0" />
                  <span>Política de Privacidade</span>
                </button>
              </div>
            )}

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Dúvidas ou solicitações LGPD:{' '}
              <a
                href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
                className="font-semibold text-teal-700 hover:underline break-all"
              >
                {OFFICIAL_SUPPORT_EMAIL}
              </a>
            </p>
          </div>

          {/* Permanent Account & Data Deletion (LGPD) */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            {!showDeleteZone ? (
              <button
                type="button"
                onClick={() => {
                  setShowDeleteZone(true);
                  setDeleteError(null);
                }}
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-50 text-xs font-semibold text-rose-700 inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 size={14} />
                <span>Excluir minha conta e todos os meus dados</span>
              </button>
            ) : (
              <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={16} className="text-rose-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-rose-950">
                      Exclusão permanente da conta e publicações
                    </p>
                    <p className="text-[11px] text-rose-900 leading-relaxed">
                      Esta ação é irreversível. Serão removidos permanentemente: seu acesso, seu perfil,
                      seu e-mail privado, seus apoios, suas solicitações de adoção e{' '}
                      <strong>todas as ocorrências, publicações pet e fotos enviadas por sua conta</strong> em todas as cidades.
                    </p>
                  </div>
                </div>

                {hasPasswordProvider && (
                  <div className="space-y-1">
                    <label
                      htmlFor="delete-account-password"
                      className="block text-[11px] font-semibold text-rose-950"
                    >
                      {requiresPasswordForDelete
                        ? 'Confirme sua senha atual para excluir'
                        : 'Senha atual (se cadastrada por e-mail)'}
                    </label>
                    <div className="relative">
                      <input
                        id="delete-account-password"
                        type={showDeletePassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={deletePassword}
                        onChange={(e) => setDeletePassword(e.target.value)}
                        placeholder="Digite sua senha atual"
                        disabled={isDeletingAccount}
                        className="w-full h-10 pl-3 pr-10 rounded-xl border border-rose-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-rose-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDeletePassword((prev) => !prev)}
                        aria-label={showDeletePassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 flex items-center justify-center"
                      >
                        {showDeletePassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                )}

                {!hasPasswordProvider && hasGoogleProvider && (
                  <p className="text-[11px] text-rose-900 bg-white/80 border border-rose-200/80 rounded-xl px-3 py-2 leading-relaxed">
                    Ao confirmar abaixo, abriremos a janela do Google para validar sua identidade antes de apagar os dados.
                  </p>
                )}

                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmDeleteChecked}
                    onChange={(e) => setConfirmDeleteChecked(e.target.checked)}
                    disabled={isDeletingAccount}
                    className="mt-0.5 rounded border-rose-300 text-rose-700 focus:ring-rose-500"
                  />
                  <span className="text-[11px] text-rose-950 leading-snug">
                    Entendo que esta exclusão é permanente e apagará minha conta e todas as ocorrências e publicações pet que enviei.
                  </span>
                </label>

                {deleteError && (
                  <div className="rounded-xl bg-white border border-rose-300 px-3 py-2 text-[11px] font-medium text-rose-900">
                    {deleteError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={() => {
                      setShowDeleteZone(false);
                      setConfirmDeleteChecked(false);
                      setDeletePassword('');
                      setDeleteError(null);
                    }}
                    className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isDeletingAccount}
                    onClick={handleConfirmDeleteAccount}
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {isDeletingAccount ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        <span>Excluindo dados...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 size={14} />
                        <span>Confirmar exclusão</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
            </>
          )}
        </div>

        <div className="p-4 border-t border-slate-100 shrink-0">
          {activeSection === 'notifications' ? (
            <button
              type="button"
              onClick={() => setActiveSection('main')}
              className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-2 transition-colors"
            >
              <ArrowLeft size={15} />
              <span>Voltar ao perfil</span>
            </button>
          ) : showSignOutConfirm ? (
            <div
              role="alertdialog"
              aria-labelledby="signout-confirm-title"
              className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 space-y-2.5"
            >
              <div className="space-y-0.5">
                <p id="signout-confirm-title" className="text-xs font-bold text-slate-900">
                  Deseja sair da sua conta?
                </p>
                <p className="text-[11px] text-slate-600 leading-snug">
                  Você continuará acompanhando as ocorrências da cidade, mas precisará entrar novamente para publicar ou confirmar relatos.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSigningOut}
                  onClick={() => setShowSignOutConfirm(false)}
                  className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isSigningOut || isDeletingAccount}
                  onClick={async () => {
                    if (isSigningOut) return;
                    setIsSigningOut(true);
                    try {
                      await onSignOut();
                    } finally {
                      setIsSigningOut(false);
                    }
                  }}
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isSigningOut ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Saindo...</span>
                    </>
                  ) : (
                    <>
                      <LogOut size={14} />
                      <span>Confirmar saída</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowSignOutConfirm(true)}
              disabled={isDeletingAccount}
              className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut size={15} />
              <span>Sair da conta</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
