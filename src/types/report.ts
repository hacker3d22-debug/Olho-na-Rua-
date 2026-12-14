export type ReportCategory =
  | 'Buraco no Asfalto'
  | 'Sem Energia'
  | 'Sem Água'
  | 'Árvore Caída'
  | 'Iluminação Pública'
  | 'Lixo/Entulho'
  | 'Alagamento'
  | 'Alerta de Segurança';

export type UrgencyLevel = 'Baixa' | 'Média' | 'Alta/Risco';

export type ReportStatus = 'Em aberto' | 'Aguardando confirmação' | 'Resolvido';

export interface CityInfo {
  id: string; // normalized slug e.g. "sao-paulo-sp"
  name: string;
  state: string;
  lat: number;
  lng: number;
}

export type NeighborhoodAlertMode = 'off' | 'urgent_only' | 'all';

export interface UserNotificationPreferences {
  enabled: boolean;
  pushEnabled: boolean;
  reportActivity: boolean;
  neighborhoodAlerts: NeighborhoodAlertMode;
  resolutionUpdates: boolean;
  feedbackUpdates: boolean;
  adminModerationAlerts: boolean;
  adminFeedbackAlerts: boolean;
  adminUrgentReportAlerts: boolean;
  adminSoundEnabled: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: UserNotificationPreferences = {
  enabled: true,
  pushEnabled: false,
  reportActivity: true,
  neighborhoodAlerts: 'urgent_only',
  resolutionUpdates: true,
  feedbackUpdates: true,
  adminModerationAlerts: true,
  adminFeedbackAlerts: true,
  adminUrgentReportAlerts: true,
  adminSoundEnabled: true,
};

export type CitizenTierNumber = 0 | 1 | 2 | 3 | 4 | 5;

export interface CitizenBadgeStats {
  tier: CitizenTierNumber;
  label: string;
  validPostsCount: number;
  resolvedCount: number;
  supportsGivenCount: number;
  impactScore: number;
  updatedAt?: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  photoUrl?: string;
  neighborhood?: string;
  homeCityId?: string;
  homeState?: string;
  citizenBadge?: CitizenBadgeStats;
  email?: string; // private: loaded only for signed-in owner
  notificationPrefs?: UserNotificationPreferences; // private: loaded only for signed-in owner
  createdAt?: string;
  updatedAt?: string;
  isNewlyCreated?: boolean;
}

export type VerifiedAccountType = 'municipal' | 'ngo' | 'expert' | 'mandate';

export interface VerifiedAccount {
  uid: string;
  type: VerifiedAccountType;
  entityName: string;
  cityId: string;
  badgeLabel: string;
  validUntil?: string;
  verifiedAt: string;
}

export type VerificationRequestStatus = 'pending' | 'approved' | 'rejected';

export interface VerificationRequest {
  uid: string;
  requesterEmail: string;
  requesterName: string;
  type: VerifiedAccountType;
  entityName: string;
  badgeLabel: string;
  cityId: string;
  cityName: string;
  cityState: string;
  documentInfo: string;
  requestedValidUntil?: string;
  verificationCode?: string;
  documentPhotos?: string[];
  evidenceLink?: string;
  justification: string;
  status: VerificationRequestStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string;
}

export interface ReportComment {
  id: string;
  author: string;
  authorId?: string;
  authorPhotoUrl?: string;
  text: string;
  isOfficial?: boolean;
  officialRole?: string;
  badgeType?: VerifiedAccountType;
  authorTier?: CitizenTierNumber;
  parentCommentId?: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
  createdAt: string;
}

export interface CommentReplyTarget {
  parentCommentId: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
}

export interface ResolutionInfo {
  note: string;
  photoUrl?: string;
  submittedAt: string;
  submittedBy: string;
  submittedById?: string;
  confirmationsCount: number;
  resolvedAt?: string;
}

export type OutageCoverageScope = 'full_street' | 'partial_street' | 'few_houses';

export interface StreetGeometrySegment {
  points: string[];
}

export interface AffectedStreetEntry {
  id: string;
  reportId: string;
  address: string;
  streetKey: string;
  neighborhoodKey?: string;
  coverageScope?: OutageCoverageScope;
  reportsCount?: number;
  lat?: number;
  lng?: number;
  points?: string[];
  osmWayIds?: number[];
  osmResolvedAt?: string;
  geometrySegments?: StreetGeometrySegment[];
  authorId?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OsmStreetCacheEntry {
  cityId: string;
  neighborhoodKey: string;
  streetKey: string;
  osmWayIds: number[];
  segments: StreetGeometrySegment[];
  resolvedAt: string;
  expiresAt: string;
}

export interface StreetParticipantEntry {
  id: string;
  reportId: string;
  streetKey: string;
  uid: string;
  coverageScope: OutageCoverageScope;
  createdAt: string;
  updatedAt?: string;
}

export type JoinOutageStatus =
  | 'added_street'
  | 'reinforced_street'
  | 'updated_scope'
  | 'already_joined'
  | 'requires_auth'
  | 'unavailable';

export interface JoinOutageOutcome {
  status: JoinOutageStatus;
  streetKey?: string;
  streetAddress?: string;
  coverageScope?: OutageCoverageScope;
  seedReports?: CivicReport[];
}

export interface CivicReport {
  id: string;
  cityId: string;
  cityName: string;
  cityState: string;
  title: string;
  description: string;
  category: ReportCategory;
  urgency: UrgencyLevel;
  urgencyReason?: string;
  status: ReportStatus;
  address: string;
  neighborhood: string;
  lat: number;
  lng: number;
  geohash?: string;
  photoUrl?: string;
  authorId?: string;
  authorName?: string;
  authorPhotoUrl?: string;
  authorIsOfficial?: boolean;
  authorOfficialRole?: string;
  authorBadgeType?: VerifiedAccountType;
  authorTier?: CitizenTierNumber;
  confirmations: number;
  commentsCount?: number;
  createdAt: string;
  editedAt?: string;
  comments: ReportComment[];
  resolution?: ResolutionInfo;
  outageCoverage?: OutageCoverageScope;
  affectedStreets?: string[];
  affectedCoords?: string[];
  affectedStreetsCount?: number;
  mediaArchivedAt?: string;
  retentionArchived?: boolean;
  isSeed?: boolean;
}

export type SponsorScopeType = 'neighborhood' | 'city' | 'state' | 'national';

export type SponsorBoostTier =
  | 'local_standard'
  | 'city_boost'
  | 'state_boost'
  | 'national_boost';

export type SponsorStatus = 'active' | 'paused' | 'scheduled' | 'expired';

export const SPONSOR_BOOST_WEIGHTS: Record<SponsorBoostTier, number> = {
  local_standard: 10,
  city_boost: 25,
  state_boost: 45,
  national_boost: 70,
};

export interface LocalSponsor {
  id: string;
  cityId: string;
  cityState?: string;
  scopeType?: SponsorScopeType;
  targetNeighborhoods?: string[];
  neighborhoodKeys?: string[];
  targetStateUFs?: string[];
  targetCategories?: ReportCategory[];
  boostTier?: SponsorBoostTier;
  priorityWeight?: number;
  status?: SponsorStatus;
  startsAt?: string;
  endsAt?: string;
  showCountdown?: boolean;
  isOfficialSponsor?: boolean;
  businessName: string;
  segment: string;
  neighborhood: string;
  message: string;
  offerText: string;
  contactLabel: string;
  mediaType?: 'image' | 'video';
  mediaUrl?: string;
  logoUrl?: string;
  actionUrl?: string;
  whatsappUrl?: string;
  websiteUrl?: string;
  socialUrl?: string;
  impressions?: number;
  clicks?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type AppTab = 'feed' | 'map' | 'pets' | 'resolved' | 'stats';
export type FeedSortTab = 'nearby' | 'priorities' | 'recent' | 'resolved';

export type PetPostType = 'adoption' | 'rescue';
export type PetSpecies = 'dog' | 'cat' | 'other';
export type PetSize = 'small' | 'medium' | 'large';
export type PetAgeGroup = 'puppy' | 'adult' | 'senior';
export type PetRescueSituation = 'abandoned' | 'injured' | 'lost';
export type PetPostStatus =
  | 'available'
  | 'adopted'
  | 'needs_help'
  | 'in_care'
  | 'rescued';
export type PetHousingType = 'house_yard' | 'screened_apartment' | 'farm' | 'other';
export type PetInterestStatus = 'pending' | 'accepted' | 'declined' | 'withdrawn';

export interface PetComment {
  id: string;
  postId: string;
  authorId?: string;
  author: string;
  authorPhotoUrl?: string;
  text: string;
  isOfficial?: boolean;
  officialRole?: string;
  badgeType?: VerifiedAccountType;
  authorTier?: CitizenTierNumber;
  parentCommentId?: string;
  replyToAuthorId?: string;
  replyToAuthorName?: string;
  createdAt: string;
}

export interface PetPost {
  id: string;
  postType: PetPostType;
  status: PetPostStatus;
  cityId: string;
  cityName: string;
  cityState: string;
  neighborhood: string;
  species: PetSpecies;
  size: PetSize;
  ageGroup: PetAgeGroup;
  title: string;
  description: string;
  photoUrl: string;
  vaccinated?: boolean;
  neutered?: boolean;
  adoptionExpiresAt?: string;
  situation?: PetRescueSituation;
  referencePoint?: string;
  lat?: number;
  lng?: number;
  authorId: string;
  authorName: string;
  authorPhotoUrl?: string;
  authorIsOfficial?: boolean;
  authorOfficialRole?: string;
  authorBadgeType?: VerifiedAccountType;
  authorTier?: CitizenTierNumber;
  commentsCount: number;
  interestCount: number;
  supportCount?: number;
  shareCount?: number;
  comments?: PetComment[];
  closedAt?: string;
  mediaArchivedAt?: string;
  retentionArchived?: boolean;
  createdAt: string;
  updatedAt: string;
  editedAt?: string;
}

export interface ArchivedPetCityStats {
  totalPosts: number;
  adoptionTotal: number;
  adoptionCompleted: number;
  totalAdoptionDays: number;
  rescueTotal: number;
  rescueCompleted: number;
  totalRescueDays: number;
  rescueNeighborhoodCounts: Record<string, number>;
  lastArchivedAt?: string;
}

export interface PetCityStatsDocument {
  cityId: string;
  stateUF?: string;
  totalPosts: number;
  adoptionTotal: number;
  adoptionAvailable: number;
  adoptionCompleted: number;
  totalAdoptionDays: number;
  rescueTotal: number;
  rescueActive: number;
  rescueCompleted: number;
  totalRescueDays: number;
  topRescueNeighborhoodName?: string;
  topRescueNeighborhoodCount?: number;
  rescueNeighborhoodCounts?: Record<string, number>;
  archivedPetStats?: ArchivedPetCityStats;
  updatedAt?: string;
}

export interface PetCityStats {
  totalPosts: number;
  adoptionTotal: number;
  adoptionAvailable: number;
  adoptionCompleted: number;
  adoptionRate: number;
  avgAdoptionDays: number | null;
  rescueTotal: number;
  rescueActive: number;
  rescueCompleted: number;
  rescueRate: number;
  avgRescueDays: number | null;
  topRescueNeighborhood: { name: string; count: number } | null;
}

export interface PetInterest {
  id: string;
  postId: string;
  postAuthorId: string;
  postTitle?: string;
  postCityId?: string;
  postPhotoUrl?: string;
  applicantUid: string;
  applicantName: string;
  applicantPhotoUrl?: string;
  housingType: PetHousingType;
  message: string;
  applicantContact?: string;
  status: PetInterestStatus;
  donorContact?: string;
  donorReply?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResolutionBuckets {
  under24h: number;
  days1to7: number;
  days7to30: number;
  over30d: number;
}

export interface CityStats {
  total: number;
  openCount: number;
  awaitingCount: number;
  resolvedCount: number;
  resolutionRate: number;
  avgResolutionDays: number | null;
  topNeighborhood: { name: string; count: number } | null;
  categoryBreakdown: Array<{
    category: ReportCategory;
    count: number;
    openCount: number;
    percentage: number;
  }>;
}

export interface ArchivedCityStats {
  total: number;
  resolvedCount: number;
  totalResolutionDays: number;
  categoryTotalCounts: Record<string, number>;
  categoryResolvedCounts?: Record<string, number>;
  categoryResolutionDays?: Record<string, number>;
  resolutionBuckets?: ResolutionBuckets;
  neighborhoodCounts: Record<string, number>;
  lastArchivedAt?: string;
}

export interface CityStatsDocument {
  cityId: string;
  stateUF?: string;
  cityName?: string;
  total: number;
  openCount: number;
  awaitingCount: number;
  resolvedCount: number;
  totalResolutionDays: number;
  topNeighborhoodName?: string;
  topNeighborhoodCount?: number;
  categoryTotalCounts?: Record<string, number>;
  categoryOpenCounts?: Record<string, number>;
  categoryResolvedCounts?: Record<string, number>;
  categoryResolutionDays?: Record<string, number>;
  resolutionBuckets?: ResolutionBuckets;
  neighborhoodCounts?: Record<string, number>;
  archivedStats?: ArchivedCityStats;
  updatedAt?: string;
}

export interface StateStatsDocument {
  uf: string;
  stateName: string;
  activeCitiesCount: number;
  total: number;
  openCount: number;
  awaitingCount: number;
  resolvedCount: number;
  totalResolutionDays: number;
  resolutionBuckets?: ResolutionBuckets;
  categoryTotalCounts?: Record<string, number>;
  categoryOpenCounts?: Record<string, number>;
  categoryResolvedCounts?: Record<string, number>;
  categoryResolutionDays?: Record<string, number>;
  updatedAt?: string;
}

export type RateLimitBucket = 'reports' | 'comments' | 'pets';

export const RATE_LIMIT_CONFIG: Record<
  RateLimitBucket,
  { cooldownSeconds: number; maxPerHour: number; maxPerDay: number; label: string }
> = {
  reports: {
    cooldownSeconds: 20,
    maxPerHour: 5,
    maxPerDay: 12,
    label: 'ocorrências',
  },
  comments: {
    cooldownSeconds: 10,
    maxPerHour: 15,
    maxPerDay: 40,
    label: 'comentários',
  },
  pets: {
    cooldownSeconds: 20,
    maxPerHour: 5,
    maxPerDay: 12,
    label: 'publicações de pets',
  },
};

export type AbuseReason =
  | 'Spam ou propaganda'
  | 'Venda ou golpe'
  | 'Conteúdo ofensivo'
  | 'Informação falsa'
  | 'Privacidade (rosto/placa)'
  | 'Outro';

export const ABUSE_REASONS: AbuseReason[] = [
  'Spam ou propaganda',
  'Privacidade (rosto/placa)',
  'Informação falsa',
  'Conteúdo ofensivo',
  'Outro',
];

export const PET_ABUSE_REASONS: AbuseReason[] = [
  'Venda ou golpe',
  'Privacidade (rosto/placa)',
  'Informação falsa',
  'Conteúdo ofensivo',
  'Spam ou propaganda',
  'Outro',
];

export type ModerationQueueStatus = 'pending' | 'dismissed' | 'resolved';

export interface ModerationQueueItem {
  reportId: string;
  targetType?: 'report' | 'pet_post';
  cityId: string;
  reportTitle: string;
  reportCategory: ReportCategory | 'Causa Animal';
  reportNeighborhood: string;
  flagsCount: number;
  lastReason: AbuseReason;
  lastDetails?: string;
  status: ModerationQueueStatus;
  createdAt: string;
  updatedAt: string;
}

export type AdminRole = 'super_admin' | 'state_admin' | 'regional_moderator';

export type StateTeamManagementMode = 'free' | 'approval_required';

export interface AdminAccessInfo {
  role: AdminRole;
  cityIds: string[];
  stateUFs: string[];
  teamManagementMode?: StateTeamManagementMode;
  isBootstrap?: boolean;
}

export interface AdminOperator {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  cityIds: string[];
  stateUFs: string[];
  stateUF?: string;
  teamManagementMode?: StateTeamManagementMode;
  addedBy: string;
  addedByName: string;
  createdAt: string;
  updatedAt: string;
}

export type AdminRequestActionType = 'add_local' | 'update_local' | 'remove_local';
export type AdminRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AdminOperatorRequest {
  id: string;
  actionType: AdminRequestActionType;
  requestedByUid: string;
  requestedByName: string;
  requestedByEmail: string;
  stateUF: string;
  targetUid: string;
  targetEmail: string;
  targetDisplayName: string;
  targetCityIds: string[];
  reason?: string;
  status: AdminRequestStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string;
}

export type AuditLogAction =
  | 'report_status_updated'
  | 'report_urgency_updated'
  | 'report_deleted'
  | 'moderation_dismissed'
  | 'sponsor_created'
  | 'sponsor_updated'
  | 'sponsor_deleted'
  | 'city_stats_rebuilt'
  | 'admin_added'
  | 'admin_updated'
  | 'admin_removed'
  | 'admin_request_created'
  | 'admin_request_approved'
  | 'admin_request_rejected'
  | 'pet_post_deleted'
  | 'pet_moderation_dismissed'
  | 'verified_account_granted'
  | 'verified_account_updated'
  | 'verified_account_revoked'
  | 'verification_request_rejected'
  | 'affiliate_created'
  | 'affiliate_updated'
  | 'affiliate_deleted';

export type AuditTargetType =
  | 'report'
  | 'pet_post'
  | 'moderation'
  | 'sponsor'
  | 'city_stats'
  | 'admin'
  | 'admin_request'
  | 'verified_account'
  | 'verification_request'
  | 'affiliate';

export interface AuditLogEntry {
  id: string;
  action: AuditLogAction;
  actorId: string;
  actorName: string;
  actorEmail: string;
  actorRole: AdminRole;
  cityId: string;
  stateUF?: string;
  targetType: AuditTargetType;
  targetId: string;
  summary: string;
  createdAt: string;
}

export type BetaFeedbackType = 'bug' | 'suggestion' | 'praise';
export type BetaRecommendation = 'yes' | 'maybe' | 'no';
export type BetaFeedbackStatus = 'new' | 'reviewed' | 'resolved';

export interface BetaFeedbackEntry {
  id: string;
  type: BetaFeedbackType;
  rating: number;
  wouldRecommend: BetaRecommendation;
  message: string;
  authorId: string;
  authorName: string;
  cityId: string;
  cityName: string;
  activeTab: AppTab;
  deviceType: 'mobile' | 'desktop';
  status: BetaFeedbackStatus;
  createdAt: string;
  updatedAt: string;
}

export type AppNotificationType =
  | 'report_support'
  | 'report_comment'
  | 'outage_joined'
  | 'neighborhood_report'
  | 'report_resolution'
  | 'feedback_status'
  | 'admin_moderation'
  | 'admin_feedback'
  | 'admin_urgent_report'
  | 'admin_team_request'
  | 'admin_team_request_result'
  | 'pet_interest_received'
  | 'pet_interest_decision';

export type AppNotificationTargetArea =
  | 'report'
  | 'pet_post'
  | 'feedback'
  | 'admin_moderation'
  | 'admin_feedback'
  | 'admin_team';

export interface AppNotification {
  id: string;
  uid: string;
  type: AppNotificationType;
  title: string;
  body: string;
  cityId?: string;
  reportId?: string;
  petPostId?: string;
  feedbackId?: string;
  targetArea?: AppNotificationTargetArea;
  isRead: boolean;
  isAdminAlert?: boolean;
  createdAt: string;
}

export type AffiliateStatus = 'active' | 'paused';

export type AffiliateReferralAction =
  | 'report_created'
  | 'report_confirmed'
  | 'comment_added'
  | 'pet_created'
  | 'pet_supported';

export interface AffiliateAccount {
  code: string;
  affiliateUid: string;
  affiliateName: string;
  status: AffiliateStatus;
  note?: string;
  referralsCount: number;
  qualifiedCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AffiliateReferral {
  uid: string;
  userDisplayName: string;
  affiliateCode: string;
  affiliateUid: string;
  cityId?: string;
  source: 'link' | 'manual';
  isQualified: boolean;
  qualifiedAction?: AffiliateReferralAction;
  qualifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}
