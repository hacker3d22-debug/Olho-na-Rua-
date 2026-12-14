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
  orderBy,
  Query,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getDaysOpen, REPORT_CATEGORIES } from '../constants/categories';
import {
  AbuseReason,
  AdminAccessInfo,
  AdminOperator,
  AdminOperatorRequest,
  AdminRequestActionType,
  AdminRole,
  AuditLogAction,
  AuditLogEntry,
  AuditTargetType,
  CityStatsDocument,
  CivicReport,
  LocalSponsor,
  ModerationQueueItem,
  ModerationQueueStatus,
  PetPostStatus,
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
  VerificationRequestStatus,
  VerifiedAccount,
  VerifiedAccountType,
} from '../types/report';
import {
  auth,
  db,
  functions,
  handleFirestoreError,
  IS_CLOUD_FUNCTIONS_ENABLED,
  OperationType,
} from './firebase';
import { BRAZIL_STATES } from './ibgeCitiesService';
import {
  getDefaultBoostWeight,
  invalidateSponsorCache,
  mapSponsorDoc,
  parseNeighborhoodsInput,
} from './sponsorService';
import {
  extractStateUfFromCityId,
  formatCityNameFallback,
  getReportAffectedStreetsCount,
  mapReportDocs,
  ReportsPageUpdate,
  sanitizeDecimalNumberMap,
  sanitizeResolutionBuckets,
  storageService,
} from './storageService';
import {
  primeVerifiedAccountCache,
  primeVerifiedAccountsCache,
} from './verifiedAccountCacheService';
import { deleteStorageAssetByUrl } from './imageService';

export const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'hacker3d22@gmail.com';
export const BOOTSTRAP_SUPER_ADMIN_UID = 'yL3vpoEcs0dRcftl4jON2zFWl5a2';

export interface SponsorInput {
  cityId: string;
  cityState?: string | null;
  scopeType?: SponsorScopeType;
  targetNeighborhoods?: string[] | null;
  neighborhoodKeys?: string[] | null;
  targetStateUFs?: string[] | null;
  targetCategories?: ReportCategory[] | null;
  boostTier?: SponsorBoostTier;
  priorityWeight?: number | null;
  status?: SponsorStatus;
  startsAt?: string | null;
  endsAt?: string | null;
  showCountdown?: boolean | null;
  isOfficialSponsor?: boolean | null;
  businessName: string;
  segment: string;
  neighborhood: string;
  message: string;
  offerText?: string | null;
  contactLabel: string;
  mediaType?: 'image' | 'video' | null;
  mediaUrl?: string | null;
  logoUrl?: string | null;
  actionUrl?: string | null;
  whatsappUrl?: string | null;
  websiteUrl?: string | null;
  socialUrl?: string | null;
}

export interface RegisteredUsersCounts {
  totalUsers: number;
  stateCount: number | null;
  cityCount: number | null;
}

export interface OperatorUpsertInput {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  cityIds: string[];
  stateUFs?: string[];
  teamManagementMode?: StateTeamManagementMode;
}

export interface AdminRequestCreateInput {
  actionType: AdminRequestActionType;
  stateUF: string;
  targetUid: string;
  targetEmail: string;
  targetDisplayName: string;
  targetCityIds: string[];
  reason?: string;
}

export interface VerifiedAccountUpsertInput {
  uid: string;
  type: VerifiedAccountType;
  entityName: string;
  cityId: string;
  badgeLabel: string;
  validUntil?: string;
  grantRegionalAdmin?: boolean;
  email?: string;
  displayName?: string;
}

export interface VerificationRequestSubmitInput {
  type: VerifiedAccountType;
  entityName: string;
  badgeLabel: string;
  cityId: string;
  cityName: string;
  cityState: string;
  documentInfo: string;
  requestedValidUntil?: string;
  verificationCode: string;
  documentPhotos: string[];
  evidenceLink?: string;
  justification: string;
}

export interface AuditQueryOptions {
  access: AdminAccessInfo | null;
  actorId?: string;
  stateUF?: string;
  cityId?: string;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  pageSize?: number;
}

export interface AuditQueryResult {
  logs: AuditLogEntry[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  usedFallback: boolean;
}

export interface GlobalCityStatsSummary {
  citiesCount: number;
  totalReports: number;
  openCount: number;
  awaitingCount: number;
  resolvedCount: number;
  avgResolutionDays: number | null;
  globalResolutionRate: number;
  resolutionBuckets?: ResolutionBuckets;
  topCities: Array<{
    cityId: string;
    cityName?: string;
    stateUF?: string;
    total: number;
    openCount: number;
    awaitingCount: number;
    resolvedCount: number;
    resolutionRate: number;
    avgResolutionDays: number | null;
    topNeighborhoodName?: string;
  }>;
  categoryTotals: Array<{
    category: ReportCategory;
    count: number;
    openCount: number;
    resolvedCount?: number;
    avgResolutionDays?: number | null;
    percentage: number;
  }>;
}

export interface StateCitiesAnalyticsPage {
  cities: CityStatsDocument[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  usedFallback: boolean;
}

export interface ModerationQueryOptions {
  access: AdminAccessInfo | null;
  cityFilter: string; // 'ALL' | specific cityId
  statusFilter: 'Todos' | ReportStatus;
  categoryFilter: 'Todas' | ReportCategory;
  searchText?: string;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  pageSize?: number;
}

export interface ModerationPageResult extends ReportsPageUpdate {
  usedFallback: boolean;
}

function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function timestampToIso(value: unknown): string | undefined {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return undefined;
}

function normalizeCityIdForAudit(raw?: string): string {
  const clean = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return clean.length >= 2 ? clean : 'global';
}

function normalizeTargetIdForAudit(raw?: string): string {
  const clean = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 128);
  return clean.length >= 1 ? clean : 'unknown';
}

function resolveOperatorRole(rawRole: unknown): AdminRole {
  if (rawRole === 'super_admin') return 'super_admin';
  if (rawRole === 'state_admin') return 'state_admin';
  return 'regional_moderator';
}

function sanitizeUfList(rawUFs: unknown): string[] {
  if (!Array.isArray(rawUFs)) return [];
  return Array.from(
    new Set(
      rawUFs
        .map((uf) => String(uf || '').trim().toUpperCase())
        .filter((uf) => /^[A-Z]{2}$/.test(uf))
    )
  ).slice(0, 27);
}

function mapOperatorDoc(id: string, data: Record<string, unknown>): AdminOperator {
  const role = resolveOperatorRole(data.role);
  const cityIds = Array.isArray(data.cityIds)
    ? data.cityIds.map((c) => String(c).trim()).filter(Boolean)
    : [];
  let stateUFs = sanitizeUfList(data.stateUFs);
  if (role === 'regional_moderator' && stateUFs.length === 0 && cityIds.length > 0) {
    stateUFs = Array.from(
      new Set(
        cityIds
          .map((c) => extractStateUfFromCityId(c))
          .filter((uf) => /^[A-Z]{2}$/.test(uf))
      )
    );
  }
  const rawStateUf =
    typeof data.stateUF === 'string' && /^[A-Z]{2}$/.test(data.stateUF.trim().toUpperCase())
      ? data.stateUF.trim().toUpperCase()
      : stateUFs[0];

  const teamManagementMode: StateTeamManagementMode | undefined =
    role === 'state_admin'
      ? data.teamManagementMode === 'free'
        ? 'free'
        : 'approval_required'
      : undefined;

  return {
    uid: String(data.uid || id),
    email: String(data.email || ''),
    displayName: String(data.displayName || 'Operador'),
    role,
    cityIds: role === 'regional_moderator' ? cityIds : [],
    stateUFs: role === 'super_admin' ? [] : stateUFs,
    stateUF: role === 'super_admin' ? undefined : rawStateUf,
    teamManagementMode,
    addedBy: String(data.addedBy || ''),
    addedByName: String(data.addedByName || 'Super Admin'),
    createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
    updatedAt: timestampToIso(data.updatedAt) || new Date().toISOString(),
  };
}

function mapAuditDoc(id: string, data: Record<string, unknown>): AuditLogEntry {
  const cityId = String(data.cityId || 'global');
  const rawStateUf =
    typeof data.stateUF === 'string' && data.stateUF.trim()
      ? data.stateUF.trim().toUpperCase()
      : extractStateUfFromCityId(cityId);

  return {
    id,
    action: data.action as AuditLogAction,
    actorId: String(data.actorId || ''),
    actorName: String(data.actorName || 'Operador'),
    actorEmail: String(data.actorEmail || ''),
    actorRole: resolveOperatorRole(data.actorRole),
    cityId,
    stateUF: rawStateUf,
    targetType: (data.targetType as AuditTargetType) || 'report',
    targetId: String(data.targetId || ''),
    summary: String(data.summary || ''),
    createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
  };
}

function mapAdminRequestDoc(id: string, data: Record<string, unknown>): AdminOperatorRequest {
  return {
    id,
    actionType:
      data.actionType === 'remove_local' || data.actionType === 'update_local'
        ? data.actionType
        : 'add_local',
    requestedByUid: String(data.requestedByUid || ''),
    requestedByName: String(data.requestedByName || 'Admin Estadual'),
    requestedByEmail: String(data.requestedByEmail || ''),
    stateUF: String(data.stateUF || '').toUpperCase(),
    targetUid: String(data.targetUid || ''),
    targetEmail: String(data.targetEmail || ''),
    targetDisplayName: String(data.targetDisplayName || ''),
    targetCityIds: Array.isArray(data.targetCityIds)
      ? data.targetCityIds.map((c) => String(c).trim()).filter(Boolean)
      : [],
    reason: typeof data.reason === 'string' && data.reason ? data.reason : undefined,
    status:
      data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
    reviewedByUid:
      typeof data.reviewedByUid === 'string' && data.reviewedByUid
        ? data.reviewedByUid
        : undefined,
    reviewedByName:
      typeof data.reviewedByName === 'string' && data.reviewedByName
        ? data.reviewedByName
        : undefined,
    reviewNote:
      typeof data.reviewNote === 'string' && data.reviewNote ? data.reviewNote : undefined,
    createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
    updatedAt: timestampToIso(data.updatedAt) || new Date().toISOString(),
    reviewedAt: data.reviewedAt ? timestampToIso(data.reviewedAt) : undefined,
  };
}

function resolveVerifiedType(raw: unknown): VerifiedAccountType {
  if (raw === 'ngo' || raw === 'expert' || raw === 'mandate') return raw;
  return 'municipal';
}

export function isVerifiedAccountExpired(
  account?: Pick<VerifiedAccount, 'validUntil'> | null
): boolean {
  if (!account?.validUntil) return false;
  const ms = new Date(account.validUntil).getTime();
  return Number.isFinite(ms) && ms <= Date.now();
}

export function parseMandateDateToEndOfDay(raw?: string): Date | null {
  const clean = (raw || '').trim();
  if (!clean) return null;
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(clean)) {
    const [year, month, day] = clean.split('-').map(Number);
    const parsed = new Date(`${clean}T23:59:59-03:00`);
    if (Number.isNaN(parsed.getTime()) || year < 2000) return null;
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return parsed;
  }
  const iso = new Date(clean);
  return Number.isNaN(iso.getTime()) ? null : iso;
}

export function toMandateDateInputValue(iso?: string): string {
  if (!iso) return '2028-12-31';
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(iso.trim())) return iso.trim();
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '2028-12-31';
  return new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function resolveVerificationStatus(raw: unknown): VerificationRequestStatus {
  if (raw === 'approved' || raw === 'rejected') return raw;
  return 'pending';
}

function sanitizeSafeEvidenceUrl(raw?: string): string | undefined {
  const clean = (raw || '').trim();
  if (!clean) return undefined;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 300);
    }
  } catch {
    // Allow user to get explicit validation error on submit
  }
  return undefined;
}

export function generateVerificationChallengeCode(): string {
  let num = Math.floor(1000 + Math.random() * 9000);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    num = arr[0] % 10000;
  }
  return `OLHO-${String(num).padStart(4, '0')}`;
}

export function isSafeVerificationImageUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 10 || trimmed.length > 320000) return false;
  if (trimmed.startsWith('https://firebasestorage.googleapis.com/')) return true;
  return /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed);
}

function mapVerifiedAccountDoc(id: string, data: Record<string, unknown>): VerifiedAccount {
  return {
    uid: String(data.uid || id),
    type: resolveVerifiedType(data.type),
    entityName: String(data.entityName || 'Instituição Verificada'),
    cityId: String(data.cityId || ''),
    badgeLabel: String(data.badgeLabel || 'Conta Verificada'),
    validUntil: data.validUntil ? timestampToIso(data.validUntil) : undefined,
    verifiedAt: timestampToIso(data.verifiedAt) || new Date().toISOString(),
  };
}

function mapVerificationRequestDoc(
  id: string,
  data: Record<string, unknown>
): VerificationRequest {
  const rawCode =
    typeof data.verificationCode === 'string' && /^OLHO-[0-9]{4}$/.test(data.verificationCode.trim())
      ? data.verificationCode.trim()
      : undefined;
  const rawPhotos = Array.isArray(data.documentPhotos)
    ? data.documentPhotos
        .filter((item): item is string => typeof item === 'string' && isSafeVerificationImageUrl(item))
        .slice(0, 2)
    : undefined;
  const rawRequestedValidUntil =
    typeof data.requestedValidUntil === 'string' &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(data.requestedValidUntil.trim())
      ? data.requestedValidUntil.trim()
      : undefined;

  return {
    uid: String(data.uid || id),
    requesterEmail: String(data.requesterEmail || ''),
    requesterName: String(data.requesterName || 'Morador(a)'),
    type: resolveVerifiedType(data.type),
    entityName: String(data.entityName || ''),
    badgeLabel: String(data.badgeLabel || ''),
    cityId: String(data.cityId || ''),
    cityName: String(data.cityName || ''),
    cityState: String(data.cityState || '').toUpperCase(),
    documentInfo: String(data.documentInfo || ''),
    requestedValidUntil: rawRequestedValidUntil,
    verificationCode: rawCode,
    documentPhotos: rawPhotos && rawPhotos.length > 0 ? rawPhotos : undefined,
    evidenceLink:
      typeof data.evidenceLink === 'string' && data.evidenceLink.trim()
        ? sanitizeSafeEvidenceUrl(data.evidenceLink)
        : undefined,
    justification: String(data.justification || ''),
    status: resolveVerificationStatus(data.status),
    reviewedByUid:
      typeof data.reviewedByUid === 'string' && data.reviewedByUid
        ? data.reviewedByUid
        : undefined,
    reviewedByName:
      typeof data.reviewedByName === 'string' && data.reviewedByName
        ? data.reviewedByName
        : undefined,
    reviewNote:
      typeof data.reviewNote === 'string' && data.reviewNote ? data.reviewNote : undefined,
    createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
    updatedAt: timestampToIso(data.updatedAt) || new Date().toISOString(),
    reviewedAt: data.reviewedAt ? timestampToIso(data.reviewedAt) : undefined,
  };
}

export const adminService = {
  canOperatorAccessCity(access: AdminAccessInfo | null | undefined, cityId: string): boolean {
    if (!access) return false;
    if (access.role === 'super_admin') return true;
    if (access.role === 'state_admin') {
      const cityUf = extractStateUfFromCityId(cityId);
      return cityUf !== 'GLOBAL' && access.stateUFs.includes(cityUf);
    }
    return access.cityIds.includes(cityId);
  },

  canOperatorAccessState(access: AdminAccessInfo | null | undefined, stateUF: string): boolean {
    if (!access) return false;
    if (access.role === 'super_admin') return true;
    const cleanUf = stateUF.trim().toUpperCase();
    return Boolean(cleanUf && access.stateUFs.includes(cleanUf));
  },

  async resolveAdminAccess(user: UserProfile | null): Promise<AdminAccessInfo | null> {
    if (!user?.uid) return null;

    const isBootstrap =
      user.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
      user.email?.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL;
    const adminRef = doc(db, 'admins', user.uid);

    try {
      const snap = await getDoc(adminRef);
      if (snap.exists()) {
        const d = snap.data() as Record<string, unknown>;
        const role: AdminRole = isBootstrap ? 'super_admin' : resolveOperatorRole(d.role);
        const cityIds = Array.isArray(d.cityIds)
          ? d.cityIds.map((c) => String(c).trim()).filter(Boolean)
          : [];

        if (role === 'state_admin') {
          const stateUFs = sanitizeUfList(d.stateUFs);
          const teamManagementMode: StateTeamManagementMode =
            d.teamManagementMode === 'free' ? 'free' : 'approval_required';
          return {
            role,
            cityIds: [],
            stateUFs,
            teamManagementMode,
            isBootstrap: false,
          };
        }

        if (role === 'regional_moderator') {
          const derivedStateUFs = Array.from(
            new Set([
              ...sanitizeUfList(d.stateUFs),
              ...cityIds
                .map((c) => extractStateUfFromCityId(c))
                .filter((uf) => /^[A-Z]{2}$/.test(uf)),
            ])
          );
          return {
            role,
            cityIds,
            stateUFs: derivedStateUFs,
            isBootstrap: false,
          };
        }

        return {
          role: 'super_admin',
          cityIds: [],
          stateUFs: [],
          isBootstrap,
        };
      }

      if (isBootstrap) {
        // Bootstrap owner gets an automatic operator doc on first visit
        try {
          await setDoc(adminRef, {
            uid: user.uid,
            email: (user.email || BOOTSTRAP_SUPER_ADMIN_EMAIL).slice(0, 160),
            displayName: (user.displayName.trim() || 'Super Admin').slice(0, 80),
            role: 'super_admin',
            cityIds: [],
            addedBy: user.uid,
            addedByName: (user.displayName.trim() || 'Sistema').slice(0, 80),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Safe fallback: rules still authorize bootstrap email directly
        }
        return { role: 'super_admin', cityIds: [], stateUFs: [], isBootstrap: true };
      }

      return null;
    } catch {
      if (isBootstrap) {
        return { role: 'super_admin', cityIds: [], stateUFs: [], isBootstrap: true };
      }
      return null;
    }
  },

  async recordAuditLog(params: {
    action: AuditLogAction;
    actorRole?: AdminRole;
    cityId?: string;
    stateUF?: string;
    targetType: AuditTargetType;
    targetId: string;
    summary: string;
  }): Promise<void> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) return;

    const resolvedRole: AdminRole =
      params.actorRole ??
      (firebaseUser.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
      firebaseUser.email?.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL
        ? 'super_admin'
        : 'regional_moderator');

    const resolvedCityId = normalizeCityIdForAudit(params.cityId);
    const cleanParamUf = params.stateUF?.trim().toUpperCase();
    const resolvedStateUf =
      cleanParamUf && /^[A-Z]{2}$/.test(cleanParamUf)
        ? cleanParamUf
        : extractStateUfFromCityId(resolvedCityId);

    const logRef = doc(collection(db, 'audit_logs'));
    const payload = {
      action: params.action,
      actorId: firebaseUser.uid,
      actorName: (firebaseUser.displayName?.trim() || firebaseUser.email?.split('@')[0] || 'Operador').slice(0, 80),
      actorEmail: (firebaseUser.email || 'operador@olhonarua.app').slice(0, 160),
      actorRole: resolvedRole,
      cityId: resolvedCityId,
      stateUF: resolvedStateUf,
      targetType: params.targetType,
      targetId: normalizeTargetIdForAudit(params.targetId),
      summary: (params.summary.trim() || params.action).slice(0, 240),
      createdAt: serverTimestamp(),
    };

    try {
      await setDoc(logRef, payload);
    } catch {
      // Non-blocking audit write so primary admin actions remain resilient
    }
  },

  async getAdminOperators(access?: AdminAccessInfo | null): Promise<AdminOperator[]> {
    const path = 'admins';
    if (access && access.role === 'regional_moderator') {
      return [];
    }
    if (access && access.role === 'state_admin' && access.stateUFs.length === 0) {
      return [];
    }

    try {
      const q =
        access?.role === 'state_admin'
          ? query(
              collection(db, 'admins'),
              where('role', '==', 'regional_moderator'),
              where('stateUF', 'in', access.stateUFs.slice(0, 10)),
              limit(100)
            )
          : query(collection(db, 'admins'), limit(100));

      const snap = await getDocs(q);
      const list: AdminOperator[] = snap.docs.map((d) =>
        mapOperatorDoc(d.id, d.data() as Record<string, unknown>)
      );

      const roleWeight = (op: AdminOperator): number => {
        if (
          op.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
          op.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL
        ) {
          return 0;
        }
        if (op.role === 'super_admin') return 1;
        if (op.role === 'state_admin') return 2;
        return 3;
      };

      return list.sort((a, b) => {
        const weightDiff = roleWeight(a) - roleWeight(b);
        if (weightDiff !== 0) return weightDiff;
        return a.displayName.localeCompare(b.displayName, 'pt-BR');
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async upsertAdminOperator(
    input: OperatorUpsertInput,
    actor: UserProfile,
    actorAccessOrRole: AdminAccessInfo | AdminRole | null = 'super_admin'
  ): Promise<'created' | 'updated'> {
    const actorRole: AdminRole =
      typeof actorAccessOrRole === 'string'
        ? actorAccessOrRole
        : actorAccessOrRole?.role ?? 'super_admin';
    const actorAccess = typeof actorAccessOrRole === 'object' ? actorAccessOrRole : null;

    const cleanUid = input.uid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      throw new Error('UID inválido. Informe o identificador exato da conta Google no sistema.');
    }
    const cleanEmail = input.email.trim().slice(0, 160);
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Informe um e-mail válido para o operador.');
    }
    const cleanName = input.displayName.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Informe o nome de exibição do operador.');
    }

    if (actorRole === 'state_admin') {
      if (actorAccess && actorAccess.teamManagementMode !== 'free') {
        throw new Error(
          'Seu perfil está em modo "Sob aprovação". Envie uma solicitação ao Super Admin.'
        );
      }
      if (input.role !== 'regional_moderator') {
        throw new Error('Admins Estaduais podem gerenciar apenas Admins Locais.');
      }
    } else if (actorRole !== 'super_admin') {
      throw new Error('Sem permissão para gerenciar operadores.');
    }

    const cleanCities =
      input.role === 'regional_moderator'
        ? Array.from(
            new Set(
              input.cityIds
                .map((c) => normalizeCityIdForAudit(c))
                .filter((c) => c !== 'global' && /^[a-z0-9-]{2,100}$/.test(c))
            )
          ).slice(0, 30)
        : [];

    const cleanStateUFs =
      input.role === 'state_admin'
        ? sanitizeUfList(input.stateUFs)
        : input.role === 'regional_moderator'
          ? Array.from(
              new Set(
                cleanCities
                  .map((c) => extractStateUfFromCityId(c))
                  .filter((uf) => /^[A-Z]{2}$/.test(uf))
              )
            )
          : [];

    if (input.role === 'state_admin' && cleanStateUFs.length === 0) {
      throw new Error('Um Admin Estadual precisa ter ao menos 1 Estado (UF) autorizado.');
    }
    if (input.role === 'regional_moderator' && cleanCities.length === 0) {
      throw new Error('Um Admin Local precisa ter ao menos uma cidade autorizada.');
    }

    const primaryStateUf =
      input.role === 'regional_moderator'
        ? extractStateUfFromCityId(cleanCities[0])
        : input.role === 'state_admin'
          ? cleanStateUFs[0]
          : undefined;

    if (input.role === 'regional_moderator' && (!primaryStateUf || primaryStateUf === 'GLOBAL')) {
      throw new Error('Selecione municípios válidos com sigla de estado (UF).');
    }

    if (actorRole === 'state_admin' && actorAccess) {
      const invalidCity = cleanCities.find(
        (c) => !actorAccess.stateUFs.includes(extractStateUfFromCityId(c))
      );
      if (invalidCity) {
        throw new Error(
          `A cidade ${invalidCity} não pertence aos estados autorizados (${actorAccess.stateUFs.join(', ')}).`
        );
      }
      if (cleanStateUFs.some((uf) => uf !== primaryStateUf)) {
        throw new Error('Cada Admin Local deve atuar em cidades dentro do mesmo Estado (UF).');
      }
    }

    const teamManagementMode: StateTeamManagementMode | undefined =
      input.role === 'state_admin'
        ? input.teamManagementMode === 'free'
          ? 'free'
          : 'approval_required'
        : undefined;

    const ref = doc(db, 'admins', cleanUid);
    const path = `admins/${cleanUid}`;

    const roleSummaryLabel =
      input.role === 'super_admin'
        ? 'Super Admin Nacional'
        : input.role === 'state_admin'
          ? `Admin Estadual (${cleanStateUFs.join(', ')} · ${teamManagementMode === 'free' ? 'Acesso livre' : 'Sob aprovação'})`
          : `Admin Local (${cleanCities.join(', ')})`;

    try {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        const updatePayload: Record<string, unknown> = {
          email: cleanEmail,
          displayName: cleanName,
          cityIds: cleanCities,
          stateUFs: cleanStateUFs,
          stateUF: primaryStateUf ?? deleteField(),
          updatedAt: serverTimestamp(),
        };

        if (actorRole === 'super_admin') {
          updatePayload.role = input.role;
          updatePayload.teamManagementMode = teamManagementMode ?? deleteField();
        }

        await updateDoc(ref, updatePayload);
        void this.recordAuditLog({
          action: 'admin_updated',
          actorRole,
          cityId: cleanCities[0] || 'global',
          stateUF: primaryStateUf,
          targetType: 'admin',
          targetId: cleanUid,
          summary: `Permissão atualizada para ${cleanName} (${roleSummaryLabel})`,
        });
        return 'updated';
      }

      const createPayload: Record<string, unknown> = {
        uid: cleanUid,
        email: cleanEmail,
        displayName: cleanName,
        role: input.role,
        cityIds: cleanCities,
        addedBy: actor.uid,
        addedByName: (actor.displayName.trim() || 'Super Admin').slice(0, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanStateUFs.length > 0) {
        createPayload.stateUFs = cleanStateUFs;
      }
      if (primaryStateUf) {
        createPayload.stateUF = primaryStateUf;
      }
      if (teamManagementMode) {
        createPayload.teamManagementMode = teamManagementMode;
      }

      await setDoc(ref, createPayload);
      void this.recordAuditLog({
        action: 'admin_added',
        actorRole,
        cityId: cleanCities[0] || 'global',
        stateUF: primaryStateUf,
        targetType: 'admin',
        targetId: cleanUid,
        summary: `Operador adicionado: ${cleanName} (${roleSummaryLabel})`,
      });
      return 'created';
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async updateStateAdminTeamMode(
    operator: AdminOperator,
    nextMode: StateTeamManagementMode,
    actorRole: AdminRole = 'super_admin'
  ): Promise<void> {
    if (operator.role !== 'state_admin') {
      throw new Error('Apenas Admins Estaduais possuem modo de gestão de equipe.');
    }
    const path = `admins/${operator.uid}`;
    try {
      await updateDoc(doc(db, 'admins', operator.uid), {
        teamManagementMode: nextMode,
        updatedAt: serverTimestamp(),
      });
      void this.recordAuditLog({
        action: 'admin_updated',
        actorRole,
        cityId: 'global',
        stateUF: operator.stateUF || operator.stateUFs[0],
        targetType: 'admin',
        targetId: operator.uid,
        summary: `Modo de equipe de ${operator.displayName} (${operator.stateUFs.join(', ')}) alterado para "${nextMode === 'free' ? 'Acesso livre' : 'Sob aprovação'}"`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async removeAdminOperator(
    operator: AdminOperator,
    actorRole: AdminRole = 'super_admin'
  ): Promise<void> {
    if (operator.uid === auth.currentUser?.uid) {
      throw new Error('Você não pode remover seu próprio acesso de administrador.');
    }
    if (
      operator.uid === BOOTSTRAP_SUPER_ADMIN_UID ||
      operator.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL
    ) {
      throw new Error('A conta fundadora do sistema não pode ser removida.');
    }

    const path = `admins/${operator.uid}`;
    try {
      await deleteDoc(doc(db, 'admins', operator.uid));
      void this.recordAuditLog({
        action: 'admin_removed',
        actorRole,
        cityId: operator.cityIds[0] || 'global',
        stateUF:
          operator.stateUF ||
          operator.stateUFs[0] ||
          extractStateUfFromCityId(operator.cityIds[0] || 'global'),
        targetType: 'admin',
        targetId: operator.uid,
        summary: `Acesso administrativo revogado para ${operator.displayName} (${operator.email})`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async createAdminRequest(
    input: AdminRequestCreateInput,
    actor: UserProfile,
    access: AdminAccessInfo | null
  ): Promise<string> {
    if (!access || access.role !== 'state_admin') {
      throw new Error('Apenas Admins Estaduais enviam solicitações de aprovação.');
    }
    const cleanUf = input.stateUF.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cleanUf) || !access.stateUFs.includes(cleanUf)) {
      throw new Error('Estado (UF) não autorizado para o seu perfil.');
    }
    const cleanUid = input.targetUid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      throw new Error('UID inválido. Informe o identificador exato da conta Google no sistema.');
    }
    const cleanEmail = input.targetEmail.trim().slice(0, 160);
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Informe um e-mail válido para o operador.');
    }
    const cleanName = input.targetDisplayName.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Informe o nome do operador.');
    }

    const cleanCities =
      input.actionType === 'remove_local'
        ? input.targetCityIds
            .map((c) => normalizeCityIdForAudit(c))
            .filter((c) => c !== 'global')
            .slice(0, 30)
        : Array.from(
            new Set(
              input.targetCityIds
                .map((c) => normalizeCityIdForAudit(c))
                .filter((c) => c !== 'global' && /^[a-z0-9-]{2,100}$/.test(c))
            )
          ).slice(0, 30);

    if (input.actionType !== 'remove_local' && cleanCities.length === 0) {
      throw new Error('Selecione ao menos uma cidade autorizada no estado.');
    }

    const invalidCity = cleanCities.find((c) => extractStateUfFromCityId(c) !== cleanUf);
    if (invalidCity) {
      throw new Error(`A cidade ${invalidCity} não pertence ao estado ${cleanUf}.`);
    }

    const ref = doc(collection(db, 'admin_requests'));
    const cleanReason = input.reason?.trim().slice(0, 240);
    const payload: Record<string, unknown> = {
      actionType: input.actionType,
      requestedByUid: actor.uid,
      requestedByName: (actor.displayName.trim() || 'Admin Estadual').slice(0, 80),
      requestedByEmail: (actor.email || 'estadual@olhonarua.app').slice(0, 160),
      stateUF: cleanUf,
      targetUid: cleanUid,
      targetEmail: cleanEmail,
      targetDisplayName: cleanName,
      targetCityIds: cleanCities,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanReason) {
      payload.reason = cleanReason;
    }

    try {
      await setDoc(ref, payload);
      const verb =
        input.actionType === 'remove_local'
          ? 'remoção de Admin Local'
          : input.actionType === 'update_local'
            ? 'atualização de Admin Local'
            : 'adição de Admin Local';
      void this.recordAuditLog({
        action: 'admin_request_created',
        actorRole: 'state_admin',
        cityId: cleanCities[0] || 'global',
        stateUF: cleanUf,
        targetType: 'admin_request',
        targetId: ref.id,
        summary: `Solicitou ${verb}: ${cleanName} (${cleanUf})`,
      });
      return ref.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `admin_requests/${ref.id}`);
    }
  },

  async getAdminRequests(access: AdminAccessInfo | null): Promise<AdminOperatorRequest[]> {
    if (!access || access.role === 'regional_moderator') return [];
    const uid = auth.currentUser?.uid;
    if (access.role === 'state_admin' && !uid) return [];

    const path = 'admin_requests';
    const baseConstraints: QueryConstraint[] =
      access.role === 'state_admin' && uid ? [where('requestedByUid', '==', uid)] : [];

    try {
      const snap = await getDocs(
        query(collection(db, 'admin_requests'), ...baseConstraints, orderBy('createdAt', 'desc'), limit(60))
      );
      return snap.docs.map((d) =>
        mapAdminRequestDoc(d.id, d.data() as Record<string, unknown>)
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(
            query(collection(db, 'admin_requests'), ...baseConstraints, limit(60))
          );
          return fallbackSnap.docs
            .map((d) => mapAdminRequestDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async approveAdminRequest(
    req: AdminOperatorRequest,
    reviewer: UserProfile,
    reviewNote?: string
  ): Promise<void> {
    if (req.status !== 'pending') {
      throw new Error('Esta solicitação já foi analisada.');
    }

    const adminRef = doc(db, 'admins', req.targetUid);
    const reqRef = doc(db, 'admin_requests', req.id);
    const cleanNote = reviewNote?.trim().slice(0, 240);

    try {
      if (req.actionType === 'remove_local') {
        if (
          req.targetUid === BOOTSTRAP_SUPER_ADMIN_UID ||
          req.targetEmail.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL
        ) {
          throw new Error('A conta fundadora do sistema não pode ser removida.');
        }
        await deleteDoc(adminRef).catch(() => undefined);
      } else {
        const existingSnap = await getDoc(adminRef);
        const cleanCities = req.targetCityIds.filter((c) => /^[a-z0-9-]{2,100}$/.test(c));
        if (cleanCities.length === 0) {
          throw new Error('Solicitação sem municípios válidos para aplicar.');
        }
        if (existingSnap.exists()) {
          await updateDoc(adminRef, {
            email: req.targetEmail.slice(0, 160),
            displayName: req.targetDisplayName.slice(0, 80),
            role: 'regional_moderator',
            cityIds: cleanCities,
            stateUFs: [req.stateUF],
            stateUF: req.stateUF,
            teamManagementMode: deleteField(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(adminRef, {
            uid: req.targetUid,
            email: req.targetEmail.slice(0, 160),
            displayName: req.targetDisplayName.slice(0, 80),
            role: 'regional_moderator',
            cityIds: cleanCities,
            stateUFs: [req.stateUF],
            stateUF: req.stateUF,
            addedBy: req.requestedByUid,
            addedByName: req.requestedByName.slice(0, 80),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      const reqUpdate: Record<string, unknown> = {
        status: 'approved',
        reviewedByUid: reviewer.uid,
        reviewedByName: (reviewer.displayName.trim() || 'Super Admin').slice(0, 80),
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanNote) {
        reqUpdate.reviewNote = cleanNote;
      }

      await updateDoc(reqRef, reqUpdate);

      void this.recordAuditLog({
        action: 'admin_request_approved',
        actorRole: 'super_admin',
        cityId: req.targetCityIds[0] || 'global',
        stateUF: req.stateUF,
        targetType: 'admin_request',
        targetId: req.id,
        summary: `Aprovou solicitação (${req.actionType}) de ${req.requestedByName} para ${req.targetDisplayName} (${req.stateUF})`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `admin_requests/${req.id}`);
    }
  },

  async rejectAdminRequest(
    req: AdminOperatorRequest,
    reviewer: UserProfile,
    reviewNote?: string
  ): Promise<void> {
    if (req.status !== 'pending') {
      throw new Error('Esta solicitação já foi analisada.');
    }

    const reqRef = doc(db, 'admin_requests', req.id);
    const cleanNote = reviewNote?.trim().slice(0, 240);
    const reqUpdate: Record<string, unknown> = {
      status: 'rejected',
      reviewedByUid: reviewer.uid,
      reviewedByName: (reviewer.displayName.trim() || 'Super Admin').slice(0, 80),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNote) {
      reqUpdate.reviewNote = cleanNote;
    }

    try {
      await updateDoc(reqRef, reqUpdate);
      void this.recordAuditLog({
        action: 'admin_request_rejected',
        actorRole: 'super_admin',
        cityId: req.targetCityIds[0] || 'global',
        stateUF: req.stateUF,
        targetType: 'admin_request',
        targetId: req.id,
        summary: `Recusou solicitação (${req.actionType}) de ${req.requestedByName} para ${req.targetDisplayName} (${req.stateUF})`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `admin_requests/${req.id}`);
    }
  },

  async queryAuditLogs(options: AuditQueryOptions): Promise<AuditQueryResult> {
    const empty: AuditQueryResult = {
      logs: [],
      lastDoc: null,
      hasMore: false,
      usedFallback: false,
    };

    const { access } = options;
    if (!access) return empty;
    const pageSize = options.pageSize ?? 40;
    const cleanActorId = options.actorId?.trim() || '';
    const cleanStateUf =
      options.stateUF && /^[A-Z]{2}$/.test(options.stateUF.trim().toUpperCase())
        ? options.stateUF.trim().toUpperCase()
        : '';
    const cleanCityId =
      options.cityId && options.cityId !== 'ALL' ? options.cityId.trim().toLowerCase() : '';

    if (access.role === 'regional_moderator' && access.cityIds.length === 0) return empty;
    if (access.role === 'state_admin' && access.stateUFs.length === 0) return empty;
    if (
      access.role === 'state_admin' &&
      cleanStateUf &&
      !access.stateUFs.includes(cleanStateUf)
    ) {
      return empty;
    }
    if (
      access.role === 'regional_moderator' &&
      cleanCityId &&
      !access.cityIds.includes(cleanCityId)
    ) {
      return empty;
    }

    const baseConstraints: QueryConstraint[] = [];
    let needsClientStateFilter = false;
    let needsClientCityFilter = false;
    let needsClientActorFilter = false;

    if (access.role === 'super_admin') {
      if (cleanActorId && cleanCityId) {
        baseConstraints.push(where('actorId', '==', cleanActorId));
        needsClientCityFilter = true;
      } else if (cleanActorId && cleanStateUf) {
        baseConstraints.push(where('actorId', '==', cleanActorId));
        baseConstraints.push(where('stateUF', '==', cleanStateUf));
      } else if (cleanActorId) {
        baseConstraints.push(where('actorId', '==', cleanActorId));
      } else if (cleanCityId) {
        baseConstraints.push(where('cityId', '==', cleanCityId));
      } else if (cleanStateUf) {
        baseConstraints.push(where('stateUF', '==', cleanStateUf));
      }
    } else if (access.role === 'state_admin') {
      const targetUf =
        cleanStateUf || (access.stateUFs.length === 1 ? access.stateUFs[0] : '');

      if (targetUf) {
        baseConstraints.push(where('stateUF', '==', targetUf));
        if (cleanActorId) {
          baseConstraints.push(where('actorId', '==', cleanActorId));
          if (cleanCityId) needsClientCityFilter = true;
        } else if (cleanCityId) {
          baseConstraints.push(where('cityId', '==', cleanCityId));
        }
      } else {
        baseConstraints.push(where('stateUF', 'in', access.stateUFs.slice(0, 10)));
        if (cleanActorId) needsClientActorFilter = true;
        if (cleanCityId) needsClientCityFilter = true;
      }
    } else {
      if (cleanCityId) {
        baseConstraints.push(where('cityId', '==', cleanCityId));
      } else {
        baseConstraints.push(where('cityId', 'in', access.cityIds.slice(0, 10)));
      }
      if (cleanActorId) needsClientActorFilter = true;
      if (cleanStateUf) needsClientStateFilter = true;
    }

    const applyClientFilters = (list: AuditLogEntry[]): AuditLogEntry[] => {
      return list.filter((entry) => {
        if (needsClientActorFilter && cleanActorId && entry.actorId !== cleanActorId) {
          return false;
        }
        if (needsClientStateFilter && cleanStateUf) {
          const entryUf = entry.stateUF || extractStateUfFromCityId(entry.cityId);
          if (entryUf !== cleanStateUf) return false;
        }
        if (needsClientCityFilter && cleanCityId && entry.cityId !== cleanCityId) {
          return false;
        }
        return true;
      });
    };

    const indexedConstraints: QueryConstraint[] = [
      ...baseConstraints,
      orderBy('createdAt', 'desc'),
    ];
    if (options.cursor) {
      indexedConstraints.push(startAfter(options.cursor));
    }
    const fetchLimit =
      needsClientActorFilter || needsClientCityFilter || needsClientStateFilter
        ? Math.min(pageSize * 2, 100)
        : pageSize;
    indexedConstraints.push(limit(fetchLimit));

    const path = 'audit_logs';
    try {
      const snap = await getDocs(query(collection(db, 'audit_logs'), ...indexedConstraints));
      const mapped = snap.docs.map((d) =>
        mapAuditDoc(d.id, d.data() as Record<string, unknown>)
      );
      return {
        logs: applyClientFilters(mapped),
        lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        hasMore: snap.docs.length === fetchLimit,
        usedFallback: false,
      };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(
            query(collection(db, 'audit_logs'), ...baseConstraints, limit(120))
          );
          const sorted = fallbackSnap.docs
            .map((d) => mapAuditDoc(d.id, d.data() as Record<string, unknown>))
            .sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
          return {
            logs: applyClientFilters(sorted),
            lastDoc: null,
            hasMore: false,
            usedFallback: true,
          };
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getAuditLogs(access: AdminAccessInfo | null): Promise<AuditLogEntry[]> {
    const res = await this.queryAuditLogs({ access, pageSize: 80 });
    return res.logs;
  },

  async getRegisteredUsersTotal(): Promise<number> {
    const path = 'users';
    try {
      const snap = await getCountFromServer(collection(db, 'users'));
      return snap.data().count;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getRegisteredUsersRegionalCounts(filters: {
    stateUF?: string;
    cityId?: string;
  }): Promise<{ stateCount: number | null; cityCount: number | null }> {
    const path = 'users';
    const cleanState =
      filters.stateUF && /^[A-Z]{2}$/.test(filters.stateUF.trim().toUpperCase())
        ? filters.stateUF.trim().toUpperCase()
        : undefined;
    const cleanCity =
      filters.cityId && /^[a-z0-9-]{2,100}$/.test(filters.cityId.trim())
        ? filters.cityId.trim()
        : undefined;

    try {
      const usersCol = collection(db, 'users');
      const [stateSnap, citySnap] = await Promise.all([
        cleanState
          ? getCountFromServer(query(usersCol, where('homeState', '==', cleanState)))
          : Promise.resolve(null),
        cleanCity
          ? getCountFromServer(query(usersCol, where('homeCityId', '==', cleanCity)))
          : Promise.resolve(null),
      ]);

      return {
        stateCount: stateSnap ? stateSnap.data().count : null,
        cityCount: citySnap ? citySnap.data().count : null,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getGlobalReportsCount(): Promise<number> {
    const path = 'reports';
    try {
      const snap = await getCountFromServer(collection(db, 'reports'));
      return snap.data().count;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getCloudSponsors(cityId?: string): Promise<LocalSponsor[]> {
    const path = 'sponsors';
    const mapSponsors = (
      docs: Array<{ id: string; data: () => Record<string, unknown> }>
    ): LocalSponsor[] => docs.map((d) => mapSponsorDoc(d.id, d.data()));

    try {
      const q = cityId
        ? query(
            collection(db, 'sponsors'),
            where('cityId', '==', cityId),
            orderBy('createdAt', 'desc'),
            limit(30)
          )
        : query(collection(db, 'sponsors'), orderBy('createdAt', 'desc'), limit(40));

      const snap = await getDocs(q);
      return mapSponsors(snap.docs);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';

      if (cityId && code === 'failed-precondition') {
        try {
          const fallbackQuery = query(
            collection(db, 'sponsors'),
            where('cityId', '==', cityId),
            limit(30)
          );
          const fallbackSnap = await getDocs(fallbackQuery);
          return mapSponsors(fallbackSnap.docs);
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }

      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async createSponsor(input: SponsorInput, actorRole?: AdminRole): Promise<string> {
    const ref = doc(collection(db, 'sponsors'));
    const scopeType: SponsorScopeType = input.scopeType ?? 'neighborhood';
    const boostTier: SponsorBoostTier = input.boostTier ?? 'local_standard';
    const status: SponsorStatus = input.status ?? 'active';

    const cleanCityId =
      (scopeType === 'state' || scopeType === 'national') && !input.cityId.trim()
        ? 'global'
        : input.cityId.trim().slice(0, 100) || 'global';
    const cleanBusinessName = input.businessName.trim().slice(0, 80);
    const cleanNeighborhood = input.neighborhood.trim().slice(0, 80);

    const parsedNeighborhoods = parseNeighborhoodsInput(
      (input.targetNeighborhoods ?? []).join(','),
      cleanNeighborhood
    );
    const cleanUFs = Array.from(
      new Set(
        (input.targetStateUFs ?? [])
          .map((uf) => uf.trim().toUpperCase())
          .filter((uf) => /^[A-Z]{2}$/.test(uf))
      )
    ).slice(0, 27);
    const cleanCategories = Array.from(new Set(input.targetCategories ?? [])).slice(0, 8);
    const priorityWeight =
      typeof input.priorityWeight === 'number' && !Number.isNaN(input.priorityWeight)
        ? Math.max(0, Math.min(100, Math.round(input.priorityWeight)))
        : getDefaultBoostWeight(boostTier);

    const payload: Record<string, unknown> = {
      cityId: cleanCityId,
      scopeType,
      boostTier,
      priorityWeight,
      status,
      businessName: cleanBusinessName,
      segment: input.segment.trim().slice(0, 60),
      neighborhood: cleanNeighborhood,
      message: input.message.trim().slice(0, 300),
      contactLabel: input.contactLabel.trim().slice(0, 120),
      impressions: 0,
      clicks: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const cleanOfferText =
      typeof input.offerText === 'string' ? input.offerText.trim().slice(0, 200) : '';
    if (cleanOfferText) {
      payload.offerText = cleanOfferText;
    }

    if (input.cityState && /^[A-Z]{2}$/.test(input.cityState.trim().toUpperCase())) {
      payload.cityState = input.cityState.trim().toUpperCase();
    }
    if (scopeType === 'neighborhood' && parsedNeighborhoods.display.length > 0) {
      payload.targetNeighborhoods = parsedNeighborhoods.display;
      payload.neighborhoodKeys = parsedNeighborhoods.keys;
    } else if (scopeType === 'city' && parsedNeighborhoods.keys.length > 0) {
      payload.neighborhoodKeys = parsedNeighborhoods.keys;
    }
    if ((scopeType === 'state' || scopeType === 'national') && cleanUFs.length > 0) {
      payload.targetStateUFs = cleanUFs;
    }
    if (cleanCategories.length > 0) {
      payload.targetCategories = cleanCategories;
    }
    if (input.startsAt && input.startsAt.trim()) {
      payload.startsAt = input.startsAt.trim().slice(0, 40);
    }
    if (input.endsAt && input.endsAt.trim()) {
      payload.endsAt = input.endsAt.trim().slice(0, 40);
    }
    if (input.showCountdown === true) {
      payload.showCountdown = true;
    }
    if (input.isOfficialSponsor === true) {
      payload.isOfficialSponsor = true;
    }

    if (input.mediaType && input.mediaUrl && input.mediaUrl.trim()) {
      payload.mediaType = input.mediaType;
      payload.mediaUrl = input.mediaUrl.trim().slice(0, 320000);
    }
    if (input.logoUrl && input.logoUrl.trim()) {
      payload.logoUrl = input.logoUrl.trim().slice(0, 320000);
    }
    if (input.actionUrl && input.actionUrl.trim()) {
      payload.actionUrl = input.actionUrl.trim().slice(0, 500);
    }
    if (input.whatsappUrl && input.whatsappUrl.trim()) {
      payload.whatsappUrl = input.whatsappUrl.trim().slice(0, 500);
    }
    if (input.websiteUrl && input.websiteUrl.trim()) {
      payload.websiteUrl = input.websiteUrl.trim().slice(0, 500);
    }
    if (input.socialUrl && input.socialUrl.trim()) {
      payload.socialUrl = input.socialUrl.trim().slice(0, 500);
    }

    try {
      await setDoc(ref, payload);
      invalidateSponsorCache();
      void this.recordAuditLog({
        action: 'sponsor_created',
        actorRole,
        cityId: cleanCityId,
        stateUF: cleanUFs[0] || (typeof payload.cityState === 'string' ? payload.cityState : undefined),
        targetType: 'sponsor',
        targetId: ref.id,
        summary: `Campanha criada (${scopeType}/${boostTier}): ${cleanBusinessName}`,
      });
      return ref.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `sponsors/${ref.id}`);
    }
  },

  async updateSponsor(
    sponsorId: string,
    input: Partial<SponsorInput>,
    actorRole?: AdminRole
  ): Promise<void> {
    const path = `sponsors/${sponsorId}`;
    const ref = doc(db, 'sponsors', sponsorId);

    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    if (input.cityId !== undefined) payload.cityId = input.cityId.trim().slice(0, 100) || 'global';
    if (input.cityState !== undefined) {
      if (input.cityState && /^[A-Z]{2}$/.test(input.cityState.trim().toUpperCase())) {
        payload.cityState = input.cityState.trim().toUpperCase();
      } else {
        payload.cityState = deleteField();
      }
    }
    if (input.scopeType !== undefined) payload.scopeType = input.scopeType;
    if (input.boostTier !== undefined) payload.boostTier = input.boostTier;
    if (input.priorityWeight !== undefined) {
      if (typeof input.priorityWeight === 'number' && !Number.isNaN(input.priorityWeight)) {
        payload.priorityWeight = Math.max(0, Math.min(100, Math.round(input.priorityWeight)));
      } else {
        payload.priorityWeight = deleteField();
      }
    }
    if (input.status !== undefined) payload.status = input.status;

    if (input.targetNeighborhoods !== undefined) {
      if (input.targetNeighborhoods && input.targetNeighborhoods.length > 0) {
        const parsed = parseNeighborhoodsInput(input.targetNeighborhoods.join(','));
        payload.targetNeighborhoods = parsed.display;
        payload.neighborhoodKeys = parsed.keys;
      } else {
        payload.targetNeighborhoods = deleteField();
        payload.neighborhoodKeys =
          input.neighborhoodKeys && input.neighborhoodKeys.length > 0
            ? input.neighborhoodKeys
            : deleteField();
      }
    } else if (input.neighborhoodKeys !== undefined) {
      if (input.neighborhoodKeys && input.neighborhoodKeys.length > 0) {
        payload.neighborhoodKeys = input.neighborhoodKeys.slice(0, 30);
      } else {
        payload.neighborhoodKeys = deleteField();
      }
    }

    if (input.targetStateUFs !== undefined) {
      const cleanUFs = Array.from(
        new Set(
          (input.targetStateUFs ?? [])
            .map((uf) => uf.trim().toUpperCase())
            .filter((uf) => /^[A-Z]{2}$/.test(uf))
        )
      ).slice(0, 27);
      payload.targetStateUFs = cleanUFs.length > 0 ? cleanUFs : deleteField();
    }

    if (input.targetCategories !== undefined) {
      const cleanCategories = Array.from(new Set(input.targetCategories ?? [])).slice(0, 8);
      payload.targetCategories =
        cleanCategories.length > 0 ? cleanCategories : deleteField();
    }

    if (input.startsAt !== undefined) {
      payload.startsAt =
        input.startsAt && input.startsAt.trim()
          ? input.startsAt.trim().slice(0, 40)
          : deleteField();
    }
    if (input.endsAt !== undefined) {
      payload.endsAt =
        input.endsAt && input.endsAt.trim()
          ? input.endsAt.trim().slice(0, 40)
          : deleteField();
    }
    if (input.showCountdown !== undefined) {
      payload.showCountdown = input.showCountdown ? true : deleteField();
    }
    if (input.isOfficialSponsor !== undefined) {
      payload.isOfficialSponsor = input.isOfficialSponsor ? true : deleteField();
    }

    if (input.businessName !== undefined) {
      payload.businessName = input.businessName.trim().slice(0, 80);
    }
    if (input.segment !== undefined) payload.segment = input.segment.trim().slice(0, 60);
    if (input.neighborhood !== undefined) {
      payload.neighborhood = input.neighborhood.trim().slice(0, 80);
    }
    if (input.message !== undefined) payload.message = input.message.trim().slice(0, 300);
    if (input.offerText !== undefined) {
      const cleanOfferText =
        typeof input.offerText === 'string' ? input.offerText.trim().slice(0, 200) : '';
      payload.offerText = cleanOfferText ? cleanOfferText : deleteField();
    }
    if (input.contactLabel !== undefined) {
      payload.contactLabel = input.contactLabel.trim().slice(0, 120);
    }

    if (input.mediaType && input.mediaUrl && input.mediaUrl.trim()) {
      payload.mediaType = input.mediaType;
      payload.mediaUrl = input.mediaUrl.trim().slice(0, 320000);
    } else if (input.mediaType === null || input.mediaUrl === null) {
      payload.mediaType = deleteField();
      payload.mediaUrl = deleteField();
    }

    if (input.logoUrl && input.logoUrl.trim()) {
      payload.logoUrl = input.logoUrl.trim().slice(0, 320000);
    } else if (input.logoUrl === null || input.logoUrl === '') {
      payload.logoUrl = deleteField();
    }

    if (input.actionUrl && input.actionUrl.trim()) {
      payload.actionUrl = input.actionUrl.trim().slice(0, 500);
    } else if (input.actionUrl === null || input.actionUrl === '') {
      payload.actionUrl = deleteField();
    }

    if (input.whatsappUrl && input.whatsappUrl.trim()) {
      payload.whatsappUrl = input.whatsappUrl.trim().slice(0, 500);
    } else if (input.whatsappUrl === null || input.whatsappUrl === '') {
      payload.whatsappUrl = deleteField();
    }

    if (input.websiteUrl && input.websiteUrl.trim()) {
      payload.websiteUrl = input.websiteUrl.trim().slice(0, 500);
    } else if (input.websiteUrl === null || input.websiteUrl === '') {
      payload.websiteUrl = deleteField();
    }

    if (input.socialUrl && input.socialUrl.trim()) {
      payload.socialUrl = input.socialUrl.trim().slice(0, 500);
    } else if (input.socialUrl === null || input.socialUrl === '') {
      payload.socialUrl = deleteField();
    }

    try {
      await updateDoc(ref, payload);
      invalidateSponsorCache();
      void this.recordAuditLog({
        action: 'sponsor_updated',
        actorRole,
        cityId: input.cityId || 'global',
        stateUF:
          input.targetStateUFs?.[0] ||
          input.cityState ||
          undefined,
        targetType: 'sponsor',
        targetId: sponsorId,
        summary: `Campanha atualizada: ${input.businessName || sponsorId}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteSponsor(
    sponsorId: string,
    actorRole?: AdminRole,
    meta?: { cityId?: string; cityState?: string; businessName?: string }
  ): Promise<void> {
    const path = `sponsors/${sponsorId}`;
    const ref = doc(db, 'sponsors', sponsorId);
    try {
      await deleteDoc(ref);
      invalidateSponsorCache();
      void this.recordAuditLog({
        action: 'sponsor_deleted',
        actorRole,
        cityId: meta?.cityId,
        stateUF: meta?.cityState,
        targetType: 'sponsor',
        targetId: sponsorId,
        summary: `Anunciante removido: ${meta?.businessName || sponsorId}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async trackSponsorClick(sponsorId: string, currentClicks = 0): Promise<void> {
    if (IS_CLOUD_FUNCTIONS_ENABLED) {
      try {
        const callTrack = httpsCallable<{ sponsorId: string }, { ok: boolean }>(
          functions,
          'trackSponsorClick'
        );
        await callTrack({ sponsorId });
        return;
      } catch {
        // Fallback silently if callable fails during transition
      }
    }

    if (!auth.currentUser || !auth.currentUser.emailVerified) return;

    const ref = doc(db, 'sponsors', sponsorId);
    try {
      await updateDoc(ref, {
        clicks: currentClicks + 1,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking analytics call
    }
  },

  async getModerationQueue(access?: AdminAccessInfo | null): Promise<ModerationQueueItem[]> {
    const path = 'moderation_queue';
    try {
      let q;
      if (!access || access.role === 'super_admin') {
        q = query(
          collection(db, 'moderation_queue'),
          where('status', '==', 'pending'),
          limit(100)
        );
      } else if (access.role === 'state_admin') {
        if (access.stateUFs.length === 0) return [];
        q = query(
          collection(db, 'moderation_queue'),
          where('stateUF', 'in', access.stateUFs.slice(0, 10)),
          limit(100)
        );
      } else {
        if (access.cityIds.length === 0) return [];
        q = query(
          collection(db, 'moderation_queue'),
          where('cityId', 'in', access.cityIds.slice(0, 10)),
          limit(100)
        );
      }
      const snap = await getDocs(q);
      const items: ModerationQueueItem[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            reportId: String(data.reportId || d.id),
            targetType: data.targetType === 'pet_post' ? ('pet_post' as const) : ('report' as const),
            cityId: String(data.cityId || ''),
            reportTitle: String(data.reportTitle || 'Ocorrência sem título'),
            reportCategory: data.reportCategory as ReportCategory | 'Causa Animal',
            reportNeighborhood: String(data.reportNeighborhood || 'Centro'),
            flagsCount: Number(data.flagsCount || 1),
            lastReason: (data.lastReason as AbuseReason) || 'Outro',
            lastDetails: typeof data.lastDetails === 'string' && data.lastDetails ? data.lastDetails : undefined,
            status: (data.status as ModerationQueueStatus) || 'pending',
            createdAt: timestampToIso(data.createdAt) || new Date().toISOString(),
            updatedAt: timestampToIso(data.updatedAt) || new Date().toISOString(),
          };
        })
        .filter((item) => item.status === 'pending');

      return items.sort((a, b) => {
        if (b.flagsCount !== a.flagsCount) return b.flagsCount - a.flagsCount;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async dismissModerationItem(
    reportId: string,
    actorRole?: AdminRole,
    meta?: { cityId?: string; reportTitle?: string; targetType?: 'report' | 'pet_post' }
  ): Promise<void> {
    const path = `moderation_queue/${reportId}`;
    try {
      const patch: Record<string, unknown> = {
        status: 'dismissed',
        updatedAt: serverTimestamp(),
      };
      if (meta?.cityId) {
        patch.stateUF = extractStateUfFromCityId(meta.cityId);
      }
      await updateDoc(doc(db, 'moderation_queue', reportId), patch);
      const isPetTarget = meta?.targetType === 'pet_post';
      void this.recordAuditLog({
        action: isPetTarget ? 'pet_moderation_dismissed' : 'moderation_dismissed',
        actorRole,
        cityId: meta?.cityId,
        targetType: isPetTarget ? 'pet_post' : 'moderation',
        targetId: reportId,
        summary: `${isPetTarget ? 'Denúncia pet' : 'Denúncia'} arquivada sem punição: ${meta?.reportTitle || reportId}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async updateReportStatusAsAdmin(
    reportId: string,
    status: ReportStatus,
    actorRole?: AdminRole
  ): Promise<void> {
    const path = `reports/${reportId}`;
    const ref = doc(db, 'reports', reportId);
    const payload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
      resolvedAt: status === 'Resolvido' ? serverTimestamp() : deleteField(),
    };
    try {
      const snap = await getDoc(ref);
      const cityId = snap.exists() ? String(snap.data().cityId || '') : '';
      const reportTitle = snap.exists() ? String(snap.data().title || reportId) : reportId;
      await updateDoc(ref, payload);
      if (status === 'Resolvido') {
        void updateDoc(doc(db, 'moderation_queue', reportId), {
          status: 'resolved',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      if (cityId && !IS_CLOUD_FUNCTIONS_ENABLED) {
        void storageService.rebuildCityStatsFromCloud(cityId);
      }
      void this.recordAuditLog({
        action: 'report_status_updated',
        actorRole,
        cityId,
        targetType: 'report',
        targetId: reportId,
        summary: `Status alterado para "${status}" em: ${reportTitle}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async updateReportUrgencyAsAdmin(
    reportId: string,
    urgency: UrgencyLevel,
    actorRole?: AdminRole
  ): Promise<void> {
    const path = `reports/${reportId}`;
    const ref = doc(db, 'reports', reportId);
    try {
      const snap = await getDoc(ref);
      const cityId = snap.exists() ? String(snap.data().cityId || '') : '';
      const reportTitle = snap.exists() ? String(snap.data().title || reportId) : reportId;
      const previousUrgency = snap.exists() ? String(snap.data().urgency || 'Média') : 'Média';
      const reason = `Urgência recalibrada pela moderação (de ${previousUrgency} para ${urgency}).`.slice(
        0,
        160
      );

      await updateDoc(ref, {
        urgency,
        urgencyReason: reason,
        updatedAt: serverTimestamp(),
      });

      void this.recordAuditLog({
        action: 'report_urgency_updated',
        actorRole,
        cityId,
        targetType: 'report',
        targetId: reportId,
        summary: `Urgência ajustada para "${urgency}" (antes: ${previousUrgency}) em: ${reportTitle}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deleteReportAsAdmin(reportId: string, actorRole?: AdminRole): Promise<void> {
    const path = `reports/${reportId}`;
    const ref = doc(db, 'reports', reportId);
    try {
      const snap = await getDoc(ref);
      const cityId = snap.exists() ? String(snap.data().cityId || '') : '';
      const reportTitle = snap.exists() ? String(snap.data().title || reportId) : reportId;
      await deleteDoc(ref);
      void deleteDoc(doc(db, 'moderation_queue', reportId)).catch(() => undefined);
      if (cityId && !IS_CLOUD_FUNCTIONS_ENABLED) {
        void storageService.rebuildCityStatsFromCloud(cityId);
      }
      void this.recordAuditLog({
        action: 'report_deleted',
        actorRole,
        cityId,
        targetType: 'report',
        targetId: reportId,
        summary: `Ocorrência removida pela moderação: ${reportTitle}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async updatePetPostStatusAsAdmin(
    postId: string,
    status: PetPostStatus,
    actorRole?: AdminRole
  ): Promise<void> {
    const path = `pet_posts/${postId}`;
    const ref = doc(db, 'pet_posts', postId);
    try {
      const snap = await getDoc(ref);
      const cityId = snap.exists() ? String(snap.data().cityId || '') : '';
      const postTitle = snap.exists() ? String(snap.data().title || postId) : postId;
      await updateDoc(ref, {
        status,
        updatedAt: serverTimestamp(),
      });
      if (status === 'adopted' || status === 'rescued') {
        void updateDoc(doc(db, 'moderation_queue', postId), {
          status: 'resolved',
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      void this.recordAuditLog({
        action: 'pet_moderation_dismissed',
        actorRole,
        cityId,
        targetType: 'pet_post',
        targetId: postId,
        summary: `Status pet alterado para "${status}" pela moderação: ${postTitle}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async deletePetPostAsAdmin(postId: string, actorRole?: AdminRole): Promise<void> {
    const path = `pet_posts/${postId}`;
    const ref = doc(db, 'pet_posts', postId);
    try {
      const snap = await getDoc(ref);
      const cityId = snap.exists() ? String(snap.data().cityId || '') : '';
      const postTitle = snap.exists() ? String(snap.data().title || postId) : postId;
      await deleteDoc(ref);
      void deleteDoc(doc(db, 'moderation_queue', postId)).catch(() => undefined);
      void this.recordAuditLog({
        action: 'pet_post_deleted',
        actorRole,
        cityId,
        targetType: 'pet_post',
        targetId: postId,
        summary: `Publicação de Causa Animal removida pela moderação: ${postTitle}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async rebuildCityStats(cityId: string, actorRole?: AdminRole): Promise<CityStatsDocument> {
    const result = await storageService.rebuildCityStatsFromCloud(cityId);
    void this.recordAuditLog({
      action: 'city_stats_rebuilt',
      actorRole,
      cityId,
      targetType: 'city_stats',
      targetId: cityId,
      summary: `Estatísticas da cidade ${cityId} recalculadas (${result.total} relato(s))`,
    });
    return result;
  },

  async getCityAnalyticsReports(cityId: string): Promise<{
    resolvedReports: CivicReport[];
    powerOutageReports: CivicReport[];
  }> {
    const path = 'reports';
    const fetchWithFallback = async (
      indexedQ: Query<DocumentData>,
      fallbackQ: Query<DocumentData>
    ): Promise<CivicReport[]> => {
      try {
        const snap = await getDocs(indexedQ);
        return mapReportDocs(snap.docs).filter((r) => !r.retentionArchived);
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (code === 'failed-precondition') {
          const fallbackSnap = await getDocs(fallbackQ);
          return mapReportDocs(fallbackSnap.docs).filter((r) => !r.retentionArchived);
        }
        throw err;
      }
    };

    try {
      const resolvedQuery = query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('status', '==', 'Resolvido'),
        orderBy('resolvedAt', 'desc'),
        limit(200)
      );
      const resolvedFallback = query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('status', '==', 'Resolvido'),
        limit(200)
      );

      const outageQuery = query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('category', '==', 'Sem Energia'),
        orderBy('createdAt', 'desc'),
        limit(200)
      );
      const outageFallback = query(
        collection(db, 'reports'),
        where('cityId', '==', cityId),
        where('category', '==', 'Sem Energia'),
        limit(200)
      );

      const [resolvedReports, powerOutageReports] = await Promise.all([
        fetchWithFallback(resolvedQuery, resolvedFallback),
        fetchWithFallback(outageQuery, outageFallback),
      ]);

      return { resolvedReports, powerOutageReports };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  computePowerOutageNeighborhoodStats(reports: CivicReport[]): Array<{ neighborhood: string; count: number }> {
    const counts = new Map<string, number>();
    reports.forEach((r) => {
      if (r.category === 'Sem Energia') {
        const n = r.neighborhood || 'Centro';
        counts.set(n, (counts.get(n) ?? 0) + getReportAffectedStreetsCount(r));
      }
    });

    const list: Array<{ neighborhood: string; count: number }> = [];
    counts.forEach((count, neighborhood) => {
      list.push({ neighborhood, count });
    });
    return list.sort((a, b) => b.count - a.count);
  },

  computeCategoryResolutionTimes(reports: CivicReport[]): Array<{ category: string; avgDays: number; totalResolved: number }> {
    const categoryMap = new Map<string, { totalDays: number; count: number }>();

    reports.forEach((r) => {
      if (r.status === 'Resolvido') {
        const days = getDaysOpen(r.createdAt, r.resolution?.resolvedAt);
        const current = categoryMap.get(r.category) || { totalDays: 0, count: 0 };
        categoryMap.set(r.category, {
          totalDays: current.totalDays + days,
          count: current.count + 1,
        });
      }
    });

    const result: Array<{ category: string; avgDays: number; totalResolved: number }> = [];
    categoryMap.forEach((val, category) => {
      result.push({
        category,
        avgDays: Math.round((val.totalDays / val.count) * 10) / 10,
        totalResolved: val.count,
      });
    });
    return result.sort((a, b) => b.avgDays - a.avgDays);
  },

  async getConsolidatedCityStats(
    access: AdminAccessInfo | null
  ): Promise<GlobalCityStatsSummary> {
    const emptyBuckets: ResolutionBuckets = {
      under24h: 0,
      days1to7: 0,
      days7to30: 0,
      over30d: 0,
    };
    const emptySummary: GlobalCityStatsSummary = {
      citiesCount: 0,
      totalReports: 0,
      openCount: 0,
      awaitingCount: 0,
      resolvedCount: 0,
      avgResolutionDays: null,
      globalResolutionRate: 0,
      resolutionBuckets: emptyBuckets,
      topCities: [],
      categoryTotals: [],
    };

    if (!access) return emptySummary;
    if (access.role === 'regional_moderator' && access.cityIds.length === 0) {
      return emptySummary;
    }
    if (access.role === 'state_admin' && access.stateUFs.length === 0) {
      return emptySummary;
    }

    const path = 'city_stats';
    try {
      const q =
        access.role === 'super_admin'
          ? query(collection(db, 'city_stats'), orderBy('total', 'desc'), limit(100))
          : access.role === 'state_admin'
            ? query(
                collection(db, 'city_stats'),
                where('stateUF', 'in', access.stateUFs.slice(0, 10)),
                limit(100)
              )
            : query(
                collection(db, 'city_stats'),
                where('cityId', 'in', access.cityIds.slice(0, 10)),
                limit(50)
              );

      const snap = await getDocs(q);
      if (snap.empty) return emptySummary;

      let totalReports = 0;
      let openCount = 0;
      let awaitingCount = 0;
      let resolvedCount = 0;
      let totalResolutionDaysSum = 0;
      const bucketsSum: ResolutionBuckets = { ...emptyBuckets };

      const categoryTotalsMap = new Map<
        ReportCategory,
        { count: number; openCount: number; resolvedCount: number; resolutionDays: number }
      >();
      for (const cat of REPORT_CATEGORIES) {
        categoryTotalsMap.set(cat.id, {
          count: 0,
          openCount: 0,
          resolvedCount: 0,
          resolutionDays: 0,
        });
      }

      const topCities: GlobalCityStatsSummary['topCities'] = [];

      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        const cityId = String(d.cityId || docSnap.id);
        const stateUF =
          typeof d.stateUF === 'string' && d.stateUF
            ? d.stateUF.toUpperCase()
            : extractStateUfFromCityId(cityId);
        const cityName =
          typeof d.cityName === 'string' && d.cityName.trim()
            ? d.cityName.trim()
            : formatCityNameFallback(cityId);
        const cTotal = Math.max(0, Number(d.total || 0));
        const cOpen = Math.max(0, Number(d.openCount || 0));
        const cAwaiting = Math.max(0, Number(d.awaitingCount || 0));
        const cResolved = Math.max(0, Number(d.resolvedCount || 0));
        const cResDays = Math.max(0, Number(d.totalResolutionDays || 0));

        totalReports += cTotal;
        openCount += cOpen;
        awaitingCount += cAwaiting;
        resolvedCount += cResolved;
        totalResolutionDaysSum += cResDays;

        const cBuckets = sanitizeResolutionBuckets(d.resolutionBuckets);
        bucketsSum.under24h += cBuckets.under24h;
        bucketsSum.days1to7 += cBuckets.days1to7;
        bucketsSum.days7to30 += cBuckets.days7to30;
        bucketsSum.over30d += cBuckets.over30d;

        const rawCatTotals =
          d.categoryTotalCounts && typeof d.categoryTotalCounts === 'object'
            ? (d.categoryTotalCounts as Record<string, unknown>)
            : {};
        const rawCatOpens =
          d.categoryOpenCounts && typeof d.categoryOpenCounts === 'object'
            ? (d.categoryOpenCounts as Record<string, unknown>)
            : {};
        const rawCatResolved =
          d.categoryResolvedCounts && typeof d.categoryResolvedCounts === 'object'
            ? (d.categoryResolvedCounts as Record<string, unknown>)
            : {};
        const rawCatResDays =
          d.categoryResolutionDays && typeof d.categoryResolutionDays === 'object'
            ? sanitizeDecimalNumberMap(d.categoryResolutionDays)
            : {};

        for (const cat of REPORT_CATEGORIES) {
          const prev = categoryTotalsMap.get(cat.id) ?? {
            count: 0,
            openCount: 0,
            resolvedCount: 0,
            resolutionDays: 0,
          };
          const addTotal = Math.max(0, Number(rawCatTotals[cat.id] || 0));
          const addOpen = Math.max(0, Number(rawCatOpens[cat.id] || 0));
          const addResolved = Math.max(0, Number(rawCatResolved[cat.id] || 0));
          const addResDays = Math.max(0, Number(rawCatResDays[cat.id] || 0));
          categoryTotalsMap.set(cat.id, {
            count: prev.count + addTotal,
            openCount: prev.openCount + addOpen,
            resolvedCount: prev.resolvedCount + addResolved,
            resolutionDays: Math.round((prev.resolutionDays + addResDays) * 10) / 10,
          });
        }

        topCities.push({
          cityId,
          cityName,
          stateUF,
          total: cTotal,
          openCount: cOpen,
          awaitingCount: cAwaiting,
          resolvedCount: cResolved,
          resolutionRate: cTotal > 0 ? Math.round((cResolved / cTotal) * 100) : 0,
          avgResolutionDays:
            cResolved > 0 ? Math.round((cResDays / cResolved) * 10) / 10 : null,
          topNeighborhoodName:
            typeof d.topNeighborhoodName === 'string' && d.topNeighborhoodName
              ? d.topNeighborhoodName
              : undefined,
        });
      });

      topCities.sort((a, b) => b.total - a.total);

      const categoryTotals: GlobalCityStatsSummary['categoryTotals'] = REPORT_CATEGORIES.map(
        (cat) => {
          const stats = categoryTotalsMap.get(cat.id) ?? {
            count: 0,
            openCount: 0,
            resolvedCount: 0,
            resolutionDays: 0,
          };
          return {
            category: cat.id,
            count: stats.count,
            openCount: stats.openCount,
            resolvedCount: stats.resolvedCount,
            avgResolutionDays:
              stats.resolvedCount > 0
                ? Math.round((stats.resolutionDays / stats.resolvedCount) * 10) / 10
                : null,
            percentage: totalReports > 0 ? Math.round((stats.count / totalReports) * 100) : 0,
          };
        }
      )
        .filter((item) => item.count > 0)
        .sort((a, b) => b.count - a.count);

      return {
        citiesCount: topCities.length,
        totalReports,
        openCount,
        awaitingCount,
        resolvedCount,
        avgResolutionDays:
          resolvedCount > 0
            ? Math.round((totalResolutionDaysSum / resolvedCount) * 10) / 10
            : null,
        globalResolutionRate:
          totalReports > 0 ? Math.round((resolvedCount / totalReports) * 100) : 0,
        resolutionBuckets: bucketsSum,
        topCities,
        categoryTotals,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getStateStatsOverview(
    access: AdminAccessInfo | null
  ): Promise<StateStatsDocument[]> {
    if (!access) return [];
    if (access.role === 'regional_moderator') return [];
    if (access.role === 'state_admin' && access.stateUFs.length === 0) return [];

    const stateNameMap = new Map(BRAZIL_STATES.map((s) => [s.uf, s.name]));
    const mapIntRecord = (raw: unknown): Record<string, number> => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const res: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) res[k] = Math.round(num);
      }
      return res;
    };

    const mapStateDoc = (uf: string, d: Record<string, unknown>): StateStatsDocument => {
      const cleanUf = String(d.uf || uf).trim().toUpperCase();
      return {
        uf: cleanUf,
        stateName:
          typeof d.stateName === 'string' && d.stateName.trim()
            ? d.stateName.trim()
            : stateNameMap.get(cleanUf) || cleanUf,
        activeCitiesCount: Math.max(0, Math.round(Number(d.activeCitiesCount || 0))),
        total: Math.max(0, Math.round(Number(d.total || 0))),
        openCount: Math.max(0, Math.round(Number(d.openCount || 0))),
        awaitingCount: Math.max(0, Math.round(Number(d.awaitingCount || 0))),
        resolvedCount: Math.max(0, Math.round(Number(d.resolvedCount || 0))),
        totalResolutionDays: Math.max(0, Number(d.totalResolutionDays || 0)),
        resolutionBuckets: d.resolutionBuckets
          ? sanitizeResolutionBuckets(d.resolutionBuckets)
          : undefined,
        categoryTotalCounts: mapIntRecord(d.categoryTotalCounts),
        categoryOpenCounts: mapIntRecord(d.categoryOpenCounts),
        categoryResolvedCounts: mapIntRecord(d.categoryResolvedCounts),
        categoryResolutionDays: sanitizeDecimalNumberMap(d.categoryResolutionDays),
        updatedAt: timestampToIso(d.updatedAt),
      };
    };

    try {
      const docs: StateStatsDocument[] = [];
      if (access.role === 'super_admin') {
        const snap = await getDocs(query(collection(db, 'state_stats'), limit(27)));
        snap.docs.forEach((docSnap) => {
          docs.push(mapStateDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
      } else {
        const ufs = access.stateUFs.slice(0, 10);
        const snap = await getDocs(
          query(collection(db, 'state_stats'), where('uf', 'in', ufs), limit(10))
        );
        snap.docs.forEach((docSnap) => {
          docs.push(mapStateDoc(docSnap.id, docSnap.data() as Record<string, unknown>));
        });
      }

      if (docs.length > 0) {
        return docs.sort((a, b) => b.total - a.total);
      }
    } catch {
      // Fallback below: group directly from /city_stats
    }

    try {
      const citySnap =
        access.role === 'super_admin'
          ? await getDocs(query(collection(db, 'city_stats'), orderBy('total', 'desc'), limit(200)))
          : await getDocs(
              query(
                collection(db, 'city_stats'),
                where('stateUF', 'in', access.stateUFs.slice(0, 10)),
                limit(200)
              )
            );

      const grouped = new Map<string, StateStatsDocument>();
      citySnap.docs.forEach((docSnap) => {
        const d = docSnap.data() as Record<string, unknown>;
        const cityId = String(d.cityId || docSnap.id);
        const uf = (
          typeof d.stateUF === 'string' && d.stateUF
            ? d.stateUF
            : extractStateUfFromCityId(cityId)
        )
          .trim()
          .toUpperCase();
        if (!/^[A-Z]{2}$/.test(uf) || !stateNameMap.has(uf)) return;

        const existing = grouped.get(uf) ?? {
          uf,
          stateName: stateNameMap.get(uf) || uf,
          activeCitiesCount: 0,
          total: 0,
          openCount: 0,
          awaitingCount: 0,
          resolvedCount: 0,
          totalResolutionDays: 0,
          resolutionBuckets: { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 },
          categoryTotalCounts: {},
          categoryOpenCounts: {},
          categoryResolvedCounts: {},
          categoryResolutionDays: {},
        };

        const cTotal = Math.max(0, Math.round(Number(d.total || 0)));
        if (cTotal > 0) existing.activeCitiesCount += 1;
        existing.total += cTotal;
        existing.openCount += Math.max(0, Math.round(Number(d.openCount || 0)));
        existing.awaitingCount += Math.max(0, Math.round(Number(d.awaitingCount || 0)));
        existing.resolvedCount += Math.max(0, Math.round(Number(d.resolvedCount || 0)));
        existing.totalResolutionDays =
          Math.round((existing.totalResolutionDays + Math.max(0, Number(d.totalResolutionDays || 0))) * 10) /
          10;

        const buckets = sanitizeResolutionBuckets(d.resolutionBuckets);
        if (existing.resolutionBuckets) {
          existing.resolutionBuckets.under24h += buckets.under24h;
          existing.resolutionBuckets.days1to7 += buckets.days1to7;
          existing.resolutionBuckets.days7to30 += buckets.days7to30;
          existing.resolutionBuckets.over30d += buckets.over30d;
        }

        const addIntMap = (target: Record<string, number>, src: unknown) => {
          for (const [k, v] of Object.entries(mapIntRecord(src))) {
            target[k] = (target[k] ?? 0) + v;
          }
        };
        addIntMap(existing.categoryTotalCounts!, d.categoryTotalCounts);
        addIntMap(existing.categoryOpenCounts!, d.categoryOpenCounts);
        addIntMap(existing.categoryResolvedCounts!, d.categoryResolvedCounts);

        for (const [k, v] of Object.entries(sanitizeDecimalNumberMap(d.categoryResolutionDays))) {
          existing.categoryResolutionDays![k] =
            Math.round(((existing.categoryResolutionDays![k] ?? 0) + v) * 10) / 10;
        }

        grouped.set(uf, existing);
      });

      return Array.from(grouped.values()).sort((a, b) => b.total - a.total);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'city_stats');
    }
  },

  async getCitiesAnalyticsByState(options: {
    uf: string;
    access: AdminAccessInfo | null;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    pageSize?: number;
  }): Promise<StateCitiesAnalyticsPage> {
    const cleanUf = options.uf.trim().toUpperCase();
    const pageSize = Math.min(Math.max(options.pageSize ?? 20, 5), 50);
    const emptyPage: StateCitiesAnalyticsPage = {
      cities: [],
      lastDoc: null,
      hasMore: false,
      usedFallback: false,
    };

    if (!options.access || !/^[A-Z]{2}$/.test(cleanUf)) return emptyPage;
    if (options.access.role === 'regional_moderator') return emptyPage;
    if (options.access.role === 'state_admin' && !options.access.stateUFs.includes(cleanUf)) {
      return emptyPage;
    }

    const mapIntRecord = (raw: unknown): Record<string, number> => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const res: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) res[k] = Math.round(num);
      }
      return res;
    };

    const mapCityDoc = (docSnap: QueryDocumentSnapshot<DocumentData>): CityStatsDocument => {
      const d = docSnap.data() as Record<string, unknown>;
      const cityId = String(d.cityId || docSnap.id);
      return {
        cityId,
        stateUF:
          typeof d.stateUF === 'string' && d.stateUF
            ? d.stateUF.toUpperCase()
            : extractStateUfFromCityId(cityId),
        cityName:
          typeof d.cityName === 'string' && d.cityName.trim()
            ? d.cityName.trim()
            : formatCityNameFallback(cityId),
        total: Math.max(0, Math.round(Number(d.total || 0))),
        openCount: Math.max(0, Math.round(Number(d.openCount || 0))),
        awaitingCount: Math.max(0, Math.round(Number(d.awaitingCount || 0))),
        resolvedCount: Math.max(0, Math.round(Number(d.resolvedCount || 0))),
        totalResolutionDays: Math.max(0, Number(d.totalResolutionDays || 0)),
        topNeighborhoodName:
          typeof d.topNeighborhoodName === 'string' && d.topNeighborhoodName
            ? d.topNeighborhoodName
            : undefined,
        topNeighborhoodCount:
          typeof d.topNeighborhoodCount === 'number' ? d.topNeighborhoodCount : undefined,
        categoryTotalCounts: mapIntRecord(d.categoryTotalCounts),
        categoryOpenCounts: mapIntRecord(d.categoryOpenCounts),
        categoryResolvedCounts: mapIntRecord(d.categoryResolvedCounts),
        categoryResolutionDays: sanitizeDecimalNumberMap(d.categoryResolutionDays),
        resolutionBuckets: d.resolutionBuckets
          ? sanitizeResolutionBuckets(d.resolutionBuckets)
          : undefined,
        neighborhoodCounts: mapIntRecord(d.neighborhoodCounts),
        updatedAt: timestampToIso(d.updatedAt),
      };
    };

    try {
      const constraints: QueryConstraint[] = [
        where('stateUF', '==', cleanUf),
        orderBy('total', 'desc'),
        ...(options.cursor ? [startAfter(options.cursor)] : []),
        limit(pageSize + 1),
      ];
      const snap = await getDocs(query(collection(db, 'city_stats'), ...constraints));
      const hasMore = snap.docs.length > pageSize;
      const sliceDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
      return {
        cities: sliceDocs.map(mapCityDoc),
        lastDoc: sliceDocs.length > 0 ? sliceDocs[sliceDocs.length - 1] : null,
        hasMore,
        usedFallback: false,
      };
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        const snap = await getDocs(
          query(collection(db, 'city_stats'), where('stateUF', '==', cleanUf), limit(150))
        );
        const cities = snap.docs.map(mapCityDoc).sort((a, b) => b.total - a.total);
        return {
          cities,
          lastDoc: null,
          hasMore: false,
          usedFallback: true,
        };
      }
      handleFirestoreError(err, OperationType.LIST, 'city_stats');
    }
  },

  async rebuildStateStatsFromCloud(
    access: AdminAccessInfo | null,
    targetUf = 'ALL'
  ): Promise<StateStatsDocument[]> {
    if (!access || (access.role !== 'super_admin' && access.role !== 'state_admin')) {
      throw new Error('Acesso restrito ao Admin Central ou Admin Estadual.');
    }
    const cleanTarget = targetUf.trim().toUpperCase() || 'ALL';

    if (IS_CLOUD_FUNCTIONS_ENABLED) {
      try {
        const callRebuildState = httpsCallable<
          { uf?: string },
          { states?: StateStatsDocument[] }
        >(functions, 'rebuildStateStats');
        const response = await callRebuildState({ uf: cleanTarget });
        if (Array.isArray(response.data?.states)) {
          return response.data.states;
        }
      } catch {
        // Fallback client-side below when Cloud Function isn't deployed yet
      }
    }

    const stateNameMap = new Map(BRAZIL_STATES.map((s) => [s.uf, s.name]));
    const citySnap =
      cleanTarget !== 'ALL'
        ? await getDocs(
            query(collection(db, 'city_stats'), where('stateUF', '==', cleanTarget), limit(250))
          )
        : access.role === 'super_admin'
          ? await getDocs(query(collection(db, 'city_stats'), limit(250)))
          : await getDocs(
              query(
                collection(db, 'city_stats'),
                where('stateUF', 'in', access.stateUFs.slice(0, 10)),
                limit(250)
              )
            );

    const grouped = new Map<string, StateStatsDocument>();
    const mapIntRecord = (raw: unknown): Record<string, number> => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      const res: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) res[k] = Math.round(num);
      }
      return res;
    };

    citySnap.docs.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const cityId = String(d.cityId || docSnap.id);
      const uf = (
        typeof d.stateUF === 'string' && d.stateUF
          ? d.stateUF
          : extractStateUfFromCityId(cityId)
      )
        .trim()
        .toUpperCase();
      if (!/^[A-Z]{2}$/.test(uf) || !stateNameMap.has(uf)) return;
      if (access.role === 'state_admin' && !access.stateUFs.includes(uf)) return;

      const existing = grouped.get(uf) ?? {
        uf,
        stateName: stateNameMap.get(uf) || uf,
        activeCitiesCount: 0,
        total: 0,
        openCount: 0,
        awaitingCount: 0,
        resolvedCount: 0,
        totalResolutionDays: 0,
        resolutionBuckets: { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 },
        categoryTotalCounts: {},
        categoryOpenCounts: {},
        categoryResolvedCounts: {},
        categoryResolutionDays: {},
      };

      const cTotal = Math.max(0, Math.round(Number(d.total || 0)));
      if (cTotal > 0) existing.activeCitiesCount += 1;
      existing.total += cTotal;
      existing.openCount += Math.max(0, Math.round(Number(d.openCount || 0)));
      existing.awaitingCount += Math.max(0, Math.round(Number(d.awaitingCount || 0)));
      existing.resolvedCount += Math.max(0, Math.round(Number(d.resolvedCount || 0)));
      existing.totalResolutionDays =
        Math.round(
          (existing.totalResolutionDays + Math.max(0, Number(d.totalResolutionDays || 0))) * 10
        ) / 10;

      const buckets = sanitizeResolutionBuckets(d.resolutionBuckets);
      if (existing.resolutionBuckets) {
        existing.resolutionBuckets.under24h += buckets.under24h;
        existing.resolutionBuckets.days1to7 += buckets.days1to7;
        existing.resolutionBuckets.days7to30 += buckets.days7to30;
        existing.resolutionBuckets.over30d += buckets.over30d;
      }

      for (const [k, v] of Object.entries(mapIntRecord(d.categoryTotalCounts))) {
        existing.categoryTotalCounts![k] = (existing.categoryTotalCounts![k] ?? 0) + v;
      }
      for (const [k, v] of Object.entries(mapIntRecord(d.categoryOpenCounts))) {
        existing.categoryOpenCounts![k] = (existing.categoryOpenCounts![k] ?? 0) + v;
      }
      for (const [k, v] of Object.entries(mapIntRecord(d.categoryResolvedCounts))) {
        existing.categoryResolvedCounts![k] = (existing.categoryResolvedCounts![k] ?? 0) + v;
      }
      for (const [k, v] of Object.entries(sanitizeDecimalNumberMap(d.categoryResolutionDays))) {
        existing.categoryResolutionDays![k] =
          Math.round(((existing.categoryResolutionDays![k] ?? 0) + v) * 10) / 10;
      }

      grouped.set(uf, existing);
    });

    const savedStates: StateStatsDocument[] = [];
    for (const [uf, payload] of grouped.entries()) {
      await setDoc(doc(db, 'state_stats', uf), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      savedStates.push({
        ...payload,
        updatedAt: new Date().toISOString(),
      });
    }

    return savedStates.sort((a, b) => b.total - a.total);
  },

  exportAnalyticsCsv(params: {
    filename: string;
    headers: string[];
    rows: Array<Array<string | number | null | undefined>>;
  }): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const escapeCell = (val: string | number | null | undefined): string => {
      const raw = val === null || val === undefined ? '' : String(val);
      if (/[",\n\r;]/.test(raw)) {
        return `"${raw.replace(/"/g, '""')}"`;
      }
      return raw;
    };

    const lines = [
      params.headers.map(escapeCell).join(','),
      ...params.rows.map((row) => row.map(escapeCell).join(',')),
    ];
    const csvContent = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', params.filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async queryModerationReports(
    options: ModerationQueryOptions
  ): Promise<ModerationPageResult> {
    const emptyResult: ModerationPageResult = {
      reports: [],
      lastDoc: null,
      hasMore: false,
      usedFallback: false,
    };

    const { access, cityFilter, statusFilter, categoryFilter } = options;
    if (!access) return emptyResult;
    if (cityFilter !== 'ALL' && !this.canOperatorAccessCity(access, cityFilter)) {
      return emptyResult;
    }
    if (cityFilter === 'ALL' && access.role === 'regional_moderator' && access.cityIds.length === 0) {
      return emptyResult;
    }
    if (cityFilter === 'ALL' && access.role === 'state_admin' && access.stateUFs.length === 0) {
      return emptyResult;
    }

    const pageSize = options.pageSize ?? 20;
    const searchNorm = normalizeSearchText(options.searchText || '');

    const primaryConstraints: QueryConstraint[] = [];
    let serverAppliedStatus = false;
    let serverAppliedCategory = false;

    if (cityFilter !== 'ALL') {
      primaryConstraints.push(where('cityId', '==', cityFilter));
    } else if (access.role === 'state_admin') {
      primaryConstraints.push(where('cityState', 'in', access.stateUFs.slice(0, 10)));
    } else if (access.role === 'regional_moderator') {
      primaryConstraints.push(where('cityId', 'in', access.cityIds.slice(0, 10)));
    } else if (statusFilter !== 'Todos') {
      primaryConstraints.push(where('status', '==', statusFilter));
      serverAppliedStatus = true;
    } else if (categoryFilter !== 'Todas') {
      primaryConstraints.push(where('category', '==', categoryFilter));
      serverAppliedCategory = true;
    }

    const applyClientFilters = (list: CivicReport[]): CivicReport[] => {
      return list.filter((r) => {
        if (cityFilter !== 'ALL' && r.cityId !== cityFilter) return false;
        if (statusFilter !== 'Todos' && r.status !== statusFilter) return false;
        if (categoryFilter !== 'Todas' && r.category !== categoryFilter) return false;
        if (searchNorm) {
          const haystack = normalizeSearchText(
            `${r.title} ${r.neighborhood} ${r.address} ${r.cityName} ${r.cityId} ${r.category} ${r.authorName || ''}`
          );
          if (!haystack.includes(searchNorm)) return false;
        }
        return true;
      });
    };

    const hasClientSideFilter =
      Boolean(searchNorm) ||
      (statusFilter !== 'Todos' && !serverAppliedStatus) ||
      (categoryFilter !== 'Todas' && !serverAppliedCategory);

    const fetchLimit = hasClientSideFilter ? Math.min(pageSize * 2, 60) : pageSize;

    const indexedConstraints: QueryConstraint[] = [
      ...primaryConstraints,
      orderBy('createdAt', 'desc'),
    ];
    if (options.cursor) {
      indexedConstraints.push(startAfter(options.cursor));
    }
    indexedConstraints.push(limit(fetchLimit));

    const path = 'reports';
    try {
      const snap = await getDocs(query(collection(db, 'reports'), ...indexedConstraints));
      const mapped = mapReportDocs(snap.docs);
      const filtered = applyClientFilters(mapped);
      return {
        reports: filtered,
        lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        hasMore: snap.docs.length === fetchLimit,
        usedFallback: false,
      };
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';

      if (code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(
            query(collection(db, 'reports'), ...primaryConstraints, limit(120))
          );
          const sorted = mapReportDocs(fallbackSnap.docs).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          return {
            reports: applyClientFilters(sorted),
            lastDoc: null,
            hasMore: false,
            usedFallback: true,
          };
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }

      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getMyVerifiedAccount(uid: string): Promise<VerifiedAccount | null> {
    const cleanUid = uid.trim();
    if (!cleanUid) return null;
    try {
      const snap = await getDoc(doc(db, 'verified_accounts', cleanUid));
      if (!snap.exists()) {
        primeVerifiedAccountCache(cleanUid, null);
        return null;
      }
      const mapped = mapVerifiedAccountDoc(snap.id, snap.data() as Record<string, unknown>);
      primeVerifiedAccountCache(cleanUid, mapped);
      return mapped;
    } catch {
      return null;
    }
  },

  async getMyVerificationRequest(uid: string): Promise<VerificationRequest | null> {
    const cleanUid = uid.trim();
    if (!cleanUid) return null;
    try {
      const snap = await getDoc(doc(db, 'verification_requests', cleanUid));
      if (!snap.exists()) return null;
      return mapVerificationRequestDoc(snap.id, snap.data() as Record<string, unknown>);
    } catch {
      return null;
    }
  },

  async submitVerificationRequest(
    user: UserProfile,
    input: VerificationRequestSubmitInput
  ): Promise<VerificationRequest> {
    const cleanUid = user.uid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      throw new Error('Faça login com sua conta Google antes de solicitar verificação.');
    }
    const cleanEntity = input.entityName.trim().slice(0, 100);
    if (cleanEntity.length < 2) {
      throw new Error('Informe o nome oficial da prefeitura, ONG ou entidade (mínimo 2 caracteres).');
    }
    const cleanBadge = input.badgeLabel.trim().slice(0, 60);
    if (cleanBadge.length < 2) {
      throw new Error('Informe o texto do selo (ex.: Prefeitura Municipal, ONG Parceira).');
    }
    const cleanCityId = normalizeCityIdForAudit(input.cityId);
    if (cleanCityId === 'global' || !/^[a-z0-9-]{2,100}$/.test(cleanCityId)) {
      throw new Error('Selecione um município válido para vincular a solicitação.');
    }
    const cleanCityName = input.cityName.trim().slice(0, 80);
    const cleanCityState = input.cityState.trim().toUpperCase();
    if (cleanCityName.length < 2 || !/^[A-Z]{2}$/.test(cleanCityState)) {
      throw new Error('Informe cidade e UF válidos.');
    }
    const cleanDocInfo = input.documentInfo.trim().slice(0, 120);
    if (cleanDocInfo.length < 3) {
      throw new Error('Informe CNPJ, matrícula, CRMV/OAB ou documento de referência institucional.');
    }
    const cleanCode = (input.verificationCode || '').trim().toUpperCase();
    if (!/^OLHO-[0-9]{4}$/.test(cleanCode)) {
      throw new Error('Código de desafio inválido. Atualize a janela e tente novamente.');
    }
    const cleanPhotos = (input.documentPhotos || [])
      .map((item) => item.trim())
      .filter((item) => isSafeVerificationImageUrl(item))
      .slice(0, 2);
    if (cleanPhotos.length < 1) {
      throw new Error('Anexe pelo menos 1 foto legível de documento comprobatório junto ao código.');
    }
    const rawEvidence = (input.evidenceLink || '').trim();
    let cleanEvidence: string | undefined;
    if (rawEvidence) {
      cleanEvidence = sanitizeSafeEvidenceUrl(rawEvidence);
      if (!cleanEvidence) {
        throw new Error('O link comprobatório deve começar com https:// ou http://.');
      }
    }
    const cleanJustification = input.justification.trim().slice(0, 500);
    if (cleanJustification.length < 10) {
      throw new Error('Descreva brevemente sua atuação ou vínculo oficial (mínimo 10 caracteres).');
    }

    let cleanRequestedValidUntil: string | undefined;
    if (input.type === 'mandate') {
      const candidate = (input.requestedValidUntil || '').trim();
      const endDate = parseMandateDateToEndOfDay(candidate);
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(candidate) || !endDate || endDate.getTime() <= Date.now()) {
        throw new Error('Informe uma data futura válida para o término do mandato eletivo.');
      }
      cleanRequestedValidUntil = candidate;
    }

    const verifiedEmail = (auth.currentUser?.email || user.email || 'usuario@olhonarua.app')
      .trim()
      .slice(0, 160);

    const reqRef = doc(db, 'verification_requests', cleanUid);
    const path = `verification_requests/${cleanUid}`;
    try {
      const createPayload: Record<string, unknown> = {
        uid: cleanUid,
        requesterEmail: verifiedEmail,
        requesterName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
        type: input.type,
        entityName: cleanEntity,
        badgeLabel: cleanBadge,
        cityId: cleanCityId,
        cityName: cleanCityName,
        cityState: cleanCityState,
        documentInfo: cleanDocInfo,
        verificationCode: cleanCode,
        documentPhotos: cleanPhotos,
        justification: cleanJustification,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanEvidence) {
        createPayload.evidenceLink = cleanEvidence;
      }
      if (cleanRequestedValidUntil) {
        createPayload.requestedValidUntil = cleanRequestedValidUntil;
      }

      const existingSnap = await getDoc(reqRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as Record<string, unknown>;
        const existingStatus = resolveVerificationStatus(existingData.status);
        if (existingStatus === 'pending') {
          throw new Error('Você já possui uma solicitação em análise.');
        }
        if (existingStatus === 'approved') {
          const verifiedSnap = await getDoc(doc(db, 'verified_accounts', cleanUid));
          const activeAccount = verifiedSnap.exists()
            ? mapVerifiedAccountDoc(verifiedSnap.id, verifiedSnap.data() as Record<string, unknown>)
            : null;
          if (activeAccount && !isVerifiedAccountExpired(activeAccount)) {
            throw new Error('Sua conta já possui um selo verificado ativo.');
          }
          // Allow mandate renewal or re-application after revocation/expiration
          await deleteDoc(reqRef);
          await setDoc(reqRef, createPayload);
        } else {
          const resubmitPayload: Record<string, unknown> = {
            type: input.type,
            entityName: cleanEntity,
            badgeLabel: cleanBadge,
            cityId: cleanCityId,
            cityName: cleanCityName,
            cityState: cleanCityState,
            documentInfo: cleanDocInfo,
            requestedValidUntil: cleanRequestedValidUntil ?? deleteField(),
            verificationCode: cleanCode,
            documentPhotos: cleanPhotos,
            evidenceLink: cleanEvidence ?? deleteField(),
            justification: cleanJustification,
            status: 'pending',
            reviewedByUid: deleteField(),
            reviewedByName: deleteField(),
            reviewNote: deleteField(),
            reviewedAt: deleteField(),
            updatedAt: serverTimestamp(),
          };
          await updateDoc(reqRef, resubmitPayload);
        }
      } else {
        await setDoc(reqRef, createPayload);
      }

      const freshSnap = await getDoc(reqRef);
      if (freshSnap.exists()) {
        return mapVerificationRequestDoc(freshSnap.id, freshSnap.data() as Record<string, unknown>);
      }
      return {
        uid: cleanUid,
        requesterEmail: verifiedEmail,
        requesterName: user.displayName,
        type: input.type,
        entityName: cleanEntity,
        badgeLabel: cleanBadge,
        cityId: cleanCityId,
        cityName: cleanCityName,
        cityState: cleanCityState,
        documentInfo: cleanDocInfo,
        requestedValidUntil: cleanRequestedValidUntil,
        verificationCode: cleanCode,
        documentPhotos: cleanPhotos,
        evidenceLink: cleanEvidence,
        justification: cleanJustification,
        status: 'pending',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      if (error instanceof Error && !('code' in error)) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async getVerifiedAccounts(): Promise<VerifiedAccount[]> {
    const path = 'verified_accounts';
    try {
      const snap = await getDocs(
        query(collection(db, 'verified_accounts'), orderBy('verifiedAt', 'desc'), limit(120))
      );
      const accounts = snap.docs.map((d) =>
        mapVerifiedAccountDoc(d.id, d.data() as Record<string, unknown>)
      );
      primeVerifiedAccountsCache(accounts);
      return accounts;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(query(collection(db, 'verified_accounts'), limit(120)));
          const fallbackAccounts = fallbackSnap.docs
            .map((d) => mapVerifiedAccountDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => new Date(b.verifiedAt).getTime() - new Date(a.verifiedAt).getTime());
          primeVerifiedAccountsCache(fallbackAccounts);
          return fallbackAccounts;
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getVerificationRequests(): Promise<VerificationRequest[]> {
    const path = 'verification_requests';
    try {
      const snap = await getDocs(
        query(collection(db, 'verification_requests'), orderBy('updatedAt', 'desc'), limit(120))
      );
      return snap.docs.map((d) =>
        mapVerificationRequestDoc(d.id, d.data() as Record<string, unknown>)
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(
            query(collection(db, 'verification_requests'), limit(120))
          );
          return fallbackSnap.docs
            .map((d) => mapVerificationRequestDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async upsertVerifiedAccount(
    input: VerifiedAccountUpsertInput,
    actor: UserProfile,
    actorAccess?: AdminAccessInfo | null
  ): Promise<{ mode: 'created' | 'updated'; linkedAdmin: boolean }> {
    const actorRole = actorAccess?.role ?? 'super_admin';
    if (actorRole !== 'super_admin') {
      throw new Error('Apenas o Super Admin Nacional pode gerenciar selos verificados.');
    }

    const cleanUid = input.uid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      throw new Error('UID inválido. Informe o identificador exato da conta Google no sistema.');
    }
    const cleanEntity = input.entityName.trim().slice(0, 100);
    if (cleanEntity.length < 2) {
      throw new Error('Informe o nome da prefeitura, ONG ou entidade (mínimo 2 caracteres).');
    }
    const cleanBadge = input.badgeLabel.trim().slice(0, 60);
    if (cleanBadge.length < 2) {
      throw new Error('Informe o rótulo do selo (mínimo 2 caracteres).');
    }
    const cleanCityId = normalizeCityIdForAudit(input.cityId);
    if (cleanCityId === 'global' || !/^[a-z0-9-]{2,100}$/.test(cleanCityId)) {
      throw new Error('Selecione um município válido para a conta verificada.');
    }

    let validUntilTimestamp: Timestamp | null = null;
    if (input.type === 'mandate') {
      const endDate = parseMandateDateToEndOfDay(input.validUntil);
      if (!endDate || endDate.getTime() <= Date.now()) {
        throw new Error(
          'Contas de Mandato Eletivo exigem uma data futura válida de término do mandato.'
        );
      }
      validUntilTimestamp = Timestamp.fromDate(endDate);
    }

    const canLinkAdmin = input.type === 'municipal' && Boolean(input.grantRegionalAdmin);

    const verifiedRef = doc(db, 'verified_accounts', cleanUid);
    const path = `verified_accounts/${cleanUid}`;

    try {
      const existingSnap = await getDoc(verifiedRef);
      let mode: 'created' | 'updated' = 'created';

      if (existingSnap.exists()) {
        mode = 'updated';
        await updateDoc(verifiedRef, {
          type: input.type,
          entityName: cleanEntity,
          cityId: cleanCityId,
          badgeLabel: cleanBadge,
          validUntil: validUntilTimestamp ?? deleteField(),
        });
      } else {
        const createPayload: Record<string, unknown> = {
          uid: cleanUid,
          type: input.type,
          entityName: cleanEntity,
          cityId: cleanCityId,
          badgeLabel: cleanBadge,
          verifiedAt: serverTimestamp(),
        };
        if (validUntilTimestamp) {
          createPayload.validUntil = validUntilTimestamp;
        }
        await setDoc(verifiedRef, createPayload);
      }

      primeVerifiedAccountCache(cleanUid, {
        uid: cleanUid,
        type: input.type,
        badgeLabel: cleanBadge,
        cityId: cleanCityId,
        validUntilMs: validUntilTimestamp ? validUntilTimestamp.toMillis() : null,
      });

      let linkedAdmin = false;
      if (canLinkAdmin) {
        const cleanEmail = (input.email || '').trim().slice(0, 160);
        const cleanDisplayName = (input.displayName || cleanEntity).trim().slice(0, 80);
        if (!cleanEmail || !cleanEmail.includes('@')) {
          throw new Error(
            'Selo concedido, mas informe o e-mail da conta para vincular o acesso de Admin Local.'
          );
        }

        const adminRef = doc(db, 'admins', cleanUid);
        const existingAdmin = await getDoc(adminRef);
        if (existingAdmin.exists()) {
          const opData = existingAdmin.data() as Record<string, unknown>;
          const existingRole = resolveOperatorRole(opData.role);
          if (existingRole === 'regional_moderator') {
            const existingCities = Array.isArray(opData.cityIds)
              ? opData.cityIds.map((c) => String(c).trim()).filter(Boolean)
              : [];
            const mergedCities = Array.from(new Set([...existingCities, cleanCityId]));
            await this.upsertAdminOperator(
              {
                uid: cleanUid,
                email: cleanEmail,
                displayName: cleanDisplayName,
                role: 'regional_moderator',
                cityIds: mergedCities,
              },
              actor,
              actorAccess ?? 'super_admin'
            );
            linkedAdmin = true;
          }
        } else {
          await this.upsertAdminOperator(
            {
              uid: cleanUid,
              email: cleanEmail,
              displayName: cleanDisplayName,
              role: 'regional_moderator',
              cityIds: [cleanCityId],
            },
            actor,
            actorAccess ?? 'super_admin'
          );
          linkedAdmin = true;
        }
      }

      const typeLabel =
        input.type === 'municipal'
          ? 'Prefeitura/Órgão'
          : input.type === 'ngo'
            ? 'ONG'
            : input.type === 'mandate'
              ? 'Mandato Eletivo'
              : 'Especialista';

      void this.recordAuditLog({
        action: mode === 'created' ? 'verified_account_granted' : 'verified_account_updated',
        actorRole: 'super_admin',
        cityId: cleanCityId,
        stateUF: extractStateUfFromCityId(cleanCityId),
        targetType: 'verified_account',
        targetId: cleanUid,
        summary: `${mode === 'created' ? 'Selo concedido' : 'Selo atualizado'} (${typeLabel}): ${cleanEntity} [${cleanBadge}] em ${cleanCityId}${
          validUntilTimestamp ? ` (até ${toMandateDateInputValue(validUntilTimestamp.toDate().toISOString())})` : ''
        }${linkedAdmin ? ' + Admin Local' : ''}`,
      });

      return { mode, linkedAdmin };
    } catch (error) {
      if (error instanceof Error && !('code' in error)) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async revokeVerifiedAccount(
    account: VerifiedAccount,
    actorAccess?: AdminAccessInfo | null
  ): Promise<void> {
    if (actorAccess && actorAccess.role !== 'super_admin') {
      throw new Error('Apenas o Super Admin Nacional pode revogar selos verificados.');
    }
    const path = `verified_accounts/${account.uid}`;
    try {
      await deleteDoc(doc(db, 'verified_accounts', account.uid));
      primeVerifiedAccountCache(account.uid, null);
      void this.recordAuditLog({
        action: 'verified_account_revoked',
        actorRole: 'super_admin',
        cityId: account.cityId || 'global',
        stateUF: extractStateUfFromCityId(account.cityId || 'global'),
        targetType: 'verified_account',
        targetId: account.uid,
        summary: `Selo verificado revogado: ${account.entityName} [${account.badgeLabel}]`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async approveVerificationRequest(
    req: VerificationRequest,
    options: {
      badgeLabel?: string;
      validUntil?: string;
      grantRegionalAdmin?: boolean;
      reviewNote?: string;
    },
    reviewer: UserProfile,
    actorAccess?: AdminAccessInfo | null
  ): Promise<{ linkedAdmin: boolean }> {
    if (actorAccess && actorAccess.role !== 'super_admin') {
      throw new Error('Apenas o Super Admin Nacional pode aprovar solicitações de selo.');
    }
    if (req.status !== 'pending') {
      throw new Error('Esta solicitação já foi analisada.');
    }

    const finalBadge = (options.badgeLabel ?? req.badgeLabel).trim().slice(0, 60);
    if (finalBadge.length < 2) {
      throw new Error('Informe um rótulo de selo válido (mínimo 2 caracteres).');
    }

    const { linkedAdmin } = await this.upsertVerifiedAccount(
      {
        uid: req.uid,
        type: req.type,
        entityName: req.entityName,
        cityId: req.cityId,
        badgeLabel: finalBadge,
        validUntil:
          req.type === 'mandate'
            ? options.validUntil || req.requestedValidUntil || '2028-12-31'
            : undefined,
        grantRegionalAdmin: req.type === 'municipal' && Boolean(options.grantRegionalAdmin),
        email: req.requesterEmail,
        displayName: req.entityName || req.requesterName,
      },
      reviewer,
      actorAccess
    );

    const reqRef = doc(db, 'verification_requests', req.uid);
    const cleanNote = options.reviewNote?.trim().slice(0, 240);
    try {
      await updateDoc(reqRef, {
        status: 'approved',
        badgeLabel: finalBadge,
        documentPhotos: deleteField(),
        reviewedByUid: reviewer.uid,
        reviewedByName: (reviewer.displayName.trim() || 'Super Admin').slice(0, 80),
        reviewNote: cleanNote ? cleanNote : deleteField(),
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (Array.isArray(req.documentPhotos) && req.documentPhotos.length > 0) {
        await Promise.all(
          req.documentPhotos.map((url) => deleteStorageAssetByUrl(url))
        ).catch(() => undefined);
      }
      return { linkedAdmin };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `verification_requests/${req.uid}`);
    }
  },

  async rejectVerificationRequest(
    req: VerificationRequest,
    reviewer: UserProfile,
    reviewNote?: string,
    actorAccess?: AdminAccessInfo | null
  ): Promise<void> {
    if (actorAccess && actorAccess.role !== 'super_admin') {
      throw new Error('Apenas o Super Admin Nacional pode recusar solicitações de selo.');
    }
    if (req.status !== 'pending') {
      throw new Error('Esta solicitação já foi analisada.');
    }

    const cleanNote = reviewNote?.trim().slice(0, 240);
    const reqRef = doc(db, 'verification_requests', req.uid);
    try {
      await updateDoc(reqRef, {
        status: 'rejected',
        documentPhotos: deleteField(),
        reviewedByUid: reviewer.uid,
        reviewedByName: (reviewer.displayName.trim() || 'Super Admin').slice(0, 80),
        reviewNote: cleanNote ? cleanNote : deleteField(),
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (Array.isArray(req.documentPhotos) && req.documentPhotos.length > 0) {
        await Promise.all(
          req.documentPhotos.map((url) => deleteStorageAssetByUrl(url))
        ).catch(() => undefined);
      }

      void this.recordAuditLog({
        action: 'verification_request_rejected',
        actorRole: 'super_admin',
        cityId: req.cityId || 'global',
        stateUF: req.cityState || extractStateUfFromCityId(req.cityId || 'global'),
        targetType: 'verification_request',
        targetId: req.uid,
        summary: `Solicitação de selo recusada para ${req.entityName} (${req.cityName}/${req.cityState})${cleanNote ? ` — Motivo: ${cleanNote}` : ''}`,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `verification_requests/${req.uid}`);
    }
  },
};
