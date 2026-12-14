import React, { useEffect, useMemo, useState } from 'react';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BarChart3,
  Bug,
  Building2,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  Filter,
  Flag,
  Gift,
  Globe,
  Heart,
  HeartHandshake,
  History,
  Image as ImageIcon,
  Landmark,
  Layers,
  Lightbulb,
  Link2,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  MessageSquare,
  MousePointerClick,
  Pause,
  PawPrint,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
  ZapOff,
} from 'lucide-react';
import { formatDateBR, REPORT_CATEGORIES } from '../constants/categories';
import {
  adminService,
  BOOTSTRAP_SUPER_ADMIN_EMAIL,
  BOOTSTRAP_SUPER_ADMIN_UID,
  GlobalCityStatsSummary,
  isSafeVerificationImageUrl,
  isVerifiedAccountExpired,
  OperatorUpsertInput,
  SponsorInput,
  toMandateDateInputValue,
} from '../services/adminService';
import {
  affiliateService,
  buildAffiliateShareUrl,
  generateAffiliateCode,
  normalizeAffiliateCode,
} from '../services/affiliateService';
import { AppLaunchConfig, feedbackService } from '../services/feedbackService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { BRAZIL_STATES, getIbgeCitiesByState } from '../services/ibgeCitiesService';
import {
  deleteStorageAssetByUrl,
  uploadImageAsset,
  validateImageFile,
} from '../services/imageService';
import { petService } from '../services/petService';
import {
  computeEffectiveSponsorStatus,
  computeSponsorCtr,
  fromDateTimeLocalInputValue,
  getDefaultBoostWeight,
  getEffectiveBoostTier,
  getEffectiveSponsorScope,
  getSponsorCountdown,
  normalizeNeighborhoodKey,
  parseNeighborhoodsInput,
  parseScheduleTimestamp,
  toDateTimeLocalInputValue,
} from '../services/sponsorService';
import { extractStateUfFromCityId, storageService } from '../services/storageService';
import {
  AdminAccessInfo,
  AdminOperator,
  AdminOperatorRequest,
  AdminRole,
  AffiliateAccount,
  AffiliateReferral,
  AffiliateReferralAction,
  AuditLogAction,
  AuditLogEntry,
  BetaFeedbackEntry,
  BetaFeedbackStatus,
  CityInfo,
  CityStatsDocument,
  CivicReport,
  LocalSponsor,
  ModerationQueueItem,
  PetPost,
  ReportCategory,
  ReportStatus,
  ResolutionBuckets,
  SponsorBoostTier,
  SponsorScopeType,
  SponsorStatus,
  StateStatsDocument,
  StateTeamManagementMode,
  UrgencyLevel,
  UserProfile,
  VerificationRequest,
  VerifiedAccount,
  VerifiedAccountType,
} from '../types/report';
import { VerifiedBadgePill } from './VerifiedBadgePill';

const MODERATION_PAGE_SIZE = 15;
const AUDIT_PAGE_SIZE = 35;

export type AdminTab =
  | 'overview'
  | 'sponsors'
  | 'analytics'
  | 'reports'
  | 'team'
  | 'verified'
  | 'affiliates'
  | 'feedback';

interface AdminDashboardModalProps {
  isOpen: boolean;
  initialTab?: AdminTab;
  currentCity: CityInfo;
  currentUser: UserProfile | null;
  adminAccess: AdminAccessInfo | null;
  allReports: CivicReport[];
  cityStatsDoc?: CityStatsDocument | null;
  sponsors: LocalSponsor[];
  launchConfig?: AppLaunchConfig;
  onClose: () => void;
  onSponsorsChanged: () => void;
  onOpenReportDetail?: (report: CivicReport) => void;
}
type MediaMode = 'none' | 'image' | 'video';
type FeedbackFilter = 'all' | 'new' | 'bug' | 'suggestion';
type TeamSectionFilter = 'all' | 'super_admin' | 'state_admin' | 'regional_moderator';
type AuditViewMode = 'by_operator' | 'by_region' | 'overview';

const AUDIT_ACTION_META: Record<AuditLogAction, { label: string; badgeClass: string }> = {
  report_status_updated: {
    label: 'Status atualizado',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  report_urgency_updated: {
    label: 'Urgência recalibrada',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  report_deleted: {
    label: 'Ocorrência removida',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
  },
  moderation_dismissed: {
    label: 'Denúncia arquivada',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  pet_post_deleted: {
    label: 'Publicação pet removida',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
  },
  pet_moderation_dismissed: {
    label: 'Denúncia pet arquivada',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  sponsor_created: {
    label: 'Anunciante criado',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  sponsor_updated: {
    label: 'Anunciante editado',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  sponsor_deleted: {
    label: 'Anunciante removido',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  city_stats_rebuilt: {
    label: 'Estatísticas sincronizadas',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  admin_added: {
    label: 'Operador adicionado',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  admin_updated: {
    label: 'Permissão atualizada',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  admin_removed: {
    label: 'Operador removido',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
  },
  admin_request_created: {
    label: 'Solicitação de equipe',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  admin_request_approved: {
    label: 'Solicitação aprovada',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  admin_request_rejected: {
    label: 'Solicitação recusada',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  verified_account_granted: {
    label: 'Selo verificado concedido',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  verified_account_updated: {
    label: 'Selo verificado atualizado',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  verified_account_revoked: {
    label: 'Selo verificado revogado',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  verification_request_rejected: {
    label: 'Pedido de selo recusado',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  affiliate_created: {
    label: 'Filiado cadastrado',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  affiliate_updated: {
    label: 'Filiado atualizado',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  affiliate_deleted: {
    label: 'Filiado removido',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
};

const SOCIAL_DOMAIN_PATTERN =
  /(instagram\.com|instagr\.am|facebook\.com|fb\.com|tiktok\.com|youtube\.com|youtu\.be|linkedin\.com|twitter\.com|x\.com|threads\.net)/i;

function isWhatsAppUrl(url?: string | null): boolean {
  return Boolean(url && /(?:wa\.me|whatsapp\.com)/i.test(url));
}

function isSocialDomainUrl(url?: string | null): boolean {
  return Boolean(url && SOCIAL_DOMAIN_PATTERN.test(url));
}

function normalizeWhatsAppInput(raw: string): {
  url: string | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null };

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.includes('.')) return { url: trimmed };
    } catch {
      return { url: null, error: 'O link do WhatsApp informado não é válido.' };
    }
  }
  if (/^(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\//i.test(trimmed)) {
    return { url: `https://${trimmed}` };
  }
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return {
      url: null,
      error: 'Informe o número do WhatsApp com DDD (ex: (11) 99999-8888) ou um link https://.',
    };
  }
  if (digits.length === 10 || digits.length === 11) {
    return { url: `https://wa.me/55${digits}` };
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    return { url: `https://wa.me/${digits}` };
  }
  if (digits.length >= 8 && digits.length <= 15) {
    return { url: `https://wa.me/${digits}` };
  }
  return {
    url: null,
    error: 'Número de WhatsApp inválido. Informe DDD + número (ex: (11) 99999-8888).',
  };
}

function tryInstantWhatsAppComplete(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (/^(https?:|wa\.me|api\.whatsapp)/i.test(trimmed) || trimmed.includes('/')) {
    return raw;
  }
  if (/[a-zA-Z]/.test(trimmed)) {
    return raw;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 11 && !digits.startsWith('55')) {
    return `https://wa.me/55${digits}`;
  }
  if (digits.length === 13 && digits.startsWith('55')) {
    return `https://wa.me/${digits}`;
  }
  return raw;
}

function normalizeWebsiteInput(raw: string): { url: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null };
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.includes('.')) return { url: trimmed };
    } catch {
      return { url: null, error: 'O link do site informado não é válido.' };
    }
  }
  if (!/\s/.test(trimmed) && /\.[a-z]{2,}/i.test(trimmed)) {
    const candidate = `https://${trimmed.replace(/^\/+/, '')}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.includes('.')) return { url: candidate };
    } catch {
      // fallthrough
    }
  }
  return {
    url: null,
    error: 'Informe um site válido (ex: meusite.com.br ou https://meusite.com.br).',
  };
}

function normalizeSocialInput(raw: string): { url: string | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null };
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.includes('.')) return { url: trimmed };
    } catch {
      return { url: null, error: 'O link da rede social informado não é válido.' };
    }
  }
  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1).replace(/\s+/g, '');
    if (handle.length >= 2) {
      return { url: `https://instagram.com/${handle}` };
    }
    return {
      url: null,
      error: 'Informe um @usuario válido ou o link completo da rede social.',
    };
  }
  if (!/\s/.test(trimmed) && /\.[a-z]{2,}/i.test(trimmed)) {
    const candidate = `https://${trimmed.replace(/^\/+/, '')}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.includes('.')) return { url: candidate };
    } catch {
      // fallthrough
    }
  }
  return {
    url: null,
    error: 'Informe um @usuario do Instagram ou link válido (ex: instagram.com/minhaloja).',
  };
}

export const AdminDashboardModal: React.FC<AdminDashboardModalProps> = ({
  isOpen,
  initialTab = 'overview',
  currentCity,
  currentUser,
  adminAccess,
  allReports,
  cityStatsDoc = null,
  sponsors,
  launchConfig,
  onClose,
  onSponsorsChanged,
  onOpenReportDetail,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);

  // Registered users & global count summary (aggregate counts only, no name list)
  const [totalRegisteredUsers, setTotalRegisteredUsers] = useState<number | null>(null);
  const [userStateFilter, setUserStateFilter] = useState<string>(currentCity.state.toUpperCase());
  const [userCityFilter, setUserCityFilter] = useState<string>(currentCity.id);
  const [userFilterCities, setUserFilterCities] = useState<CityInfo[]>([]);
  const [isLoadingUserFilterCities, setIsLoadingUserFilterCities] = useState(false);
  const [filteredStateUsersCount, setFilteredStateUsersCount] = useState<number | null>(null);
  const [filteredCityUsersCount, setFilteredCityUsersCount] = useState<number | null>(null);
  const [isLoadingRegionalUsers, setIsLoadingRegionalUsers] = useState(false);
  const [globalReportsCount, setGlobalReportsCount] = useState<number | null>(null);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);

  // Sponsor form & campaign state
  const [isEditingSponsor, setIsEditingSponsor] = useState(false);
  const [editSponsorId, setEditSponsorId] = useState<string | null>(null);
  const [sponsorScopeType, setSponsorScopeType] = useState<SponsorScopeType>('neighborhood');
  const [sponsorTargetNeighborhoodsText, setSponsorTargetNeighborhoodsText] = useState('');
  const [sponsorTargetStateUFs, setSponsorTargetStateUFs] = useState<string[]>([]);
  const [sponsorTargetCategories, setSponsorTargetCategories] = useState<ReportCategory[]>([]);
  const [sponsorBoostTier, setSponsorBoostTier] = useState<SponsorBoostTier>('local_standard');
  const [sponsorPriorityWeight, setSponsorPriorityWeight] = useState<number>(10);
  const [sponsorStatus, setSponsorStatus] = useState<SponsorStatus>('active');
  const [sponsorStartsAt, setSponsorStartsAt] = useState('');
  const [sponsorEndsAt, setSponsorEndsAt] = useState('');
  const [sponsorDurationDays, setSponsorDurationDays] = useState('');
  const [sponsorDurationHours, setSponsorDurationHours] = useState('');
  const [sponsorShowCountdown, setSponsorShowCountdown] = useState(false);
  const [sponsorIsOfficial, setSponsorIsOfficial] = useState(false);
  const [adminNowMs, setAdminNowMs] = useState(() => Date.now());
  const [sponsorScopeFilter, setSponsorScopeFilter] = useState<'ALL' | SponsorScopeType>('ALL');
  const [sponsorStatusFilter, setSponsorStatusFilter] = useState<'ALL' | SponsorStatus>('ALL');
  const [sponsorPlacementFilter, setSponsorPlacementFilter] = useState<'ALL' | 'official' | 'standard'>('ALL');
  const [togglingSponsorId, setTogglingSponsorId] = useState<string | null>(null);
  const [businessName, setBusinessName] = useState('');
  const [segment, setSegment] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [message, setMessage] = useState('');
  const [offerText, setOfferText] = useState('');
  const [contactLabel, setContactLabel] = useState('');
  const [mediaMode, setMediaMode] = useState<MediaMode>('none');
  const [mediaUrl, setMediaUrl] = useState('');
  const [pendingSponsorFile, setPendingSponsorFile] = useState<File | null>(null);
  const [pendingSponsorPreview, setPendingSponsorPreview] = useState<string | null>(null);
  const [previousSponsorMediaUrl, setPreviousSponsorMediaUrl] = useState<string | null>(null);
  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [pendingSponsorLogoFile, setPendingSponsorLogoFile] = useState<File | null>(null);
  const [pendingSponsorLogoPreview, setPendingSponsorLogoPreview] = useState<string | null>(null);
  const [previousSponsorLogoUrl, setPreviousSponsorLogoUrl] = useState<string | null>(null);
  const [whatsappUrlInput, setWhatsappUrlInput] = useState('');
  const [websiteUrlInput, setWebsiteUrlInput] = useState('');
  const [socialUrlInput, setSocialUrlInput] = useState('');
  const [isCompressingMedia, setIsCompressingMedia] = useState(false);
  const [isCompressingLogo, setIsCompressingLogo] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteSponsorId, setConfirmDeleteSponsorId] = useState<string | null>(null);

  // Moderation & stats sync state
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);
  const [confirmDeleteQueueReportId, setConfirmDeleteQueueReportId] = useState<string | null>(null);
  const [moderatingReportId, setModeratingReportId] = useState<string | null>(null);
  const [moderationMessage, setModerationMessage] = useState<string | null>(null);
  const [moderationQueue, setModerationQueue] = useState<ModerationQueueItem[]>([]);
  const [inspectedQueuePetPost, setInspectedQueuePetPost] = useState<PetPost | null>(null);
  const [isLoadingQueuePetPreview, setIsLoadingQueuePetPreview] = useState(false);
  const [inspectedQueueReportId, setInspectedQueueReportId] = useState<string | null>(null);
  const [queueReportCache, setQueueReportCache] = useState<Record<string, CivicReport>>({});
  const [isLoadingQueueReportPreview, setIsLoadingQueueReportPreview] = useState(false);
  const [isLoadingQueue, setIsLoadingQueue] = useState(false);
  const [isRebuildingStats, setIsRebuildingStats] = useState(false);
  const [rebuildMessage, setRebuildMessage] = useState<string | null>(null);

  // RBAC Team, Requests & Audit Log state
  const [adminOperators, setAdminOperators] = useState<AdminOperator[]>([]);
  const [adminRequests, setAdminRequests] = useState<AdminOperatorRequest[]>([]);
  const [isLoadingTeam, setIsLoadingTeam] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamFeedback, setTeamFeedback] = useState<string | null>(null);
  const [teamSectionFilter, setTeamSectionFilter] = useState<TeamSectionFilter>('all');
  const [teamStateFilter, setTeamStateFilter] = useState<string>('ALL');
  const [teamSearchInput, setTeamSearchInput] = useState('');
  const [togglingModeUid, setTogglingModeUid] = useState<string | null>(null);
  const [processingRequestId, setProcessingRequestId] = useState<string | null>(null);
  const [rejectingRequestId, setRejectingRequestId] = useState<string | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');

  // Operator Add/Edit Form
  const [isEditingOperator, setIsEditingOperator] = useState(false);
  const [isUpdatingExistingOperator, setIsUpdatingExistingOperator] = useState(false);
  const [operatorUid, setOperatorUid] = useState('');
  const [operatorEmail, setOperatorEmail] = useState('');
  const [operatorDisplayName, setOperatorDisplayName] = useState('');
  const [operatorRole, setOperatorRole] = useState<AdminRole>('regional_moderator');
  const [operatorStateUFs, setOperatorStateUFs] = useState<string[]>([]);
  const [operatorTeamMode, setOperatorTeamMode] =
    useState<StateTeamManagementMode>('approval_required');
  const [operatorCities, setOperatorCities] = useState<string[]>([]);
  const [operatorCityPickerUf, setOperatorCityPickerUf] = useState<string>(
    currentCity.state.toUpperCase()
  );
  const [operatorCityPickerList, setOperatorCityPickerList] = useState<CityInfo[]>([]);
  const [isLoadingOperatorCities, setIsLoadingOperatorCities] = useState(false);
  const [operatorSelectedCityToAdd, setOperatorSelectedCityToAdd] = useState('');
  const [operatorRequestReason, setOperatorRequestReason] = useState('');
  const [isSavingOperator, setIsSavingOperator] = useState(false);
  const [operatorFormError, setOperatorFormError] = useState<string | null>(null);
  const [confirmRemoveOperatorUid, setConfirmRemoveOperatorUid] = useState<string | null>(null);

  // Separated Individual / Regional Audit State
  const [auditViewMode, setAuditViewMode] = useState<AuditViewMode>('by_operator');
  const [selectedAuditActorId, setSelectedAuditActorId] = useState<string>('');
  const [auditStateFilter, setAuditStateFilter] = useState<string>('ALL');
  const [auditCityFilter, setAuditCityFilter] = useState<string>('ALL');
  const [auditRegionCities, setAuditRegionCities] = useState<CityInfo[]>([]);
  const [isLoadingAuditRegionCities, setIsLoadingAuditRegionCities] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState<'ALL' | AuditLogAction>('ALL');
  const [auditRoleFilter, setAuditRoleFilter] = useState<'ALL' | AdminRole>('ALL');
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditCursor, setAuditCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditUsedFallback, setAuditUsedFallback] = useState(false);
  const [isLoadingAudit, setIsLoadingAudit] = useState(false);
  const [isLoadingMoreAudit, setIsLoadingMoreAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Consolidated multi-city & state executive analytics state (Plano A)
  const [globalCityStats, setGlobalCityStats] = useState<GlobalCityStatsSummary | null>(null);
  const [isLoadingGlobalStats, setIsLoadingGlobalStats] = useState(false);
  const [stateStatsOverview, setStateStatsOverview] = useState<StateStatsDocument[]>([]);
  const [isLoadingStateStats, setIsLoadingStateStats] = useState(false);
  const [isRebuildingStateStats, setIsRebuildingStateStats] = useState(false);
  const [stateStatsFeedback, setStateStatsFeedback] = useState<string | null>(null);
  const [analyticsLevel, setAnalyticsLevel] = useState<'overview' | 'state' | 'city'>('overview');
  const [selectedAnalyticsState, setSelectedAnalyticsState] = useState<StateStatsDocument | null>(null);
  const [stateCitiesList, setStateCitiesList] = useState<CityStatsDocument[]>([]);
  const [stateCitiesCursor, setStateCitiesCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [stateCitiesHasMore, setStateCitiesHasMore] = useState(false);
  const [isLoadingStateCities, setIsLoadingStateCities] = useState(false);
  const [isLoadingMoreStateCities, setIsLoadingMoreStateCities] = useState(false);
  const [selectedAnalyticsCity, setSelectedAnalyticsCity] = useState<CityStatsDocument | null>(null);
  const [cityAnalyticsData, setCityAnalyticsData] = useState<{
    cityId: string;
    resolvedReports: CivicReport[];
    powerOutageReports: CivicReport[];
  } | null>(null);

  // Moderation search, filter & cursor pagination state
  const [modCityFilter, setModCityFilter] = useState<string>('ALL');
  const [modStatusFilter, setModStatusFilter] = useState<'Todos' | ReportStatus>('Todos');
  const [modCategoryFilter, setModCategoryFilter] = useState<'Todas' | ReportCategory>('Todas');
  const [modSearchInput, setModSearchInput] = useState('');
  const [modAppliedSearch, setModAppliedSearch] = useState('');
  const [modReports, setModReports] = useState<CivicReport[]>([]);
  const [modCursor, setModCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [modHasMoreCloud, setModHasMoreCloud] = useState(false);
  const [modUsedFallback, setModUsedFallback] = useState(false);
  const [modPage, setModPage] = useState(1);
  const [isLoadingModReports, setIsLoadingModReports] = useState(false);
  const [isLoadingMoreModReports, setIsLoadingMoreModReports] = useState(false);
  const [modQueryError, setModQueryError] = useState<string | null>(null);
  const [expandedModReportId, setExpandedModReportId] = useState<string | null>(null);
  const [brokenModThumbIds, setBrokenModThumbIds] = useState<Record<string, boolean>>({});

  // Launch Beta Feedback (Super Admin only)
  const [feedbackItems, setFeedbackItems] = useState<BetaFeedbackEntry[]>([]);
  const [isLoadingFeedback, setIsLoadingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackFilter, setFeedbackFilter] = useState<FeedbackFilter>('all');
  const [updatingFeedbackId, setUpdatingFeedbackId] = useState<string | null>(null);
  const [confirmDeleteFeedbackId, setConfirmDeleteFeedbackId] = useState<string | null>(null);
  const [isUpdatingLaunchBanner, setIsUpdatingLaunchBanner] = useState(false);
  const [launchBannerControlError, setLaunchBannerControlError] = useState<string | null>(null);

  // Verified Institutional Accounts & Requests (Super Admin only)
  const [verifiedAccounts, setVerifiedAccounts] = useState<VerifiedAccount[]>([]);
  const [verificationRequests, setVerificationRequests] = useState<VerificationRequest[]>([]);
  const [isLoadingVerified, setIsLoadingVerified] = useState(false);
  const [verifiedError, setVerifiedError] = useState<string | null>(null);
  const [verifiedFeedback, setVerifiedFeedback] = useState<string | null>(null);
  const [verifiedTypeFilter, setVerifiedTypeFilter] = useState<'all' | VerifiedAccountType>('all');
  const [verifiedSearch, setVerifiedSearch] = useState('');
  const [isEditingVerified, setIsEditingVerified] = useState(false);
  const [isUpdatingExistingVerified, setIsUpdatingExistingVerified] = useState(false);
  const [verifUid, setVerifUid] = useState('');
  const [verifType, setVerifType] = useState<VerifiedAccountType>('municipal');
  const [verifEntityName, setVerifEntityName] = useState('');
  const [verifBadgeLabel, setVerifBadgeLabel] = useState('Prefeitura Municipal');
  const [verifStateUf, setVerifStateUf] = useState(currentCity.state.toUpperCase());
  const [verifCityId, setVerifCityId] = useState(currentCity.id);
  const [verifCitiesList, setVerifCitiesList] = useState<CityInfo[]>([]);
  const [isLoadingVerifCities, setIsLoadingVerifCities] = useState(false);
  const [verifValidUntil, setVerifValidUntil] = useState('2028-12-31');
  const [verifGrantRegionalAdmin, setVerifGrantRegionalAdmin] = useState(false);
  const [verifAdminEmail, setVerifAdminEmail] = useState('');
  const [verifAdminDisplayName, setVerifAdminDisplayName] = useState('');
  const [isSavingVerified, setIsSavingVerified] = useState(false);
  const [verifFormError, setVerifFormError] = useState<string | null>(null);
  const [requestBadgeOverrides, setRequestBadgeOverrides] = useState<Record<string, string>>({});
  const [requestValidUntilByUid, setRequestValidUntilByUid] = useState<Record<string, string>>({});
  const [requestGrantAdminByUid, setRequestGrantAdminByUid] = useState<Record<string, boolean>>({});
  const [processingVerifReqUid, setProcessingVerifReqUid] = useState<string | null>(null);
  const [rejectingVerifReqUid, setRejectingVerifReqUid] = useState<string | null>(null);
  const [rejectVerifNote, setRejectVerifNote] = useState('');
  const [confirmRevokeVerifiedUid, setConfirmRevokeVerifiedUid] = useState<string | null>(null);
  const [revokingVerifiedUid, setRevokingVerifiedUid] = useState<string | null>(null);
  const [inspectedVerifPhotoUrl, setInspectedVerifPhotoUrl] = useState<string | null>(null);

  // Manual Launch Affiliates (Super Admin only)
  const [affiliatesList, setAffiliatesList] = useState<AffiliateAccount[]>([]);
  const [isLoadingAffiliates, setIsLoadingAffiliates] = useState(false);
  const [affiliatesError, setAffiliatesError] = useState<string | null>(null);
  const [affiliatesFeedback, setAffiliatesFeedback] = useState<string | null>(null);
  const [isCreatingAffiliate, setIsCreatingAffiliate] = useState(false);
  const [affiliateUidInput, setAffiliateUidInput] = useState('');
  const [affiliateNameInput, setAffiliateNameInput] = useState('');
  const [affiliateCodeInput, setAffiliateCodeInput] = useState('');
  const [affiliateNoteInput, setAffiliateNoteInput] = useState('');
  const [isSavingAffiliate, setIsSavingAffiliate] = useState(false);
  const [affiliateFormError, setAffiliateFormError] = useState<string | null>(null);
  const [togglingAffiliateCode, setTogglingAffiliateCode] = useState<string | null>(null);
  const [confirmDeleteAffiliateCode, setConfirmDeleteAffiliateCode] = useState<string | null>(null);
  const [deletingAffiliateCode, setDeletingAffiliateCode] = useState<string | null>(null);
  const [expandedAffiliateCode, setExpandedAffiliateCode] = useState<string | null>(null);
  const [loadingReferralsCode, setLoadingReferralsCode] = useState<string | null>(null);
  const [affiliateReferralsByCode, setAffiliateReferralsByCode] = useState<
    Record<string, AffiliateReferral[]>
  >({});
  const [copiedAffiliateKey, setCopiedAffiliateKey] = useState<string | null>(null);

  const isSuperAdmin = adminAccess?.role === 'super_admin';
  const isStateAdmin = adminAccess?.role === 'state_admin';
  const isRegionalModerator = adminAccess?.role === 'regional_moderator';
  const canManageTeam = isSuperAdmin || isStateAdmin;
  const canManageCurrentCity = adminService.canOperatorAccessCity(
    adminAccess,
    currentCity.id
  );
  const adminCitiesKey = adminAccess?.cityIds.join(',') ?? '';
  const adminStatesKey = adminAccess?.stateUFs.join(',') ?? '';

  // Initialize default moderation, team & audit region filters when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setModCityFilter(canManageCurrentCity ? currentCity.id : 'ALL');
    setUserStateFilter(currentCity.state.toUpperCase());
    setUserCityFilter(currentCity.id);
    if (adminAccess?.role === 'state_admin' && adminAccess.stateUFs.length > 0) {
      setAuditStateFilter(adminAccess.stateUFs[0]);
      setTeamStateFilter(adminAccess.stateUFs[0]);
    } else if (adminAccess?.role === 'regional_moderator') {
      setAuditStateFilter(adminAccess.stateUFs[0] || 'ALL');
      if (adminAccess.cityIds.length === 1) {
        setAuditCityFilter(adminAccess.cityIds[0]);
      } else {
        setAuditCityFilter('ALL');
      }
      setAuditViewMode('overview');
    } else {
      setAuditStateFilter('ALL');
      setTeamStateFilter('ALL');
      setAuditCityFilter('ALL');
    }
    if (currentUser?.uid && !selectedAuditActorId) {
      setSelectedAuditActorId(currentUser.uid);
    }
  }, [
    isOpen,
    initialTab,
    currentCity.id,
    currentCity.state,
    canManageCurrentCity,
    adminAccess?.role,
    adminStatesKey,
    adminCitiesKey,
  ]);

  // Live 1s ticker for campaign countdown timers inside Admin Sponsors tab
  useEffect(() => {
    if (!isOpen || activeTab !== 'sponsors') return;
    setAdminNowMs(Date.now());
    const timer = window.setInterval(() => {
      setAdminNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, activeTab]);

  // Load IBGE municipalities for selected State (UF) in registered users filter
  useEffect(() => {
    if (!isOpen || !isSuperAdmin) return;
    if (userStateFilter === 'ALL') {
      setUserFilterCities([]);
      return;
    }

    let cancelled = false;
    setIsLoadingUserFilterCities(true);
    void getIbgeCitiesByState(userStateFilter)
      .then((cities) => {
        if (!cancelled) {
          setUserFilterCities(cities);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingUserFilterCities(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, isSuperAdmin, userStateFilter]);

  // Fetch aggregate counts for selected State (UF) and City without listing names
  useEffect(() => {
    if (!isOpen || !isSuperAdmin) return;
    if (userStateFilter === 'ALL' && userCityFilter === 'ALL') {
      setFilteredStateUsersCount(null);
      setFilteredCityUsersCount(null);
      return;
    }

    let cancelled = false;
    setIsLoadingRegionalUsers(true);
    setUsersError(null);

    void adminService
      .getRegisteredUsersRegionalCounts({
        stateUF: userStateFilter !== 'ALL' ? userStateFilter : undefined,
        cityId: userCityFilter !== 'ALL' ? userCityFilter : undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setFilteredStateUsersCount(res.stateCount);
          setFilteredCityUsersCount(res.cityCount);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setUsersError(
            getFriendlyErrorMessage(
              err,
              'Não foi possível consultar a contagem regional de usuários.'
            )
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingRegionalUsers(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, isSuperAdmin, userStateFilter, userCityFilter]);

  // Debounce search text to prevent redundant Firestore reads while typing
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setModAppliedSearch(modSearchInput.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [modSearchInput]);

  useEffect(() => {
    if (!isOpen || !adminAccess) return;
    let cancelled = false;
    const superAdminView = adminAccess.role === 'super_admin';
    const teamManagerView =
      adminAccess.role === 'super_admin' || adminAccess.role === 'state_admin';
    setIsLoadingUsers(superAdminView);
    setIsLoadingQueue(true);
    setIsLoadingTeam(teamManagerView);
    setIsLoadingGlobalStats(true);
    setIsLoadingStateStats(teamManagerView);
    setIsLoadingFeedback(superAdminView);
    setIsLoadingVerified(superAdminView);
    setIsLoadingAffiliates(superAdminView);
    setUsersError(null);
    setTeamError(null);
    setFeedbackError(null);
    setVerifiedError(null);
    setAffiliatesError(null);

    Promise.all([
      superAdminView ? adminService.getRegisteredUsersTotal() : Promise.resolve(null),
      adminService.getGlobalReportsCount(),
      adminService.getModerationQueue(adminAccess),
      teamManagerView ? adminService.getAdminOperators(adminAccess) : Promise.resolve([]),
      teamManagerView ? adminService.getAdminRequests(adminAccess) : Promise.resolve([]),
      adminService.getConsolidatedCityStats(adminAccess),
      teamManagerView
        ? adminService.getStateStatsOverview(adminAccess).catch(() => [] as StateStatsDocument[])
        : Promise.resolve([] as StateStatsDocument[]),
      superAdminView
        ? feedbackService.listBetaFeedback().catch((err) => {
            if (!cancelled) {
              setFeedbackError(
                getFriendlyErrorMessage(err, 'Não foi possível carregar os feedbacks de teste.')
              );
            }
            return [] as BetaFeedbackEntry[];
          })
        : Promise.resolve([] as BetaFeedbackEntry[]),
      superAdminView
        ? adminService.getVerifiedAccounts().catch((err) => {
            if (!cancelled) {
              setVerifiedError(
                getFriendlyErrorMessage(err, 'Não foi possível carregar contas verificadas.')
              );
            }
            return [] as VerifiedAccount[];
          })
        : Promise.resolve([] as VerifiedAccount[]),
      superAdminView
        ? adminService.getVerificationRequests().catch(() => [] as VerificationRequest[])
        : Promise.resolve([] as VerificationRequest[]),
      superAdminView
        ? affiliateService.listAffiliates().catch((err) => {
            if (!cancelled) {
              setAffiliatesError(
                getFriendlyErrorMessage(err, 'Não foi possível carregar os filiados.')
              );
            }
            return [] as AffiliateAccount[];
          })
        : Promise.resolve([] as AffiliateAccount[]),
    ])
      .then(
        ([
          totalUsers,
          totalGlobal,
          queueItems,
          operators,
          requests,
          consolidated,
          stateOverview,
          feedbacks,
          vAccounts,
          vRequests,
          affiliates,
        ]) => {
          if (!cancelled) {
            setTotalRegisteredUsers(totalUsers);
            setGlobalReportsCount(totalGlobal);
            setModerationQueue(queueItems);
            setAdminOperators(operators);
            setAdminRequests(requests);
            setGlobalCityStats(consolidated);
            setStateStatsOverview(stateOverview);
            setFeedbackItems(feedbacks);
            setVerifiedAccounts(vAccounts);
            setVerificationRequests(vRequests);
            setAffiliatesList(affiliates);
          }
        }
      )
      .catch((err) => {
        if (!cancelled) {
          const friendly = getFriendlyErrorMessage(
            err,
            'Não foi possível carregar dados administrativos.'
          );
          setUsersError(friendly);
          setTeamError(friendly);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingUsers(false);
          setIsLoadingQueue(false);
          setIsLoadingTeam(false);
          setIsLoadingGlobalStats(false);
          setIsLoadingStateStats(false);
          setIsLoadingFeedback(false);
          setIsLoadingVerified(false);
          setIsLoadingAffiliates(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, adminAccess?.role, adminCitiesKey, adminStatesKey]);

  // Load IBGE municipalities for Verified Accounts Form
  useEffect(() => {
    if (!isOpen || !isSuperAdmin || !isEditingVerified) return;
    if (!verifStateUf) {
      setVerifCitiesList([]);
      return;
    }
    let cancelled = false;
    setIsLoadingVerifCities(true);
    void getIbgeCitiesByState(verifStateUf)
      .then((cities) => {
        if (cancelled) return;
        setVerifCitiesList(cities);
        if (cities.length > 0 && !cities.some((c) => c.id === verifCityId)) {
          const matchCurrent = cities.find((c) => c.id === currentCity.id);
          setVerifCityId(matchCurrent ? matchCurrent.id : cities[0].id);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingVerifCities(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isSuperAdmin, isEditingVerified, verifStateUf, currentCity.id, verifCityId]);

  // Load IBGE municipalities for Guided Operator City Picker
  useEffect(() => {
    if (!isOpen || !isEditingOperator || operatorRole !== 'regional_moderator') return;
    if (!operatorCityPickerUf || operatorCityPickerUf === 'ALL') {
      setOperatorCityPickerList([]);
      return;
    }
    let cancelled = false;
    setIsLoadingOperatorCities(true);
    void getIbgeCitiesByState(operatorCityPickerUf)
      .then((cities) => {
        if (!cancelled) {
          setOperatorCityPickerList(cities);
          if (cities.length > 0 && !cities.some((c) => c.id === operatorSelectedCityToAdd)) {
            setOperatorSelectedCityToAdd(
              cities.some((c) => c.id === currentCity.id) ? currentCity.id : cities[0].id
            );
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingOperatorCities(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isEditingOperator, operatorRole, operatorCityPickerUf, currentCity.id]);

  // Load IBGE municipalities for Audit Region Filter
  useEffect(() => {
    if (!isOpen || auditStateFilter === 'ALL') {
      setAuditRegionCities([]);
      return;
    }
    let cancelled = false;
    setIsLoadingAuditRegionCities(true);
    void getIbgeCitiesByState(auditStateFilter)
      .then((cities) => {
        if (!cancelled) setAuditRegionCities(cities);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAuditRegionCities(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, auditStateFilter]);

  // Query Audit Logs whenever separated Audit view filters change
  useEffect(() => {
    if (!isOpen || !adminAccess) return;
    let cancelled = false;
    setIsLoadingAudit(true);
    setAuditError(null);

    const effectiveActorId =
      auditViewMode === 'by_operator' ? selectedAuditActorId || currentUser?.uid : undefined;
    const effectiveState =
      auditViewMode === 'by_region' && auditStateFilter !== 'ALL'
        ? auditStateFilter
        : undefined;
    const effectiveCity =
      auditViewMode === 'by_region' && auditCityFilter !== 'ALL' ? auditCityFilter : undefined;

    adminService
      .queryAuditLogs({
        access: adminAccess,
        actorId: effectiveActorId,
        stateUF: effectiveState,
        cityId: effectiveCity,
        cursor: null,
        pageSize: AUDIT_PAGE_SIZE,
      })
      .then((res) => {
        if (!cancelled) {
          setAuditLogs(res.logs);
          setAuditCursor(res.lastDoc);
          setAuditHasMore(res.hasMore);
          setAuditUsedFallback(res.usedFallback);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAuditError(
            getFriendlyErrorMessage(err, 'Não foi possível carregar registros de auditoria.')
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingAudit(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    adminAccess?.role,
    adminCitiesKey,
    adminStatesKey,
    auditViewMode,
    selectedAuditActorId,
    auditStateFilter,
    auditCityFilter,
    currentUser?.uid,
  ]);

  // Fetch filtered first page for Moderation tab whenever filters/scope change
  useEffect(() => {
    if (!isOpen || !adminAccess) return;
    let cancelled = false;
    setIsLoadingModReports(true);
    setModQueryError(null);

    adminService
      .queryModerationReports({
        access: adminAccess,
        cityFilter: modCityFilter,
        statusFilter: modStatusFilter,
        categoryFilter: modCategoryFilter,
        searchText: modAppliedSearch,
        cursor: null,
        pageSize: MODERATION_PAGE_SIZE,
      })
      .then((res) => {
        if (!cancelled) {
          setModReports(res.reports);
          setModCursor(res.lastDoc);
          setModHasMoreCloud(res.hasMore);
          setModUsedFallback(res.usedFallback);
          setModPage(1);
          setExpandedModReportId(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setModQueryError(
            getFriendlyErrorMessage(err, 'Não foi possível consultar ocorrências na nuvem.')
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingModReports(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    adminAccess?.role,
    adminCitiesKey,
    modCityFilter,
    modStatusFilter,
    modCategoryFilter,
    modAppliedSearch,
  ]);

  // Keep loaded moderation rows synced if a report is updated from ReportDetailModal
  useEffect(() => {
    if (!isOpen || allReports.length === 0) return;
    const byId = new Map(allReports.map((r) => [r.id, r]));
    setModReports((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        const fresh = byId.get(item.id);
        if (
          fresh &&
          (fresh.status !== item.status ||
            fresh.urgency !== item.urgency ||
            fresh.confirmations !== item.confirmations ||
            fresh.resolution?.submittedAt !== item.resolution?.submittedAt)
        ) {
          changed = true;
          return fresh;
        }
        return item;
      });
      return changed ? next : prev;
    });
    setQueueReportCache((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of Object.keys(prev)) {
        const fresh = byId.get(id);
        const cur = prev[id];
        if (
          fresh &&
          (fresh.status !== cur.status ||
            fresh.urgency !== cur.urgency ||
            fresh.confirmations !== cur.confirmations ||
            fresh.resolution?.submittedAt !== cur.resolution?.submittedAt)
        ) {
          changed = true;
          next[id] = fresh;
        }
      }
      return changed ? next : prev;
    });
  }, [isOpen, allReports]);

  // Load city-wide resolved & power-outage reports for accurate Analytics even when Resolved tab wasn't opened
  useEffect(() => {
    if (!isOpen || !adminAccess) return;
    let cancelled = false;
    void adminService
      .getCityAnalyticsReports(currentCity.id)
      .then((res) => {
        if (!cancelled) {
          setCityAnalyticsData({
            cityId: currentCity.id,
            resolvedReports: res.resolvedReports,
            powerOutageReports: res.powerOutageReports,
          });
        }
      })
      .catch(() => {
        // Non-blocking fallback to in-memory reports
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, adminAccess?.role, currentCity.id]);

  const cityReports = useMemo(
    () => allReports.filter((r) => r.cityId === currentCity.id),
    [allReports, currentCity.id]
  );

  const hasSeedInCity = useMemo(
    () => cityReports.some((r) => r.isSeed),
    [cityReports]
  );

  const outageStats = useMemo(() => {
    const source =
      !hasSeedInCity && cityAnalyticsData?.cityId === currentCity.id
        ? cityAnalyticsData.powerOutageReports
        : cityReports;
    return adminService.computePowerOutageNeighborhoodStats(source);
  }, [hasSeedInCity, cityAnalyticsData, currentCity.id, cityReports]);

  const resolutionTimes = useMemo(() => {
    const source =
      !hasSeedInCity && cityAnalyticsData?.cityId === currentCity.id
        ? cityAnalyticsData.resolvedReports
        : cityReports;
    return adminService.computeCategoryResolutionTimes(source);
  }, [hasSeedInCity, cityAnalyticsData, currentCity.id, cityReports]);

  const modCityOptions = useMemo(() => {
    const set = new Set<string>();
    if (canManageCurrentCity) {
      set.add(currentCity.id);
    }
    if (adminAccess?.role === 'regional_moderator') {
      adminAccess.cityIds.forEach((c) => set.add(c));
    }
    globalCityStats?.topCities.forEach((c) => set.add(c.cityId));
    return Array.from(set).sort((a, b) => {
      if (a === currentCity.id) return -1;
      if (b === currentCity.id) return 1;
      return a.localeCompare(b);
    });
  }, [canManageCurrentCity, currentCity.id, adminAccess?.role, adminCitiesKey, globalCityStats]);

  const pendingRequestsCount = useMemo(
    () => adminRequests.filter((r) => r.status === 'pending').length,
    [adminRequests]
  );

  const filteredOperatorsBySection = useMemo(() => {
    const queryNorm = teamSearchInput.trim().toLowerCase();
    return adminOperators.filter((op) => {
      if (teamSectionFilter !== 'all' && op.role !== teamSectionFilter) {
        return false;
      }
      if (teamStateFilter !== 'ALL') {
        if (op.role === 'super_admin') return false;
        const opStates =
          op.stateUFs.length > 0
            ? op.stateUFs
            : op.cityIds.map((c) => extractStateUfFromCityId(c));
        if (!opStates.includes(teamStateFilter)) return false;
      }
      if (queryNorm) {
        const haystack = `${op.displayName} ${op.email} ${op.uid} ${op.cityIds.join(' ')} ${op.stateUFs.join(' ')}`.toLowerCase();
        if (!haystack.includes(queryNorm)) return false;
      }
      return true;
    });
  }, [adminOperators, teamSectionFilter, teamStateFilter, teamSearchInput]);

  const bootstrapOwnerOperators = useMemo(
    () =>
      filteredOperatorsBySection.filter(
        (op) =>
          op.role === 'super_admin' &&
          (op.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
            op.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL)
      ),
    [filteredOperatorsBySection]
  );

  const nationalSuperAdmins = useMemo(
    () =>
      filteredOperatorsBySection.filter(
        (op) =>
          op.role === 'super_admin' &&
          op.uid !== BOOTSTRAP_SUPER_ADMIN_UID &&
          op.email.toLowerCase() !== BOOTSTRAP_SUPER_ADMIN_EMAIL
      ),
    [filteredOperatorsBySection]
  );

  const stateAdminOperators = useMemo(
    () => filteredOperatorsBySection.filter((op) => op.role === 'state_admin'),
    [filteredOperatorsBySection]
  );

  const localAdminOperators = useMemo(
    () => filteredOperatorsBySection.filter((op) => op.role === 'regional_moderator'),
    [filteredOperatorsBySection]
  );

  const auditOperatorOptions = useMemo(() => {
    const map = new Map<string, { uid: string; label: string; role: AdminRole; tag?: string }>();
    for (const op of adminOperators) {
      map.set(op.uid, {
        uid: op.uid,
        label: op.displayName,
        role: op.role,
        tag:
          op.role === 'state_admin'
            ? op.stateUFs.join(', ')
            : op.role === 'regional_moderator'
              ? op.stateUF || op.stateUFs[0]
              : 'Nacional',
      });
    }
    if (currentUser && !map.has(currentUser.uid) && adminAccess) {
      map.set(currentUser.uid, {
        uid: currentUser.uid,
        label: currentUser.displayName || 'Você',
        role: adminAccess.role,
        tag:
          adminAccess.role === 'state_admin'
            ? adminAccess.stateUFs.join(', ')
            : adminAccess.role === 'regional_moderator'
              ? adminAccess.stateUFs[0]
              : 'Nacional',
      });
    }
    for (const log of auditLogs) {
      if (log.actorId && !map.has(log.actorId)) {
        map.set(log.actorId, {
          uid: log.actorId,
          label: log.actorName || log.actorEmail || log.actorId,
          role: log.actorRole,
          tag: log.stateUF && log.stateUF !== 'GLOBAL' ? log.stateUF : undefined,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [adminOperators, auditLogs, currentUser, adminAccess]);

  const filteredAuditLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (auditActionFilter !== 'ALL' && log.action !== auditActionFilter) return false;
      if (auditRoleFilter !== 'ALL' && log.actorRole !== auditRoleFilter) return false;
      return true;
    });
  }, [auditLogs, auditActionFilter, auditRoleFilter]);

  const operatorAuditSummary = useMemo(() => {
    const moderationCount = filteredAuditLogs.filter(
      (l) =>
        l.action === 'report_status_updated' ||
        l.action === 'report_urgency_updated' ||
        l.action === 'report_deleted' ||
        l.action === 'moderation_dismissed'
    ).length;
    const sponsorCount = filteredAuditLogs.filter(
      (l) =>
        l.action === 'sponsor_created' ||
        l.action === 'sponsor_updated' ||
        l.action === 'sponsor_deleted'
    ).length;
    const teamCount = filteredAuditLogs.filter(
      (l) =>
        l.action === 'admin_added' ||
        l.action === 'admin_updated' ||
        l.action === 'admin_removed' ||
        l.action === 'admin_request_created' ||
        l.action === 'admin_request_approved' ||
        l.action === 'admin_request_rejected'
    ).length;
    return {
      total: filteredAuditLogs.length,
      moderationCount,
      sponsorCount,
      teamCount,
      lastActionAt: filteredAuditLogs[0]?.createdAt ?? null,
    };
  }, [filteredAuditLogs]);

  const totalLoadedModPages = Math.max(1, Math.ceil(modReports.length / MODERATION_PAGE_SIZE));

  const pagedModReports = useMemo(() => {
    const startIdx = (modPage - 1) * MODERATION_PAGE_SIZE;
    return modReports.slice(startIdx, startIdx + MODERATION_PAGE_SIZE);
  }, [modReports, modPage]);

  const feedbackSummary = useMemo(() => {
    const total = feedbackItems.length;
    const newCount = feedbackItems.filter((f) => f.status === 'new').length;
    const bugsCount = feedbackItems.filter((f) => f.type === 'bug').length;
    const suggestionsCount = feedbackItems.filter((f) => f.type === 'suggestion').length;
    const yesCount = feedbackItems.filter((f) => f.wouldRecommend === 'yes').length;
    const avgRating =
      total > 0
        ? (feedbackItems.reduce((acc, item) => acc + item.rating, 0) / total).toFixed(1)
        : '—';
    const recommendRate = total > 0 ? Math.round((yesCount / total) * 100) : 0;

    return {
      total,
      newCount,
      bugsCount,
      suggestionsCount,
      avgRating,
      recommendRate,
    };
  }, [feedbackItems]);

  const filteredFeedbackItems = useMemo(() => {
    switch (feedbackFilter) {
      case 'new':
        return feedbackItems.filter((f) => f.status === 'new');
      case 'bug':
        return feedbackItems.filter((f) => f.type === 'bug');
      case 'suggestion':
        return feedbackItems.filter((f) => f.type === 'suggestion');
      default:
        return feedbackItems;
    }
  }, [feedbackItems, feedbackFilter]);

  const filteredAdminSponsors = useMemo(() => {
    return sponsors.filter((s) => {
      const effectiveScope = getEffectiveSponsorScope(s);
      const effectiveStatus = computeEffectiveSponsorStatus(s, adminNowMs);
      if (sponsorScopeFilter !== 'ALL' && effectiveScope !== sponsorScopeFilter) return false;
      if (sponsorStatusFilter !== 'ALL' && effectiveStatus !== sponsorStatusFilter) return false;
      if (sponsorPlacementFilter === 'official' && !s.isOfficialSponsor) return false;
      if (sponsorPlacementFilter === 'standard' && s.isOfficialSponsor) return false;
      return true;
    });
  }, [sponsors, sponsorScopeFilter, sponsorStatusFilter, sponsorPlacementFilter, adminNowMs]);

  const pendingVerificationRequests = useMemo(
    () => verificationRequests.filter((r) => r.status === 'pending'),
    [verificationRequests]
  );

  const filteredVerifiedAccounts = useMemo(() => {
    const q = verifiedSearch.trim().toLowerCase();
    return verifiedAccounts.filter((acc) => {
      if (verifiedTypeFilter !== 'all' && acc.type !== verifiedTypeFilter) return false;
      if (!q) return true;
      return (
        acc.entityName.toLowerCase().includes(q) ||
        acc.badgeLabel.toLowerCase().includes(q) ||
        acc.cityId.toLowerCase().includes(q) ||
        acc.uid.toLowerCase().includes(q)
      );
    });
  }, [verifiedAccounts, verifiedTypeFilter, verifiedSearch]);

  const affiliateSummary = useMemo(() => {
    const totalCodes = affiliatesList.length;
    const activeCodes = affiliatesList.filter((a) => a.status === 'active').length;
    const totalReferrals = affiliatesList.reduce((acc, a) => acc + a.referralsCount, 0);
    const totalQualified = affiliatesList.reduce((acc, a) => acc + a.qualifiedCount, 0);
    return { totalCodes, activeCodes, totalReferrals, totalQualified };
  }, [affiliatesList]);

  if (!isOpen) return null;

  const activeCityStats =
    cityStatsDoc && cityStatsDoc.cityId === currentCity.id && !hasSeedInCity
      ? cityStatsDoc
      : null;
  const totalReports = activeCityStats ? activeCityStats.total : cityReports.length;
  const resolvedCount = activeCityStats
    ? activeCityStats.resolvedCount
    : cityReports.filter((r) => r.status === 'Resolvido').length;
  const resolutionRate = totalReports > 0 ? Math.round((resolvedCount / totalReports) * 100) : 0;
  const powerOutagesCount = activeCityStats
    ? (activeCityStats.categoryTotalCounts?.['Sem Energia'] ?? 0)
    : !hasSeedInCity && cityAnalyticsData?.cityId === currentCity.id
      ? cityAnalyticsData.powerOutageReports.length
      : cityReports.filter((r) => r.category === 'Sem Energia').length;
  const totalSponsorClicks = sponsors.reduce((acc, s) => acc + (s.clicks ?? 0), 0);
  const totalSponsorImpressions = sponsors.reduce((acc, s) => acc + (s.impressions ?? 0), 0);
  const activeSponsorsCount = sponsors.filter(
    (s) => computeEffectiveSponsorStatus(s, adminNowMs) === 'active'
  ).length;
  const averageSponsorCtr =
    totalSponsorImpressions > 0
      ? Math.min(100, (totalSponsorClicks / totalSponsorImpressions) * 100)
      : 0;

  const canManageSponsorItem = (s: LocalSponsor): boolean => {
    if (isSuperAdmin) return true;
    const scope = getEffectiveSponsorScope(s);
    const tier = getEffectiveBoostTier(s);
    if (isStateAdmin) {
      if (scope === 'national' || tier === 'national_boost') return false;
      if (scope === 'state') {
        const targetUFs = s.targetStateUFs ?? [];
        return targetUFs.length > 0
          ? targetUFs.every((uf) => adminAccess?.stateUFs.includes(uf.toUpperCase()))
          : Boolean(s.cityState && adminAccess?.stateUFs.includes(s.cityState.toUpperCase()));
      }
      return adminService.canOperatorAccessCity(adminAccess, s.cityId);
    }
    return (
      adminService.canOperatorAccessCity(adminAccess, s.cityId) &&
      (scope === 'neighborhood' || scope === 'city') &&
      (tier === 'local_standard' || tier === 'city_boost')
    );
  };

  const handleSelectSponsorScope = (nextScope: SponsorScopeType) => {
    if (nextScope === 'national' && !isSuperAdmin) return;
    if (nextScope === 'state' && !isSuperAdmin && !isStateAdmin) return;
    if ((nextScope === 'neighborhood' || nextScope === 'city') && !canManageCurrentCity) return;
    setSponsorScopeType(nextScope);
    const recommendedTier: SponsorBoostTier =
      nextScope === 'national'
        ? 'national_boost'
        : nextScope === 'state'
        ? 'state_boost'
        : nextScope === 'city'
        ? 'city_boost'
        : 'local_standard';
    setSponsorBoostTier(recommendedTier);
    setSponsorPriorityWeight(getDefaultBoostWeight(recommendedTier));
    if (nextScope === 'state') {
      if (isStateAdmin && adminAccess?.stateUFs.length) {
        setSponsorTargetStateUFs((prev) => {
          const valid = prev.filter((u) => adminAccess.stateUFs.includes(u));
          return valid.length > 0 ? valid : [adminAccess.stateUFs[0]];
        });
      } else if (sponsorTargetStateUFs.length === 0) {
        setSponsorTargetStateUFs([currentCity.state.toUpperCase()]);
      }
    }
  };

  const handleSelectBoostTier = (nextTier: SponsorBoostTier) => {
    if (nextTier === 'national_boost' && !isSuperAdmin) return;
    if (nextTier === 'state_boost' && !isSuperAdmin && !isStateAdmin) return;
    setSponsorBoostTier(nextTier);
    setSponsorPriorityWeight(getDefaultBoostWeight(nextTier));
  };

  const toggleTargetUF = (uf: string) => {
    const clean = uf.toUpperCase();
    setSponsorTargetStateUFs((prev) =>
      prev.includes(clean) ? prev.filter((item) => item !== clean) : [...prev, clean]
    );
  };

  const toggleTargetCategory = (cat: ReportCategory) => {
    setSponsorTargetCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const clearPendingSponsorFile = () => {
    if (pendingSponsorPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(pendingSponsorPreview);
    }
    setPendingSponsorFile(null);
    setPendingSponsorPreview(null);
  };

  const clearPendingSponsorLogoFile = () => {
    if (pendingSponsorLogoPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(pendingSponsorLogoPreview);
    }
    setPendingSponsorLogoFile(null);
    setPendingSponsorLogoPreview(null);
  };

  const syncDurationFromSchedule = (startLocal: string, endLocal: string) => {
    const endMs = parseScheduleTimestamp(endLocal, false);
    if (endMs === null) {
      setSponsorDurationDays('');
      setSponsorDurationHours('');
      return;
    }
    const baseMs = parseScheduleTimestamp(startLocal, false) ?? Date.now();
    const diffMs = endMs - baseMs;
    if (diffMs <= 0) {
      setSponsorDurationDays('0');
      setSponsorDurationHours('0');
      return;
    }
    const totalHours = Math.max(1, Math.round(diffMs / 3600000));
    setSponsorDurationDays(String(Math.floor(totalHours / 24)));
    setSponsorDurationHours(String(totalHours % 24));
  };

  const applyDurationToEndsAt = (
    nextDaysRaw: string,
    nextHoursRaw: string,
    startLocal = sponsorStartsAt
  ) => {
    setSponsorDurationDays(nextDaysRaw);
    setSponsorDurationHours(nextHoursRaw);
    if (nextDaysRaw.trim() === '' && nextHoursRaw.trim() === '') {
      setSponsorEndsAt('');
      setSponsorShowCountdown(false);
      return;
    }
    const daysNum = Math.max(0, Math.min(365, Math.trunc(Number(nextDaysRaw) || 0)));
    const hoursNum = Math.max(0, Math.min(720, Math.trunc(Number(nextHoursRaw) || 0)));
    const totalHours = daysNum * 24 + hoursNum;
    if (totalHours <= 0) {
      setSponsorEndsAt('');
      return;
    }
    const baseMs = parseScheduleTimestamp(startLocal, false) ?? Date.now();
    const endIso = new Date(baseMs + totalHours * 3600000).toISOString();
    setSponsorEndsAt(toDateTimeLocalInputValue(endIso));
  };

  const applyQuickDurationHours = (totalHours: number) => {
    if (totalHours <= 0) {
      setSponsorDurationDays('');
      setSponsorDurationHours('');
      setSponsorEndsAt('');
      setSponsorShowCountdown(false);
      return;
    }
    const daysVal = Math.floor(totalHours / 24);
    const hoursVal = totalHours % 24;
    applyDurationToEndsAt(String(daysVal), String(hoursVal));
  };

  const formatAdminDateTimeShort = (raw: string | undefined, endOfDay: boolean): string => {
    const ms = parseScheduleTimestamp(raw, endOfDay);
    if (ms === null) return '...';
    return new Date(ms).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleOpenCreateSponsor = () => {
    const defaultToStateScope = isStateAdmin && !canManageCurrentCity;
    const defaultUf =
      isStateAdmin && adminAccess?.stateUFs.length
        ? adminAccess.stateUFs[0]
        : currentCity.state.toUpperCase();
    setEditSponsorId(null);
    setSponsorScopeType(defaultToStateScope ? 'state' : 'neighborhood');
    setSponsorTargetNeighborhoodsText('');
    setSponsorTargetStateUFs([defaultUf]);
    setSponsorTargetCategories([]);
    setSponsorBoostTier(defaultToStateScope ? 'state_boost' : 'local_standard');
    setSponsorPriorityWeight(
      getDefaultBoostWeight(defaultToStateScope ? 'state_boost' : 'local_standard')
    );
    setSponsorStatus('active');
    setSponsorStartsAt('');
    setSponsorEndsAt('');
    setSponsorDurationDays('');
    setSponsorDurationHours('');
    setSponsorShowCountdown(false);
    setSponsorIsOfficial(false);
    setBusinessName('');
    setSegment('Comércio do Bairro');
    setNeighborhood('');
    setMessage('');
    setOfferText('');
    setContactLabel('');
    setMediaMode('none');
    setMediaUrl('');
    setPreviousSponsorMediaUrl(null);
    clearPendingSponsorFile();
    setLogoUrlInput('');
    setPreviousSponsorLogoUrl(null);
    clearPendingSponsorLogoFile();
    setWhatsappUrlInput('');
    setWebsiteUrlInput('');
    setSocialUrlInput('');
    setFormError(null);
    setIsEditingSponsor(true);
  };

  const handleOpenEditSponsor = (s: LocalSponsor) => {
    const effectiveScope = getEffectiveSponsorScope(s);
    const effectiveTier = getEffectiveBoostTier(s);
    const effectiveStatus = computeEffectiveSponsorStatus(s);
    const startLocal = toDateTimeLocalInputValue(s.startsAt, false);
    const endLocal = toDateTimeLocalInputValue(s.endsAt, true);
    const primaryNorm = normalizeNeighborhoodKey(s.neighborhood);
    const extraNeighborhoods = (s.targetNeighborhoods ?? []).filter(
      (n) => normalizeNeighborhoodKey(n) !== primaryNorm
    );
    const legacyAction = (s.actionUrl ?? '').trim();
    const resolvedWhatsapp =
      (s.whatsappUrl ?? '').trim() || (isWhatsAppUrl(legacyAction) ? legacyAction : '');
    const resolvedSocial =
      (s.socialUrl ?? '').trim() ||
      (!isWhatsAppUrl(legacyAction) && isSocialDomainUrl(legacyAction) ? legacyAction : '');
    const resolvedWebsite =
      (s.websiteUrl ?? '').trim() ||
      (legacyAction && !isWhatsAppUrl(legacyAction) && !isSocialDomainUrl(legacyAction)
        ? legacyAction
        : '');

    setEditSponsorId(s.id);
    setSponsorScopeType(effectiveScope);
    setSponsorTargetNeighborhoodsText(
      extraNeighborhoods.length ? extraNeighborhoods.join(', ') : ''
    );
    setSponsorTargetStateUFs(
      s.targetStateUFs?.length
        ? s.targetStateUFs
        : s.cityState
        ? [s.cityState]
        : [currentCity.state.toUpperCase()]
    );
    setSponsorTargetCategories(s.targetCategories ?? []);
    setSponsorBoostTier(effectiveTier);
    setSponsorPriorityWeight(
      typeof s.priorityWeight === 'number'
        ? s.priorityWeight
        : getDefaultBoostWeight(effectiveTier)
    );
    setSponsorStatus(effectiveStatus === 'expired' ? 'expired' : s.status ?? 'active');
    setSponsorStartsAt(startLocal);
    setSponsorEndsAt(endLocal);
    syncDurationFromSchedule(startLocal, endLocal);
    setSponsorShowCountdown(Boolean(s.showCountdown && endLocal));
    setSponsorIsOfficial(Boolean(s.isOfficialSponsor));
    setBusinessName(s.businessName);
    setSegment(s.segment);
    setNeighborhood(s.neighborhood);
    setMessage(s.message);
    setOfferText(s.offerText ?? '');
    setContactLabel(s.contactLabel);
    setMediaMode(s.mediaType ?? 'none');
    setMediaUrl(s.mediaUrl ?? '');
    setPreviousSponsorMediaUrl(s.mediaUrl ?? null);
    clearPendingSponsorFile();
    setLogoUrlInput(s.logoUrl ?? '');
    setPreviousSponsorLogoUrl(s.logoUrl ?? null);
    clearPendingSponsorLogoFile();
    setWhatsappUrlInput(resolvedWhatsapp);
    setWebsiteUrlInput(resolvedWebsite);
    setSocialUrlInput(resolvedSocial);
    setFormError(null);
    setIsEditingSponsor(true);
  };

  const handleSponsorImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSaving) return;
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressingMedia(true);
    setFormError(null);
    try {
      validateImageFile(file);
      if (pendingSponsorPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(pendingSponsorPreview);
      }
      setMediaMode('image');
      setPendingSponsorFile(file);
      setPendingSponsorPreview(URL.createObjectURL(file));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao processar imagem.');
    } finally {
      setIsCompressingMedia(false);
      e.target.value = '';
    }
  };

  const handleSponsorLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSaving) return;
    const file = e.target.files?.[0];
    if (!file) return;
    setIsCompressingLogo(true);
    setFormError(null);
    try {
      validateImageFile(file);
      if (pendingSponsorLogoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(pendingSponsorLogoPreview);
      }
      setPendingSponsorLogoFile(file);
      setPendingSponsorLogoPreview(URL.createObjectURL(file));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao processar logo da empresa.');
    } finally {
      setIsCompressingLogo(false);
      e.target.value = '';
    }
  };

  const refreshAuditAndTeam = async () => {
    if (!adminAccess) return;
    setIsLoadingTeam(canManageTeam);
    setIsLoadingAudit(true);
    setTeamError(null);
    setAuditError(null);
    const effectiveActorId =
      auditViewMode === 'by_operator' ? selectedAuditActorId || currentUser?.uid : undefined;
    const effectiveState =
      auditViewMode === 'by_region' && auditStateFilter !== 'ALL'
        ? auditStateFilter
        : undefined;
    const effectiveCity =
      auditViewMode === 'by_region' && auditCityFilter !== 'ALL' ? auditCityFilter : undefined;

    try {
      const [operators, requests, auditRes] = await Promise.all([
        canManageTeam ? adminService.getAdminOperators(adminAccess) : Promise.resolve([]),
        canManageTeam ? adminService.getAdminRequests(adminAccess) : Promise.resolve([]),
        adminService.queryAuditLogs({
          access: adminAccess,
          actorId: effectiveActorId,
          stateUF: effectiveState,
          cityId: effectiveCity,
          cursor: null,
          pageSize: AUDIT_PAGE_SIZE,
        }),
      ]);
      setAdminOperators(operators);
      setAdminRequests(requests);
      setAuditLogs(auditRes.logs);
      setAuditCursor(auditRes.lastDoc);
      setAuditHasMore(auditRes.hasMore);
      setAuditUsedFallback(auditRes.usedFallback);
    } catch (err) {
      setTeamError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar equipe e auditoria.')
      );
    } finally {
      setIsLoadingTeam(false);
      setIsLoadingAudit(false);
    }
  };

  const handleLoadMoreAuditLogs = async () => {
    if (!adminAccess || !auditCursor || !auditHasMore || isLoadingMoreAudit) return;
    setIsLoadingMoreAudit(true);
    setAuditError(null);
    const effectiveActorId =
      auditViewMode === 'by_operator' ? selectedAuditActorId || currentUser?.uid : undefined;
    const effectiveState =
      auditViewMode === 'by_region' && auditStateFilter !== 'ALL'
        ? auditStateFilter
        : undefined;
    const effectiveCity =
      auditViewMode === 'by_region' && auditCityFilter !== 'ALL' ? auditCityFilter : undefined;

    try {
      const next = await adminService.queryAuditLogs({
        access: adminAccess,
        actorId: effectiveActorId,
        stateUF: effectiveState,
        cityId: effectiveCity,
        cursor: auditCursor,
        pageSize: AUDIT_PAGE_SIZE,
      });
      setAuditLogs((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        return [...prev, ...next.logs.filter((l) => !seen.has(l.id))];
      });
      setAuditCursor(next.lastDoc);
      setAuditHasMore(next.hasMore);
      setAuditUsedFallback(next.usedFallback);
    } catch (err) {
      setAuditError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar mais registros de auditoria.')
      );
    } finally {
      setIsLoadingMoreAudit(false);
    }
  };

  const handleInspectOperatorAudit = (actorId: string) => {
    setSelectedAuditActorId(actorId);
    setAuditActionFilter('ALL');
    setAuditRoleFilter('ALL');
    setAuditViewMode('by_operator');
    setActiveTab('team');
  };

  const handleOpenAddOperator = () => {
    const defaultUf =
      isStateAdmin && adminAccess?.stateUFs.length
        ? adminAccess.stateUFs[0]
        : currentCity.state.toUpperCase();
    setIsUpdatingExistingOperator(false);
    setOperatorUid('');
    setOperatorEmail('');
    setOperatorDisplayName('');
    setOperatorRole('regional_moderator');
    setOperatorStateUFs([defaultUf]);
    setOperatorTeamMode('approval_required');
    setOperatorCities(canManageCurrentCity ? [currentCity.id] : []);
    setOperatorCityPickerUf(defaultUf);
    setOperatorRequestReason('');
    setOperatorFormError(null);
    setTeamFeedback(null);
    setIsEditingOperator(true);
  };

  const handleOpenEditOperator = (op: AdminOperator) => {
    const fallbackUf =
      op.stateUF ||
      op.stateUFs[0] ||
      (isStateAdmin && adminAccess?.stateUFs.length
        ? adminAccess.stateUFs[0]
        : currentCity.state.toUpperCase());
    setIsUpdatingExistingOperator(true);
    setOperatorUid(op.uid);
    setOperatorEmail(op.email);
    setOperatorDisplayName(op.displayName);
    setOperatorRole(op.role);
    setOperatorStateUFs(op.stateUFs.length > 0 ? op.stateUFs : [fallbackUf]);
    setOperatorTeamMode(op.teamManagementMode === 'free' ? 'free' : 'approval_required');
    setOperatorCities(op.cityIds);
    setOperatorCityPickerUf(fallbackUf);
    setOperatorRequestReason('');
    setOperatorFormError(null);
    setTeamFeedback(null);
    setIsEditingOperator(true);
  };

  const toggleOperatorStateUF = (uf: string) => {
    const clean = uf.toUpperCase();
    setOperatorStateUFs((prev) =>
      prev.includes(clean) ? prev.filter((item) => item !== clean) : [...prev, clean]
    );
  };

  const handleSaveOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !canManageTeam) return;

    setIsSavingOperator(true);
    setOperatorFormError(null);
    setTeamFeedback(null);

    try {
      if (isStateAdmin && adminAccess?.teamManagementMode !== 'free') {
        const cleanCities = Array.from(new Set(operatorCities.map((c) => c.trim().toLowerCase()).filter(Boolean)));
        if (cleanCities.length === 0) {
          throw new Error('Selecione pelo menos uma cidade para este Admin Local.');
        }
        const primaryUf = extractStateUfFromCityId(cleanCities[0]);
        await adminService.createAdminRequest(
          {
            actionType: isUpdatingExistingOperator ? 'update_local' : 'add_local',
            stateUF: primaryUf,
            targetUid: operatorUid.trim(),
            targetEmail: operatorEmail.trim(),
            targetDisplayName: operatorDisplayName.trim(),
            targetCityIds: cleanCities,
            reason: operatorRequestReason.trim() || undefined,
          },
          currentUser,
          adminAccess
        );
        setIsEditingOperator(false);
        setTeamFeedback(
          `Solicitação enviada ao Super Admin para aprovar ${operatorDisplayName.trim()} (${primaryUf}).`
        );
        await refreshAuditAndTeam();
        return;
      }

      const input: OperatorUpsertInput = {
        uid: operatorUid.trim(),
        email: operatorEmail.trim(),
        displayName: operatorDisplayName.trim(),
        role: isStateAdmin ? 'regional_moderator' : operatorRole,
        cityIds:
          (isStateAdmin ? 'regional_moderator' : operatorRole) === 'regional_moderator'
            ? operatorCities
            : [],
        stateUFs: operatorRole === 'state_admin' ? operatorStateUFs : undefined,
        teamManagementMode: operatorRole === 'state_admin' ? operatorTeamMode : undefined,
      };

      const outcome = await adminService.upsertAdminOperator(
        input,
        currentUser,
        adminAccess
      );
      setIsEditingOperator(false);
      setTeamFeedback(
        outcome === 'created'
          ? `Operador ${input.displayName} adicionado à equipe.`
          : `Permissões de ${input.displayName} atualizadas.`
      );
      await refreshAuditAndTeam();
    } catch (err) {
      setOperatorFormError(
        getFriendlyErrorMessage(err, 'Não foi possível salvar o operador.')
      );
    } finally {
      setIsSavingOperator(false);
    }
  };

  const handleToggleStateAdminTeamMode = async (op: AdminOperator) => {
    if (!isSuperAdmin || op.role !== 'state_admin' || togglingModeUid) return;
    const nextMode: StateTeamManagementMode =
      op.teamManagementMode === 'free' ? 'approval_required' : 'free';
    setTogglingModeUid(op.uid);
    setTeamError(null);
    setTeamFeedback(null);
    try {
      await adminService.updateStateAdminTeamMode(op, nextMode, 'super_admin');
      setTeamFeedback(
        `Modo de equipe de ${op.displayName} alterado para "${
          nextMode === 'free' ? 'Acesso livre' : 'Sob aprovação'
        }".`
      );
      await refreshAuditAndTeam();
    } catch (err) {
      setTeamError(
        getFriendlyErrorMessage(err, 'Não foi possível alterar a permissão de equipe.')
      );
    } finally {
      setTogglingModeUid(null);
    }
  };

  const handleRemoveOperator = async (operator: AdminOperator) => {
    if (!canManageTeam || !currentUser) return;
    setTeamError(null);
    setTeamFeedback(null);
    try {
      if (isStateAdmin && adminAccess?.teamManagementMode !== 'free') {
        const targetUf =
          operator.stateUF ||
          operator.stateUFs[0] ||
          extractStateUfFromCityId(operator.cityIds[0] || 'global');
        await adminService.createAdminRequest(
          {
            actionType: 'remove_local',
            stateUF: targetUf,
            targetUid: operator.uid,
            targetEmail: operator.email,
            targetDisplayName: operator.displayName,
            targetCityIds: operator.cityIds,
          },
          currentUser,
          adminAccess
        );
        setConfirmRemoveOperatorUid(null);
        setTeamFeedback(
          `Solicitação de remoção de ${operator.displayName} enviada para aprovação do Super Admin.`
        );
        await refreshAuditAndTeam();
        return;
      }

      await adminService.removeAdminOperator(operator, adminAccess?.role);
      setConfirmRemoveOperatorUid(null);
      setTeamFeedback(`Acesso administrativo de ${operator.displayName} revogado.`);
      await refreshAuditAndTeam();
    } catch (err) {
      setTeamError(getFriendlyErrorMessage(err, 'Não foi possível remover o operador.'));
    }
  };

  const handleApproveAdminRequest = async (req: AdminOperatorRequest) => {
    if (!isSuperAdmin || !currentUser || processingRequestId) return;
    setProcessingRequestId(req.id);
    setTeamError(null);
    setTeamFeedback(null);
    try {
      await adminService.approveAdminRequest(req, currentUser);
      setTeamFeedback(
        `Solicitação de ${req.requestedByName} aprovada: ${req.targetDisplayName} (${req.stateUF}).`
      );
      await refreshAuditAndTeam();
    } catch (err) {
      setTeamError(getFriendlyErrorMessage(err, 'Não foi possível aprovar a solicitação.'));
    } finally {
      setProcessingRequestId(null);
    }
  };

  const handleRejectAdminRequest = async (req: AdminOperatorRequest) => {
    if (!isSuperAdmin || !currentUser || processingRequestId) return;
    setProcessingRequestId(req.id);
    setTeamError(null);
    setTeamFeedback(null);
    try {
      await adminService.rejectAdminRequest(req, currentUser, rejectReasonInput);
      setRejectingRequestId(null);
      setRejectReasonInput('');
      setTeamFeedback(`Solicitação de ${req.requestedByName} recusada.`);
      await refreshAuditAndTeam();
    } catch (err) {
      setTeamError(getFriendlyErrorMessage(err, 'Não foi possível recusar a solicitação.'));
    } finally {
      setProcessingRequestId(null);
    }
  };

  const DEFAULT_VERIFIED_BADGE_MAP: Record<VerifiedAccountType, string> = {
    municipal: 'Prefeitura Municipal',
    mandate: 'Vereador(a) · Mandato 2025–2028',
    ngo: 'ONG Parceira',
    expert: 'Especialista',
  };

  const isSafeExternalLink = (raw?: string): boolean => {
    if (!raw) return false;
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  };

  const refreshVerifiedSection = async () => {
    if (!isSuperAdmin) return;
    setIsLoadingVerified(true);
    setVerifiedError(null);
    try {
      const [accounts, requests] = await Promise.all([
        adminService.getVerifiedAccounts(),
        adminService.getVerificationRequests(),
      ]);
      setVerifiedAccounts(accounts);
      setVerificationRequests(requests);
    } catch (err) {
      setVerifiedError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar selos e solicitações.')
      );
    } finally {
      setIsLoadingVerified(false);
    }
  };

  const handleOpenAddVerified = () => {
    setIsUpdatingExistingVerified(false);
    setVerifUid('');
    setVerifType('municipal');
    setVerifEntityName('');
    setVerifBadgeLabel('Prefeitura Municipal');
    setVerifStateUf(currentCity.state.toUpperCase());
    setVerifCityId(currentCity.id);
    setVerifValidUntil('2028-12-31');
    setVerifGrantRegionalAdmin(false);
    setVerifAdminEmail('');
    setVerifAdminDisplayName('');
    setVerifFormError(null);
    setVerifiedFeedback(null);
    setIsEditingVerified(true);
  };

  const handleOpenEditVerified = (acc: VerifiedAccount) => {
    const derivedUf = extractStateUfFromCityId(acc.cityId);
    setIsUpdatingExistingVerified(true);
    setVerifUid(acc.uid);
    setVerifType(acc.type);
    setVerifEntityName(acc.entityName);
    setVerifBadgeLabel(acc.badgeLabel);
    setVerifStateUf(derivedUf !== 'GLOBAL' ? derivedUf : currentCity.state.toUpperCase());
    setVerifCityId(acc.cityId || currentCity.id);
    setVerifValidUntil(acc.validUntil ? toMandateDateInputValue(acc.validUntil) : '2028-12-31');
    setVerifGrantRegionalAdmin(false);
    setVerifAdminEmail('');
    setVerifAdminDisplayName(acc.entityName);
    setVerifFormError(null);
    setVerifiedFeedback(null);
    setIsEditingVerified(true);
  };

  const handleSelectVerifiedFormType = (nextType: VerifiedAccountType) => {
    setVerifType(nextType);
    if (nextType !== 'municipal') {
      setVerifGrantRegionalAdmin(false);
    }
    const isCurrentDefault = Object.values(DEFAULT_VERIFIED_BADGE_MAP).includes(
      verifBadgeLabel.trim()
    );
    if (!verifBadgeLabel.trim() || isCurrentDefault) {
      setVerifBadgeLabel(DEFAULT_VERIFIED_BADGE_MAP[nextType]);
    }
  };

  const handleSaveVerifiedAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !isSuperAdmin) return;
    setIsSavingVerified(true);
    setVerifFormError(null);
    setVerifiedFeedback(null);

    try {
      const res = await adminService.upsertVerifiedAccount(
        {
          uid: verifUid.trim(),
          type: verifType,
          entityName: verifEntityName.trim(),
          cityId: verifCityId,
          badgeLabel: verifBadgeLabel.trim(),
          validUntil: verifType === 'mandate' ? verifValidUntil : undefined,
          grantRegionalAdmin: verifType === 'municipal' && verifGrantRegionalAdmin,
          email: verifAdminEmail.trim() || undefined,
          displayName: verifAdminDisplayName.trim() || verifEntityName.trim(),
        },
        currentUser,
        adminAccess
      );
      setIsEditingVerified(false);
      setVerifiedFeedback(
        `${
          res.mode === 'created' ? 'Selo verificado concedido' : 'Selo verificado atualizado'
        } para ${verifEntityName.trim()}${
          res.linkedAdmin ? ' e vinculado como Admin Local da cidade.' : '.'
        }`
      );
      await Promise.all([refreshVerifiedSection(), refreshAuditAndTeam()]);
    } catch (err) {
      setVerifFormError(
        getFriendlyErrorMessage(err, 'Não foi possível salvar a conta verificada.')
      );
    } finally {
      setIsSavingVerified(false);
    }
  };

  const handleRevokeVerifiedAccount = async (acc: VerifiedAccount) => {
    if (!isSuperAdmin || revokingVerifiedUid) return;
    setRevokingVerifiedUid(acc.uid);
    setVerifiedError(null);
    setVerifiedFeedback(null);
    try {
      await adminService.revokeVerifiedAccount(acc, adminAccess);
      setConfirmRevokeVerifiedUid(null);
      setVerifiedFeedback(`Selo verificado de ${acc.entityName} revogado.`);
      await Promise.all([refreshVerifiedSection(), refreshAuditAndTeam()]);
    } catch (err) {
      setVerifiedError(getFriendlyErrorMessage(err, 'Não foi possível revogar o selo agora.'));
    } finally {
      setRevokingVerifiedUid(null);
    }
  };

  const handleApproveVerificationRequest = async (req: VerificationRequest) => {
    if (!currentUser || !isSuperAdmin || processingVerifReqUid) return;
    setProcessingVerifReqUid(req.uid);
    setVerifiedError(null);
    setVerifiedFeedback(null);
    try {
      const badgeOverride = (requestBadgeOverrides[req.uid] ?? req.badgeLabel).trim();
      const validUntilDraft =
        req.type === 'mandate'
          ? requestValidUntilByUid[req.uid] || req.requestedValidUntil || '2028-12-31'
          : undefined;
      const grantAdmin =
        req.type === 'municipal' && Boolean(requestGrantAdminByUid[req.uid]);
      const res = await adminService.approveVerificationRequest(
        req,
        {
          badgeLabel: badgeOverride || req.badgeLabel,
          validUntil: validUntilDraft,
          grantRegionalAdmin: grantAdmin,
        },
        currentUser,
        adminAccess
      );
      setVerifiedFeedback(
        `Selo aprovado para ${req.entityName} (${req.cityName}/${req.cityState})${
          res.linkedAdmin ? ' e vinculado como Admin Local.' : '.'
        }`
      );
      await Promise.all([refreshVerifiedSection(), refreshAuditAndTeam()]);
    } catch (err) {
      setVerifiedError(getFriendlyErrorMessage(err, 'Não foi possível aprovar a solicitação.'));
    } finally {
      setProcessingVerifReqUid(null);
    }
  };

  const handleRejectVerificationRequest = async (req: VerificationRequest) => {
    if (!currentUser || !isSuperAdmin || processingVerifReqUid) return;
    setProcessingVerifReqUid(req.uid);
    setVerifiedError(null);
    setVerifiedFeedback(null);
    try {
      await adminService.rejectVerificationRequest(
        req,
        currentUser,
        rejectVerifNote,
        adminAccess
      );
      setRejectingVerifReqUid(null);
      setRejectVerifNote('');
      setVerifiedFeedback(`Solicitação de ${req.entityName} recusada.`);
      await Promise.all([refreshVerifiedSection(), refreshAuditAndTeam()]);
    } catch (err) {
      setVerifiedError(getFriendlyErrorMessage(err, 'Não foi possível recusar a solicitação.'));
    } finally {
      setProcessingVerifReqUid(null);
    }
  };

  const handleSaveSponsor = async (e: React.FormEvent) => {
    e.preventDefault();
    const isBroadScope = sponsorScopeType === 'state' || sponsorScopeType === 'national';
    if (sponsorScopeType === 'national' && !isSuperAdmin) {
      setFormError('Campanhas nacionais são restritas ao Super Admin.');
      return;
    }
    if (sponsorScopeType === 'state' && !isSuperAdmin && !isStateAdmin) {
      setFormError('Campanhas estaduais são restritas ao Admin Estadual ou Super Admin.');
      return;
    }
    if (!isBroadScope && !canManageCurrentCity) {
      setFormError(`Seu acesso regional não autoriza alterações em ${currentCity.name}.`);
      return;
    }
    if (!businessName.trim()) {
      setFormError('Preencha o nome do comércio ou campanha.');
      return;
    }
    if (!isBroadScope && !neighborhood.trim()) {
      setFormError('Informe o bairro principal de atuação.');
      return;
    }
    if (sponsorScopeType === 'state' && sponsorTargetStateUFs.length === 0) {
      setFormError('Selecione pelo menos 1 Estado (UF) para campanhas estaduais.');
      return;
    }
    const startsAtIso = fromDateTimeLocalInputValue(sponsorStartsAt);
    const endsAtIso = fromDateTimeLocalInputValue(sponsorEndsAt);
    const startsAtMs = startsAtIso ? new Date(startsAtIso).getTime() : null;
    const endsAtMs = endsAtIso ? new Date(endsAtIso).getTime() : null;

    if (startsAtMs !== null && endsAtMs !== null && endsAtMs <= startsAtMs) {
      setFormError('A data e hora de término devem ser posteriores ao início da vigência.');
      return;
    }
    if (sponsorStatus === 'scheduled' && !startsAtIso) {
      setFormError('Para salvar como Agendada, informe a data e hora de início.');
      return;
    }

    const trimmedMedia = mediaUrl.trim();
    const hasPendingUpload = mediaMode === 'image' && Boolean(pendingSponsorFile);
    if (mediaMode !== 'none' && !trimmedMedia && !hasPendingUpload) {
      setFormError(
        mediaMode === 'image'
          ? 'Envie uma imagem ou cole a URL da imagem.'
          : 'Cole o link do vídeo (YouTube, Shorts, Vimeo ou MP4).'
      );
      return;
    }

    const whatsappParsed = normalizeWhatsAppInput(whatsappUrlInput);
    if (whatsappParsed.error) {
      setFormError(whatsappParsed.error);
      return;
    }

    const websiteParsed = normalizeWebsiteInput(websiteUrlInput);
    if (websiteParsed.error) {
      setFormError(websiteParsed.error);
      return;
    }

    const socialParsed = normalizeSocialInput(socialUrlInput);
    if (socialParsed.error) {
      setFormError(socialParsed.error);
      return;
    }

    setIsSaving(true);
    setFormError(null);

    try {
      let finalMediaUrl = mediaMode === 'none' ? null : trimmedMedia || null;
      if (mediaMode === 'image' && pendingSponsorFile) {
        const uploaded = await uploadImageAsset(pendingSponsorFile, { folder: 'sponsors' });
        finalMediaUrl = uploaded.url;
      }

      let finalLogoUrl: string | null = logoUrlInput.trim() || null;
      if (pendingSponsorLogoFile) {
        const uploadedLogo = await uploadImageAsset(pendingSponsorLogoFile, { folder: 'sponsors' });
        finalLogoUrl = uploadedLogo.url;
      }

      const editingTarget = editSponsorId
        ? sponsors.find((item) => item.id === editSponsorId)
        : undefined;
      const cleanUFs = Array.from(new Set(sponsorTargetStateUFs.map((u) => u.toUpperCase())));
      const fallbackNeighborhood =
        neighborhood.trim() ||
        (sponsorScopeType === 'national'
          ? cleanUFs.length > 0
            ? cleanUFs.join(', ')
            : 'Todo o Brasil'
          : sponsorScopeType === 'state'
          ? `Estado ${cleanUFs.join(', ')}`
          : currentCity.name);

      const combinedNeighborhoodInput =
        sponsorScopeType === 'neighborhood'
          ? [neighborhood.trim(), sponsorTargetNeighborhoodsText].filter(Boolean).join(', ')
          : sponsorTargetNeighborhoodsText;

      const parsedNeighborhoods = parseNeighborhoodsInput(
        combinedNeighborhoodInput,
        fallbackNeighborhood
      );

      const nowSaveMs = Date.now();
      let resolvedStatus: SponsorStatus = sponsorStatus;
      if (endsAtMs !== null && endsAtMs <= nowSaveMs) {
        resolvedStatus = 'expired';
      } else if (sponsorStatus === 'expired' && (endsAtMs === null || endsAtMs > nowSaveMs)) {
        resolvedStatus = startsAtMs !== null && startsAtMs > nowSaveMs ? 'scheduled' : 'active';
      } else if (sponsorStatus === 'active' && startsAtMs !== null && startsAtMs > nowSaveMs) {
        resolvedStatus = 'scheduled';
      }

      const input: SponsorInput = {
        cityId: isBroadScope
          ? editingTarget?.cityId || 'global'
          : editingTarget?.cityId || currentCity.id,
        cityState: isBroadScope
          ? cleanUFs[0] || currentCity.state.toUpperCase()
          : currentCity.state.toUpperCase(),
        scopeType: sponsorScopeType,
        targetNeighborhoods:
          sponsorScopeType === 'neighborhood' ? parsedNeighborhoods.display : null,
        neighborhoodKeys:
          sponsorScopeType === 'neighborhood' || sponsorScopeType === 'city'
            ? parsedNeighborhoods.keys
            : null,
        targetStateUFs: isBroadScope ? cleanUFs : null,
        targetCategories:
          sponsorTargetCategories.length > 0 ? sponsorTargetCategories : null,
        boostTier: sponsorBoostTier,
        priorityWeight: sponsorPriorityWeight,
        status: resolvedStatus,
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        showCountdown: Boolean(endsAtIso && sponsorShowCountdown),
        isOfficialSponsor: sponsorIsOfficial,
        businessName: businessName.trim(),
        segment: segment.trim() || 'Apoiador Local',
        neighborhood: fallbackNeighborhood,
        message: message.trim() || 'Apoiando a zeladoria urbana da nossa comunidade.',
        offerText: offerText.trim() || null,
        contactLabel: contactLabel.trim() || 'Atendimento',
        mediaType: mediaMode === 'none' ? null : mediaMode,
        mediaUrl: finalMediaUrl,
        logoUrl: finalLogoUrl,
        whatsappUrl: whatsappParsed.url,
        websiteUrl: websiteParsed.url,
        socialUrl: socialParsed.url,
        actionUrl: whatsappParsed.url || websiteParsed.url || socialParsed.url || null,
      };

      if (editSponsorId) {
        await adminService.updateSponsor(editSponsorId, input, adminAccess?.role);
        if (previousSponsorMediaUrl && previousSponsorMediaUrl !== finalMediaUrl) {
          void deleteStorageAssetByUrl(previousSponsorMediaUrl);
        }
        if (previousSponsorLogoUrl && previousSponsorLogoUrl !== finalLogoUrl) {
          void deleteStorageAssetByUrl(previousSponsorLogoUrl);
        }
      } else {
        await adminService.createSponsor(input, adminAccess?.role);
      }

      clearPendingSponsorFile();
      clearPendingSponsorLogoFile();
      setIsEditingSponsor(false);
      onSponsorsChanged();
      void refreshAuditAndTeam();
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Erro ao salvar campanha.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleSponsorStatus = async (s: LocalSponsor) => {
    if (!canManageSponsorItem(s) || togglingSponsorId) return;
    setFormError(null);
    const effective = computeEffectiveSponsorStatus(s, adminNowMs);
    if (effective === 'expired') {
      handleOpenEditSponsor(s);
      setFormError('Esta campanha expirou. Defina uma nova duração ou data de término para reativá-la.');
      return;
    }
    const nextStatus: SponsorStatus = effective === 'paused' ? 'active' : 'paused';
    setTogglingSponsorId(s.id);
    try {
      await adminService.updateSponsor(
        s.id,
        {
          cityId: s.cityId,
          businessName: s.businessName,
          status: nextStatus,
        },
        adminAccess?.role
      );
      onSponsorsChanged();
      void refreshAuditAndTeam();
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Não foi possível alterar o status da campanha.'));
    } finally {
      setTogglingSponsorId(null);
    }
  };

  const handleDeleteSponsor = async (sponsorId: string) => {
    const targetSponsor = sponsors.find((s) => s.id === sponsorId);
    if (!targetSponsor || !canManageSponsorItem(targetSponsor)) return;
    setFormError(null);
    try {
      await adminService.deleteSponsor(sponsorId, adminAccess?.role, {
        cityId: targetSponsor.cityId ?? currentCity.id,
        cityState:
          targetSponsor.targetStateUFs?.[0] ||
          targetSponsor.cityState ||
          currentCity.state.toUpperCase(),
        businessName: targetSponsor.businessName,
      });
      if (targetSponsor.mediaUrl) {
        void deleteStorageAssetByUrl(targetSponsor.mediaUrl);
      }
      setConfirmDeleteSponsorId(null);
      onSponsorsChanged();
      void refreshAuditAndTeam();
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err, 'Erro ao remover anunciante.'));
    }
  };

  const refreshConsolidatedStats = async () => {
    if (!adminAccess) return;
    setIsLoadingGlobalStats(true);
    const canViewStates =
      adminAccess.role === 'super_admin' || adminAccess.role === 'state_admin';
    if (canViewStates) setIsLoadingStateStats(true);
    try {
      const [consolidated, stateOverview] = await Promise.all([
        adminService.getConsolidatedCityStats(adminAccess),
        canViewStates
          ? adminService.getStateStatsOverview(adminAccess).catch(() => [] as StateStatsDocument[])
          : Promise.resolve([] as StateStatsDocument[]),
      ]);
      setGlobalCityStats(consolidated);
      setStateStatsOverview(stateOverview);
      if (selectedAnalyticsState) {
        const refreshedState = stateOverview.find((s) => s.uf === selectedAnalyticsState.uf);
        if (refreshedState) setSelectedAnalyticsState(refreshedState);
      }
    } catch {
      // Non-blocking background refresh
    } finally {
      setIsLoadingGlobalStats(false);
      setIsLoadingStateStats(false);
    }
  };

  const handleSelectAnalyticsState = async (stateDoc: StateStatsDocument) => {
    if (!adminAccess) return;
    setSelectedAnalyticsState(stateDoc);
    setSelectedAnalyticsCity(null);
    setAnalyticsLevel('state');
    setStateCitiesList([]);
    setStateCitiesCursor(null);
    setStateCitiesHasMore(false);
    setIsLoadingStateCities(true);
    try {
      const page = await adminService.getCitiesAnalyticsByState({
        uf: stateDoc.uf,
        access: adminAccess,
        pageSize: 20,
      });
      setStateCitiesList(page.cities);
      setStateCitiesCursor(page.lastDoc);
      setStateCitiesHasMore(page.hasMore);
    } catch {
      setStateCitiesList([]);
    } finally {
      setIsLoadingStateCities(false);
    }
  };

  const handleLoadMoreAnalyticsCities = async () => {
    if (
      !adminAccess ||
      !selectedAnalyticsState ||
      !stateCitiesCursor ||
      !stateCitiesHasMore ||
      isLoadingMoreStateCities
    ) {
      return;
    }
    setIsLoadingMoreStateCities(true);
    try {
      const next = await adminService.getCitiesAnalyticsByState({
        uf: selectedAnalyticsState.uf,
        access: adminAccess,
        cursor: stateCitiesCursor,
        pageSize: 20,
      });
      setStateCitiesList((prev) => {
        const seen = new Set(prev.map((c) => c.cityId));
        return [...prev, ...next.cities.filter((c) => !seen.has(c.cityId))];
      });
      setStateCitiesCursor(next.lastDoc);
      setStateCitiesHasMore(next.hasMore);
    } catch {
      // Non-blocking
    } finally {
      setIsLoadingMoreStateCities(false);
    }
  };

  const handleRebuildStateStats = async () => {
    if (!adminAccess || isRebuildingStateStats) return;
    setIsRebuildingStateStats(true);
    setStateStatsFeedback(null);
    try {
      const targetUf =
        analyticsLevel !== 'overview' && selectedAnalyticsState
          ? selectedAnalyticsState.uf
          : 'ALL';
      const rebuilt = await adminService.rebuildStateStatsFromCloud(adminAccess, targetUf);
      if (targetUf === 'ALL') {
        setStateStatsOverview(rebuilt);
      } else {
        await refreshConsolidatedStats();
        if (selectedAnalyticsState) {
          const updatedState = rebuilt.find((s) => s.uf === selectedAnalyticsState.uf);
          if (updatedState) setSelectedAnalyticsState(updatedState);
          const page = await adminService.getCitiesAnalyticsByState({
            uf: selectedAnalyticsState.uf,
            access: adminAccess,
            pageSize: 20,
          });
          setStateCitiesList(page.cities);
          setStateCitiesCursor(page.lastDoc);
          setStateCitiesHasMore(page.hasMore);
          if (selectedAnalyticsCity) {
            const updatedCity = page.cities.find((c) => c.cityId === selectedAnalyticsCity.cityId);
            if (updatedCity) setSelectedAnalyticsCity(updatedCity);
          }
        }
      }
      setStateStatsFeedback(
        targetUf === 'ALL'
          ? 'Totais estaduais recalculados e sincronizados.'
          : `Totais de ${targetUf} atualizados.`
      );
      window.setTimeout(() => setStateStatsFeedback(null), 4000);
    } catch (err) {
      setStateStatsFeedback(
        getFriendlyErrorMessage(err, 'Não foi possível recalcular os totais estaduais.')
      );
    } finally {
      setIsRebuildingStateStats(false);
    }
  };

  const handleExportAnalyticsCsv = () => {
    const todaySlug = new Date().toISOString().slice(0, 10);
    if (analyticsLevel === 'city' && selectedAnalyticsCity) {
      const c = selectedAnalyticsCity;
      const headers = [
        'Município',
        'UF',
        'Categoria',
        'Total',
        'Em Aberto / Aguardando',
        'Resolvidos',
        'Tempo Médio (dias)',
      ];
      const rows = REPORT_CATEGORIES.map((cat) => {
        const total = c.categoryTotalCounts?.[cat.id] ?? 0;
        const open = c.categoryOpenCounts?.[cat.id] ?? 0;
        const resolved = c.categoryResolvedCounts?.[cat.id] ?? 0;
        const days = c.categoryResolutionDays?.[cat.id] ?? 0;
        const avg = resolved > 0 ? Math.round((days / resolved) * 10) / 10 : '';
        return [c.cityName || c.cityId, c.stateUF || '', cat.label, total, open, resolved, avg];
      }).filter((r) => Number(r[3]) > 0);
      adminService.exportAnalyticsCsv({
        filename: `olhonarua-analytics-${c.cityId}-${todaySlug}.csv`,
        headers,
        rows,
      });
      return;
    }

    if (analyticsLevel === 'state' && selectedAnalyticsState) {
      const s = selectedAnalyticsState;
      const headers = [
        'UF',
        'Município',
        'Slug',
        'Total',
        'Em Aberto',
        'Aguardando',
        'Resolvidos',
        'Taxa Resolução (%)',
        'Tempo Médio (dias)',
        'Bairro Mais Crítico',
      ];
      const rows = stateCitiesList.map((c) => {
        const rate = c.total > 0 ? Math.round((c.resolvedCount / c.total) * 100) : 0;
        const avg =
          c.resolvedCount > 0 ? Math.round((c.totalResolutionDays / c.resolvedCount) * 10) / 10 : '';
        return [
          s.uf,
          c.cityName || c.cityId,
          c.cityId,
          c.total,
          c.openCount,
          c.awaitingCount,
          c.resolvedCount,
          rate,
          avg,
          c.topNeighborhoodName || '',
        ];
      });
      adminService.exportAnalyticsCsv({
        filename: `olhonarua-estado-${s.uf}-${todaySlug}.csv`,
        headers,
        rows,
      });
      return;
    }

    if (stateStatsOverview.length > 0) {
      const headers = [
        'UF',
        'Estado',
        'Municípios Ativos',
        'Total Relatos',
        'Em Aberto',
        'Aguardando',
        'Resolvidos',
        'Taxa Resolução (%)',
        'Tempo Médio (dias)',
        'SLA < 24h',
        'SLA 1-7 dias',
        'SLA 7-30 dias',
        'SLA > 30 dias',
      ];
      const rows = stateStatsOverview.map((s) => {
        const rate = s.total > 0 ? Math.round((s.resolvedCount / s.total) * 100) : 0;
        const avg =
          s.resolvedCount > 0 ? Math.round((s.totalResolutionDays / s.resolvedCount) * 10) / 10 : '';
        return [
          s.uf,
          s.stateName,
          s.activeCitiesCount,
          s.total,
          s.openCount,
          s.awaitingCount,
          s.resolvedCount,
          rate,
          avg,
          s.resolutionBuckets?.under24h ?? 0,
          s.resolutionBuckets?.days1to7 ?? 0,
          s.resolutionBuckets?.days7to30 ?? 0,
          s.resolutionBuckets?.over30d ?? 0,
        ];
      });
      adminService.exportAnalyticsCsv({
        filename: `olhonarua-brasil-estados-${todaySlug}.csv`,
        headers,
        rows,
      });
      return;
    }

    if (globalCityStats && globalCityStats.topCities.length > 0) {
      const headers = [
        'Município',
        'UF',
        'Total',
        'Em Aberto',
        'Aguardando',
        'Resolvidos',
        'Taxa Resolução (%)',
        'Tempo Médio (dias)',
        'Bairro Mais Crítico',
      ];
      const rows = globalCityStats.topCities.map((c) => [
        c.cityName || c.cityId,
        c.stateUF || '',
        c.total,
        c.openCount,
        c.awaitingCount,
        c.resolvedCount,
        c.resolutionRate,
        c.avgResolutionDays ?? '',
        c.topNeighborhoodName || '',
      ]);
      adminService.exportAnalyticsCsv({
        filename: `olhonarua-municipios-${todaySlug}.csv`,
        headers,
        rows,
      });
    }
  };

  const handleLoadMoreModReports = async (advancePage = false) => {
    if (!adminAccess || !modCursor || !modHasMoreCloud || isLoadingMoreModReports) return;
    setIsLoadingMoreModReports(true);
    setModQueryError(null);
    try {
      const next = await adminService.queryModerationReports({
        access: adminAccess,
        cityFilter: modCityFilter,
        statusFilter: modStatusFilter,
        categoryFilter: modCategoryFilter,
        searchText: modAppliedSearch,
        cursor: modCursor,
        pageSize: MODERATION_PAGE_SIZE,
      });

      setModReports((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const appended = next.reports.filter((item) => !seen.has(item.id));
        const updated = [...prev, ...appended];
        if (advancePage && updated.length > modPage * MODERATION_PAGE_SIZE) {
          setModPage((p) => p + 1);
        }
        return updated;
      });
      setModCursor(next.lastDoc);
      setModHasMoreCloud(next.hasMore);
      setModUsedFallback(next.usedFallback);
    } catch (err) {
      setModQueryError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar mais ocorrências.')
      );
    } finally {
      setIsLoadingMoreModReports(false);
    }
  };

  const handleNextModPage = () => {
    if (modPage < totalLoadedModPages) {
      setModPage((p) => p + 1);
      return;
    }
    if (modHasMoreCloud && modCursor) {
      void handleLoadMoreModReports(true);
    }
  };

  const handleToggleReportStatus = async (report: CivicReport) => {
    if (report.isSeed || !adminService.canOperatorAccessCity(adminAccess, report.cityId)) return;
    setModeratingReportId(report.id);
    setModerationMessage(null);
    const nextStatus: ReportStatus =
      report.status === 'Resolvido' ? 'Em aberto' : 'Resolvido';
    try {
      await adminService.updateReportStatusAsAdmin(report.id, nextStatus, adminAccess?.role);
      setModReports((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, status: nextStatus } : r))
      );
      setQueueReportCache((prev) =>
        prev[report.id] ? { ...prev, [report.id]: { ...prev[report.id], status: nextStatus } } : prev
      );
      if (nextStatus === 'Resolvido') {
        setModerationQueue((prev) => prev.filter((item) => item.reportId !== report.id));
        if (inspectedQueueReportId === report.id) {
          setInspectedQueueReportId(null);
        }
      }
      setModerationMessage(`Status atualizado para "${nextStatus}".`);
      void refreshAuditAndTeam();
      void refreshConsolidatedStats();
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Erro ao atualizar status da ocorrência.')
      );
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleUpdateReportUrgency = async (
    report: CivicReport,
    nextUrgency: UrgencyLevel
  ) => {
    if (
      report.isSeed ||
      report.urgency === nextUrgency ||
      !adminService.canOperatorAccessCity(adminAccess, report.cityId)
    ) {
      return;
    }
    setModeratingReportId(report.id);
    setModerationMessage(null);
    try {
      await adminService.updateReportUrgencyAsAdmin(
        report.id,
        nextUrgency,
        adminAccess?.role
      );
      setModReports((prev) =>
        prev.map((r) => (r.id === report.id ? { ...r, urgency: nextUrgency } : r))
      );
      setQueueReportCache((prev) =>
        prev[report.id] ? { ...prev, [report.id]: { ...prev[report.id], urgency: nextUrgency } } : prev
      );
      setModerationMessage(`Urgência ajustada para "${nextUrgency}".`);
      void refreshAuditAndTeam();
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Erro ao ajustar urgência da ocorrência.')
      );
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleInspectQueuePetPost = async (postId: string) => {
    if (inspectedQueuePetPost?.id === postId) {
      setInspectedQueuePetPost(null);
      return;
    }
    setIsLoadingQueuePetPreview(true);
    try {
      const loaded = await petService.getPetPostById(postId);
      setInspectedQueuePetPost(loaded);
      if (!loaded) {
        setModerationMessage('Publicação da Causa Animal não encontrada ou já removida.');
      }
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Não foi possível carregar detalhes da publicação pet.')
      );
    } finally {
      setIsLoadingQueuePetPreview(false);
    }
  };

  const handleInspectQueueReport = async (item: ModerationQueueItem) => {
    if (inspectedQueueReportId === item.reportId) {
      setInspectedQueueReportId(null);
      return;
    }

    const cached =
      queueReportCache[item.reportId] ??
      modReports.find((r) => r.id === item.reportId) ??
      allReports.find((r) => r.id === item.reportId);

    if (cached) {
      setQueueReportCache((prev) =>
        prev[cached.id] ? prev : { ...prev, [cached.id]: cached }
      );
      setInspectedQueueReportId(item.reportId);
      return;
    }

    setIsLoadingQueueReportPreview(true);
    try {
      const loaded = await storageService.getCloudReportById(item.reportId);
      if (!loaded) {
        setModerationMessage('Ocorrência não encontrada ou já removida.');
        return;
      }
      setQueueReportCache((prev) => ({ ...prev, [loaded.id]: loaded }));
      setInspectedQueueReportId(item.reportId);
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Não foi possível carregar detalhes da ocorrência.')
      );
    } finally {
      setIsLoadingQueueReportPreview(false);
    }
  };

  const handleDismissModerationItem = async (item: ModerationQueueItem) => {
    if (!adminService.canOperatorAccessCity(adminAccess, item.cityId || currentCity.id)) return;
    setModeratingReportId(item.reportId);
    setModerationMessage(null);
    try {
      await adminService.dismissModerationItem(item.reportId, adminAccess?.role, {
        cityId: item.cityId,
        reportTitle: item.reportTitle,
        targetType: item.targetType,
      });
      setModerationQueue((prev) => prev.filter((entry) => entry.reportId !== item.reportId));
      if (inspectedQueuePetPost?.id === item.reportId) {
        setInspectedQueuePetPost(null);
      }
      if (inspectedQueueReportId === item.reportId) {
        setInspectedQueueReportId(null);
      }
      setModerationMessage('Denúncia arquivada na fila de moderação.');
      void refreshAuditAndTeam();
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Não foi possível arquivar a denúncia.')
      );
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleResolveFromQueue = async (item: ModerationQueueItem) => {
    if (!adminService.canOperatorAccessCity(adminAccess, item.cityId || currentCity.id)) return;
    setModeratingReportId(item.reportId);
    setModerationMessage(null);
    try {
      if (item.targetType === 'pet_post') {
        const pet =
          inspectedQueuePetPost?.id === item.reportId
            ? inspectedQueuePetPost
            : await petService.getPetPostById(item.reportId);
        const closedStatus = pet?.postType === 'rescue' ? 'rescued' : 'adopted';
        await adminService.updatePetPostStatusAsAdmin(
          item.reportId,
          closedStatus,
          adminAccess?.role
        );
        setModerationQueue((prev) => prev.filter((entry) => entry.reportId !== item.reportId));
        if (inspectedQueuePetPost?.id === item.reportId) {
          setInspectedQueuePetPost(null);
        }
        setModerationMessage(
          `Publicação da Causa Animal encerrada como "${closedStatus === 'rescued' ? 'Resgatado' : 'Adotado'}".`
        );
        void refreshAuditAndTeam();
      } else {
        await adminService.updateReportStatusAsAdmin(
          item.reportId,
          'Resolvido',
          adminAccess?.role
        );
        setModerationQueue((prev) => prev.filter((entry) => entry.reportId !== item.reportId));
        setModReports((prev) =>
          prev.map((r) => (r.id === item.reportId ? { ...r, status: 'Resolvido' } : r))
        );
        setQueueReportCache((prev) =>
          prev[item.reportId]
            ? { ...prev, [item.reportId]: { ...prev[item.reportId], status: 'Resolvido' } }
            : prev
        );
        if (inspectedQueueReportId === item.reportId) {
          setInspectedQueueReportId(null);
        }
        setModerationMessage('Ocorrência denunciada marcada como "Resolvido".');
        void refreshAuditAndTeam();
        void refreshConsolidatedStats();
      }
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Erro ao atualizar status da publicação denunciada.')
      );
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleDeleteReport = async (reportId: string) => {
    const queueItem = moderationQueue.find((q) => q.reportId === reportId);
    const targetReport =
      modReports.find((r) => r.id === reportId) ??
      allReports.find((r) => r.id === reportId) ??
      queueReportCache[reportId];
    const targetCityId = targetReport?.cityId ?? queueItem?.cityId ?? currentCity.id;
    if (!adminService.canOperatorAccessCity(adminAccess, targetCityId)) return;

    setModeratingReportId(reportId);
    setModerationMessage(null);
    try {
      if (queueItem?.targetType === 'pet_post') {
        const petPreview =
          inspectedQueuePetPost?.id === reportId
            ? inspectedQueuePetPost
            : await petService.getPetPostById(reportId).catch(() => null);
        await adminService.deletePetPostAsAdmin(reportId, adminAccess?.role);
        if (petPreview?.photoUrl) {
          void deleteStorageAssetByUrl(petPreview.photoUrl);
        }
        if (inspectedQueuePetPost?.id === reportId) {
          setInspectedQueuePetPost(null);
        }
        setConfirmDeleteQueueReportId(null);
        setModerationQueue((prev) => prev.filter((item) => item.reportId !== reportId));
        setModerationMessage('Publicação da Causa Animal removida com sucesso.');
        void refreshAuditAndTeam();
      } else {
        await adminService.deleteReportAsAdmin(reportId, adminAccess?.role);
        if (targetReport?.photoUrl) {
          void deleteStorageAssetByUrl(targetReport.photoUrl);
        }
        if (targetReport?.resolution?.photoUrl) {
          void deleteStorageAssetByUrl(targetReport.resolution.photoUrl);
        }
        setConfirmDeleteReportId(null);
        setConfirmDeleteQueueReportId(null);
        if (expandedModReportId === reportId) {
          setExpandedModReportId(null);
        }
        if (inspectedQueueReportId === reportId) {
          setInspectedQueueReportId(null);
        }
        setModerationQueue((prev) => prev.filter((item) => item.reportId !== reportId));
        setModReports((prev) => prev.filter((item) => item.id !== reportId));
        setModerationMessage('Ocorrência removida com sucesso.');
        void refreshAuditAndTeam();
        void refreshConsolidatedStats();
      }
    } catch (err) {
      setModerationMessage(
        getFriendlyErrorMessage(err, 'Erro ao remover publicação.')
      );
    } finally {
      setModeratingReportId(null);
    }
  };

  const handleRebuildCityStats = async () => {
    if (!canManageCurrentCity) return;
    setIsRebuildingStats(true);
    setRebuildMessage(null);
    try {
      const rebuilt = await adminService.rebuildCityStats(currentCity.id, adminAccess?.role);
      setRebuildMessage(
        `Estatísticas de ${currentCity.name} sincronizadas (${rebuilt.total} relato(s) consolidados).`
      );
      void refreshAuditAndTeam();
      void refreshConsolidatedStats();
    } catch (err) {
      setRebuildMessage(
        getFriendlyErrorMessage(err, 'Não foi possível recalcular as estatísticas agora.')
      );
    } finally {
      setIsRebuildingStats(false);
    }
  };

  const handleRefreshFeedback = async () => {
    if (!isSuperAdmin) return;
    setIsLoadingFeedback(true);
    setFeedbackError(null);
    try {
      const list = await feedbackService.listBetaFeedback();
      setFeedbackItems(list);
    } catch (err) {
      setFeedbackError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar a lista de feedbacks.')
      );
    } finally {
      setIsLoadingFeedback(false);
    }
  };

  const handleUpdateFeedbackStatus = async (
    feedbackId: string,
    nextStatus: BetaFeedbackStatus
  ) => {
    if (!isSuperAdmin) return;
    setUpdatingFeedbackId(feedbackId);
    setFeedbackError(null);
    try {
      await feedbackService.updateBetaFeedbackStatus(feedbackId, nextStatus);
      setFeedbackItems((prev) =>
        prev.map((item) =>
          item.id === feedbackId
            ? { ...item, status: nextStatus, updatedAt: new Date().toISOString() }
            : item
        )
      );
    } catch (err) {
      setFeedbackError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar o status do feedback.')
      );
    } finally {
      setUpdatingFeedbackId(null);
    }
  };

  const handleDeleteFeedback = async (feedbackId: string) => {
    if (!isSuperAdmin) return;
    setUpdatingFeedbackId(feedbackId);
    setFeedbackError(null);
    try {
      await feedbackService.deleteBetaFeedback(feedbackId);
      setFeedbackItems((prev) => prev.filter((item) => item.id !== feedbackId));
      setConfirmDeleteFeedbackId(null);
    } catch (err) {
      setFeedbackError(
        getFriendlyErrorMessage(err, 'Não foi possível excluir o feedback.')
      );
    } finally {
      setUpdatingFeedbackId(null);
    }
  };

  const isLaunchBannerEnabled = launchConfig?.showLaunchTestBanner !== false;

  const handleToggleLaunchTestBanner = async () => {
    if (!isSuperAdmin || !currentUser || isUpdatingLaunchBanner) return;
    const nextEnabled = !isLaunchBannerEnabled;
    setIsUpdatingLaunchBanner(true);
    setLaunchBannerControlError(null);
    try {
      await feedbackService.setLaunchTestBannerEnabled(nextEnabled, currentUser);
    } catch (err) {
      setLaunchBannerControlError(
        getFriendlyErrorMessage(
          err,
          'Não foi possível atualizar a exibição do aviso inicial.'
        )
      );
    } finally {
      setIsUpdatingLaunchBanner(false);
    }
  };

  const formatAffiliateActionLabel = (action?: AffiliateReferralAction): string => {
    if (action === 'report_created') return 'Publicou ocorrência';
    if (action === 'report_confirmed') return 'Confirmou relato';
    if (action === 'comment_added') return 'Comentou em ocorrência';
    if (action === 'pet_created') return 'Publicou na Causa Animal';
    if (action === 'pet_supported') return 'Apoiou post pet';
    return 'Ação cívica realizada';
  };

  const handleRefreshAffiliates = async () => {
    if (!isSuperAdmin) return;
    setIsLoadingAffiliates(true);
    setAffiliatesError(null);
    try {
      const list = await affiliateService.listAffiliates();
      setAffiliatesList(list);
      if (expandedAffiliateCode) {
        const refreshedRefs = await affiliateService
          .listAffiliateReferrals(expandedAffiliateCode)
          .catch(() => []);
        setAffiliateReferralsByCode((prev) => ({
          ...prev,
          [expandedAffiliateCode]: refreshedRefs,
        }));
      }
    } catch (err) {
      setAffiliatesError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar a lista de filiados.')
      );
    } finally {
      setIsLoadingAffiliates(false);
    }
  };

  const handleCreateAffiliate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || isSavingAffiliate) return;
    setAffiliateFormError(null);
    setAffiliatesFeedback(null);
    setIsSavingAffiliate(true);

    try {
      const created = await affiliateService.createAffiliate({
        affiliateUid: affiliateUidInput,
        affiliateName: affiliateNameInput,
        code: affiliateCodeInput || generateAffiliateCode(affiliateNameInput),
        note: affiliateNoteInput,
      });
      setAffiliatesList((prev) => [created, ...prev]);
      setAffiliateUidInput('');
      setAffiliateNameInput('');
      setAffiliateCodeInput('');
      setAffiliateNoteInput('');
      setIsCreatingAffiliate(false);
      setAffiliatesFeedback(
        `Filiado ${created.affiliateName} cadastrado com o código ${created.code}.`
      );
      void refreshAuditAndTeam();
    } catch (err) {
      setAffiliateFormError(
        getFriendlyErrorMessage(err, 'Não foi possível cadastrar o filiado.')
      );
    } finally {
      setIsSavingAffiliate(false);
    }
  };

  const handleToggleAffiliateStatus = async (acc: AffiliateAccount) => {
    if (!isSuperAdmin || togglingAffiliateCode) return;
    const nextStatus = acc.status === 'active' ? 'paused' : 'active';
    setTogglingAffiliateCode(acc.code);
    setAffiliatesError(null);
    setAffiliatesFeedback(null);
    try {
      await affiliateService.updateAffiliate(acc.code, { status: nextStatus });
      setAffiliatesList((prev) =>
        prev.map((item) =>
          item.code === acc.code
            ? { ...item, status: nextStatus, updatedAt: new Date().toISOString() }
            : item
        )
      );
      setAffiliatesFeedback(
        nextStatus === 'paused'
          ? `Código ${acc.code} pausado temporariamente.`
          : `Código ${acc.code} reativado.`
      );
      void refreshAuditAndTeam();
    } catch (err) {
      setAffiliatesError(
        getFriendlyErrorMessage(err, 'Não foi possível atualizar o status do código.')
      );
    } finally {
      setTogglingAffiliateCode(null);
    }
  };

  const handleDeleteAffiliate = async (code: string) => {
    if (!isSuperAdmin || deletingAffiliateCode) return;
    setDeletingAffiliateCode(code);
    setAffiliatesError(null);
    setAffiliatesFeedback(null);
    try {
      await affiliateService.deleteAffiliate(code);
      setAffiliatesList((prev) => prev.filter((item) => item.code !== code));
      if (expandedAffiliateCode === code) {
        setExpandedAffiliateCode(null);
      }
      setConfirmDeleteAffiliateCode(null);
      setAffiliatesFeedback(`Código ${code} removido.`);
      void refreshAuditAndTeam();
    } catch (err) {
      setAffiliatesError(
        getFriendlyErrorMessage(err, 'Não foi possível remover o código de filiado.')
      );
    } finally {
      setDeletingAffiliateCode(null);
    }
  };

  const handleToggleExpandAffiliate = async (code: string) => {
    if (expandedAffiliateCode === code) {
      setExpandedAffiliateCode(null);
      return;
    }
    setExpandedAffiliateCode(code);
    if (affiliateReferralsByCode[code]) return;

    setLoadingReferralsCode(code);
    try {
      const refs = await affiliateService.listAffiliateReferrals(code);
      setAffiliateReferralsByCode((prev) => ({ ...prev, [code]: refs }));
    } catch (err) {
      setAffiliatesError(
        getFriendlyErrorMessage(err, 'Não foi possível carregar os usuários indicados.')
      );
    } finally {
      setLoadingReferralsCode(null);
    }
  };

  const handleCopyAffiliateText = async (key: string, value: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        setCopiedAffiliateKey(key);
        window.setTimeout(() => {
          setCopiedAffiliateKey((prev) => (prev === key ? null : prev));
        }, 1800);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-dashboard-title"
    >
      <div className="w-full sm:max-w-4xl bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Top Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-900 text-white shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
              <Shield size={19} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="admin-dashboard-title" className="text-base font-bold text-white">
                  Painel Administrativo · Olho na Rua
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    isSuperAdmin
                      ? 'bg-teal-500/20 text-teal-200 border border-teal-400/40'
                      : isStateAdmin
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                        : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                  }`}
                >
                  {adminAccess?.isBootstrap
                    ? 'Dono · Super Admin'
                    : isSuperAdmin
                      ? 'Super Admin Nacional'
                      : isStateAdmin
                        ? `Admin Estadual (${adminAccess?.stateUFs.join(', ') || 'UF'})`
                        : 'Admin Local'}
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Gerenciamento de anúncios, moderação e auditoria · {currentCity.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-300 hover:bg-slate-800 flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tabs Bar */}
        <div className="flex items-center gap-1 px-5 border-b border-slate-200 bg-slate-50 overflow-x-auto no-scrollbar shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'overview'
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Visão Geral
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sponsors')}
            className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'sponsors'
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Anunciantes & Campanhas ({sponsors.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('analytics')}
            className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'analytics'
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Analytics & Bairros
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTab === 'reports'
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Moderação ({modReports.length}{modHasMoreCloud ? '+' : ''})</span>
            {moderationQueue.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold tabular-nums">
                {moderationQueue.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('team')}
            className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeTab === 'team'
                ? 'border-teal-700 text-teal-800'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <History size={13} />
            <span>Equipe & Auditoria</span>
            {canManageTeam && pendingRequestsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold tabular-nums">
                {pendingRequestsCount}
              </span>
            )}
          </button>
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('verified')}
              className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                activeTab === 'verified'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck size={13} />
              <span>Selos & Verificados ({verifiedAccounts.length})</span>
              {pendingVerificationRequests.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-bold tabular-nums">
                  {pendingVerificationRequests.length}
                </span>
              )}
            </button>
          )}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('affiliates')}
              className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                activeTab === 'affiliates'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Gift size={13} />
              <span>Filiados ({affiliatesList.length})</span>
              {affiliateSummary.totalQualified > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold tabular-nums">
                  {affiliateSummary.totalQualified}
                </span>
              )}
            </button>
          )}
          {isSuperAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('feedback')}
              className={`min-h-[44px] px-4 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                activeTab === 'feedback'
                  ? 'border-teal-700 text-teal-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare size={13} />
              <span>Feedbacks ({feedbackSummary.total})</span>
              {feedbackSummary.newCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold tabular-nums">
                  {feedbackSummary.newCount}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Regional Scope Warning Banner */}
        {!canManageCurrentCity && (
          <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-start gap-2 text-xs text-amber-950 shrink-0">
            <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {isStateAdmin ? (
                <>
                  Você está visualizando <strong>{currentCity.name}</strong> fora dos estados autorizados. Seu perfil de <strong>Admin Estadual</strong> atua em:{' '}
                  <strong>
                    {adminAccess?.stateUFs.length ? adminAccess.stateUFs.join(', ') : 'nenhum estado'}
                  </strong>
                  .
                </>
              ) : (
                <>
                  Você está visualizando <strong>{currentCity.name}</strong> fora da sua região. Seu perfil de <strong>Admin Local</strong> possui permissão em:{' '}
                  <strong>
                    {adminAccess?.cityIds.length ? adminAccess.cityIds.join(', ') : 'nenhuma cidade'}
                  </strong>
                  .
                </>
              )}
            </p>
          </div>
        )}

        {/* Content Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-6">
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-4 space-y-1">
                  <div className="flex items-center justify-between text-xs text-teal-800 font-medium">
                    <span>Usuários Cadastrados</span>
                    <Users size={15} />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {!isSuperAdmin
                      ? 'Restrito'
                      : isLoadingUsers
                        ? '...'
                        : totalRegisteredUsers ?? '—'}
                  </p>
                  <p className="text-[11px] text-teal-700 font-medium">
                    {isSuperAdmin ? 'Contas verificadas' : 'Visão de Super Admin'}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Relatos na Cidade</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">{totalReports}</p>
                  <p className="text-[11px] text-slate-500">
                    {globalReportsCount !== null
                      ? `${globalReportsCount} na nuvem (global)`
                      : `${allReports.length} carregados`}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Taxa de Resolução</p>
                  <p className="text-2xl font-bold text-emerald-700 tabular-nums">
                    {resolutionRate}%
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {resolvedCount} solucionados
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Quedas de Energia</p>
                  <p className="text-2xl font-bold text-amber-700 tabular-nums">
                    {powerOutagesCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Em {currentCity.name}</p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Anúncios & Cliques</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">{sponsors.length}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    {totalSponsorClicks} cliques totais
                  </p>
                </div>
              </div>

              {/* Aggregate Registered Users Count by State (UF) and City (No Name List) */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Users size={16} className="text-teal-700" />
                      <span>Usuários Cadastrados por Região</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      Contagem agregada sem listagem nominal — filtre por estado (UF) e cidade
                    </p>
                  </div>
                  {isSuperAdmin &&
                    (userStateFilter !== currentCity.state.toUpperCase() ||
                      userCityFilter !== currentCity.id) && (
                      <button
                        type="button"
                        onClick={() => {
                          setUserStateFilter(currentCity.state.toUpperCase());
                          setUserCityFilter(currentCity.id);
                        }}
                        className="self-start sm:self-auto px-3 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 transition-colors"
                      >
                        Usar cidade atual ({currentCity.name} - {currentCity.state})
                      </button>
                    )}
                </div>

                {!isSuperAdmin ? (
                  <p className="text-xs text-slate-500 py-1">
                    A contagem demográfica global de usuários cadastrados é visível apenas para Super Administradores.
                  </p>
                ) : (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="admin-users-state-filter"
                          className="block text-[11px] font-semibold text-slate-600"
                        >
                          Filtrar por Estado (UF)
                        </label>
                        <select
                          id="admin-users-state-filter"
                          value={userStateFilter}
                          onChange={(e) => {
                            setUserStateFilter(e.target.value);
                            setUserCityFilter('ALL');
                          }}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                        >
                          <option value="ALL">Todos os estados (Brasil)</option>
                          {BRAZIL_STATES.map((st) => (
                            <option key={st.uf} value={st.uf}>
                              {st.uf} — {st.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="admin-users-city-filter"
                          className="block text-[11px] font-semibold text-slate-600"
                        >
                          Filtrar por Cidade
                        </label>
                        <select
                          id="admin-users-city-filter"
                          value={userCityFilter}
                          disabled={userStateFilter === 'ALL' || isLoadingUserFilterCities}
                          onChange={(e) => setUserCityFilter(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 disabled:opacity-60"
                        >
                          <option value="ALL">
                            {userStateFilter === 'ALL'
                              ? 'Selecione um estado primeiro'
                              : isLoadingUserFilterCities
                                ? 'Carregando municípios...'
                                : `Todas as cidades (${userFilterCities.length})`}
                          </option>
                          {userFilterCities.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {usersError ? (
                      <p className="text-xs text-red-700">{usersError}</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-0.5">
                          <p className="text-[11px] font-medium text-slate-500">
                            Total na Plataforma
                          </p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {isLoadingUsers ? '...' : totalRegisteredUsers ?? '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">Contas Google registradas</p>
                        </div>

                        <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3.5 space-y-0.5">
                          <p className="text-[11px] font-medium text-teal-800">
                            {userStateFilter === 'ALL'
                              ? 'Estado (UF)'
                              : `Usuários em ${userStateFilter}`}
                          </p>
                          <p className="text-xl font-bold text-teal-900 tabular-nums">
                            {userStateFilter === 'ALL'
                              ? '—'
                              : isLoadingRegionalUsers
                                ? '...'
                                : filteredStateUsersCount ?? 0}
                          </p>
                          <p className="text-[11px] text-teal-700">
                            {userStateFilter === 'ALL'
                              ? 'Escolha uma UF acima'
                              : 'Com UF vinculada ao perfil'}
                          </p>
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] font-medium text-slate-500 truncate">
                            {userCityFilter === 'ALL'
                              ? 'Cidade selecionada'
                              : userFilterCities.find((c) => c.id === userCityFilter)?.name ||
                                userCityFilter}
                          </p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {userCityFilter === 'ALL'
                              ? '—'
                              : isLoadingRegionalUsers
                                ? '...'
                                : filteredCityUsersCount ?? 0}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {userCityFilter === 'ALL'
                              ? 'Escolha um município acima'
                              : 'Com cidade vinculada ao perfil'}
                          </p>
                        </div>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-400">
                      Contagem executada diretamente no servidor sem carregar nomes ou perfis individuais. Contas antigas passam a entrar nos filtros regionais automaticamente no próximo acesso ou atualização de perfil.
                    </p>
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="text-xs font-bold text-slate-900">
                      Guia rápido e Estatísticas Agregadas
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Use <strong>Anunciantes Locais</strong> para publicar banners na cidade selecionada ({currentCity.name}), <strong>Analytics & Bairros</strong> para acompanhar quedas de energia, <strong>Moderação</strong> para resolver ou remover ocorrências e <strong>Equipe & Auditoria</strong> para consultar o histórico de ações.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isRebuildingStats || !canManageCurrentCity}
                    onClick={() => void handleRebuildCityStats()}
                    className="min-h-[38px] px-3.5 rounded-xl border border-teal-700 bg-white hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    {isRebuildingStats ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RotateCcw size={14} />
                    )}
                    <span>Recalcular Estatísticas da Cidade</span>
                  </button>
                </div>
                {rebuildMessage && (
                  <p className="text-xs font-medium text-teal-800">{rebuildMessage}</p>
                )}
              </div>
            </div>
          )}

          {activeTab === 'sponsors' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {isSuperAdmin
                      ? `Anunciantes & Campanhas · ${currentCity.name} + Rede Estadual/Nacional`
                      : isStateAdmin
                        ? `Anunciantes & Campanhas · Estado(s) ${adminAccess?.stateUFs.join(', ')}`
                        : `Anunciantes & Campanhas · Cidades Autorizadas (${adminAccess?.stateUFs.join(', ') || currentCity.state})`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isSuperAdmin
                      ? 'Entrega geolocalizada em 4 camadas com equilíbrio 2:1 entre comércio do bairro/cidade e parceiros estaduais/nacionais'
                      : isStateAdmin
                        ? 'Gerencie campanhas de bairro, cidade e estaduais exclusivamente dentro dos estados autorizados para o seu perfil'
                        : 'Exibindo exclusivamente anunciantes locais das cidades autorizadas no seu estado'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canManageCurrentCity && !isSuperAdmin && !isStateAdmin}
                  onClick={handleOpenCreateSponsor}
                  className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Plus size={16} />
                  <span>Nova Campanha</span>
                </button>
              </div>

              {/* Campaign Telemetry KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Campanhas Ativas</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {activeSponsorsCount}
                    <span className="text-xs font-medium text-slate-400">/{sponsors.length}</span>
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Impressões Totais</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {totalSponsorImpressions.toLocaleString('pt-BR')}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Cliques Totais</p>
                  <p className="text-lg font-extrabold text-teal-800 tabular-nums mt-0.5">
                    {totalSponsorClicks.toLocaleString('pt-BR')}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">CTR Médio</p>
                  <p className="text-lg font-extrabold text-slate-900 tabular-nums mt-0.5">
                    {averageSponsorCtr.toFixed(1)}%
                  </p>
                </div>
              </div>

              {isEditingSponsor && (
                <form
                  onSubmit={handleSaveSponsor}
                  className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-teal-900">
                      {editSponsorId
                        ? 'Editar Campanha'
                        : `Nova Campanha · ${currentCity.name} (${currentCity.state})`}
                    </h4>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setIsEditingSponsor(false)}
                      className="text-xs text-slate-500 hover:text-slate-800 disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                  </div>

                  <fieldset disabled={isSaving} className="space-y-4 disabled:opacity-75">
                    {/* Block 1: Geographic Layer */}
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <Layers size={14} className="text-teal-700" />
                          <span>1. Alcance Geográfico</span>
                        </span>
                        {!isSuperAdmin && (
                          <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            {isStateAdmin
                              ? `Restrito a ${adminAccess?.stateUFs.join(', ')}`
                              : 'Estado/Nacional restrito'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            {
                              id: 'neighborhood',
                              label: 'Apenas Bairro',
                              desc: 'Exibido só no(s) bairro(s) escolhido(s)',
                              locked: !canManageCurrentCity,
                            },
                            {
                              id: 'city',
                              label: 'Cidade Inteira',
                              desc: `Todo município (${currentCity.name})`,
                              locked: !canManageCurrentCity,
                            },
                            {
                              id: 'state',
                              label: 'Estado (UF)',
                              desc: isStateAdmin
                                ? `Cidades em ${adminAccess?.stateUFs.join(', ')}`
                                : 'Cidades de 1 ou mais UFs',
                              locked: !isSuperAdmin && !isStateAdmin,
                            },
                            {
                              id: 'national',
                              label: 'Nacional',
                              desc: 'Todo o Brasil ou multi-estado',
                              locked: !isSuperAdmin,
                            },
                          ] as Array<{
                            id: SponsorScopeType;
                            label: string;
                            desc: string;
                            locked: boolean;
                          }>
                        ).map((opt) => {
                          const isSelected = sponsorScopeType === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={opt.locked}
                              onClick={() => handleSelectSponsorScope(opt.id)}
                              className={`p-2.5 rounded-xl border text-left transition-all ${
                                isSelected
                                  ? 'border-teal-700 bg-teal-50/70 text-teal-950'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                              } disabled:opacity-45 disabled:cursor-not-allowed`}
                            >
                              <p className="text-xs font-bold">{opt.label}</p>
                              <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                                {opt.desc}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Block 2: Business Identity & Segmentation */}
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Tag size={14} className="text-teal-700" />
                        <span>2. Dados do Anunciante & Segmentação</span>
                      </span>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="text"
                          required
                          maxLength={80}
                          value={businessName}
                          onChange={(e) => setBusinessName(e.target.value)}
                          placeholder="Nome do Comércio / Marca"
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                        <input
                          type="text"
                          required
                          maxLength={60}
                          value={segment}
                          onChange={(e) => setSegment(e.target.value)}
                          placeholder="Segmento (ex: Padaria, Farmácia)"
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                        <input
                          type="text"
                          required={sponsorScopeType === 'neighborhood' || sponsorScopeType === 'city'}
                          maxLength={80}
                          value={neighborhood}
                          onChange={(e) => setNeighborhood(e.target.value)}
                          placeholder={
                            sponsorScopeType === 'state' || sponsorScopeType === 'national'
                              ? 'Região exibida (ex: Todo o Estado)'
                              : 'Bairro principal (ex: Pinheiros)'
                          }
                          className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                      </div>

                      {sponsorScopeType === 'neighborhood' && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Bairros-alvo adicionais separados por vírgula (opcional)
                          </label>
                          <input
                            type="text"
                            value={sponsorTargetNeighborhoodsText}
                            onChange={(e) => setSponsorTargetNeighborhoodsText(e.target.value)}
                            placeholder="Ex: Jd. Paulista, Vila Madalena, Cerqueira César"
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                          />
                          <p className="text-[10px] text-slate-500">
                            Exibido apenas para moradores localizados no bairro principal ou nos bairros adicionais acima (via GPS, perfil ou filtro do feed). Abreviações como "Jd." e acentos são normalizados automaticamente.
                          </p>
                        </div>
                      )}

                      {(sponsorScopeType === 'state' || sponsorScopeType === 'national') && (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-[11px] font-semibold text-slate-700">
                              {sponsorScopeType === 'state'
                                ? 'Estados (UFs) obrigatórios para entrega:'
                                : 'Estados específicos (opcional — vazio entrega em todo o Brasil):'}
                            </label>
                            <div className="flex items-center gap-1.5">
                              {canManageCurrentCity && (
                                <button
                                  type="button"
                                  onClick={() => setSponsorTargetStateUFs([currentCity.state.toUpperCase()])}
                                  className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-semibold text-slate-700"
                                >
                                  UF atual ({currentCity.state.toUpperCase()})
                                </button>
                              )}
                              {isSuperAdmin && sponsorTargetStateUFs.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setSponsorTargetStateUFs([])}
                                  className="px-2 py-0.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[10px] font-medium text-slate-500"
                                >
                                  Limpar UFs
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="grid grid-cols-6 sm:grid-cols-9 gap-1.5">
                            {(isStateAdmin
                              ? BRAZIL_STATES.filter((st) => adminAccess?.stateUFs.includes(st.uf))
                              : BRAZIL_STATES
                            ).map((st) => {
                              const active = sponsorTargetStateUFs.includes(st.uf);
                              return (
                                <button
                                  key={st.uf}
                                  type="button"
                                  onClick={() => toggleTargetUF(st.uf)}
                                  title={st.name}
                                  className={`h-8 rounded-lg border text-[11px] font-bold transition-colors ${
                                    active
                                      ? 'bg-teal-700 text-white border-teal-700'
                                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  {st.uf}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-semibold text-slate-700">
                          Afinidade opcional por categoria de ocorrência (impulsiona quando o usuário filtrar):
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {REPORT_CATEGORIES.map((cat) => {
                            const selected = sponsorTargetCategories.includes(cat.id);
                            return (
                              <button
                                key={cat.id}
                                type="button"
                                onClick={() => toggleTargetCategory(cat.id)}
                                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  selected
                                    ? 'bg-teal-700 text-white border-teal-700'
                                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                                }`}
                              >
                                {cat.shortLabel}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <input
                        type="text"
                        maxLength={300}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        placeholder="Mensagem de apoio comunitário..."
                        className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Benefício / oferta para moradores (opcional)
                          </label>
                          <input
                            type="text"
                            maxLength={200}
                            value={offerText}
                            onChange={(e) => setOfferText(e.target.value)}
                            placeholder="Ex: 10% de desconto (deixe vazio se não houver)"
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Endereço / contato
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={contactLabel}
                            onChange={(e) => setContactLabel(e.target.value)}
                            placeholder="Ex: Rua Augusta, 120 ou WhatsApp"
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                        <span className="text-[11px] font-bold text-slate-800 inline-flex items-center gap-1.5">
                          <Link2 size={13} className="text-teal-700" />
                          <span>Botões de Contato & Redes do Anunciante (opcionais)</span>
                        </span>

                        <div className="space-y-1">
                          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                            <MessageCircle size={12} className="text-emerald-700" />
                            <span>WhatsApp (digite apenas o número com DDD)</span>
                          </label>
                          <input
                            type="text"
                            maxLength={500}
                            value={whatsappUrlInput}
                            onChange={(e) =>
                              setWhatsappUrlInput(tryInstantWhatsAppComplete(e.target.value))
                            }
                            onBlur={() => {
                              const parsed = normalizeWhatsAppInput(whatsappUrlInput);
                              if (parsed.url) {
                                setWhatsappUrlInput(parsed.url);
                              }
                            }}
                            placeholder="Ex: (11) 99999-8888 — completa https://wa.me/ automaticamente"
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                          />
                          {(() => {
                            const preview = normalizeWhatsAppInput(whatsappUrlInput);
                            if (
                              preview.url &&
                              whatsappUrlInput.trim() &&
                              preview.url !== whatsappUrlInput.trim()
                            ) {
                              return (
                                <p className="text-[10px] font-medium text-emerald-700">
                                  Link gerado automaticamente: <span className="font-mono">{preview.url}</span>
                                </p>
                              );
                            }
                            return null;
                          })()}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                              <Globe size={12} className="text-teal-700" />
                              <span>Site oficial</span>
                            </label>
                            <input
                              type="text"
                              maxLength={500}
                              value={websiteUrlInput}
                              onChange={(e) => setWebsiteUrlInput(e.target.value)}
                              onBlur={() => {
                                const parsed = normalizeWebsiteInput(websiteUrlInput);
                                if (parsed.url) {
                                  setWebsiteUrlInput(parsed.url);
                                }
                              }}
                              placeholder="Ex: minhaloja.com.br ou https://..."
                              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                              <Share2 size={12} className="text-sky-700" />
                              <span>Rede social (Instagram, Facebook, etc.)</span>
                            </label>
                            <input
                              type="text"
                              maxLength={500}
                              value={socialUrlInput}
                              onChange={(e) => setSocialUrlInput(e.target.value)}
                              onBlur={() => {
                                const parsed = normalizeSocialInput(socialUrlInput);
                                if (parsed.url) {
                                  setSocialUrlInput(parsed.url);
                                }
                              }}
                              placeholder="Ex: @minhaloja ou instagram.com/minhaloja"
                              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Block 3: Placement, Boost Tier, Priority Weight & Schedule */}
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                      <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <Sparkles size={14} className="text-teal-700" />
                        <span>3. Área de Exibição, Impulsionamento & Vigência</span>
                      </span>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSponsorIsOfficial(false)}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            !sponsorIsOfficial
                              ? 'border-teal-700 bg-teal-50/70 text-teal-950'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <p className="text-xs font-bold flex items-center gap-1.5">
                            <Store size={13} className="text-teal-700 shrink-0" />
                            <span>Anúncio Padrão no Feed</span>
                          </p>
                          <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                            Intercalado na grade de ocorrências a cada 4 publicações.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setSponsorIsOfficial(true)}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            sponsorIsOfficial
                              ? 'border-amber-500 bg-amber-50/70 text-amber-950'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <p className="text-xs font-bold flex items-center gap-1.5">
                            <Award size={13} className="text-amber-700 shrink-0" />
                            <span>Patrocinador Oficial (Área Especial)</span>
                          </p>
                          <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                            Vitrine claro elegante no topo do feed e nas estatísticas da cidade.
                          </p>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Plano de Impulsionamento
                          </label>
                          <select
                            value={sponsorBoostTier}
                            onChange={(e) =>
                              handleSelectBoostTier(e.target.value as SponsorBoostTier)
                            }
                            className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                          >
                            <option value="local_standard">Padrão Local (peso 10)</option>
                            <option value="city_boost">Impulsionado Cidade (peso 25)</option>
                            {(isSuperAdmin || isStateAdmin) && (
                              <option value="state_boost">Impulsionado Estado (peso 45)</option>
                            )}
                            {isSuperAdmin && (
                              <option value="national_boost">Impulsionado Nacional (peso 70)</option>
                            )}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Peso de Prioridade (0–100)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={sponsorPriorityWeight}
                            onChange={(e) =>
                              setSponsorPriorityWeight(
                                Math.max(0, Math.min(100, Number(e.target.value) || 0))
                              )
                            }
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 tabular-nums"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                            Status da Campanha
                          </label>
                          <select
                            value={sponsorStatus}
                            onChange={(e) => setSponsorStatus(e.target.value as SponsorStatus)}
                            className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                          >
                            <option value="active">Ativa</option>
                            <option value="paused">Pausada</option>
                            <option value="scheduled">Agendada</option>
                            {sponsorStatus === 'expired' && (
                              <option value="expired">Expirada (renove o prazo)</option>
                            )}
                          </select>
                        </div>
                      </div>

                      {/* Duração rápida + Data/Hora exata + Cronômetro público */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-800 inline-flex items-center gap-1.5">
                            <Clock size={13} className="text-teal-700" />
                            <span>Vigência & Encerramento Automático</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(() => {
                              const parsedDaysInput =
                                sponsorDurationDays.trim() === ''
                                  ? null
                                  : Math.max(0, Math.trunc(Number(sponsorDurationDays) || 0));
                              const parsedHoursInput =
                                sponsorDurationHours.trim() === ''
                                  ? null
                                  : Math.max(0, Math.trunc(Number(sponsorDurationHours) || 0));
                              const activeDurationTotalHours =
                                parsedDaysInput !== null || parsedHoursInput !== null
                                  ? (parsedDaysInput ?? 0) * 24 + (parsedHoursInput ?? 0)
                                  : null;

                              return [
                                { label: '12h', hours: 12 },
                                { label: '24h', hours: 24 },
                                { label: '3d', hours: 72 },
                                { label: '7d', hours: 168 },
                                { label: '15d', hours: 360 },
                                { label: '30d', hours: 720 },
                              ].map((preset) => {
                                const isPresetActive = Boolean(
                                  sponsorEndsAt && activeDurationTotalHours === preset.hours
                                );
                                return (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    aria-pressed={isPresetActive}
                                    onClick={() => applyQuickDurationHours(preset.hours)}
                                    className={`px-2.5 py-1 rounded-md border text-[10px] font-semibold transition-all ${
                                      isPresetActive
                                        ? 'border-teal-700 bg-teal-700 text-white shadow-xs ring-2 ring-teal-700/20'
                                        : 'border-slate-200 bg-white hover:border-teal-500 hover:text-teal-800 text-slate-700'
                                    }`}
                                  >
                                    {preset.label}
                                  </button>
                                );
                              });
                            })()}
                            {sponsorEndsAt && (
                              <button
                                type="button"
                                onClick={() => applyQuickDurationHours(0)}
                                className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-red-50 hover:text-red-700 text-[10px] font-semibold text-slate-500 transition-colors"
                              >
                                Sem prazo
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Duração (Dias)
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={365}
                              placeholder="Ex: 7"
                              value={sponsorDurationDays}
                              onChange={(e) =>
                                applyDurationToEndsAt(e.target.value, sponsorDurationHours)
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Duração (Horas)
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={720}
                              placeholder="Ex: 12"
                              value={sponsorDurationHours}
                              onChange={(e) =>
                                applyDurationToEndsAt(sponsorDurationDays, e.target.value)
                              }
                              className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Início (Data e Hora)
                            </label>
                            <input
                              type="datetime-local"
                              value={sponsorStartsAt}
                              onChange={(e) => {
                                const nextStart = e.target.value;
                                setSponsorStartsAt(nextStart);
                                if (sponsorDurationDays || sponsorDurationHours) {
                                  applyDurationToEndsAt(
                                    sponsorDurationDays,
                                    sponsorDurationHours,
                                    nextStart
                                  );
                                } else {
                                  syncDurationFromSchedule(nextStart, sponsorEndsAt);
                                }
                              }}
                              className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Término (Data e Hora)
                            </label>
                            <input
                              type="datetime-local"
                              value={sponsorEndsAt}
                              onChange={(e) => {
                                const nextEnd = e.target.value;
                                setSponsorEndsAt(nextEnd);
                                syncDurationFromSchedule(sponsorStartsAt, nextEnd);
                                if (!nextEnd) {
                                  setSponsorShowCountdown(false);
                                }
                              }}
                              className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-900"
                            />
                          </div>
                        </div>

                        <label
                          className={`flex items-start gap-2 pt-0.5 text-[11px] ${
                            sponsorEndsAt
                              ? 'text-slate-700 cursor-pointer'
                              : 'text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!sponsorEndsAt}
                            checked={Boolean(sponsorEndsAt && sponsorShowCountdown)}
                            onChange={(e) => setSponsorShowCountdown(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          <span>
                            <strong>Exibir cronômetro no card público</strong> (marque apenas para{' '}
                            <em>ofertas ou promoções</em> por tempo limitado; no painel Admin o
                            cronômetro sempre aparece).
                          </span>
                        </label>
                      </div>
                    </div>

                    {/* Logo & Media Selection */}
                    <div className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-3.5">
                      {/* Dedicated Company Logo Field */}
                      <div className="space-y-2 pb-3 border-b border-slate-100">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-800">
                            4. Logo da Empresa (opcional — aparece ao lado do nome)
                          </span>
                          <span className="text-[10px] text-slate-500">
                            Ideal quadrada (PNG/JPG/WebP)
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                          {(pendingSponsorLogoPreview || logoUrlInput) && (
                            <div className="relative w-12 h-12 rounded-xl border border-amber-200 bg-white p-1 shrink-0 flex items-center justify-center overflow-hidden">
                              <img
                                src={pendingSponsorLogoPreview || logoUrlInput}
                                alt="Prévia da logo"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain"
                              />
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => {
                                  clearPendingSponsorLogoFile();
                                  setLogoUrlInput('');
                                }}
                                aria-label="Remover logo da empresa"
                                className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-slate-900 text-white flex items-center justify-center shadow-xs disabled:opacity-40"
                              >
                                <X size={11} />
                              </button>
                            </div>
                          )}

                          <label
                            className={`min-h-[40px] px-3.5 rounded-xl border border-dashed border-amber-400 bg-amber-50/50 hover:bg-amber-50 text-amber-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 ${
                              isSaving || isCompressingLogo
                                ? 'opacity-60 pointer-events-none cursor-not-allowed'
                                : 'cursor-pointer'
                            }`}
                          >
                            {isCompressingLogo ? (
                              <>
                                <Loader2 size={14} className="animate-spin" />
                                <span>Otimizando...</span>
                              </>
                            ) : (
                              <>
                                <Camera size={14} />
                                <span>Enviar Logo</span>
                              </>
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              disabled={isSaving || isCompressingLogo}
                              onChange={handleSponsorLogoUpload}
                              className="sr-only"
                            />
                          </label>

                          <input
                            type="url"
                            value={logoUrlInput.startsWith('data:image/') ? '' : logoUrlInput}
                            onChange={(e) => {
                              clearPendingSponsorLogoFile();
                              setLogoUrlInput(e.target.value);
                            }}
                            placeholder="Ou cole o link https:// da logo..."
                            className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">
                          Banner Promocional ou Vídeo (opcional)
                        </span>
                        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 gap-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              setMediaMode('none');
                              setMediaUrl('');
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              mediaMode === 'none'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            Só texto
                          </button>
                          <button
                            type="button"
                            onClick={() => setMediaMode('image')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                              mediaMode === 'image'
                                ? 'bg-white text-teal-800 shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            <ImageIcon size={12} />
                            <span>Imagem</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMediaMode('video');
                              if (mediaUrl.startsWith('data:image/')) setMediaUrl('');
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                              mediaMode === 'video'
                                ? 'bg-white text-teal-800 shadow-xs'
                                : 'text-slate-600'
                            }`}
                          >
                            <Video size={12} />
                            <span>Vídeo (Link)</span>
                          </button>
                        </div>
                      </div>

                      {mediaMode === 'image' && (
                        <div className="space-y-2.5">
                          <div className="flex flex-col sm:flex-row gap-2">
                            <label
                              className={`min-h-[40px] px-3.5 rounded-xl border border-dashed border-teal-400 bg-teal-50/60 hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 ${
                                isSaving || isCompressingMedia
                                  ? 'opacity-60 pointer-events-none cursor-not-allowed'
                                  : 'cursor-pointer'
                              }`}
                            >
                              {isCompressingMedia ? (
                                <>
                                  <Loader2 size={14} className="animate-spin" />
                                  <span>Otimizando...</span>
                                </>
                              ) : (
                                <>
                                  <Camera size={14} />
                                  <span>Enviar Foto do Banner</span>
                                </>
                              )}
                              <input
                                type="file"
                                accept="image/*"
                                disabled={isSaving || isCompressingMedia}
                                onChange={handleSponsorImageUpload}
                                className="sr-only"
                              />
                            </label>
                            <input
                              type="url"
                              value={mediaUrl.startsWith('data:image/') ? '' : mediaUrl}
                              onChange={(e) => {
                                clearPendingSponsorFile();
                                setMediaUrl(e.target.value);
                              }}
                              placeholder="Ou cole o link https:// da imagem..."
                              className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                            />
                          </div>

                          {(pendingSponsorPreview || mediaUrl) && (
                            <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-white max-w-xs flex items-center justify-center">
                              <img
                                src={pendingSponsorPreview || mediaUrl}
                                alt="Prévia do banner"
                                className="w-full max-h-32 object-contain"
                              />
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => {
                                  clearPendingSponsorFile();
                                  setMediaUrl('');
                                }}
                                className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-slate-900/75 text-white flex items-center justify-center disabled:opacity-40"
                                aria-label="Remover imagem"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {mediaMode === 'video' && (
                        <div className="space-y-2">
                          <input
                            type="url"
                            maxLength={500}
                            value={mediaUrl}
                            onChange={(e) => setMediaUrl(e.target.value)}
                            placeholder="https://youtube.com/watch?v=... ou https://youtube.com/shorts/... ou .mp4"
                            className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                          />
                          <p className="text-[11px] text-slate-500">
                            Recomendado: envie o vídeo curto no YouTube (ou Shorts/Vimeo/MP4 externo) e cole o link aqui para manter o feed leve no celular.
                          </p>
                        </div>
                      )}
                    </div>
                  </fieldset>

                  {formError && <p className="text-xs text-red-700 font-medium">{formError}</p>}

                  <button
                    type="submit"
                    disabled={isSaving || isCompressingMedia || isCompressingLogo}
                    className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {isSaving ? 'Salvando...' : 'Salvar Campanha'}
                  </button>
                </form>
              )}

              {/* Filters Bar */}
              {sponsors.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Filter size={13} className="text-slate-400 mr-0.5" />
                    {(
                      [
                        { id: 'ALL', label: 'Todos Alcances' },
                        { id: 'neighborhood', label: 'Bairro' },
                        { id: 'city', label: 'Cidade' },
                        ...(isSuperAdmin || isStateAdmin
                          ? [{ id: 'state' as const, label: 'Estado' }]
                          : []),
                        ...(isSuperAdmin
                          ? [{ id: 'national' as const, label: 'Nacional' }]
                          : []),
                      ] as Array<{ id: 'ALL' | SponsorScopeType; label: string }>
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSponsorScopeFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          sponsorScopeFilter === f.id
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={sponsorPlacementFilter}
                      onChange={(e) =>
                        setSponsorPlacementFilter(
                          e.target.value as 'ALL' | 'official' | 'standard'
                        )
                      }
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700"
                    >
                      <option value="ALL">Todas exibições</option>
                      <option value="official">Patrocinadores Oficiais</option>
                      <option value="standard">Anúncios Padrão</option>
                    </select>

                    <select
                      value={sponsorStatusFilter}
                      onChange={(e) =>
                        setSponsorStatusFilter(e.target.value as 'ALL' | SponsorStatus)
                      }
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700"
                    >
                      <option value="ALL">Todos os status</option>
                      <option value="active">Ativas</option>
                      <option value="paused">Pausadas</option>
                      <option value="scheduled">Agendadas</option>
                      <option value="expired">Expiradas</option>
                    </select>
                  </div>
                </div>
              )}

              {sponsors.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Nenhuma campanha cadastrada na nuvem para este escopo. Clique em "Nova Campanha" para adicionar.
                </div>
              ) : filteredAdminSponsors.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Nenhuma campanha corresponde aos filtros selecionados.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                  {filteredAdminSponsors.map((s) => {
                    const effectiveScope = getEffectiveSponsorScope(s);
                    const effectiveTier = getEffectiveBoostTier(s);
                    const effectiveStatus = computeEffectiveSponsorStatus(s, adminNowMs);
                    const countdown = getSponsorCountdown(s, adminNowMs);
                    const ctr = computeSponsorCtr(s);
                    const canManageThis = canManageSponsorItem(s);

                    const scopeBadgeLabel =
                      effectiveScope === 'national'
                        ? s.targetStateUFs?.length
                          ? `Regional (${s.targetStateUFs.join(', ')})`
                          : 'Nacional'
                        : effectiveScope === 'state'
                        ? `Estado (${s.targetStateUFs?.join(', ') || s.cityState || 'UF'})`
                        : effectiveScope === 'neighborhood'
                        ? 'Bairro'
                        : 'Cidade';

                    const statusMeta =
                      effectiveStatus === 'active'
                        ? { label: 'Ativa', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
                        : effectiveStatus === 'paused'
                        ? { label: 'Pausada', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
                        : effectiveStatus === 'scheduled'
                        ? { label: 'Agendada', cls: 'bg-sky-50 text-sky-800 border-sky-200' }
                        : { label: 'Expirada', cls: 'bg-slate-100 text-slate-600 border-slate-200' };

                    const tierLabel =
                      effectiveTier === 'national_boost'
                        ? 'Boost Nacional'
                        : effectiveTier === 'state_boost'
                        ? 'Boost Estado'
                        : effectiveTier === 'city_boost'
                        ? 'Boost Cidade'
                        : null;

                    return (
                      <div key={s.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          {s.logoUrl ? (
                            <img
                              src={s.logoUrl}
                              alt={`Logo ${s.businessName}`}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-xl object-contain p-1 bg-white border border-amber-200 shrink-0"
                            />
                          ) : s.mediaType === 'image' && s.mediaUrl ? (
                            <img
                              src={s.mediaUrl}
                              alt={s.businessName}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-slate-100 text-teal-700 flex items-center justify-center shrink-0">
                              {effectiveScope === 'state' || effectiveScope === 'national' ? (
                                <Globe size={18} />
                              ) : s.mediaType === 'video' ? (
                                <Video size={18} />
                              ) : (
                                <Store size={18} />
                              )}
                            </div>
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold text-slate-900 truncate">
                                {s.businessName}
                              </p>
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${statusMeta.cls}`}>
                                {statusMeta.label}
                              </span>
                              <span className="text-[10px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                                {scopeBadgeLabel}
                              </span>
                              {s.isOfficialSponsor && (
                                <span className="text-[10px] font-semibold bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded-full inline-flex items-center gap-0.5">
                                  <Award size={10} className="text-amber-700" />
                                  Patrocinador Oficial
                                </span>
                              )}
                              {tierLabel && (
                                <span className="text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200 px-2 py-0.5 rounded-full inline-flex items-center gap-0.5">
                                  <Sparkles size={10} />
                                  {tierLabel}
                                </span>
                              )}
                              <span className="text-[11px] bg-slate-100 px-2 py-0.5 rounded-full text-slate-600">
                                {s.segment}
                              </span>
                            </div>

                            <p className="text-xs text-slate-600 truncate">{s.message}</p>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                              <span>
                                {effectiveScope === 'neighborhood' && s.targetNeighborhoods?.length
                                  ? `Bairros: ${s.targetNeighborhoods.join(', ')}`
                                  : `Cobertura: ${s.neighborhood}`}
                                {s.offerText.trim() ? ` · ${s.offerText}` : ''}
                              </span>

                              {(s.startsAt || s.endsAt) && (
                                <span className="inline-flex items-center gap-1 text-slate-600">
                                  <Calendar size={11} className="text-slate-400" />
                                  {s.startsAt ? formatAdminDateTimeShort(s.startsAt, false) : '...'} →{' '}
                                  {s.endsAt ? formatAdminDateTimeShort(s.endsAt, true) : 'Contínua'}
                                </span>
                              )}

                              {countdown && effectiveStatus !== 'paused' && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold tabular-nums border ${
                                    countdown.phase === 'expired'
                                      ? 'bg-slate-100 text-slate-600 border-slate-200'
                                      : countdown.phase === 'until_start'
                                      ? 'bg-sky-50 text-sky-800 border-sky-200'
                                      : countdown.isUrgent
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  <Clock size={10} />
                                  {countdown.phase === 'expired'
                                    ? 'Prazo encerrado'
                                    : countdown.phase === 'until_start'
                                    ? `Inicia em ${countdown.compactLabel}`
                                    : `Encerra em ${countdown.compactLabel}`}
                                </span>
                              )}

                              {s.showCountdown && countdown?.phase === 'until_end' && (
                                <span className="text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded-md">
                                  Cronômetro público
                                </span>
                              )}

                              {s.targetCategories && s.targetCategories.length > 0 && (
                                <span className="text-slate-500">
                                  Categorias: {s.targetCategories.length}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 pt-0.5">
                              <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                                <Eye size={12} className="text-slate-500" />
                                {(s.impressions ?? 0).toLocaleString('pt-BR')} impressões
                              </span>
                              <span className="inline-flex items-center gap-1 font-medium text-slate-800 tabular-nums">
                                <MousePointerClick size={12} className="text-teal-700" />
                                {(s.clicks ?? 0).toLocaleString('pt-BR')} cliques
                              </span>
                              <span className="font-semibold text-teal-800 tabular-nums">
                                CTR {ctr.toFixed(1)}%
                              </span>
                              {(s.whatsappUrl || s.websiteUrl || s.socialUrl || s.actionUrl) && (
                                <span className="inline-flex items-center gap-0.5 text-teal-700">
                                  <ExternalLink size={11} />{' '}
                                  {(() => {
                                    const count = new Set(
                                      [s.whatsappUrl, s.websiteUrl, s.socialUrl, s.actionUrl].filter(Boolean)
                                    ).size;
                                    return count > 1 ? `${count} links ativos` : 'Link ativo';
                                  })()}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                          {confirmDeleteSponsorId === s.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteSponsor(s.id)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSponsorId(null)}
                                className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 text-[11px] font-medium"
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={!canManageThis || togglingSponsorId === s.id}
                                onClick={() => void handleToggleSponsorStatus(s)}
                                title={
                                  effectiveStatus === 'expired'
                                    ? 'Prazo encerrado — clique para renovar prazo'
                                    : effectiveStatus === 'paused'
                                    ? 'Reativar campanha'
                                    : 'Pausar campanha'
                                }
                                aria-label={
                                  effectiveStatus === 'expired'
                                    ? 'Renovar campanha expirada'
                                    : effectiveStatus === 'paused'
                                    ? 'Reativar campanha'
                                    : 'Pausar campanha'
                                }
                                className="min-h-[38px] min-w-[38px] rounded-xl text-slate-600 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center"
                              >
                                {togglingSponsorId === s.id ? (
                                  <Loader2 size={15} className="animate-spin" />
                                ) : effectiveStatus === 'expired' ? (
                                  <RotateCcw size={15} className="text-slate-500" />
                                ) : effectiveStatus === 'paused' ? (
                                  <Play size={16} className="text-emerald-700" />
                                ) : (
                                  <Pause size={16} className="text-amber-700" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={!canManageThis}
                                onClick={() => handleOpenEditSponsor(s)}
                                aria-label="Editar campanha"
                                className="min-h-[38px] min-w-[38px] rounded-xl text-slate-600 hover:bg-slate-100 disabled:opacity-40 flex items-center justify-center"
                              >
                                <Edit3 size={16} />
                              </button>
                              <button
                                type="button"
                                disabled={!canManageThis}
                                onClick={() => setConfirmDeleteSponsorId(s.id)}
                                aria-label="Excluir campanha"
                                className="min-h-[38px] min-w-[38px] rounded-xl text-red-600 hover:bg-red-50 disabled:opacity-40 flex items-center justify-center"
                              >
                                <Trash2 size={16} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'analytics' && (() => {
            const canUseStateDrilldown = isSuperAdmin || isStateAdmin;
            const buildCategoryRows = (
              totalsMap?: Record<string, number>,
              opensMap?: Record<string, number>,
              resolvedMap?: Record<string, number>,
              daysMap?: Record<string, number>,
              totalCap = 0
            ) =>
              REPORT_CATEGORIES.map((cat) => {
                const count = totalsMap?.[cat.id] ?? 0;
                const openCount = opensMap?.[cat.id] ?? 0;
                const resolvedCount = resolvedMap?.[cat.id] ?? 0;
                const totalDays = daysMap?.[cat.id] ?? 0;
                const avgDays =
                  resolvedCount > 0 ? Math.round((totalDays / resolvedCount) * 10) / 10 : null;
                return {
                  category: cat.id,
                  count,
                  openCount,
                  resolvedCount,
                  avgResolutionDays: avgDays,
                  percentage: totalCap > 0 ? Math.round((count / totalCap) * 100) : 0,
                };
              })
                .filter((item) => item.count > 0)
                .sort((a, b) => b.count - a.count);

            const renderSlaBucketsCard = (
              buckets: ResolutionBuckets | undefined,
              resolvedTotal: number
            ) => {
              const safe = buckets ?? { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 };
              const trackedTotal =
                safe.under24h + safe.days1to7 + safe.days7to30 + safe.over30d;
              const base = trackedTotal > 0 ? trackedTotal : Math.max(resolvedTotal, 1);
              const items = [
                {
                  key: 'under24h',
                  label: 'Até 24h',
                  value: safe.under24h,
                  barClass: 'bg-emerald-600',
                },
                {
                  key: 'days1to7',
                  label: '1 a 7 dias',
                  value: safe.days1to7,
                  barClass: 'bg-teal-600',
                },
                {
                  key: 'days7to30',
                  label: '7 a 30 dias',
                  value: safe.days7to30,
                  barClass: 'bg-amber-500',
                },
                {
                  key: 'over30d',
                  label: '+ de 30 dias',
                  value: safe.over30d,
                  barClass: 'bg-red-500',
                },
              ];

              return (
                <div className="rounded-xl border border-teal-100 bg-white p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Clock size={14} className="text-teal-700" />
                      <span>Distribuição de Tempo de Solução (Faixas de SLA)</span>
                    </h4>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {trackedTotal > 0
                        ? `${trackedTotal} soluções com histórico de SLA`
                        : 'Sem soluções registradas com histórico de SLA'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {items.map((item) => {
                      const pct = trackedTotal > 0 ? Math.round((item.value / base) * 100) : 0;
                      return (
                        <div
                          key={item.key}
                          className="rounded-lg border border-slate-100 bg-slate-50/60 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-1 text-[11px]">
                            <span className="font-semibold text-slate-700">{item.label}</span>
                            <span className="font-bold text-slate-900 tabular-nums">
                              {item.value} ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${item.barClass}`}
                              style={{ width: `${trackedTotal > 0 ? Math.max(pct, item.value > 0 ? 4 : 0) : 0}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            };

            const activeState = selectedAnalyticsState;
            const activeCity = selectedAnalyticsCity;

            return (
            <div className="space-y-6">
              {/* Executive 3-Level Analytics (Brasil -> Estado -> Cidade) */}
              <div className="rounded-2xl border border-teal-200 bg-teal-50/30 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    {canUseStateDrilldown && analyticsLevel !== 'overview' && (
                      <div className="flex flex-wrap items-center gap-1 text-[11px] font-semibold text-teal-800">
                        <button
                          type="button"
                          onClick={() => {
                            setAnalyticsLevel('overview');
                            setSelectedAnalyticsState(null);
                            setSelectedAnalyticsCity(null);
                          }}
                          className="hover:underline inline-flex items-center gap-1"
                        >
                          <ArrowLeft size={12} />
                          <span>{isSuperAdmin ? 'Brasil (Estados)' : 'Estados'}</span>
                        </button>
                        {activeState && (
                          <>
                            <ChevronRight size={12} className="text-slate-400" />
                            <button
                              type="button"
                              onClick={() => {
                                setAnalyticsLevel('state');
                                setSelectedAnalyticsCity(null);
                              }}
                              className={
                                analyticsLevel === 'state'
                                  ? 'text-slate-900 font-bold'
                                  : 'hover:underline'
                              }
                            >
                              {activeState.uf} · {activeState.stateName}
                            </button>
                          </>
                        )}
                        {analyticsLevel === 'city' && activeCity && (
                          <>
                            <ChevronRight size={12} className="text-slate-400" />
                            <span className="text-slate-900 font-bold">
                              {activeCity.cityName || activeCity.cityId}
                            </span>
                          </>
                        )}
                      </div>
                    )}

                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Globe size={16} className="text-teal-700" />
                      <span>
                        {analyticsLevel === 'city' && activeCity
                          ? `Raio-X Municipal · ${activeCity.cityName || activeCity.cityId} (${activeCity.stateUF || activeState?.uf || ''})`
                          : analyticsLevel === 'state' && activeState
                            ? `Relatório Executivo Estadual · ${activeState.stateName} (${activeState.uf})`
                            : isSuperAdmin
                              ? 'Painel Executivo Nacional (Brasil · 27 UFs)'
                              : isStateAdmin
                                ? `Painel Executivo Estadual (${adminAccess?.stateUFs.join(', ')})`
                                : 'Visão Consolidada (Municípios Locais Autorizados)'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-600">
                      {analyticsLevel === 'city'
                        ? 'Indicadores de volume, SLA por categoria e bairros mais críticos'
                        : analyticsLevel === 'state'
                          ? 'Clique em qualquer município abaixo para detalhar por bairro e categoria'
                          : canUseStateDrilldown
                            ? 'Agregado via /state_stats e /city_stats — clique em um estado para detalhar municípios'
                            : 'Agregado diretamente de /city_stats dentro do seu escopo autorizado'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportAnalyticsCsv}
                      disabled={
                        isLoadingGlobalStats ||
                        (analyticsLevel === 'overview' &&
                          stateStatsOverview.length === 0 &&
                          (!globalCityStats || globalCityStats.citiesCount === 0)) ||
                        (analyticsLevel === 'state' && stateCitiesList.length === 0)
                      }
                      className="min-h-[34px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Download size={13} />
                      <span>Exportar CSV</span>
                    </button>

                    {canUseStateDrilldown && (
                      <button
                        type="button"
                        disabled={isRebuildingStateStats}
                        onClick={() => void handleRebuildStateStats()}
                        className="min-h-[34px] px-3 rounded-xl border border-teal-200 bg-white hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <RefreshCw
                          size={13}
                          className={isRebuildingStateStats ? 'animate-spin' : ''}
                        />
                        <span>
                          {analyticsLevel !== 'overview' && activeState
                            ? `Recalcular ${activeState.uf}`
                            : 'Recalcular Totais Estaduais'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isLoadingGlobalStats || isLoadingStateStats}
                      onClick={() => void refreshConsolidatedStats()}
                      className="min-h-[34px] px-3 rounded-xl border border-teal-200 bg-white hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw
                        size={13}
                        className={
                          isLoadingGlobalStats || isLoadingStateStats ? 'animate-spin' : ''
                        }
                      />
                      <span>Atualizar</span>
                    </button>
                  </div>
                </div>

                {stateStatsFeedback && (
                  <p className="text-xs font-medium text-teal-900 bg-white border border-teal-200 rounded-xl px-3.5 py-2">
                    {stateStatsFeedback}
                  </p>
                )}

                {/* LEVEL 3: CITY DETAIL */}
                {analyticsLevel === 'city' && activeCity ? (() => {
                  const rate =
                    activeCity.total > 0
                      ? Math.round((activeCity.resolvedCount / activeCity.total) * 100)
                      : 0;
                  const avgDays =
                    activeCity.resolvedCount > 0
                      ? Math.round((activeCity.totalResolutionDays / activeCity.resolvedCount) * 10) /
                        10
                      : null;
                  const cityCategories = buildCategoryRows(
                    activeCity.categoryTotalCounts,
                    activeCity.categoryOpenCounts,
                    activeCity.categoryResolvedCounts,
                    activeCity.categoryResolutionDays,
                    activeCity.total
                  );
                  const topNeighborhoods = Object.entries(activeCity.neighborhoodCounts || {})
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 12);

                  return (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Total de Relatos</p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {activeCity.total}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {activeCity.openCount} abertos · {activeCity.awaitingCount} aguardando
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Taxa de Solução</p>
                          <p className="text-xl font-bold text-emerald-700 tabular-nums">{rate}%</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {activeCity.resolvedCount} solucionados
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Tempo Médio</p>
                          <p className="text-xl font-bold text-teal-800 tabular-nums">
                            {avgDays !== null ? `${avgDays} d` : '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">Entre abertura e conclusão</p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Bairro Mais Crítico</p>
                          <p className="text-sm font-bold text-slate-900 truncate pt-1">
                            {activeCity.topNeighborhoodName || '—'}
                          </p>
                          <p className="text-[11px] text-teal-700 tabular-nums">
                            {activeCity.topNeighborhoodCount
                              ? `${activeCity.topNeighborhoodCount} registros`
                              : 'Sem destaque'}
                          </p>
                        </div>
                      </div>

                      {renderSlaBucketsCard(activeCity.resolutionBuckets, activeCity.resolvedCount)}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <BarChart3 size={14} className="text-teal-700" />
                            <span>Categorias & SLA no Município</span>
                          </h4>
                          {cityCategories.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">Sem categorias registradas.</p>
                          ) : (
                            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                              {cityCategories.map((cat) => (
                                <div key={cat.category} className="space-y-1 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-800 truncate">
                                      {cat.category}
                                    </span>
                                    <span className="text-[11px] text-slate-600 tabular-nums shrink-0">
                                      {cat.count} ({cat.percentage}%) · {cat.openCount} abertos
                                      {cat.avgResolutionDays !== null
                                        ? ` · SLA ${cat.avgResolutionDays}d`
                                        : ''}
                                    </span>
                                  </div>
                                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-teal-600"
                                      style={{ width: `${Math.max(cat.percentage, 3)}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <MapPin size={14} className="text-teal-700" />
                            <span>Bairros com Mais Ocorrências ({topNeighborhoods.length})</span>
                          </h4>
                          {topNeighborhoods.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">Sem bairros registrados.</p>
                          ) : (
                            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
                              {topNeighborhoods.map(([name, count], idx) => (
                                <div
                                  key={name}
                                  className="py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="font-semibold text-slate-800 truncate">
                                    {idx + 1}. {name}
                                  </span>
                                  <span className="font-bold text-slate-900 tabular-nums shrink-0">
                                    {count}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })() : analyticsLevel === 'state' && activeState ? (() => {
                  const stateRate =
                    activeState.total > 0
                      ? Math.round((activeState.resolvedCount / activeState.total) * 100)
                      : 0;
                  const stateAvgDays =
                    activeState.resolvedCount > 0
                      ? Math.round(
                          (activeState.totalResolutionDays / activeState.resolvedCount) * 10
                        ) / 10
                      : null;
                  const stateCategories = buildCategoryRows(
                    activeState.categoryTotalCounts,
                    activeState.categoryOpenCounts,
                    activeState.categoryResolvedCounts,
                    activeState.categoryResolutionDays,
                    activeState.total
                  );

                  return (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Municípios Ativos</p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {activeState.activeCitiesCount}
                          </p>
                          <p className="text-[11px] text-teal-700">Em {activeState.uf}</p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Relatos no Estado</p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {activeState.total}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {activeState.openCount} abertos · {activeState.awaitingCount} aguardando
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Taxa de Solução</p>
                          <p className="text-xl font-bold text-emerald-700 tabular-nums">
                            {stateRate}%
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {activeState.resolvedCount} solucionados
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Tempo Médio Estadual</p>
                          <p className="text-xl font-bold text-teal-800 tabular-nums">
                            {stateAvgDays !== null ? `${stateAvgDays} d` : '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">Entre abertura e conclusão</p>
                        </div>
                      </div>

                      {renderSlaBucketsCard(activeState.resolutionBuckets, activeState.resolvedCount)}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <MapPin size={14} className="text-teal-700" />
                            <span>Cidades em {activeState.uf} ({stateCitiesList.length})</span>
                          </h4>
                          {isLoadingStateCities ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                              <Loader2 size={14} className="animate-spin" />
                              <span>Carregando municípios de {activeState.uf}...</span>
                            </div>
                          ) : stateCitiesList.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">
                              Nenhum município consolidado neste estado ainda.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
                                {stateCitiesList.map((c, idx) => {
                                  const cRate =
                                    c.total > 0 ? Math.round((c.resolvedCount / c.total) * 100) : 0;
                                  const cAvg =
                                    c.resolvedCount > 0
                                      ? Math.round((c.totalResolutionDays / c.resolvedCount) * 10) /
                                        10
                                      : null;
                                  return (
                                    <button
                                      key={c.cityId}
                                      type="button"
                                      onClick={() => {
                                        setSelectedAnalyticsCity(c);
                                        setAnalyticsLevel('city');
                                      }}
                                      className="w-full py-2 px-1.5 rounded-lg hover:bg-teal-50/60 flex items-center justify-between gap-2 text-left text-xs transition-colors"
                                    >
                                      <div className="min-w-0">
                                        <p className="font-semibold text-slate-900 truncate">
                                          {idx + 1}. {c.cityName || c.cityId}
                                        </p>
                                        <p className="text-[11px] text-slate-500 truncate">
                                          {c.openCount} abertos · {cRate}% resolvidos
                                          {c.topNeighborhoodName
                                            ? ` · Top: ${c.topNeighborhoodName}`
                                            : ''}
                                        </p>
                                      </div>
                                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                        <div className="text-right">
                                          <p className="font-bold text-slate-900">{c.total}</p>
                                          <p className="text-[10px] text-slate-500">
                                            {cAvg !== null ? `${cAvg} d` : '—'}
                                          </p>
                                        </div>
                                        <ChevronRight size={14} className="text-slate-400" />
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                              {stateCitiesHasMore && (
                                <button
                                  type="button"
                                  disabled={isLoadingMoreStateCities}
                                  onClick={() => void handleLoadMoreAnalyticsCities()}
                                  className="w-full min-h-[34px] rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                                >
                                  {isLoadingMoreStateCities ? (
                                    <>
                                      <Loader2 size={13} className="animate-spin" />
                                      <span>Carregando mais cidades...</span>
                                    </>
                                  ) : (
                                    <span>Carregar mais cidades</span>
                                  )}
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <BarChart3 size={14} className="text-teal-700" />
                            <span>Principais Problemas & SLA · {activeState.uf}</span>
                          </h4>
                          {stateCategories.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">
                              Sem categorias registradas neste estado.
                            </p>
                          ) : (
                            <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                              {stateCategories.map((cat) => (
                                <div key={cat.category} className="space-y-1 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-800 truncate">
                                      {cat.category}
                                    </span>
                                    <span className="text-[11px] text-slate-600 tabular-nums shrink-0">
                                      {cat.count} ({cat.percentage}%) · {cat.openCount} abertos
                                      {cat.avgResolutionDays !== null
                                        ? ` · SLA ${cat.avgResolutionDays}d`
                                        : ''}
                                    </span>
                                  </div>
                                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-teal-600"
                                      style={{ width: `${Math.max(cat.percentage, 3)}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })() : isLoadingGlobalStats && !globalCityStats ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                    <Loader2 size={15} className="animate-spin" />
                    <span>Consolidando métricas executivas...</span>
                  </div>
                ) : !globalCityStats || (globalCityStats.citiesCount === 0 && stateStatsOverview.length === 0) ? (
                  <p className="text-xs text-slate-600 bg-white rounded-xl border border-teal-100 p-3.5">
                    Nenhuma estatística agregada encontrada ainda para seu escopo. Clique em "Recalcular Estatísticas da Cidade" na aba Visão Geral em uma cidade autorizada para gerar o primeiro resumo.
                  </p>
                ) : (() => {
                  const hasStates = canUseStateDrilldown && stateStatsOverview.length > 0;
                  const summaryCitiesCount = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.activeCitiesCount, 0)
                    : globalCityStats.citiesCount;
                  const summaryTotal = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.total, 0)
                    : globalCityStats.totalReports;
                  const summaryOpen = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.openCount, 0)
                    : globalCityStats.openCount;
                  const summaryAwaiting = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.awaitingCount, 0)
                    : globalCityStats.awaitingCount;
                  const summaryResolved = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.resolvedCount, 0)
                    : globalCityStats.resolvedCount;
                  const summaryDaysSum = hasStates
                    ? stateStatsOverview.reduce((acc, s) => acc + s.totalResolutionDays, 0)
                    : 0;
                  const summaryRate =
                    summaryTotal > 0 ? Math.round((summaryResolved / summaryTotal) * 100) : 0;
                  const summaryAvgDays = hasStates
                    ? summaryResolved > 0
                      ? Math.round((summaryDaysSum / summaryResolved) * 10) / 10
                      : null
                    : globalCityStats.avgResolutionDays;

                  const mergedBuckets: ResolutionBuckets = hasStates
                    ? stateStatsOverview.reduce(
                        (acc, s) => ({
                          under24h: acc.under24h + (s.resolutionBuckets?.under24h ?? 0),
                          days1to7: acc.days1to7 + (s.resolutionBuckets?.days1to7 ?? 0),
                          days7to30: acc.days7to30 + (s.resolutionBuckets?.days7to30 ?? 0),
                          over30d: acc.over30d + (s.resolutionBuckets?.over30d ?? 0),
                        }),
                        { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 }
                      )
                    : globalCityStats.resolutionBuckets ?? {
                        under24h: 0,
                        days1to7: 0,
                        days7to30: 0,
                        over30d: 0,
                      };

                  const mergedCategories = hasStates
                    ? (() => {
                        const t: Record<string, number> = {};
                        const o: Record<string, number> = {};
                        const r: Record<string, number> = {};
                        const d: Record<string, number> = {};
                        stateStatsOverview.forEach((s) => {
                          Object.entries(s.categoryTotalCounts || {}).forEach(([k, v]) => {
                            t[k] = (t[k] ?? 0) + v;
                          });
                          Object.entries(s.categoryOpenCounts || {}).forEach(([k, v]) => {
                            o[k] = (o[k] ?? 0) + v;
                          });
                          Object.entries(s.categoryResolvedCounts || {}).forEach(([k, v]) => {
                            r[k] = (r[k] ?? 0) + v;
                          });
                          Object.entries(s.categoryResolutionDays || {}).forEach(([k, v]) => {
                            d[k] = Math.round(((d[k] ?? 0) + v) * 10) / 10;
                          });
                        });
                        return buildCategoryRows(t, o, r, d, summaryTotal);
                      })()
                    : globalCityStats.categoryTotals;

                  return (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">
                            {hasStates ? 'Estados / Municípios' : 'Municípios Ativos'}
                          </p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {hasStates
                              ? `${stateStatsOverview.length} UF${stateStatsOverview.length === 1 ? '' : 's'} · ${summaryCitiesCount}`
                              : summaryCitiesCount}
                          </p>
                          <p className="text-[11px] text-teal-700">Com dados consolidados</p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Relatos Consolidados</p>
                          <p className="text-xl font-bold text-slate-900 tabular-nums">
                            {summaryTotal}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {summaryOpen} abertos · {summaryAwaiting} aguardando
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Taxa de Solução</p>
                          <p className="text-xl font-bold text-emerald-700 tabular-nums">
                            {summaryRate}%
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {summaryResolved} solucionados
                          </p>
                        </div>
                        <div className="rounded-xl border border-teal-100 bg-white p-3.5 space-y-0.5">
                          <p className="text-[11px] text-slate-500 font-medium">Tempo Médio</p>
                          <p className="text-xl font-bold text-teal-800 tabular-nums">
                            {summaryAvgDays !== null ? `${summaryAvgDays} d` : '—'}
                          </p>
                          <p className="text-[11px] text-slate-500">Entre abertura e conclusão</p>
                        </div>
                      </div>

                      {renderSlaBucketsCard(mergedBuckets, summaryResolved)}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {/* Level 1 Ranking: States (for Super/State Admin) or Cities (for Regional Moderator) */}
                        {hasStates ? (
                          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              <MapPin size={14} className="text-teal-700" />
                              <span>Ranking por Estado ({stateStatsOverview.length})</span>
                            </h4>
                            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
                              {stateStatsOverview.map((s, idx) => {
                                const sRate =
                                  s.total > 0 ? Math.round((s.resolvedCount / s.total) * 100) : 0;
                                const sAvg =
                                  s.resolvedCount > 0
                                    ? Math.round((s.totalResolutionDays / s.resolvedCount) * 10) / 10
                                    : null;
                                return (
                                  <button
                                    key={s.uf}
                                    type="button"
                                    onClick={() => void handleSelectAnalyticsState(s)}
                                    className="w-full py-2 px-1.5 rounded-lg hover:bg-teal-50/60 flex items-center justify-between gap-2 text-left text-xs transition-colors"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-semibold text-slate-900 truncate">
                                        {idx + 1}. {s.stateName} ({s.uf})
                                      </p>
                                      <p className="text-[11px] text-slate-500 truncate">
                                        {s.activeCitiesCount}{' '}
                                        {s.activeCitiesCount === 1 ? 'cidade' : 'cidades'} ·{' '}
                                        {s.openCount} abertos · {sRate}% resolvidos
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                      <div className="text-right">
                                        <p className="font-bold text-slate-900">{s.total}</p>
                                        <p className="text-[10px] text-slate-500">
                                          {sAvg !== null ? `${sAvg} d` : '—'}
                                        </p>
                                      </div>
                                      <ChevronRight size={14} className="text-slate-400" />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              <MapPin size={14} className="text-teal-700" />
                              <span>Ranking por Município ({globalCityStats.topCities.length})</span>
                            </h4>
                            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
                              {globalCityStats.topCities.map((c, idx) => (
                                <div
                                  key={c.cityId}
                                  className="py-2 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-900 truncate text-[11px]">
                                      {idx + 1}. {c.cityName || c.cityId}
                                    </p>
                                    <p className="text-[11px] text-slate-500 truncate">
                                      {c.openCount} abertos · {c.resolutionRate}% resolvidos
                                      {c.topNeighborhoodName
                                        ? ` · Top: ${c.topNeighborhoodName}`
                                        : ''}
                                    </p>
                                  </div>
                                  <div className="text-right shrink-0 tabular-nums">
                                    <p className="font-bold text-slate-900">{c.total}</p>
                                    <p className="text-[10px] text-slate-500">
                                      {c.avgResolutionDays !== null
                                        ? `${c.avgResolutionDays} d`
                                        : '—'}
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Category Distribution & Resolution SLA */}
                        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                          <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                            <BarChart3 size={14} className="text-teal-700" />
                            <span>Principais Problemas & SLA por Categoria</span>
                          </h4>
                          {mergedCategories.length === 0 ? (
                            <p className="text-xs text-slate-500 py-2">
                              Sem categorias registradas ainda.
                            </p>
                          ) : (
                            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                              {mergedCategories.map((cat) => (
                                <div key={cat.category} className="space-y-1 text-xs">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-800 truncate">
                                      {cat.category}
                                    </span>
                                    <span className="text-[11px] text-slate-600 tabular-nums shrink-0">
                                      {cat.count} ({cat.percentage}%) · {cat.openCount} abertos
                                      {cat.avgResolutionDays !== null &&
                                      cat.avgResolutionDays !== undefined
                                        ? ` · SLA ${cat.avgResolutionDays}d`
                                        : ''}
                                    </span>
                                  </div>
                                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-teal-600 transition-all"
                                      style={{ width: `${Math.max(cat.percentage, 3)}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {canManageCurrentCity || isSuperAdmin ? (
                <>
                  {/* Power Outage Neighborhoods (Selected City) */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <ZapOff size={16} className="text-amber-600" />
                        <span>Bairros com mais Quedas de Energia · {currentCity.name}</span>
                      </h3>
                      <p className="text-xs text-slate-500">
                        Concentração de chamados de "Sem Energia" por bairro e ruas afetadas
                      </p>
                    </div>

                    {outageStats.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3">
                        Nenhum registro de falta de energia na cidade.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {outageStats.map((item, idx) => (
                          <div key={idx} className="py-2.5 flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800">
                              {idx + 1}. {item.neighborhood}
                            </span>
                            <span className="font-mono font-bold text-amber-700 tabular-nums">
                              {item.count} {item.count === 1 ? 'ocorrência/rua' : 'ocorrências/ruas'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Resolution Times by Category */}
                  <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Clock size={16} className="text-teal-700" />
                        <span>Tempo Médio de Resolução por Categoria · {currentCity.name}</span>
                      </h3>
                      <p className="text-xs text-slate-500">
                        Média de dias entre a abertura do chamado e a verificação da solução
                      </p>
                    </div>

                    {resolutionTimes.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3">
                        Ainda não há chamados resolvidos com histórico suficiente.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {resolutionTimes.map((item, idx) => (
                          <div key={idx} className="py-2.5 flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800">{item.category}</span>
                            <div className="flex items-center gap-3 tabular-nums">
                              <span className="text-slate-500">{item.totalResolved} resolvidos</span>
                              <span className="font-mono font-bold text-teal-800">
                                {item.avgDays} dias
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950 flex items-start gap-2.5">
                  <Lock size={15} className="text-amber-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Os detalhes operacionais de <strong>{currentCity.name} ({currentCity.state})</strong> estão ocultos porque seu perfil tem acesso de Analytics restrito exclusivamente ao seu território autorizado (
                    <strong>
                      {isStateAdmin
                        ? adminAccess?.stateUFs.join(', ')
                        : adminAccess?.cityIds.join(', ')}
                    </strong>
                    ).
                  </p>
                </div>
              )}
            </div>
            );
          })()}

          {activeTab === 'reports' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Moderação de Relatos</h3>
                  <p className="text-xs text-slate-500">
                    Chamados filtrados ({modReports.length}{modHasMoreCloud ? '+' : ''}) — denúncias da comunidade têm prioridade no topo
                  </p>
                </div>
                {moderationMessage && (
                  <span className="text-xs font-medium text-teal-800 bg-teal-50 px-3 py-1 rounded-full">
                    {moderationMessage}
                  </span>
                )}
              </div>

              {/* Priority Community Moderation Queue */}
              <div className="rounded-2xl border border-red-200 bg-red-50/40 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Flag size={16} className="text-red-700 shrink-0" />
                    <div>
                      <h4 className="text-xs font-bold text-red-950">
                        Fila Prioritária de Denúncias ({moderationQueue.length})
                      </h4>
                      <p className="text-[11px] text-red-800">
                        Itens sinalizados pela comunidade ordenados por volume de denúncias
                      </p>
                    </div>
                  </div>
                </div>

                {isLoadingQueue ? (
                  <div className="flex items-center gap-2 text-xs text-slate-600 py-2">
                    <Loader2 size={14} className="animate-spin" />
                    <span>Verificando fila de denúncias...</span>
                  </div>
                ) : moderationQueue.length === 0 ? (
                  <p className="text-xs text-slate-600 bg-white/80 rounded-xl border border-red-100 px-3.5 py-2.5">
                    Nenhuma ocorrência denunciada aguardando análise no momento.
                  </p>
                ) : (
                  <div className="divide-y divide-red-100 border border-red-200 rounded-xl overflow-hidden bg-white max-h-72 overflow-y-auto">
                    {moderationQueue.map((item) => {
                      const isBusy = moderatingReportId === item.reportId;
                      const isPetPost = item.targetType === 'pet_post';
                      const inspectedQueueReport = !isPetPost
                        ? queueReportCache[item.reportId] ??
                          modReports.find((r) => r.id === item.reportId) ??
                          allReports.find((r) => r.id === item.reportId) ??
                          null
                        : null;
                      const isPetPreviewOpen =
                        isPetPost && inspectedQueuePetPost?.id === item.reportId;
                      const isReportPreviewOpen =
                        !isPetPost &&
                        inspectedQueueReportId === item.reportId &&
                        Boolean(inspectedQueueReport);
                      const canActOnItem = adminService.canOperatorAccessCity(
                        adminAccess,
                        item.cityId || currentCity.id
                      );
                      return (
                        <div key={item.reportId} className="p-3.5 space-y-2.5 text-xs">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isPetPost && (
                                  <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-bold text-[10px] inline-flex items-center gap-1">
                                    <PawPrint size={10} />
                                    <span>Causa Animal</span>
                                  </span>
                                )}
                                <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-bold text-[10px] tabular-nums">
                                  {item.flagsCount}{' '}
                                  {item.flagsCount === 1 ? 'denúncia' : 'denúncias'}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 font-semibold text-[10px]">
                                  {item.lastReason}
                                </span>
                                <p className="font-bold text-slate-900 truncate">
                                  {item.reportTitle}
                                </p>
                              </div>
                              <p className="text-[11px] text-slate-500 truncate">
                                {item.reportCategory} · {item.reportNeighborhood}
                                {item.cityId && item.cityId !== currentCity.id
                                  ? ` · ${item.cityId}`
                                  : ''}
                              </p>
                              {item.lastDetails && (
                                <p className="text-[11px] text-slate-700 bg-slate-50 rounded-lg px-2.5 py-1 border border-slate-100">
                                  “{item.lastDetails}”
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {isPetPost ? (
                                <button
                                  type="button"
                                  disabled={isLoadingQueuePetPreview}
                                  onClick={() => void handleInspectQueuePetPost(item.reportId)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-900 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Eye size={12} />
                                  <span>{isPetPreviewOpen ? 'Ocultar' : 'Inspecionar'}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isLoadingQueueReportPreview}
                                  onClick={() => void handleInspectQueueReport(item)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-900 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Eye size={12} />
                                  <span>{isReportPreviewOpen ? 'Ocultar' : 'Inspecionar'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy || !canActOnItem}
                                onClick={() => void handleDismissModerationItem(item)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold disabled:opacity-50"
                              >
                                Ignorar
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || !canActOnItem}
                                onClick={() => void handleResolveFromQueue(item)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                <CheckCircle2 size={12} />
                                <span>{isPetPost ? 'Encerrar' : 'Resolver'}</span>
                              </button>

                              {confirmDeleteQueueReportId === item.reportId ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy || !canActOnItem}
                                    onClick={() => void handleDeleteReport(item.reportId)}
                                    className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteQueueReportId(null)}
                                    className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy || !canActOnItem}
                                  onClick={() => setConfirmDeleteQueueReportId(item.reportId)}
                                  aria-label="Excluir relato denunciado"
                                  className="min-h-[34px] px-2.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <Trash2 size={12} />
                                  <span>Excluir</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {isPetPreviewOpen && inspectedQueuePetPost && (
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-3">
                              {inspectedQueuePetPost.photoUrl && (
                                <img
                                  src={inspectedQueuePetPost.photoUrl}
                                  alt={inspectedQueuePetPost.title}
                                  className="w-20 h-20 rounded-lg object-cover border border-slate-200 shrink-0"
                                />
                              )}
                              <div className="min-w-0 space-y-1 text-[11px] text-slate-700">
                                <p className="font-bold text-slate-900">
                                  {inspectedQueuePetPost.title} · Autor: {inspectedQueuePetPost.authorName}
                                </p>
                                <p className="leading-relaxed line-clamp-3">
                                  {inspectedQueuePetPost.description}
                                </p>
                                <p className="text-slate-500">
                                  Tipo: {inspectedQueuePetPost.postType} · Status: {inspectedQueuePetPost.status} · Bairro: {inspectedQueuePetPost.neighborhood}
                                </p>
                              </div>
                            </div>
                          )}

                          {isReportPreviewOpen && inspectedQueueReport && (
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-3">
                              {inspectedQueueReport.photoUrl &&
                              !brokenModThumbIds[inspectedQueueReport.id] ? (
                                <img
                                  src={inspectedQueueReport.photoUrl}
                                  alt={inspectedQueueReport.title}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenModThumbIds((prev) => ({
                                      ...prev,
                                      [inspectedQueueReport.id]: true,
                                    }))
                                  }
                                  className="w-full sm:w-28 h-28 sm:h-24 rounded-lg object-cover border border-slate-200 shrink-0 bg-white"
                                />
                              ) : (
                                <div className="w-full sm:w-24 h-20 sm:h-24 rounded-lg border border-dashed border-slate-200 bg-white shrink-0 flex flex-col items-center justify-center gap-1 text-slate-400">
                                  <ImageIcon size={16} />
                                  <span className="text-[10px]">Sem foto</span>
                                </div>
                              )}
                              <div className="min-w-0 flex-1 space-y-1.5 text-[11px] text-slate-700">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="font-bold text-slate-900">
                                    {inspectedQueueReport.title} · Autor:{' '}
                                    {inspectedQueueReport.authorName || 'Morador(a)'}
                                  </p>
                                  <span className="text-slate-500">
                                    Status: {inspectedQueueReport.status}
                                  </span>
                                </div>
                                <p className="leading-relaxed whitespace-pre-line break-words">
                                  {inspectedQueueReport.description?.trim()
                                    ? inspectedQueueReport.description
                                    : 'Sem descrição adicional informada.'}
                                </p>
                                <p className="text-slate-600 inline-flex items-center gap-1">
                                  <MapPin size={11} className="text-teal-700 shrink-0" />
                                  <span>
                                    {inspectedQueueReport.address || 'Endereço não informado'} · Bairro{' '}
                                    {inspectedQueueReport.neighborhood}
                                  </span>
                                </p>
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                  {typeof inspectedQueueReport.lat === 'number' &&
                                  typeof inspectedQueueReport.lng === 'number' &&
                                  (inspectedQueueReport.lat !== 0 ||
                                    inspectedQueueReport.lng !== 0) ? (
                                    <a
                                      href={`https://www.google.com/maps?q=${inspectedQueueReport.lat},${inspectedQueueReport.lng}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 font-semibold text-teal-800 hover:underline"
                                    >
                                      <MapPin size={11} />
                                      <span>Ver no mapa</span>
                                      <ExternalLink size={10} />
                                    </a>
                                  ) : (
                                    <span />
                                  )}
                                  {onOpenReportDetail && (
                                    <button
                                      type="button"
                                      onClick={() => onOpenReportDetail(inspectedQueueReport)}
                                      className="min-h-[30px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                    >
                                      <ExternalLink size={11} />
                                      <span>Abrir completo</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Search, Filters & Cursor-Paginated Reports List */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Filter size={14} className="text-teal-700" />
                      <span>Explorar e Moderar Ocorrências na Nuvem</span>
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      {modReports.length} resultado(s) carregado(s)
                      {modHasMoreCloud ? ' · há mais páginas disponíveis no Firestore' : ''}
                    </p>
                  </div>
                  {(modSearchInput ||
                    modStatusFilter !== 'Todos' ||
                    modCategoryFilter !== 'Todas' ||
                    modCityFilter !== (canManageCurrentCity ? currentCity.id : 'ALL')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setModSearchInput('');
                        setModStatusFilter('Todos');
                        setModCategoryFilter('Todas');
                        setModCityFilter(canManageCurrentCity ? currentCity.id : 'ALL');
                      }}
                      className="text-[11px] font-semibold text-teal-700 hover:underline"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>

                {/* Filters Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div className="relative">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                    <input
                      type="search"
                      value={modSearchInput}
                      onChange={(e) => setModSearchInput(e.target.value)}
                      placeholder="Buscar título, bairro, rua..."
                      aria-label="Buscar ocorrências para moderação"
                      className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs text-slate-900"
                    />
                  </div>

                  <select
                    value={modCityFilter}
                    onChange={(e) => setModCityFilter(e.target.value)}
                    aria-label="Filtrar por município"
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                  >
                    <option value="ALL">
                      {isSuperAdmin
                        ? 'Todas as cidades (Global)'
                        : isStateAdmin
                          ? `Todas as cidades (${adminAccess?.stateUFs.join(', ')})`
                          : 'Todas as minhas cidades'}
                    </option>
                    {modCityOptions.map((cId) => (
                      <option key={cId} value={cId}>
                        {cId === currentCity.id ? `${currentCity.name} (${cId})` : cId}
                      </option>
                    ))}
                  </select>

                  <select
                    value={modStatusFilter}
                    onChange={(e) =>
                      setModStatusFilter(e.target.value as 'Todos' | ReportStatus)
                    }
                    aria-label="Filtrar por status"
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                  >
                    <option value="Todos">Todos os status</option>
                    <option value="Em aberto">Em aberto</option>
                    <option value="Aguardando confirmação">Aguardando confirmação</option>
                    <option value="Resolvido">Resolvido</option>
                  </select>

                  <select
                    value={modCategoryFilter}
                    onChange={(e) =>
                      setModCategoryFilter(e.target.value as 'Todas' | ReportCategory)
                    }
                    aria-label="Filtrar por categoria"
                    className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                  >
                    <option value="Todas">Todas as categorias</option>
                    {REPORT_CATEGORIES.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                {modQueryError && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {modQueryError}
                  </p>
                )}

                {modUsedFallback && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    Modo compatibilidade ativo (sem índice composto para esta combinação): exibindo até 120 registros mais recentes encontrados.
                  </p>
                )}

                {isLoadingModReports ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
                    <Loader2 size={16} className="animate-spin text-teal-700" />
                    <span>Consultando ocorrências no Firestore...</span>
                  </div>
                ) : pagedModReports.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center space-y-2">
                    <p className="text-xs text-slate-600">
                      Nenhuma ocorrência encontrada com os filtros atuais nesta página.
                    </p>
                    {modHasMoreCloud && (
                      <button
                        type="button"
                        disabled={isLoadingMoreModReports}
                        onClick={() => void handleLoadMoreModReports(false)}
                        className="min-h-[36px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {isLoadingMoreModReports && <Loader2 size={13} className="animate-spin" />}
                        <span>Buscar na próxima página da nuvem</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                      {pagedModReports.map((r) => {
                        const isBusy = moderatingReportId === r.id;
                        const isExpanded = expandedModReportId === r.id;
                        const hasValidPhoto = Boolean(r.photoUrl && !brokenModThumbIds[r.id]);
                        const canModerateReportItem = adminService.canOperatorAccessCity(
                          adminAccess,
                          r.cityId
                        );
                        return (
                          <div
                            key={r.id}
                            className={`p-3.5 text-xs transition-colors ${
                              isExpanded ? 'bg-slate-50/70' : 'hover:bg-slate-50/40'
                            }`}
                          >
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedModReportId((prev) =>
                                      prev === r.id ? null : r.id
                                    )
                                  }
                                  aria-label={
                                    isExpanded
                                      ? `Ocultar prévia de ${r.title}`
                                      : `Inspecionar foto e detalhes de ${r.title}`
                                  }
                                  title={isExpanded ? 'Ocultar prévia' : 'Inspecionar ocorrência'}
                                  className="w-11 h-11 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0 flex items-center justify-center hover:border-teal-400 transition-colors focus:outline-none focus:ring-2 focus:ring-teal-600/30"
                                >
                                  {hasValidPhoto ? (
                                    <img
                                      src={r.photoUrl}
                                      alt={r.title}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setBrokenModThumbIds((prev) => ({
                                          ...prev,
                                          [r.id]: true,
                                        }))
                                      }
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <ImageIcon size={16} className="text-slate-400" />
                                  )}
                                </button>

                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="font-bold text-slate-900 truncate">{r.title}</p>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono shrink-0">
                                      {r.cityId}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-medium text-slate-700 flex items-center gap-1 min-w-0">
                                    <MapPin size={11} className="text-teal-700 shrink-0" />
                                    <span className="truncate">
                                      {r.address || 'Endereço não informado'}
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {r.category} · {r.neighborhood} · {r.confirmations} apoios ·{' '}
                                    {new Date(r.createdAt).toLocaleDateString('pt-BR')}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                                    r.status === 'Resolvido'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : r.status === 'Aguardando confirmação'
                                        ? 'bg-sky-50 text-sky-700'
                                        : 'bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {r.status}
                                </span>

                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedModReportId((prev) =>
                                      prev === r.id ? null : r.id
                                    )
                                  }
                                  className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                    isExpanded
                                      ? 'border-teal-300 bg-teal-100/80 text-teal-950'
                                      : 'border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-900'
                                  }`}
                                >
                                  <Eye size={12} />
                                  <span>{isExpanded ? 'Ocultar' : 'Inspecionar'}</span>
                                </button>

                                {!r.isSeed && (
                                  <>
                                    <select
                                      aria-label={`Urgência de ${r.title}`}
                                      disabled={isBusy || !canModerateReportItem}
                                      value={r.urgency}
                                      onChange={(e) =>
                                        void handleUpdateReportUrgency(
                                          r,
                                          e.target.value as UrgencyLevel
                                        )
                                      }
                                      className="min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 focus:outline-none focus:border-teal-600 disabled:opacity-50"
                                    >
                                      <option value="Baixa">Urgência: Baixa</option>
                                      <option value="Média">Urgência: Média</option>
                                      <option value="Alta/Risco">Urgência: Alta/Risco</option>
                                    </select>

                                    <button
                                      type="button"
                                      disabled={isBusy || !canModerateReportItem}
                                      onClick={() => void handleToggleReportStatus(r)}
                                      title={
                                        r.status === 'Resolvido'
                                          ? 'Reabrir ocorrência'
                                          : 'Marcar como Resolvido'
                                      }
                                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      {r.status === 'Resolvido' ? (
                                        <>
                                          <RotateCcw size={12} />
                                          <span>Reabrir</span>
                                        </>
                                      ) : (
                                        <>
                                          <CheckCircle2 size={12} className="text-emerald-600" />
                                          <span>Resolver</span>
                                        </>
                                      )}
                                    </button>

                                    {confirmDeleteReportId === r.id ? (
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={isBusy || !canModerateReportItem}
                                          onClick={() => void handleDeleteReport(r.id)}
                                          className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                        >
                                          Confirmar
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteReportId(null)}
                                          className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                        >
                                          Cancelar
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isBusy || !canModerateReportItem}
                                        onClick={() => setConfirmDeleteReportId(r.id)}
                                        aria-label="Excluir relato"
                                        className="min-h-[34px] min-w-[34px] rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center disabled:opacity-50"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>

                            {isExpanded && (
                              <div className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs flex flex-col sm:flex-row gap-3.5 text-xs">
                                {hasValidPhoto ? (
                                  <div className="w-full sm:w-44 h-40 sm:h-32 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                                    <img
                                      src={r.photoUrl}
                                      alt={r.title}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setBrokenModThumbIds((prev) => ({
                                          ...prev,
                                          [r.id]: true,
                                        }))
                                      }
                                      className="w-full h-full object-cover"
                                    />
                                  </div>
                                ) : (
                                  <div className="w-full sm:w-36 h-24 sm:h-28 rounded-xl border border-dashed border-slate-200 bg-slate-50 shrink-0 flex flex-col items-center justify-center gap-1 text-slate-400 px-3 text-center">
                                    <ImageIcon size={20} />
                                    <span className="text-[11px]">
                                      {r.mediaArchivedAt ? 'Foto arquivada' : 'Sem foto anexada'}
                                    </span>
                                  </div>
                                )}

                                <div className="min-w-0 flex-1 flex flex-col justify-between gap-2.5">
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="font-bold text-slate-900 text-sm leading-snug">
                                        {r.title}
                                      </p>
                                      <span className="text-[11px] text-slate-500">
                                        Autor:{' '}
                                        <strong className="text-slate-700">
                                          {r.authorName || 'Morador(a)'}
                                        </strong>
                                      </span>
                                    </div>

                                    <p className="text-slate-700 leading-relaxed whitespace-pre-line break-words">
                                      {r.description?.trim()
                                        ? r.description
                                        : 'Sem descrição adicional informada.'}
                                    </p>

                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 pt-0.5">
                                      <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                                        <MapPin size={12} className="text-teal-700 shrink-0" />
                                        <span>
                                          {r.address || 'Endereço não informado'} · Bairro{' '}
                                          {r.neighborhood}
                                          {r.cityName
                                            ? ` · ${r.cityName}${r.cityState ? ` - ${r.cityState}` : ''}`
                                            : ''}
                                        </span>
                                      </span>
                                      {typeof r.affectedStreets?.length === 'number' &&
                                        r.affectedStreets.length > 0 && (
                                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-semibold">
                                            {r.affectedStreets.length} rua(s) afetada(s)
                                          </span>
                                        )}
                                    </div>

                                    {r.resolution?.note && (
                                      <p className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                                        <strong>Registro de solução:</strong> {r.resolution.note}
                                      </p>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                                    <div className="flex flex-wrap items-center gap-2">
                                      {typeof r.lat === 'number' &&
                                        typeof r.lng === 'number' &&
                                        (r.lat !== 0 || r.lng !== 0) && (
                                          <a
                                            href={`https://www.google.com/maps?q=${r.lat},${r.lng}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1.5"
                                          >
                                            <MapPin size={12} className="text-teal-700" />
                                            <span>Ver no mapa</span>
                                            <ExternalLink size={11} className="text-slate-400" />
                                          </a>
                                        )}
                                    </div>

                                    {onOpenReportDetail && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenReportDetail(r)}
                                        className="min-h-[34px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1.5"
                                      >
                                        <ExternalLink size={12} />
                                        <span>Abrir completo</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Pagination Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                      <span className="text-slate-500 tabular-nums">
                        Página {modPage} de {totalLoadedModPages}
                        {modHasMoreCloud ? '+' : ''} · Exibindo {pagedModReports.length} de{' '}
                        {modReports.length}
                      </span>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={modPage <= 1 || isLoadingMoreModReports}
                          onClick={() => setModPage((p) => Math.max(1, p - 1))}
                          className="min-h-[34px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 disabled:opacity-45"
                        >
                          <ChevronLeft size={14} />
                          <span>Anterior</span>
                        </button>

                        <button
                          type="button"
                          disabled={
                            isLoadingMoreModReports ||
                            (modPage >= totalLoadedModPages && !modHasMoreCloud)
                          }
                          onClick={handleNextModPage}
                          className="min-h-[34px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 disabled:opacity-45"
                        >
                          {isLoadingMoreModReports ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <>
                              <span>
                                {modPage >= totalLoadedModPages && modHasMoreCloud
                                  ? 'Carregar próxima'
                                  : 'Próxima'}
                              </span>
                              <ChevronRight size={14} />
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'team' && (
            <div className="space-y-6">
              {teamError && (
                <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                  {teamError}
                </p>
              )}
              {teamFeedback && (
                <p className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3.5 py-2.5">
                  {teamFeedback}
                </p>
              )}

              {/* Section 0: Pending Approval Queue (Super Admin) or My Requests Status (State Admin) */}
              {canManageTeam && (adminRequests.length > 0 || isStateAdmin) && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-amber-950 flex items-center gap-1.5">
                        <ShieldCheck size={16} className="text-amber-700" />
                        <span>
                          {isSuperAdmin
                            ? `Aprovações de Equipe Pendentes (${pendingRequestsCount})`
                            : `Minhas Solicitações de Equipe (${adminRequests.length})`}
                        </span>
                      </h3>
                      <p className="text-xs text-amber-900/80">
                        {isSuperAdmin
                          ? 'Pedidos enviados por Admins Estaduais com permissão "Sob aprovação" para incluir, editar ou remover Admins Locais.'
                          : adminAccess?.teamManagementMode === 'free'
                            ? 'Seu perfil estadual está em "Acesso livre": você pode adicionar e remover Admins Locais diretamente.'
                            : 'Seu perfil estadual está em "Sob aprovação": adições e remoções vão para o Super Admin aprovar antes de valer.'}
                      </p>
                    </div>
                    {isStateAdmin && (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border inline-flex items-center gap-1 ${
                          adminAccess?.teamManagementMode === 'free'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-amber-100 text-amber-900 border-amber-300'
                        }`}
                      >
                        {adminAccess?.teamManagementMode === 'free' ? (
                          <Unlock size={12} />
                        ) : (
                          <Lock size={12} />
                        )}
                        {adminAccess?.teamManagementMode === 'free'
                          ? 'Acesso livre'
                          : 'Sob aprovação'}
                      </span>
                    )}
                  </div>

                  {adminRequests.length === 0 ? (
                    <p className="text-xs text-amber-900/80 bg-white/80 rounded-xl border border-amber-200 px-3.5 py-2.5">
                      Nenhuma solicitação de equipe registrada até o momento.
                    </p>
                  ) : (
                    <div className="divide-y divide-amber-100 border border-amber-200 rounded-xl overflow-hidden bg-white max-h-72 overflow-y-auto">
                      {adminRequests.map((req) => {
                        const isBusy = processingRequestId === req.id;
                        const actionLabel =
                          req.actionType === 'remove_local'
                            ? 'Remover Admin Local'
                            : req.actionType === 'update_local'
                              ? 'Atualizar Admin Local'
                              : 'Adicionar Admin Local';
                        const statusBadge =
                          req.status === 'approved'
                            ? {
                                label: 'Aprovado',
                                cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                              }
                            : req.status === 'rejected'
                              ? {
                                  label: 'Recusado',
                                  cls: 'bg-rose-50 text-rose-800 border-rose-200',
                                }
                              : {
                                  label: 'Pendente',
                                  cls: 'bg-amber-50 text-amber-900 border-amber-200',
                                };

                        return (
                          <div key={req.id} className="p-3.5 space-y-2 text-xs">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusBadge.cls}`}
                                  >
                                    {statusBadge.label}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold text-[10px]">
                                    {actionLabel}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 border border-sky-200 font-bold text-[10px]">
                                    {req.stateUF}
                                  </span>
                                  <span className="font-bold text-slate-900">
                                    {req.targetDisplayName}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {req.targetEmail} · UID: <span className="font-mono">{req.targetUid}</span>
                                </p>
                                {req.targetCityIds.length > 0 && (
                                  <p className="text-[11px] text-slate-600 font-mono">
                                    Cidades: {req.targetCityIds.join(', ')}
                                  </p>
                                )}
                                <p className="text-[11px] text-slate-500">
                                  Solicitado por <strong>{req.requestedByName}</strong> em{' '}
                                  {new Date(req.createdAt).toLocaleString('pt-BR', {
                                    dateStyle: 'short',
                                    timeStyle: 'short',
                                  })}
                                </p>
                                {req.reason && (
                                  <p className="text-[11px] text-slate-700 bg-slate-50 rounded-lg px-2.5 py-1 border border-slate-100">
                                    Motivo: “{req.reason}”
                                  </p>
                                )}
                                {req.reviewNote && (
                                  <p className="text-[11px] text-rose-800 bg-rose-50 rounded-lg px-2.5 py-1 border border-rose-100">
                                    Observação da revisão: {req.reviewNote}
                                  </p>
                                )}
                              </div>

                              {isSuperAdmin && req.status === 'pending' && (
                                <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleApproveAdminRequest(req)}
                                      className="min-h-[34px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                      {isBusy ? (
                                        <Loader2 size={12} className="animate-spin" />
                                      ) : (
                                        <CheckCircle2 size={12} />
                                      )}
                                      <span>Aprovar</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setRejectingRequestId(
                                          rejectingRequestId === req.id ? null : req.id
                                        );
                                        setRejectReasonInput('');
                                      }}
                                      className="min-h-[34px] px-3 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      Recusar
                                    </button>
                                  </div>
                                  {rejectingRequestId === req.id && (
                                    <div className="flex items-center gap-1 w-full sm:w-64">
                                      <input
                                        type="text"
                                        maxLength={240}
                                        value={rejectReasonInput}
                                        onChange={(e) => setRejectReasonInput(e.target.value)}
                                        placeholder="Motivo (opcional)..."
                                        className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                                      />
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleRejectAdminRequest(req)}
                                        className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shrink-0"
                                      >
                                        Enviar
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Section 1: Organized RBAC Operators Hierarchy */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <UserCheck size={16} className="text-teal-700" />
                      <span>Equipe Administrativa (RBAC em 3 Níveis)</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      {isSuperAdmin
                        ? 'Dono & Super Admins Nacionais, Admins Estaduais (com controle de acesso livre/aprovação) e Admins Locais'
                        : isStateAdmin
                          ? `Admins Locais vinculados ao(s) estado(s) ${adminAccess?.stateUFs.join(', ')}`
                          : 'Seu perfil atual e municípios autorizados para moderação'}
                    </p>
                  </div>

                  {canManageTeam && (
                    <button
                      type="button"
                      onClick={handleOpenAddOperator}
                      className="min-h-[38px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <UserPlus size={15} />
                      <span>
                        {isStateAdmin && adminAccess?.teamManagementMode !== 'free'
                          ? 'Solicitar Admin Local'
                          : isStateAdmin
                            ? 'Adicionar Admin Local'
                            : 'Adicionar Operador'}
                      </span>
                    </button>
                  )}
                </div>

                {!canManageTeam ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-[11px]">
                        Admin Local
                      </span>
                      <span className="font-semibold text-slate-900">
                        {currentUser?.displayName || 'Operador'}
                      </span>
                      {currentUser?.email && (
                        <span className="text-slate-500">({currentUser.email})</span>
                      )}
                    </div>
                    <p className="text-slate-700">
                      Municípios autorizados:{' '}
                      <strong>
                        {adminAccess?.cityIds.length
                          ? adminAccess.cityIds.join(', ')
                          : 'Nenhum município vinculado'}
                      </strong>
                    </p>
                  </div>
                ) : (
                  <>
                    {isEditingOperator && (
                      <form
                        onSubmit={(e) => void handleSaveOperator(e)}
                        className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-teal-950">
                            {isUpdatingExistingOperator
                              ? 'Atualizar Operador'
                              : isStateAdmin && adminAccess?.teamManagementMode !== 'free'
                                ? 'Solicitar Inclusão de Admin Local'
                                : 'Cadastrar Operador'}
                          </h4>
                          <button
                            type="button"
                            onClick={() => setIsEditingOperator(false)}
                            className="text-xs text-slate-500 hover:text-slate-800"
                          >
                            Cancelar
                          </button>
                        </div>

                        <p className="text-[11px] text-teal-900 bg-white/80 border border-teal-100 rounded-xl px-3 py-2">
                          Peça para o futuro operador abrir <strong>Meu Perfil</strong> no app e tocar em <strong>UID</strong> para copiar o identificador exato da conta Google.
                        </p>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              UID do Usuário (Firebase Auth)
                            </label>
                            <input
                              type="text"
                              required
                              disabled={isUpdatingExistingOperator}
                              maxLength={128}
                              value={operatorUid}
                              onChange={(e) => setOperatorUid(e.target.value)}
                              placeholder="Ex: xK92m..."
                              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 font-mono disabled:bg-slate-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              E-mail Google do Operador
                            </label>
                            <input
                              type="email"
                              required
                              maxLength={160}
                              value={operatorEmail}
                              onChange={(e) => setOperatorEmail(e.target.value)}
                              placeholder="operador@gmail.com"
                              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Nome de Exibição
                            </label>
                            <input
                              type="text"
                              required
                              maxLength={80}
                              value={operatorDisplayName}
                              onChange={(e) => setOperatorDisplayName(e.target.value)}
                              placeholder="Ex: Júlia"
                              className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                            />
                          </div>
                        </div>

                        {isSuperAdmin && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Papel Administrativo
                              </label>
                              <select
                                value={operatorRole}
                                onChange={(e) => {
                                  const next = e.target.value as AdminRole;
                                  setOperatorRole(next);
                                  if (next === 'state_admin' && operatorStateUFs.length === 0) {
                                    setOperatorStateUFs([currentCity.state.toUpperCase()]);
                                  }
                                }}
                                className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 font-medium"
                              >
                                <option value="regional_moderator">
                                  Admin Local (cidades específicas)
                                </option>
                                <option value="state_admin">
                                  Admin Estadual (estado inteiro + gerencia locais)
                                </option>
                                <option value="super_admin">
                                  Super Admin Nacional (todo o país)
                                </option>
                              </select>
                            </div>

                            {operatorRole === 'state_admin' && (
                              <div className="space-y-1">
                                <label className="block text-[11px] font-semibold text-slate-700">
                                  Permissão para adicionar/remover Admins Locais
                                </label>
                                <select
                                  value={operatorTeamMode}
                                  onChange={(e) =>
                                    setOperatorTeamMode(e.target.value as StateTeamManagementMode)
                                  }
                                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 font-medium"
                                >
                                  <option value="approval_required">
                                    Sob aprovação (aparece no seu painel para aprovar)
                                  </option>
                                  <option value="free">
                                    Acesso livre (adiciona e remove direto no estado)
                                  </option>
                                </select>
                              </div>
                            )}
                          </div>
                        )}

                        {isSuperAdmin && operatorRole === 'state_admin' && (
                          <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Estados (UFs) gerenciados por este Admin Estadual:
                            </label>
                            <div className="grid grid-cols-6 sm:grid-cols-9 gap-1.5">
                              {BRAZIL_STATES.map((st) => {
                                const active = operatorStateUFs.includes(st.uf);
                                return (
                                  <button
                                    key={st.uf}
                                    type="button"
                                    onClick={() => toggleOperatorStateUF(st.uf)}
                                    title={st.name}
                                    className={`h-8 rounded-lg border text-[11px] font-bold transition-colors ${
                                      active
                                        ? 'bg-sky-700 text-white border-sky-700'
                                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                                    }`}
                                  >
                                    {st.uf}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {(isStateAdmin || operatorRole === 'regional_moderator') && (
                          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Municípios Autorizados (seletor guiado IBGE)
                              </label>
                              {canManageCurrentCity && !operatorCities.includes(currentCity.id) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOperatorCities((prev) =>
                                      prev.includes(currentCity.id) ? prev : [...prev, currentCity.id]
                                    )
                                  }
                                  className="text-[11px] font-semibold text-teal-700 hover:underline"
                                >
                                  + Incluir cidade atual ({currentCity.name})
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                value={operatorCityPickerUf}
                                onChange={(e) => setOperatorCityPickerUf(e.target.value)}
                                aria-label="Estado do município"
                                className="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900"
                              >
                                {(isStateAdmin
                                  ? BRAZIL_STATES.filter((st) =>
                                      adminAccess?.stateUFs.includes(st.uf)
                                    )
                                  : BRAZIL_STATES
                                ).map((st) => (
                                  <option key={st.uf} value={st.uf}>
                                    {st.uf} — {st.name}
                                  </option>
                                ))}
                              </select>

                              <select
                                value={operatorSelectedCityToAdd}
                                disabled={isLoadingOperatorCities}
                                onChange={(e) => setOperatorSelectedCityToAdd(e.target.value)}
                                aria-label="Selecionar município"
                                className="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 disabled:opacity-60"
                              >
                                {isLoadingOperatorCities ? (
                                  <option value="">Carregando municípios...</option>
                                ) : (
                                  operatorCityPickerList.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name} ({c.state})
                                    </option>
                                  ))
                                )}
                              </select>

                              <button
                                type="button"
                                disabled={!operatorSelectedCityToAdd || isLoadingOperatorCities}
                                onClick={() => {
                                  if (!operatorSelectedCityToAdd) return;
                                  setOperatorCities((prev) =>
                                    prev.includes(operatorSelectedCityToAdd)
                                      ? prev
                                      : [...prev, operatorSelectedCityToAdd]
                                  );
                                }}
                                className="h-9 px-3 rounded-xl border border-teal-700 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                              >
                                <Plus size={13} />
                                <span>Adicionar cidade</span>
                              </button>
                            </div>

                            {operatorCities.length === 0 ? (
                              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                Nenhuma cidade selecionada ainda. Escolha o Estado e adicione pelo menos 1 município acima.
                              </p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {operatorCities.map((cId) => (
                                  <span
                                    key={cId}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-900 font-mono text-[11px]"
                                  >
                                    <MapPin size={11} className="text-teal-700" />
                                    <span>{cId}</span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOperatorCities((prev) => prev.filter((item) => item !== cId))
                                      }
                                      aria-label={`Remover ${cId}`}
                                      className="text-teal-700 hover:text-red-700"
                                    >
                                      <X size={12} />
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {isStateAdmin && adminAccess?.teamManagementMode !== 'free' && (
                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Observação para o Super Admin (opcional)
                            </label>
                            <input
                              type="text"
                              maxLength={240}
                              value={operatorRequestReason}
                              onChange={(e) => setOperatorRequestReason(e.target.value)}
                              placeholder="Ex: Novo moderador para cobrir demandas do município..."
                              className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                            />
                          </div>
                        )}

                        {operatorFormError && (
                          <p className="text-xs font-medium text-red-700">{operatorFormError}</p>
                        )}

                        <button
                          type="submit"
                          disabled={isSavingOperator}
                          className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          {isSavingOperator ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : isStateAdmin && adminAccess?.teamManagementMode !== 'free' ? (
                            <Send size={14} />
                          ) : null}
                          <span>
                            {isStateAdmin && adminAccess?.teamManagementMode !== 'free'
                              ? 'Enviar para Aprovação'
                              : 'Salvar Operador'}
                          </span>
                        </button>
                      </form>
                    )}

                    {/* Team Organization Filter Strip */}
                    {isSuperAdmin && adminOperators.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {(
                            [
                              { id: 'all', label: `Todos (${adminOperators.length})` },
                              { id: 'super_admin', label: 'Dono & Nacionais' },
                              { id: 'state_admin', label: 'Admins Estaduais' },
                              { id: 'regional_moderator', label: 'Admins Locais' },
                            ] as Array<{ id: TeamSectionFilter; label: string }>
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setTeamSectionFilter(tab.id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                teamSectionFilter === tab.id
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-300'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={teamStateFilter}
                            onChange={(e) => setTeamStateFilter(e.target.value)}
                            aria-label="Filtrar equipe por Estado (UF)"
                            className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700"
                          >
                            <option value="ALL">Todos os estados</option>
                            {BRAZIL_STATES.map((st) => (
                              <option key={st.uf} value={st.uf}>
                                {st.uf} — {st.name}
                              </option>
                            ))}
                          </select>

                          <div className="relative">
                            <Search
                              size={12}
                              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                            />
                            <input
                              type="search"
                              value={teamSearchInput}
                              onChange={(e) => setTeamSearchInput(e.target.value)}
                              placeholder="Buscar nome ou cidade..."
                              className="h-8 pl-7 pr-2.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-800 w-44"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {isLoadingTeam ? (
                      <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                        <Loader2 size={15} className="animate-spin" />
                        <span>Carregando operadores autorizados...</span>
                      </div>
                    ) : filteredOperatorsBySection.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        Nenhum operador encontrado neste filtro.
                      </p>
                    ) : (
                      <div className="space-y-4">
                        {[
                          {
                            key: 'owner',
                            title: 'Dono / Fundador (Acesso Total)',
                            items: bootstrapOwnerOperators,
                          },
                          {
                            key: 'national',
                            title: 'Super Admins Nacionais',
                            items: nationalSuperAdmins,
                          },
                          {
                            key: 'state',
                            title: 'Admins Estaduais',
                            items: stateAdminOperators,
                          },
                          {
                            key: 'local',
                            title: 'Admins Locais',
                            items: localAdminOperators,
                          },
                        ]
                          .filter((group) => group.items.length > 0)
                          .map((group) => (
                            <div key={group.key} className="space-y-1.5">
                              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1">
                                {group.title} ({group.items.length})
                              </h4>
                              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                                {group.items.map((op) => {
                                  const isBootstrapOwner =
                                    op.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
                                    op.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL;
                                  const isSelf = op.uid === currentUser?.uid;
                                  const canEditThisOp =
                                    isSuperAdmin ||
                                    (isStateAdmin && op.role === 'regional_moderator');
                                  const canDeleteThisOp =
                                    !isSelf &&
                                    !isBootstrapOwner &&
                                    (isSuperAdmin ||
                                      (isStateAdmin && op.role === 'regional_moderator'));

                                  return (
                                    <div
                                      key={op.uid}
                                      className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                                    >
                                      <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() => handleInspectOperatorAudit(op.uid)}
                                            title="Ver auditoria individual deste operador"
                                            className="font-bold text-slate-900 hover:text-teal-700 hover:underline text-left"
                                          >
                                            {op.displayName}
                                          </button>
                                          <span
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                              op.role === 'super_admin'
                                                ? 'bg-teal-50 text-teal-800 border-teal-200'
                                                : op.role === 'state_admin'
                                                  ? 'bg-sky-50 text-sky-900 border-sky-200'
                                                  : 'bg-amber-50 text-amber-900 border-amber-200'
                                            }`}
                                          >
                                            {isBootstrapOwner
                                              ? 'Dono / Fundador'
                                              : op.role === 'super_admin'
                                                ? 'Super Admin Nacional'
                                                : op.role === 'state_admin'
                                                  ? 'Admin Estadual'
                                                  : 'Admin Local'}
                                          </span>

                                          {op.role === 'state_admin' && (
                                            <span
                                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 ${
                                                op.teamManagementMode === 'free'
                                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                  : 'bg-amber-50 text-amber-900 border-amber-200'
                                              }`}
                                            >
                                              {op.teamManagementMode === 'free' ? (
                                                <Unlock size={10} />
                                              ) : (
                                                <Lock size={10} />
                                              )}
                                              {op.teamManagementMode === 'free'
                                                ? 'Acesso livre'
                                                : 'Sob aprovação'}
                                            </span>
                                          )}

                                          {isSelf && (
                                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                                              Você
                                            </span>
                                          )}
                                        </div>

                                        <p className="text-[11px] text-slate-500 truncate">
                                          {op.email} · UID: <span className="font-mono">{op.uid}</span>
                                        </p>

                                        {op.role === 'state_admin' && op.stateUFs.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                            {op.stateUFs.map((uf) => (
                                              <span
                                                key={uf}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-sky-900 font-bold text-[10px]"
                                              >
                                                <Globe size={10} className="text-sky-700" />
                                                {uf}
                                              </span>
                                            ))}
                                          </div>
                                        )}

                                        {op.role === 'regional_moderator' && op.cityIds.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                            {op.cityIds.map((cId) => (
                                              <span
                                                key={cId}
                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px]"
                                              >
                                                <MapPin size={10} className="text-teal-700" />
                                                {cId}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </div>

                                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => handleInspectOperatorAudit(op.uid)}
                                          className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold inline-flex items-center gap-1"
                                        >
                                          <History size={12} />
                                          <span>Auditar</span>
                                        </button>

                                        {isSuperAdmin && op.role === 'state_admin' && (
                                          <button
                                            type="button"
                                            disabled={togglingModeUid === op.uid}
                                            onClick={() => void handleToggleStateAdminTeamMode(op)}
                                            title={
                                              op.teamManagementMode === 'free'
                                                ? 'Mudar para Sob aprovação'
                                                : 'Liberar Acesso livre'
                                            }
                                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                          >
                                            {togglingModeUid === op.uid ? (
                                              <Loader2 size={12} className="animate-spin" />
                                            ) : op.teamManagementMode === 'free' ? (
                                              <Lock size={12} className="text-amber-700" />
                                            ) : (
                                              <Unlock size={12} className="text-emerald-700" />
                                            )}
                                            <span>
                                              {op.teamManagementMode === 'free'
                                                ? 'Exigir aprovação'
                                                : 'Liberar livre'}
                                            </span>
                                          </button>
                                        )}

                                        {canEditThisOp && (
                                          <button
                                            type="button"
                                            onClick={() => handleOpenEditOperator(op)}
                                            aria-label={`Editar ${op.displayName}`}
                                            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                                          >
                                            <Edit3 size={12} />
                                            <span>Editar</span>
                                          </button>
                                        )}

                                        {canDeleteThisOp &&
                                          (confirmRemoveOperatorUid === op.uid ? (
                                            <div className="flex items-center gap-1">
                                              <button
                                                type="button"
                                                onClick={() => void handleRemoveOperator(op)}
                                                className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                              >
                                                {isStateAdmin &&
                                                adminAccess?.teamManagementMode !== 'free'
                                                  ? 'Solicitar remoção'
                                                  : 'Confirmar'}
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setConfirmRemoveOperatorUid(null)}
                                                className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                              >
                                                Cancelar
                                              </button>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => setConfirmRemoveOperatorUid(op.uid)}
                                              aria-label={`Remover ${op.displayName}`}
                                              className="min-h-[34px] min-w-[34px] rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center"
                                            >
                                              <Trash2 size={14} />
                                            </button>
                                          ))}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Section 2: Separated Audit Logs (By Operator / By State-City / Overview) */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <History size={16} className="text-teal-700" />
                      <span>Auditoria Separada ({filteredAuditLogs.length}{auditHasMore ? '+' : ''})</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      Consulte o histórico individual de cada operador, filtre por Estado/Cidade ou veja a visão geral
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isLoadingAudit}
                    onClick={() => void refreshAuditAndTeam()}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={isLoadingAudit ? 'animate-spin' : ''} />
                    <span>Atualizar</span>
                  </button>
                </div>

                {/* Audit Mode Sub-Tabs */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit">
                  {(
                    [
                      { id: 'by_operator', label: 'Por Operador' },
                      { id: 'by_region', label: 'Por Estado / Cidade' },
                      { id: 'overview', label: 'Visão Geral' },
                    ] as Array<{ id: AuditViewMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setAuditViewMode(m.id)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                        auditViewMode === m.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {/* Audit Filter Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {auditViewMode === 'by_operator' && (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Operador auditado
                      </label>
                      <select
                        value={selectedAuditActorId || currentUser?.uid || ''}
                        onChange={(e) => setSelectedAuditActorId(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                      >
                        {auditOperatorOptions.map((op) => (
                          <option key={op.uid} value={op.uid}>
                            {op.label} (
                            {op.role === 'super_admin'
                              ? 'Super Admin'
                              : op.role === 'state_admin'
                                ? `Estadual ${op.tag || ''}`
                                : `Local ${op.tag || ''}`}
                            )
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {auditViewMode === 'by_region' && (
                    <>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Estado (UF)
                        </label>
                        <select
                          value={auditStateFilter}
                          onChange={(e) => {
                            setAuditStateFilter(e.target.value);
                            setAuditCityFilter('ALL');
                          }}
                          className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                        >
                          {isSuperAdmin && <option value="ALL">Todos os estados</option>}
                          {(isSuperAdmin
                            ? BRAZIL_STATES
                            : BRAZIL_STATES.filter((st) => adminAccess?.stateUFs.includes(st.uf))
                          ).map((st) => (
                            <option key={st.uf} value={st.uf}>
                              {st.uf} — {st.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-600">
                          Município
                        </label>
                        <select
                          value={auditCityFilter}
                          disabled={auditStateFilter === 'ALL' || isLoadingAuditRegionCities}
                          onChange={(e) => setAuditCityFilter(e.target.value)}
                          className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium disabled:opacity-60"
                        >
                          <option value="ALL">
                            {auditStateFilter === 'ALL'
                              ? 'Escolha um estado primeiro'
                              : isLoadingAuditRegionCities
                                ? 'Carregando cidades...'
                                : 'Todas as cidades do estado'}
                          </option>
                          {(isRegionalModerator
                            ? auditRegionCities.filter((c) => adminAccess?.cityIds.includes(c.id))
                            : auditRegionCities
                          ).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  {auditViewMode === 'overview' && (
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Cargo do Operador
                      </label>
                      <select
                        value={auditRoleFilter}
                        onChange={(e) => setAuditRoleFilter(e.target.value as 'ALL' | AdminRole)}
                        className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                      >
                        <option value="ALL">Todos os níveis</option>
                        <option value="super_admin">Super Admin Nacional</option>
                        <option value="state_admin">Admin Estadual</option>
                        <option value="regional_moderator">Admin Local</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Tipo de Ação
                    </label>
                    <select
                      value={auditActionFilter}
                      onChange={(e) =>
                        setAuditActionFilter(e.target.value as 'ALL' | AuditLogAction)
                      }
                      className="w-full h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 font-medium"
                    >
                      <option value="ALL">Todas as ações</option>
                      {(Object.keys(AUDIT_ACTION_META) as AuditLogAction[]).map((actionKey) => (
                        <option key={actionKey} value={actionKey}>
                          {AUDIT_ACTION_META[actionKey].label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Operator Individual Summary Strip */}
                {auditViewMode === 'by_operator' && !isLoadingAudit && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-xl border border-teal-100 bg-teal-50/40 p-3 text-xs">
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">Ações encontradas</p>
                      <p className="text-base font-bold text-slate-900 tabular-nums">
                        {operatorAuditSummary.total}
                        {auditHasMore ? '+' : ''}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">Moderação</p>
                      <p className="text-base font-bold text-sky-800 tabular-nums">
                        {operatorAuditSummary.moderationCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">Anunciantes</p>
                      <p className="text-base font-bold text-emerald-800 tabular-nums">
                        {operatorAuditSummary.sponsorCount}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">Equipe / Pedidos</p>
                      <p className="text-base font-bold text-amber-800 tabular-nums">
                        {operatorAuditSummary.teamCount}
                      </p>
                    </div>
                  </div>
                )}

                {auditError && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {auditError}
                  </p>
                )}

                {auditUsedFallback && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    Modo compatibilidade ativo (sem índice composto para esta consulta): exibindo os registros mais recentes disponíveis.
                  </p>
                )}

                {isLoadingAudit ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                    <Loader2 size={15} className="animate-spin text-teal-700" />
                    <span>Consultando trilha de auditoria...</span>
                  </div>
                ) : filteredAuditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    Nenhuma ação encontrada neste recorte de auditoria.
                  </p>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-96 overflow-y-auto">
                      {filteredAuditLogs.map((log) => {
                        const actionMeta = AUDIT_ACTION_META[log.action] ?? {
                          label: log.action,
                          badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
                        };
                        const roleLabel =
                          log.actorRole === 'super_admin'
                            ? 'Super Admin'
                            : log.actorRole === 'state_admin'
                              ? 'Admin Estadual'
                              : 'Admin Local';
                        return (
                          <div key={log.id} className="p-3.5 space-y-1 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${actionMeta.badgeClass}`}
                                >
                                  {actionMeta.label}
                                </span>
                                {log.stateUF && log.stateUF !== 'GLOBAL' && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200 font-bold text-[10px]">
                                    {log.stateUF}
                                  </span>
                                )}
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px]">
                                  {log.cityId}
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {new Date(log.createdAt).toLocaleString('pt-BR', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </span>
                            </div>
                            <p className="font-medium text-slate-800">{log.summary}</p>
                            <p className="text-[11px] text-slate-500">
                              Por{' '}
                              <button
                                type="button"
                                onClick={() => handleInspectOperatorAudit(log.actorId)}
                                className="font-bold text-slate-700 hover:text-teal-700 hover:underline"
                              >
                                {log.actorName}
                              </button>{' '}
                              ({roleLabel})
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    {auditHasMore && (
                      <div className="flex justify-center pt-1">
                        <button
                          type="button"
                          disabled={isLoadingMoreAudit}
                          onClick={() => void handleLoadMoreAuditLogs()}
                          className="min-h-[36px] px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {isLoadingMoreAudit && <Loader2 size={13} className="animate-spin" />}
                          <span>Carregar ações mais antigas</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'verified' && isSuperAdmin && (
            <div className="space-y-5">
              {/* Top Summary + Actions */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ShieldCheck size={17} className="text-blue-700" />
                    <span>Selos Oficiais, ONGs e Especialistas</span>
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Aprove solicitações institucionais ou adicione selos diretamente pelo UID do usuário. Selos municipais aplicam-se automaticamente na cidade vinculada.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isLoadingVerified}
                    onClick={() => void refreshVerifiedSection()}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={isLoadingVerified ? 'animate-spin' : ''} />
                    <span>Atualizar</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenAddVerified}
                    className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus size={14} />
                    <span>Conceder selo</span>
                  </button>
                </div>
              </div>

              {verifiedFeedback && (
                <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5">
                  {verifiedFeedback}
                </p>
              )}

              {verifiedError && (
                <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
                  {verifiedError}
                </p>
              )}

              {/* Manual Grant / Edit Form */}
              {isEditingVerified && (
                <form
                  onSubmit={handleSaveVerifiedAccount}
                  className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900">
                      {isUpdatingExistingVerified
                        ? 'Editar selo verificado'
                        : 'Conceder selo verificado manualmente'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsEditingVerified(false)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Cancelar
                    </button>
                  </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2" role="group" aria-label="Categoria do selo">
                      {(
                        [
                          { id: 'municipal', label: 'Prefeitura / Órgão Municipal', Icon: Building2 },
                          { id: 'mandate', label: 'Mandato / Parlamentar', Icon: Landmark },
                          { id: 'ngo', label: 'ONG / Protetora Animal', Icon: HeartHandshake },
                          { id: 'expert', label: 'Especialista / Liderança', Icon: Award },
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectVerifiedFormType(id)}
                          className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                            verifType === id
                              ? id === 'mandate'
                                ? 'bg-violet-700 border-violet-700 text-white'
                                : 'bg-teal-700 border-teal-700 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon size={14} />
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label htmlFor="admin-verif-uid" className="block text-[11px] font-semibold text-slate-700">
                          UID da Conta Google no App
                        </label>
                        <input
                          id="admin-verif-uid"
                          type="text"
                          required
                          disabled={isUpdatingExistingVerified}
                          value={verifUid}
                          onChange={(e) => setVerifUid(e.target.value)}
                          placeholder="Cole o UID (Meu Perfil → UID)"
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white disabled:bg-slate-100 text-xs font-mono text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="admin-verif-entity" className="block text-[11px] font-semibold text-slate-700">
                          Nome da Instituição / Parlamentar / Especialista
                        </label>
                        <input
                          id="admin-verif-entity"
                          type="text"
                          required
                          minLength={2}
                          maxLength={100}
                          value={verifEntityName}
                          onChange={(e) => setVerifEntityName(e.target.value)}
                          placeholder={
                            verifType === 'mandate'
                              ? 'Ex: Vereador(a) Carlos Silva · Câmara Municipal'
                              : 'Ex: Prefeitura de Campinas'
                          }
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label htmlFor="admin-verif-label" className="block text-[11px] font-semibold text-slate-700">
                          Texto exibido no selo
                        </label>
                        <input
                          id="admin-verif-label"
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

                      <div className="space-y-1">
                        <label htmlFor="admin-verif-uf" className="block text-[11px] font-semibold text-slate-700">
                          Estado (UF)
                        </label>
                        <select
                          id="admin-verif-uf"
                          value={verifStateUf}
                          onChange={(e) => setVerifStateUf(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        >
                          {BRAZIL_STATES.map((st) => (
                            <option key={st.uf} value={st.uf}>
                              {st.uf} - {st.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="admin-verif-city" className="block text-[11px] font-semibold text-slate-700">
                          Município {verifType === 'municipal' ? '(jurisdição obrigatória)' : '(referência)'}
                        </label>
                        <select
                          id="admin-verif-city"
                          value={verifCityId}
                          disabled={isLoadingVerifCities}
                          onChange={(e) => setVerifCityId(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        >
                          {verifCitiesList.length === 0 ? (
                            <option value={verifCityId}>{verifCityId}</option>
                          ) : (
                            verifCitiesList.map((city) => (
                              <option key={city.id} value={city.id}>
                                {city.name} ({city.state})
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                    </div>

                    {/* Preview pill */}
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <span>Prévia no feed e comentários:</span>
                      <VerifiedBadgePill badgeType={verifType} label={verifBadgeLabel} size="sm" />
                    </div>

                    {/* Mandatory term expiration for Mandate accounts */}
                    {verifType === 'mandate' && (
                      <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="admin-verif-valid-until"
                            className="text-xs font-bold text-violet-950 flex items-center gap-1.5"
                          >
                            <Calendar size={13} className="text-violet-700" />
                            <span>Validade do mandato (expiração automática)</span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setVerifValidUntil('2028-12-31')}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                verifValidUntil === '2028-12-31'
                                  ? 'bg-violet-700 border-violet-700 text-white'
                                  : 'bg-white border-violet-200 text-violet-900 hover:bg-violet-100'
                              }`}
                            >
                              31/12/2028 (Vereador)
                            </button>
                            <button
                              type="button"
                              onClick={() => setVerifValidUntil('2027-01-31')}
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                verifValidUntil === '2027-01-31'
                                  ? 'bg-violet-700 border-violet-700 text-white'
                                  : 'bg-white border-violet-200 text-violet-900 hover:bg-violet-100'
                              }`}
                            >
                              31/01/2027 (Deputado)
                            </button>
                          </div>
                        </div>
                        <input
                          id="admin-verif-valid-until"
                          type="date"
                          required
                          value={verifValidUntil}
                          onChange={(e) => setVerifValidUntil(e.target.value)}
                          className="w-full sm:w-56 h-9 px-3 rounded-xl border border-violet-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-violet-600"
                        />
                        <p className="text-[11px] text-violet-900 leading-relaxed">
                          Ao atingir esta data, o selo deixa de ser exibido automaticamente. Contas parlamentares nunca recebem privilégios de Admin Local.
                        </p>
                      </div>
                    )}

                    {/* Optional Admin Local linking for municipal accounts */}
                    {verifType === 'municipal' && (
                      <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-2.5">
                        <label className="flex items-start gap-2.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={verifGrantRegionalAdmin}
                            onChange={(e) => setVerifGrantRegionalAdmin(e.target.checked)}
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                          />
                          <span className="text-xs text-slate-800 leading-relaxed">
                            <strong>Também conceder acesso de Admin Local</strong> neste município (permite alterar status/urgência das ocorrências da cidade além do selo).
                          </span>
                        </label>

                        {verifGrantRegionalAdmin && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-6">
                            <div className="space-y-1">
                              <label htmlFor="admin-verif-email" className="block text-[11px] font-medium text-slate-700">
                                E-mail da conta Google (obrigatório para Admin)
                              </label>
                              <input
                                id="admin-verif-email"
                                type="email"
                                required={verifGrantRegionalAdmin}
                                value={verifAdminEmail}
                                onChange={(e) => setVerifAdminEmail(e.target.value)}
                                placeholder="ouvidoria@prefeitura.gov.br"
                                className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor="admin-verif-admin-name" className="block text-[11px] font-medium text-slate-700">
                                Nome no Painel de Equipe
                              </label>
                              <input
                                id="admin-verif-admin-name"
                                type="text"
                                value={verifAdminDisplayName}
                                onChange={(e) => setVerifAdminDisplayName(e.target.value)}
                                placeholder={verifEntityName || 'Ex: Ouvidoria Municipal'}
                                className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {verifFormError && (
                      <p role="alert" className="text-xs font-medium text-red-700">
                        {verifFormError}
                      </p>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isSavingVerified}
                        className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        {isSavingVerified ? (
                          <>
                            <Loader2 size={14} className="animate-spin" />
                            <span>Salvando...</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck size={14} />
                            <span>{isUpdatingExistingVerified ? 'Salvar alterações' : 'Conceder selo'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* Pending Verification Requests Queue */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Clock size={14} className="text-blue-700" />
                      <span>Solicitações de Verificação Pendentes ({pendingVerificationRequests.length})</span>
                    </h4>
                  </div>

                  {isLoadingVerified ? (
                    <div className="flex items-center gap-2 text-xs text-slate-500 py-4 justify-center">
                      <Loader2 size={15} className="animate-spin text-teal-700" />
                      <span>Carregando solicitações...</span>
                    </div>
                  ) : pendingVerificationRequests.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      Nenhuma solicitação pendente de análise no momento.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {pendingVerificationRequests.map((req) => {
                        const isBusy = processingVerifReqUid === req.uid;
                        const badgeDraft = requestBadgeOverrides[req.uid] ?? req.badgeLabel;
                        const validUntilDraft =
                          requestValidUntilByUid[req.uid] ?? req.requestedValidUntil ?? '2028-12-31';
                        const grantAdminChecked = Boolean(requestGrantAdminByUid[req.uid]);
                        const hasSafeLink = isSafeExternalLink(req.evidenceLink);
                        const normalizedReqEmail = req.requesterEmail.trim().toLowerCase();
                        const isGovEmail = normalizedReqEmail.endsWith('.gov.br');
                        const isLegEmail = normalizedReqEmail.endsWith('.leg.br');
                        const safeDocPhotos = (req.documentPhotos || []).filter((url) =>
                          isSafeVerificationImageUrl(url)
                        );

                        return (
                          <div
                            key={req.uid}
                            className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <VerifiedBadgePill badgeType={req.type} label={badgeDraft} size="sm" />
                                  <span className="text-xs font-bold text-slate-900">
                                    {req.entityName}
                                  </span>
                                  {isGovEmail || isLegEmail ? (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold inline-flex items-center gap-1">
                                      <ShieldCheck size={11} />
                                      <span>
                                        {isLegEmail
                                          ? 'E-mail .leg.br autenticado'
                                          : 'E-mail .gov.br autenticado'}
                                      </span>
                                    </span>
                                  ) : req.type === 'municipal' || req.type === 'mandate' ? (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-bold inline-flex items-center gap-1">
                                      <AlertTriangle size={11} />
                                      <span>E-mail comum — confira os documentos</span>
                                    </span>
                                  ) : null}
                                  {req.verificationCode && (
                                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-900 font-mono text-[10px] font-bold">
                                      Código: {req.verificationCode}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-600">
                                  Solicitante: <strong>{req.requesterName}</strong> ({req.requesterEmail}) ·{' '}
                                  {req.cityName} - {req.cityState}
                                </p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  UID: {req.uid} · Doc: {req.documentInfo}
                                  {req.requestedValidUntil
                                    ? ` · Fim do mandato: ${req.requestedValidUntil.split('-').reverse().join('/')}`
                                    : ''}
                                </p>
                              </div>

                              {hasSafeLink && req.evidenceLink && (
                                <a
                                  href={req.evidenceLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-teal-700 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                                >
                                  <ExternalLink size={12} />
                                  <span>Abrir link</span>
                                </a>
                              )}
                            </div>

                            <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded-xl p-2.5 leading-relaxed">
                              {req.justification}
                            </p>

                            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1.5">
                                  <Camera size={13} className="text-indigo-700" />
                                  <span>Documentos anexados ({safeDocPhotos.length})</span>
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  Removidos automaticamente após aprovação ou recusa
                                </span>
                              </div>

                              {safeDocPhotos.length > 0 ? (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                  {safeDocPhotos.map((photoUrl, idx) => (
                                    <button
                                      key={`${req.uid}-doc-${idx}`}
                                      type="button"
                                      onClick={() => setInspectedVerifPhotoUrl(photoUrl)}
                                      className="group relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-[4/3] focus:outline-none focus:ring-2 focus:ring-teal-600"
                                      title="Toque para ampliar documento"
                                    >
                                      <img
                                        src={photoUrl}
                                        alt={`Comprovante ${idx + 1} de ${req.entityName}`}
                                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                      />
                                      <span className="absolute inset-x-0 bottom-0 bg-slate-950/65 text-white text-[10px] font-semibold py-0.5 px-1.5 flex items-center justify-center gap-1">
                                        <Eye size={10} />
                                        <span>Ampliar</span>
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500 italic">
                                  Nenhuma foto anexada nesta solicitação.
                                </p>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Rótulo do selo ao aprovar
                                </label>
                                <input
                                  type="text"
                                  maxLength={60}
                                  value={badgeDraft}
                                  onChange={(e) =>
                                    setRequestBadgeOverrides((prev) => ({
                                      ...prev,
                                      [req.uid]: e.target.value,
                                    }))
                                  }
                                  className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                                />
                              </div>

                              {req.type === 'municipal' && (
                                <label className="flex items-center gap-2 min-h-[36px] px-3 rounded-xl border border-blue-200 bg-blue-50/70 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={grantAdminChecked}
                                    onChange={(e) =>
                                      setRequestGrantAdminByUid((prev) => ({
                                        ...prev,
                                        [req.uid]: e.target.checked,
                                      }))
                                    }
                                    className="w-4 h-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                                  />
                                  <span className="text-[11px] font-semibold text-blue-950">
                                    Vincular também como Admin Local ({req.cityName})
                                  </span>
                                </label>
                              )}

                              {req.type === 'mandate' && (
                                <div className="space-y-1">
                                  <label className="block text-[11px] font-medium text-violet-900">
                                    Fim do mandato (expiração automática)
                                  </label>
                                  <input
                                    type="date"
                                    required
                                    value={validUntilDraft}
                                    onChange={(e) =>
                                      setRequestValidUntilByUid((prev) => ({
                                        ...prev,
                                        [req.uid]: e.target.value,
                                      }))
                                    }
                                    className="w-full h-9 px-3 rounded-xl border border-violet-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-violet-600"
                                  />
                                </div>
                              )}
                            </div>

                            {req.type === 'mandate' && (
                              <p className="text-[11px] text-violet-900 bg-violet-50 border border-violet-200 rounded-xl px-3 py-2 leading-relaxed">
                                Mandato eletivo: expira automaticamente na data definida e não concede acesso administrativo nem de moderação. Confira se o rótulo não contém partido, número ou slogan eleitoral.
                              </p>
                            )}

                            {rejectingVerifReqUid === req.uid ? (
                              <div className="space-y-2 border-t border-slate-200 pt-2.5">
                                <input
                                  type="text"
                                  maxLength={240}
                                  value={rejectVerifNote}
                                  onChange={(e) => setRejectVerifNote(e.target.value)}
                                  placeholder="Motivo da recusa (ex: documento inválido ou município incorreto)..."
                                  className="w-full h-9 px-3 rounded-xl border border-rose-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-rose-500"
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleRejectVerificationRequest(req)}
                                    className="min-h-[36px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold"
                                  >
                                    Confirmar recusa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRejectingVerifReqUid(null);
                                      setRejectVerifNote('');
                                    }}
                                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveVerificationRequest(req)}
                                  className="min-h-[38px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                                >
                                  {isBusy ? (
                                    <Loader2 size={13} className="animate-spin" />
                                  ) : (
                                    <CheckCircle2 size={14} />
                                  )}
                                  <span>Aprovar e conceder selo</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectingVerifReqUid(req.uid);
                                    setRejectVerifNote('');
                                  }}
                                  className="min-h-[38px] px-3.5 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold"
                                >
                                  Recusar
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Active Verified Accounts List */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <h4 className="text-xs font-bold text-slate-900">
                      Contas Verificadas Ativas ({filteredVerifiedAccounts.length})
                    </h4>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search
                          size={13}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                          type="search"
                          value={verifiedSearch}
                          onChange={(e) => setVerifiedSearch(e.target.value)}
                          placeholder="Buscar entidade, cidade ou UID..."
                          className="h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                        />
                      </div>

                      <select
                        aria-label="Filtrar por tipo de selo"
                        value={verifiedTypeFilter}
                        onChange={(e) =>
                          setVerifiedTypeFilter(e.target.value as 'all' | VerifiedAccountType)
                        }
                        className="h-9 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700"
                      >
                        <option value="all">Todos os tipos</option>
                        <option value="municipal">Prefeituras / Órgãos</option>
                        <option value="mandate">Mandatos / Parlamentares</option>
                        <option value="ngo">ONGs</option>
                        <option value="expert">Especialistas</option>
                      </select>
                    </div>
                  </div>

                  {isLoadingVerified ? (
                    <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
                      <Loader2 size={15} className="animate-spin text-teal-700" />
                      <span>Carregando contas verificadas...</span>
                    </div>
                  ) : filteredVerifiedAccounts.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">
                      Nenhuma conta verificada encontrada.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                      {filteredVerifiedAccounts.map((acc) => {
                        const isRevoking = revokingVerifiedUid === acc.uid;
                        const isAccExpired = isVerifiedAccountExpired(acc);
                        return (
                          <div
                            key={acc.uid}
                            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900">
                                  {acc.entityName}
                                </span>
                                <VerifiedBadgePill
                                  badgeType={acc.type}
                                  label={acc.badgeLabel}
                                  size="xs"
                                />
                                {acc.validUntil && (
                                  <span
                                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                      isAccExpired
                                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                                        : 'bg-violet-50 border-violet-200 text-violet-800'
                                    }`}
                                  >
                                    {isAccExpired
                                      ? `Expirado em ${formatDateBR(acc.validUntil)}`
                                      : `Válido até ${formatDateBR(acc.validUntil)}`}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                Cidade: <span className="font-mono text-slate-700">{acc.cityId}</span> ·
                                UID: <span className="font-mono">{acc.uid}</span>
                              </p>
                            </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenEditVerified(acc)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                            >
                              <Edit3 size={12} />
                              <span>Editar</span>
                            </button>

                            {confirmRevokeVerifiedUid === acc.uid ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isRevoking}
                                  onClick={() => void handleRevokeVerifiedAccount(acc)}
                                  className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                >
                                  {isRevoking ? 'Revogando...' : 'Confirmar revogação'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRevokeVerifiedUid(null)}
                                  className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeVerifiedUid(acc.uid)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <Trash2 size={12} />
                                <span>Revogar</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'affiliates' && isSuperAdmin && (
            <div className="space-y-5">
              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Filiados Cadastrados</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {affiliateSummary.totalCodes}
                  </p>
                  <p className="text-[11px] text-teal-700 font-medium tabular-nums">
                    {affiliateSummary.activeCodes} ativo(s)
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Cadastros por Código</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {affiliateSummary.totalReferrals}
                  </p>
                  <p className="text-[11px] text-slate-500">Total de contas vinculadas</p>
                </div>

                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-1">
                  <p className="text-xs text-emerald-800 font-medium">Cadastros Qualificados</p>
                  <p className="text-2xl font-bold text-emerald-700 tabular-nums">
                    {affiliateSummary.totalQualified}
                  </p>
                  <p className="text-[11px] text-emerald-700">
                    Fizeram 1ª ação real no app
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Taxa de Qualificação</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {affiliateSummary.totalReferrals > 0
                      ? Math.round(
                          (affiliateSummary.totalQualified / affiliateSummary.totalReferrals) * 100
                        )
                      : 0}
                    %
                  </p>
                  <p className="text-[11px] text-slate-500">Filtro contra contas vazias</p>
                </div>
              </div>

              {/* How it works & Action Bar */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Gift size={16} className="text-teal-700" />
                      <span>Programa Manual de Filiados (Lançamento)</span>
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Cadastre manualmente apenas as contas escolhidas. Quem entrar pelo link{' '}
                      <span className="font-mono text-slate-800">?ref=CODIGO</span> já vê o código
                      preenchido após o cadastro; quem não tiver link pode digitar manualmente.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isLoadingAffiliates}
                      onClick={() => void handleRefreshAffiliates()}
                      className="min-h-[38px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw
                        size={13}
                        className={isLoadingAffiliates ? 'animate-spin' : ''}
                      />
                      <span>Atualizar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAffiliateFormError(null);
                        setIsCreatingAffiliate((prev) => !prev);
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Plus size={14} />
                      <span>{isCreatingAffiliate ? 'Fechar formulário' : 'Adicionar filiado'}</span>
                    </button>
                  </div>
                </div>

                {affiliatesFeedback && (
                  <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5">
                    {affiliatesFeedback}
                  </p>
                )}

                {affiliatesError && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
                    {affiliatesError}
                  </p>
                )}

                {isCreatingAffiliate && (
                  <form
                    onSubmit={handleCreateAffiliate}
                    className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold text-slate-900">
                        Cadastrar novo filiado manualmente
                      </h4>
                      <span className="text-[11px] text-slate-500">
                        1 código exclusivo por conta
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="admin-affiliate-name"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Nome do filiado
                        </label>
                        <input
                          id="admin-affiliate-name"
                          type="text"
                          required
                          maxLength={80}
                          value={affiliateNameInput}
                          onChange={(e) => setAffiliateNameInput(e.target.value)}
                          placeholder="Ex: Maria Oliveira"
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="admin-affiliate-uid"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          UID da conta (Firebase Auth)
                        </label>
                        <input
                          id="admin-affiliate-uid"
                          type="text"
                          required
                          maxLength={128}
                          value={affiliateUidInput}
                          onChange={(e) => setAffiliateUidInput(e.target.value)}
                          placeholder="Cole o UID do perfil do filiado"
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono text-xs text-slate-900"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="admin-affiliate-code"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Código do filiado
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="admin-affiliate-code"
                            type="text"
                            maxLength={24}
                            value={affiliateCodeInput}
                            onChange={(e) =>
                              setAffiliateCodeInput(normalizeAffiliateCode(e.target.value))
                            }
                            placeholder="Ex: MARIA-4K9P"
                            className="flex-1 h-10 px-3 rounded-xl border border-slate-200 bg-white font-mono text-xs font-bold uppercase text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setAffiliateCodeInput(generateAffiliateCode(affiliateNameInput))
                            }
                            className="h-10 px-3 rounded-xl border border-teal-200 bg-white hover:bg-teal-50 text-teal-800 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                          >
                            <Sparkles size={13} />
                            <span>Gerar</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="admin-affiliate-note"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Observação interna (opcional)
                        </label>
                        <input
                          id="admin-affiliate-note"
                          type="text"
                          maxLength={120}
                          value={affiliateNoteInput}
                          onChange={(e) => setAffiliateNoteInput(e.target.value)}
                          placeholder="Ex: Bonificação manual por meta de ativos"
                          className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900"
                        />
                      </div>
                    </div>

                    {affiliateFormError && (
                      <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                        {affiliateFormError}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsCreatingAffiliate(false)}
                        className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={isSavingAffiliate}
                        className="min-h-[38px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        {isSavingAffiliate ? (
                          <>
                            <Loader2 size={13} className="animate-spin" />
                            <span>Salvando...</span>
                          </>
                        ) : (
                          <span>Cadastrar filiado</span>
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {isLoadingAffiliates ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
                    <Loader2 size={16} className="animate-spin text-teal-700" />
                    <span>Carregando filiados...</span>
                  </div>
                ) : affiliatesList.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
                    Nenhum filiado cadastrado ainda. Toque em &quot;Adicionar filiado&quot; para gerar o primeiro código.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {affiliatesList.map((acc) => {
                      const shareUrl = buildAffiliateShareUrl(acc.code);
                      const isExpanded = expandedAffiliateCode === acc.code;
                      const referrals = affiliateReferralsByCode[acc.code] ?? [];
                      const isLoadingRefs = loadingReferralsCode === acc.code;
                      const isToggling = togglingAffiliateCode === acc.code;
                      const isDeleting = deletingAffiliateCode === acc.code;
                      const pendingCount = Math.max(0, acc.referralsCount - acc.qualifiedCount);

                      return (
                        <div
                          key={acc.code}
                          className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
                        >
                          <div className="p-4 flex flex-col gap-3">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-mono text-xs font-bold tracking-wider">
                                    {acc.code}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                      acc.status === 'active'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                  >
                                    {acc.status === 'active' ? 'Ativo' : 'Pausado'}
                                  </span>
                                  <span className="text-xs sm:text-sm font-bold text-slate-900">
                                    {acc.affiliateName}
                                  </span>
                                </div>

                                <p className="text-[11px] text-slate-500 break-all">
                                  UID: <span className="font-mono text-slate-700">{acc.affiliateUid}</span>
                                  {acc.note ? (
                                    <>
                                      {' '}
                                      · <span className="text-slate-700">{acc.note}</span>
                                    </>
                                  ) : null}
                                </p>
                              </div>

                              {/* Dual Metric Counters */}
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-center">
                                  <p className="text-sm font-bold text-slate-900 tabular-nums leading-tight">
                                    {acc.referralsCount}
                                  </p>
                                  <p className="text-[10px] text-slate-500">Cadastros</p>
                                </div>
                                <div className="px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-center">
                                  <p className="text-sm font-bold text-emerald-700 tabular-nums leading-tight">
                                    {acc.qualifiedCount}
                                  </p>
                                  <p className="text-[10px] text-emerald-800 font-medium">
                                    Qualificados
                                  </p>
                                </div>
                                {pendingCount > 0 && (
                                  <div className="px-2.5 py-1.5 rounded-xl border border-amber-200 bg-amber-50 text-center">
                                    <p className="text-sm font-bold text-amber-700 tabular-nums leading-tight">
                                      {pendingCount}
                                    </p>
                                    <p className="text-[10px] text-amber-800">Pendentes</p>
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Actions Row */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyAffiliateText(`link:${acc.code}`, shareUrl)
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-teal-200 bg-teal-50/70 hover:bg-teal-100 text-teal-800 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  {copiedAffiliateKey === `link:${acc.code}` ? (
                                    <>
                                      <Check size={12} />
                                      <span>Link copiado!</span>
                                    </>
                                  ) : (
                                    <>
                                      <Link2 size={12} />
                                      <span>Copiar link de convite</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyAffiliateText(`code:${acc.code}`, acc.code)
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  {copiedAffiliateKey === `code:${acc.code}` ? (
                                    <>
                                      <Check size={12} />
                                      <span>Código copiado!</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy size={12} />
                                      <span>Copiar código</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => void handleToggleExpandAffiliate(acc.code)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                                >
                                  {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                  <span>
                                    {isExpanded ? 'Ocultar indicados' : 'Ver indicados'}
                                  </span>
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isToggling}
                                  onClick={() => void handleToggleAffiliateStatus(acc)}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  {acc.status === 'active' ? (
                                    <>
                                      <Pause size={12} />
                                      <span>Pausar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play size={12} />
                                      <span>Reativar</span>
                                    </>
                                  )}
                                </button>

                                {confirmDeleteAffiliateCode === acc.code ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => void handleDeleteAffiliate(acc.code)}
                                      className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                    >
                                      {isDeleting ? 'Removendo...' : 'Confirmar'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAffiliateCode(null)}
                                      className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAffiliateCode(acc.code)}
                                    aria-label={`Remover código ${acc.code}`}
                                    className="min-h-[34px] min-w-[34px] rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 flex items-center justify-center"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Expandable Referrals Detail */}
                          {isExpanded && (
                            <div className="bg-slate-50 border-t border-slate-200 px-4 py-3 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[11px] font-bold text-slate-700">
                                  Contas vinculadas ao código {acc.code}
                                </p>
                                <span className="text-[10px] text-slate-500">
                                  Qualifica na 1ª publicação, confirmação, comentário ou apoio pet
                                </span>
                              </div>

                              {isLoadingRefs ? (
                                <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
                                  <Loader2 size={14} className="animate-spin text-teal-700" />
                                  <span>Carregando indicados...</span>
                                </div>
                              ) : referrals.length === 0 ? (
                                <p className="text-xs text-slate-500 py-2">
                                  Nenhum usuário se cadastrou com este código ainda.
                                </p>
                              ) : (
                                <div className="divide-y divide-slate-200/80 border border-slate-200 rounded-xl bg-white overflow-hidden">
                                  {referrals.map((refItem) => (
                                    <div
                                      key={refItem.uid}
                                      className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                    >
                                      <div className="min-w-0">
                                        <p className="font-semibold text-slate-900 truncate">
                                          {refItem.userDisplayName}
                                        </p>
                                        <p className="text-[10px] text-slate-500">
                                          Origem:{' '}
                                          <strong>
                                            {refItem.source === 'link'
                                              ? 'Link de convite'
                                              : 'Código digitado'}
                                          </strong>
                                          {refItem.cityId ? ` · Cidade: ${refItem.cityId}` : ''} ·{' '}
                                          {new Date(refItem.createdAt).toLocaleDateString('pt-BR')}
                                        </p>
                                      </div>

                                      <span
                                        className={`self-start sm:self-center px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                                          refItem.isQualified
                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                            : 'bg-amber-50 text-amber-800 border-amber-200'
                                        }`}
                                      >
                                        {refItem.isQualified
                                          ? `Qualificado · ${formatAffiliateActionLabel(
                                              refItem.qualifiedAction
                                            )}`
                                          : 'Aguardando 1ª ação no app'}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'feedback' && isSuperAdmin && (
            <div className="space-y-5">
              {/* Launch Test Banner Visibility Control */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        Aviso inicial de testes na tela
                      </h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          isLaunchBannerEnabled
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {isLaunchBannerEnabled
                          ? 'Ativo na tela inicial'
                          : 'Desligado (pós-lançamento)'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {isLaunchBannerEnabled
                        ? 'Exibe o aviso "Versão inicial em testes" no topo do feed. Quando quiser encerrar a fase de testes, desligue aqui: o botão lateral de Feedback e a opção no Perfil continuam no mesmo lugar.'
                        : 'O aviso inicial não aparece mais no topo da tela. O botão lateral de Feedback e a opção no Perfil continuam ativos no mesmo lugar para receber sugestões e relatos.'}
                    </p>
                    {launchConfig?.updatedByName && launchConfig?.updatedAt && (
                      <p className="text-[11px] text-slate-400">
                        Última alteração por {launchConfig.updatedByName} em{' '}
                        {formatDateBR(launchConfig.updatedAt)}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isLaunchBannerEnabled}
                    disabled={isUpdatingLaunchBanner}
                    onClick={() => void handleToggleLaunchTestBanner()}
                    className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2.5 shrink-0 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                      isLaunchBannerEnabled
                        ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950'
                        : 'border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900'
                    }`}
                  >
                    {isUpdatingLaunchBanner ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className={`w-8 h-4.5 rounded-full p-0.5 flex items-center transition-colors ${
                          isLaunchBannerEnabled ? 'bg-amber-600 justify-end' : 'bg-slate-300 justify-start'
                        }`}
                      >
                        <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                      </span>
                    )}
                    <span>
                      {isLaunchBannerEnabled
                        ? 'Desligar aviso inicial'
                        : 'Reativar aviso inicial'}
                    </span>
                  </button>
                </div>

                {launchBannerControlError && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {launchBannerControlError}
                  </p>
                )}
              </div>

              {/* KPI Summary Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Total Recebido</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {feedbackSummary.total}
                  </p>
                  <p className="text-[11px] text-amber-700 font-medium tabular-nums">
                    {feedbackSummary.newCount} novo(s) sem revisão
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Nota Média</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums inline-flex items-center gap-1.5">
                    <span>{feedbackSummary.avgRating}</span>
                    <Star size={18} className="text-amber-500" fill="currentColor" />
                  </p>
                  <p className="text-[11px] text-slate-500">Escala de 1 a 5 estrelas</p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Recomendação</p>
                  <p className="text-2xl font-bold text-emerald-700 tabular-nums">
                    {feedbackSummary.recommendRate}%
                  </p>
                  <p className="text-[11px] text-slate-500">Responderam &quot;Sim&quot;</p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1">
                  <p className="text-xs text-slate-500">Erros vs Sugestões</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums">
                    {feedbackSummary.bugsCount} / {feedbackSummary.suggestionsCount}
                  </p>
                  <p className="text-[11px] text-slate-500">Bugs · Melhorias</p>
                </div>
              </div>

              {/* Filter Bar + Refresh */}
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
                    {(
                      [
                        { id: 'all', label: `Todos (${feedbackSummary.total})` },
                        { id: 'new', label: `Novos (${feedbackSummary.newCount})` },
                        { id: 'bug', label: `Erros (${feedbackSummary.bugsCount})` },
                        { id: 'suggestion', label: `Sugestões (${feedbackSummary.suggestionsCount})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFeedbackFilter(opt.id)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                          feedbackFilter === opt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    disabled={isLoadingFeedback}
                    onClick={() => void handleRefreshFeedback()}
                    className="min-h-[36px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw size={13} className={isLoadingFeedback ? 'animate-spin' : ''} />
                    <span>Atualizar</span>
                  </button>
                </div>

                {feedbackError && (
                  <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {feedbackError}
                  </p>
                )}

                {isLoadingFeedback ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
                    <Loader2 size={16} className="animate-spin text-teal-700" />
                    <span>Carregando relatos de lançamento...</span>
                  </div>
                ) : filteredFeedbackItems.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
                    Nenhum feedback encontrado neste filtro ainda.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
                    {filteredFeedbackItems.map((item) => {
                      const isBusy = updatingFeedbackId === item.id;
                      const typeLabel =
                        item.type === 'bug'
                          ? 'Erro / Problema'
                          : item.type === 'suggestion'
                            ? 'Sugestão'
                            : 'Elogio';
                      const recommendLabel =
                        item.wouldRecommend === 'yes'
                          ? 'Recomenda: Sim'
                          : item.wouldRecommend === 'maybe'
                            ? 'Recomenda: Talvez'
                            : 'Recomenda: Não';
                      const statusLabel =
                        item.status === 'resolved'
                          ? 'Resolvido'
                          : item.status === 'reviewed'
                            ? 'Lido'
                            : 'Novo';

                      return (
                        <div key={item.id} className="p-4 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-slate-700 font-semibold">
                              {item.type === 'bug' ? (
                                <Bug size={14} className="text-amber-700 shrink-0" />
                              ) : item.type === 'suggestion' ? (
                                <Lightbulb size={14} className="text-teal-700 shrink-0" />
                              ) : (
                                <Heart size={14} className="text-emerald-700 shrink-0" />
                              )}
                              <span>{typeLabel}</span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-amber-700 tabular-nums">
                                <Star size={12} fill="currentColor" />
                                {item.rating}/5
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span
                                className={
                                  item.wouldRecommend === 'yes'
                                    ? 'text-emerald-700'
                                    : item.wouldRecommend === 'no'
                                      ? 'text-rose-700'
                                      : 'text-amber-700'
                                }
                              >
                                {recommendLabel}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span
                                className={
                                  item.status === 'resolved'
                                    ? 'text-emerald-700'
                                    : item.status === 'reviewed'
                                      ? 'text-sky-700'
                                      : 'text-amber-700'
                                }
                              >
                                {statusLabel}
                              </span>
                            </div>

                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {new Date(item.createdAt).toLocaleString('pt-BR', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </span>
                          </div>

                          <p className="text-slate-800 leading-relaxed whitespace-pre-wrap">
                            {item.message}
                          </p>

                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                            <p className="text-[11px] text-slate-500">
                              Por <strong className="text-slate-700">{item.authorName}</strong> ·{' '}
                              {item.cityName} · Aba {item.activeTab} ·{' '}
                              {item.deviceType === 'mobile' ? 'Celular' : 'Computador'}
                            </p>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {item.status === 'new' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleUpdateFeedbackStatus(item.id, 'reviewed')
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold disabled:opacity-50"
                                >
                                  Marcar como lido
                                </button>
                              )}

                              {item.status !== 'resolved' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleUpdateFeedbackStatus(item.id, 'resolved')
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-800 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                                >
                                  <CheckCircle2 size={12} />
                                  <span>Resolvido</span>
                                </button>
                              )}

                              {confirmDeleteFeedbackId === item.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleDeleteFeedback(item.id)}
                                    className="min-h-[34px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                                  >
                                    Confirmar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteFeedbackId(null)}
                                    className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteFeedbackId(item.id)}
                                  aria-label="Excluir feedback"
                                  className="min-h-[34px] min-w-[34px] rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center disabled:opacity-50"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {inspectedVerifPhotoUrl && isSafeVerificationImageUrl(inspectedVerifPhotoUrl) && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Visualização ampliada do documento comprobatório"
          onClick={() => setInspectedVerifPhotoUrl(null)}
        >
          <div
            className="relative max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Lock size={14} className="text-indigo-700" />
                <span>Documento Comprobatório Confidencial (LGPD)</span>
              </div>
              <button
                type="button"
                onClick={() => setInspectedVerifPhotoUrl(null)}
                aria-label="Fechar ampliação"
                className="min-h-[36px] min-w-[36px] rounded-xl text-slate-600 hover:bg-slate-100 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto p-2">
              <img
                src={inspectedVerifPhotoUrl}
                alt="Documento comprobatório ampliado"
                className="max-w-full max-h-[70vh] object-contain rounded-lg"
              />
            </div>
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
              Confira se o código de desafio (<span className="font-mono font-semibold">OLHO-XXXX</span>) e o documento batem com os dados da instituição antes de aprovar.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
