import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  startAfter,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AbuseReason,
  CityInfo,
  CommentReplyTarget,
  PetAgeGroup,
  PetCityStats,
  PetCityStatsDocument,
  PetComment,
  PetHousingType,
  PetInterest,
  PetInterestStatus,
  PetPost,
  PetPostStatus,
  PetPostType,
  PetRescueSituation,
  PetSize,
  PetSpecies,
  UserProfile,
  VerifiedAccountType,
} from '../types/report';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  acquireSharedListener,
  dedupeInFlight,
  executeWithResilience,
  isFirestoreBlocked,
  isQuotaResourceError,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';
import { deleteStorageAssetByUrl } from './imageService';
import { parseCitizenTierNumber } from '../utils/citizenBadges';
import { sanitizeReplyToTarget } from '../utils/commentThreads';
import { isClosedPetStatus } from '../constants/pets';
import {
  extractStateUfFromCityId,
  fetchVerifiedAccountPayload,
  storageService,
} from './storageService';

export interface CreatePetPostInput {
  postType: PetPostType;
  city: CityInfo;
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
}

export interface UpdatePetPostInput {
  neighborhood: string;
  species: PetSpecies;
  size: PetSize;
  ageGroup: PetAgeGroup;
  title: string;
  description: string;
  photoUrl: string;
  vaccinated?: boolean;
  neutered?: boolean;
  situation?: PetRescueSituation;
  referencePoint?: string;
  lat?: number;
  lng?: number;
}

export interface PetPostQueryFilters {
  postType?: PetPostType | 'all';
  status?: PetPostStatus | 'all';
  pageSize?: number;
}

export interface PetPostsPageUpdate {
  posts: PetPost[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

const DEFAULT_ADOPTION_DURATION_DAYS = 30;
const SESSION_SHARED_PET_POSTS_KEY = 'olhonarua_pet_shares_v1';
const DISCOVERY_PETS_CACHE_TTL_MS = 5 * 60 * 1000;
const discoveryPetsCache = new Map<
  string,
  { fetchedAt: number; posts: PetPost[]; hasSameStateMatches: boolean }
>();
const PET_POST_TYPE_VALUES: PetPostType[] = ['adoption', 'rescue'];
const PET_SPECIES_VALUES: PetSpecies[] = ['dog', 'cat', 'other'];
const PET_SIZE_VALUES: PetSize[] = ['small', 'medium', 'large'];
const PET_AGE_VALUES: PetAgeGroup[] = ['puppy', 'adult', 'senior'];
const PET_SITUATION_VALUES: PetRescueSituation[] = ['abandoned', 'injured', 'lost'];
const PET_HOUSING_VALUES: PetHousingType[] = [
  'house_yard',
  'screened_apartment',
  'farm',
  'other',
];

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) return value.trim();
  return new Date().toISOString();
}

function parsePetPostType(value: unknown): PetPostType {
  return PET_POST_TYPE_VALUES.includes(value as PetPostType)
    ? (value as PetPostType)
    : 'adoption';
}

function parsePetSpecies(value: unknown): PetSpecies {
  return PET_SPECIES_VALUES.includes(value as PetSpecies) ? (value as PetSpecies) : 'dog';
}

function parsePetSize(value: unknown): PetSize {
  return PET_SIZE_VALUES.includes(value as PetSize) ? (value as PetSize) : 'medium';
}

function parsePetAgeGroup(value: unknown): PetAgeGroup {
  return PET_AGE_VALUES.includes(value as PetAgeGroup) ? (value as PetAgeGroup) : 'adult';
}

function parsePetStatus(value: unknown, postType: PetPostType): PetPostStatus {
  if (postType === 'adoption') {
    return value === 'adopted' ? 'adopted' : 'available';
  }
  if (value === 'in_care' || value === 'rescued' || value === 'needs_help') {
    return value;
  }
  return 'needs_help';
}

function parsePetSituation(value: unknown): PetRescueSituation | undefined {
  return PET_SITUATION_VALUES.includes(value as PetRescueSituation)
    ? (value as PetRescueSituation)
    : undefined;
}

function parsePetHousingType(value: unknown): PetHousingType {
  return PET_HOUSING_VALUES.includes(value as PetHousingType)
    ? (value as PetHousingType)
    : 'other';
}

function parsePetInterestStatus(value: unknown): PetInterestStatus {
  if (
    value === 'pending' ||
    value === 'accepted' ||
    value === 'declined' ||
    value === 'withdrawn'
  ) {
    return value;
  }
  return 'pending';
}

export function isPetPostExpired(post: PetPost, referenceMs = Date.now()): boolean {
  if (post.postType !== 'adoption' || post.status !== 'available') return false;
  if (!post.adoptionExpiresAt) return false;
  const expiresMs = Date.parse(post.adoptionExpiresAt);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs < referenceMs;
}

export function mapPetPostDoc(id: string, data: Record<string, unknown>): PetPost {
  const postType = parsePetPostType(data.postType);
  return {
    id,
    postType,
    status: parsePetStatus(data.status, postType),
    cityId: String(data.cityId || ''),
    cityName: String(data.cityName || ''),
    cityState: String(data.cityState || ''),
    neighborhood: String(data.neighborhood || 'Centro'),
    species: parsePetSpecies(data.species),
    size: parsePetSize(data.size),
    ageGroup: parsePetAgeGroup(data.ageGroup),
    title: String(data.title || ''),
    description: String(data.description || ''),
    photoUrl: String(data.photoUrl || ''),
    vaccinated: typeof data.vaccinated === 'boolean' ? data.vaccinated : undefined,
    neutered: typeof data.neutered === 'boolean' ? data.neutered : undefined,
    adoptionExpiresAt:
      postType === 'adoption' && typeof data.adoptionExpiresAt === 'string'
        ? data.adoptionExpiresAt
        : undefined,
    situation: postType === 'rescue' ? parsePetSituation(data.situation) : undefined,
    referencePoint:
      postType === 'rescue' && typeof data.referencePoint === 'string' && data.referencePoint.trim()
        ? data.referencePoint.trim()
        : undefined,
    lat: postType === 'rescue' && typeof data.lat === 'number' ? data.lat : undefined,
    lng: postType === 'rescue' && typeof data.lng === 'number' ? data.lng : undefined,
    authorId: String(data.authorId || ''),
    authorName: String(data.authorName || 'Morador(a)'),
    authorPhotoUrl:
      typeof data.authorPhotoUrl === 'string' && data.authorPhotoUrl.trim()
        ? data.authorPhotoUrl
        : undefined,
    authorIsOfficial: data.authorIsOfficial === true ? true : undefined,
    authorOfficialRole:
      typeof data.authorOfficialRole === 'string' && data.authorOfficialRole.trim()
        ? data.authorOfficialRole
        : undefined,
    authorBadgeType:
      data.authorBadgeType === 'municipal' ||
      data.authorBadgeType === 'ngo' ||
      data.authorBadgeType === 'expert' ||
      data.authorBadgeType === 'mandate'
        ? data.authorBadgeType
        : undefined,
    authorTier: parseCitizenTierNumber(data.authorTier),
    commentsCount: Math.max(0, Math.trunc(Number(data.commentsCount || 0))),
    interestCount: Math.max(0, Math.trunc(Number(data.interestCount || 0))),
    supportCount: Math.max(0, Math.trunc(Number(data.supportCount || 0))),
    shareCount: Math.max(0, Math.trunc(Number(data.shareCount || 0))),
    comments: [],
    closedAt:
      data.closedAt instanceof Timestamp
        ? data.closedAt.toDate().toISOString()
        : typeof data.closedAt === 'string' && data.closedAt.trim()
          ? data.closedAt.trim()
          : undefined,
    mediaArchivedAt:
      data.mediaArchivedAt instanceof Timestamp
        ? data.mediaArchivedAt.toDate().toISOString()
        : typeof data.mediaArchivedAt === 'string' && data.mediaArchivedAt.trim()
          ? data.mediaArchivedAt.trim()
          : undefined,
    retentionArchived: data.retentionArchived === true ? true : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    editedAt: data.editedAt ? timestampToIso(data.editedAt) : undefined,
  };
}

export function mapPetCommentDoc(
  id: string,
  postId: string,
  data: Record<string, unknown>
): PetComment {
  return {
    id,
    postId: String(data.postId || postId),
    authorId: typeof data.authorId === 'string' ? data.authorId : undefined,
    author: String(data.authorName || 'Morador(a)'),
    authorPhotoUrl:
      typeof data.authorPhotoUrl === 'string' && data.authorPhotoUrl.trim()
        ? data.authorPhotoUrl
        : undefined,
    text: String(data.text || ''),
    isOfficial: data.isOfficial === true ? true : undefined,
    officialRole: typeof data.officialRole === 'string' ? data.officialRole : undefined,
    badgeType: (data.badgeType as VerifiedAccountType) || undefined,
    authorTier: parseCitizenTierNumber(data.authorTier),
    parentCommentId:
      typeof data.parentCommentId === 'string' && data.parentCommentId.trim()
        ? data.parentCommentId.trim()
        : undefined,
    replyToAuthorId:
      typeof data.replyToAuthorId === 'string' && data.replyToAuthorId.trim()
        ? data.replyToAuthorId.trim()
        : undefined,
    replyToAuthorName:
      typeof data.replyToAuthorName === 'string' && data.replyToAuthorName.trim()
        ? data.replyToAuthorName.trim()
        : undefined,
    createdAt: timestampToIso(data.createdAt),
  };
}

export function mapPetInterestDoc(id: string, data: Record<string, unknown>): PetInterest {
  return {
    id,
    postId: String(data.postId || ''),
    postAuthorId: String(data.postAuthorId || ''),
    postTitle: typeof data.postTitle === 'string' ? data.postTitle : undefined,
    postCityId: typeof data.postCityId === 'string' ? data.postCityId : undefined,
    postPhotoUrl: typeof data.postPhotoUrl === 'string' ? data.postPhotoUrl : undefined,
    applicantUid: String(data.applicantUid || id),
    applicantName: String(data.applicantName || 'Morador(a)'),
    applicantPhotoUrl:
      typeof data.applicantPhotoUrl === 'string' && data.applicantPhotoUrl.trim()
        ? data.applicantPhotoUrl
        : undefined,
    housingType: parsePetHousingType(data.housingType),
    message: String(data.message || ''),
    applicantContact:
      typeof data.applicantContact === 'string' && data.applicantContact.trim()
        ? data.applicantContact.trim()
        : undefined,
    status: parsePetInterestStatus(data.status),
    donorContact:
      typeof data.donorContact === 'string' && data.donorContact.trim()
        ? data.donorContact.trim()
        : undefined,
    donorReply:
      typeof data.donorReply === 'string' && data.donorReply.trim()
        ? data.donorReply.trim()
        : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function buildCityPetPostsConstraints(
  cityId: string,
  filters: PetPostQueryFilters,
  pageSize: number,
  cursorDoc?: QueryDocumentSnapshot<DocumentData> | Date
): QueryConstraint[] {
  const constraints: QueryConstraint[] = [where('cityId', '==', cityId)];
  if (filters.postType && filters.postType !== 'all') {
    constraints.push(where('postType', '==', filters.postType));
  }
  if (filters.status && filters.status !== 'all') {
    constraints.push(where('status', '==', filters.status));
  }
  constraints.push(orderBy('createdAt', 'desc'));
  if (cursorDoc) {
    constraints.push(
      startAfter(cursorDoc instanceof Date ? Timestamp.fromDate(cursorDoc) : cursorDoc)
    );
  }
  constraints.push(limit(pageSize));
  return constraints;
}

function applyClientFilterAndSort(
  list: PetPost[],
  filters: PetPostQueryFilters
): PetPost[] {
  return list
    .filter((post) => {
      if (filters.postType && filters.postType !== 'all' && post.postType !== filters.postType) {
        return false;
      }
      if (filters.status && filters.status !== 'all' && post.status !== filters.status) {
        return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export const petService = {
  subscribeToCityPetPosts(
    cityId: string,
    filters: PetPostQueryFilters,
    onUpdate: (page: PetPostsPageUpdate) => void,
    onError?: (err: unknown) => void
  ): Unsubscribe {
    const path = 'pet_posts';
    const pageSize = Math.max(5, Math.min(filters.pageSize ?? 20, 60));
    const listenerKey = `pet_posts:${cityId}:${filters.postType ?? 'all'}:${filters.status ?? 'all'}:${pageSize}`;

    return acquireSharedListener<PetPostsPageUpdate>(
      listenerKey,
      'petService.subscribeToCityPetPosts',
      (emit, emitError) => {
        const constraints = buildCityPetPostsConstraints(cityId, filters, pageSize);
        const indexedQuery = query(collection(db, 'pet_posts'), ...constraints);
        let fallbackUnsub: Unsubscribe | null = null;
        let disposed = false;

        const primaryUnsub = onSnapshot(
          indexedQuery,
          (snapshot) => {
            if (disposed) return;
            trackFirestoreDocsRead('petService.subscribeToCityPetPosts', snapshot.size);
            const mapped = snapshot.docs
              .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
              .filter((p) => !p.retentionArchived);
            if (
              mapped.length > 0 &&
              (!filters.postType || filters.postType === 'all') &&
              (!filters.status || filters.status === 'all')
            ) {
              firestoreCache.writeCityPetPosts(cityId, mapped);
            }
            emit({
              posts: mapped,
              lastDoc: snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null,
              hasMore: snapshot.docs.length === pageSize,
            });
          },
          (error) => {
            const code =
              typeof error === 'object' && error !== null && 'code' in error
                ? String((error as { code?: unknown }).code)
                : '';
            if (code === 'failed-precondition' && !disposed) {
              const fallbackQuery = query(
                collection(db, 'pet_posts'),
                where('cityId', '==', cityId),
                limit(40)
              );
              fallbackUnsub = onSnapshot(
                fallbackQuery,
                (snap) => {
                  if (disposed) return;
                  trackFirestoreDocsRead('petService.subscribeToCityPetPosts.fallback', snap.size);
                  const mapped = snap.docs
                    .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
                    .filter((p) => !p.retentionArchived);
                  emit({
                    posts: applyClientFilterAndSort(mapped, filters).slice(0, pageSize),
                    lastDoc: null,
                    hasMore: false,
                  });
                },
                (fallbackErr) => {
                  emitError(fallbackErr);
                }
              );
              return;
            }
            emitError(error);
          }
        );

        return () => {
          disposed = true;
          primaryUnsub();
          if (fallbackUnsub) fallbackUnsub();
        };
      },
      onUpdate,
      (error) => {
        if (onError) onError(error);
        else if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  getCachedCityPetPosts(
    cityId: string
  ): { posts: PetPost[]; cachedAt: number; isFresh: boolean } | null {
    const cleanCityId = cityId.trim();
    if (!cleanCityId) return null;
    const cached = firestoreCache.readCityPetPostsWithMeta(cleanCityId, true);
    if (!cached || cached.posts.length === 0) return null;
    return {
      posts: applyClientFilterAndSort(cached.posts, { postType: 'all', status: 'all' }),
      cachedAt: cached.cachedAt,
      isFresh: cached.isFresh,
    };
  },

  async fetchInitialCityPetPostsPage(
    cityId: string,
    filters: PetPostQueryFilters
  ): Promise<PetPostsPageUpdate> {
    const cleanCityId = cityId.trim();
    const pageSize = Math.max(5, Math.min(filters.pageSize ?? 20, 60));
    if (!cleanCityId) return { posts: [], lastDoc: null, hasMore: false };

    if (isFirestoreBlocked()) {
      const cached = this.getCachedCityPetPosts(cleanCityId);
      return {
        posts: cached ? applyClientFilterAndSort(cached.posts, filters) : [],
        lastDoc: null,
        hasMore: false,
      };
    }

    return dedupeInFlight(
      `initial_pets:${cleanCityId}:${filters.postType ?? 'all'}:${filters.status ?? 'all'}:${pageSize}`,
      'petService.fetchInitialCityPetPostsPage',
      async () => {
        try {
          const constraints = buildCityPetPostsConstraints(cleanCityId, filters, pageSize);
          const snap = await executeWithResilience(
            'petService.fetchInitialCityPetPostsPage',
            () => getDocs(query(collection(db, 'pet_posts'), ...constraints))
          );
          trackFirestoreDocsRead('petService.fetchInitialCityPetPostsPage', snap.size);
          const mapped = snap.docs
            .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
            .filter((p) => !p.retentionArchived);
          if (
            mapped.length > 0 &&
            (!filters.postType || filters.postType === 'all') &&
            (!filters.status || filters.status === 'all')
          ) {
            firestoreCache.writeCityPetPosts(cleanCityId, mapped);
          }
          return {
            posts: mapped,
            lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
            hasMore: snap.docs.length === pageSize,
          };
        } catch (error) {
          const code =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code)
              : '';
          if (code === 'failed-precondition') {
            try {
              const fallbackSnap = await executeWithResilience(
                'petService.fetchInitialCityPetPostsPage.fallback',
                () =>
                  getDocs(
                    query(
                      collection(db, 'pet_posts'),
                      where('cityId', '==', cleanCityId),
                      limit(40)
                    )
                  )
              );
              trackFirestoreDocsRead(
                'petService.fetchInitialCityPetPostsPage.fallback',
                fallbackSnap.size
              );
              const mapped = applyClientFilterAndSort(
                fallbackSnap.docs
                  .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
                  .filter((p) => !p.retentionArchived),
                filters
              ).slice(0, pageSize);
              if (
                mapped.length > 0 &&
                (!filters.postType || filters.postType === 'all') &&
                (!filters.status || filters.status === 'all')
              ) {
                firestoreCache.writeCityPetPosts(cleanCityId, mapped);
              }
              return {
                posts: mapped,
                lastDoc: null,
                hasMore: false,
              };
            } catch {
              // Fall through to cached fallback
            }
          }
          const cached = this.getCachedCityPetPosts(cleanCityId);
          return {
            posts: cached ? applyClientFilterAndSort(cached.posts, filters) : [],
            lastDoc: null,
            hasMore: false,
          };
        }
      }
    );
  },

  subscribeToNewPetPostsSince(
    cityId: string,
    sinceIso: string,
    onNewPosts: (posts: PetPost[]) => void,
    pageSize = 15
  ): Unsubscribe {
    const cleanCityId = cityId.trim();
    const sinceMs = Date.parse(sinceIso);
    if (!cleanCityId || !Number.isFinite(sinceMs) || isFirestoreBlocked()) {
      return () => undefined;
    }
    const safePageSize = Math.max(5, Math.min(30, pageSize));
    const sinceTs = Timestamp.fromMillis(sinceMs + 1);
    const listenerKey = `pet_posts_delta:${cleanCityId}:${sinceMs}:${safePageSize}`;

    return acquireSharedListener<PetPost[]>(
      listenerKey,
      'petService.subscribeToNewPetPostsSince',
      (emit, emitError) => {
        const deltaQuery = query(
          collection(db, 'pet_posts'),
          where('cityId', '==', cleanCityId),
          where('createdAt', '>', sinceTs),
          orderBy('createdAt', 'desc'),
          limit(safePageSize)
        );
        return onSnapshot(
          deltaQuery,
          (snapshot) => {
            if (snapshot.size > 0) {
              trackFirestoreDocsRead('petService.subscribeToNewPetPostsSince', snapshot.size);
            }
            const mapped = snapshot.docs
              .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
              .filter((p) => !p.retentionArchived);
            if (mapped.length > 0) {
              emit(mapped);
            }
          },
          (error) => emitError(error)
        );
      },
      onNewPosts,
      () => {
        // Non-blocking delta listener
      }
    );
  },

  async fetchMoreCityPetPosts(
    cityId: string,
    filters: PetPostQueryFilters,
    cursorDoc: QueryDocumentSnapshot<DocumentData> | Date
  ): Promise<PetPostsPageUpdate> {
    if (isFirestoreBlocked()) {
      return { posts: [], lastDoc: null, hasMore: false };
    }
    const path = 'pet_posts';
    const pageSize = Math.max(5, Math.min(filters.pageSize ?? 20, 60));
    try {
      const constraints = buildCityPetPostsConstraints(cityId, filters, pageSize, cursorDoc);
      const snap = await executeWithResilience('petService.fetchMoreCityPetPosts', () =>
        getDocs(query(collection(db, 'pet_posts'), ...constraints))
      );
      trackFirestoreDocsRead('petService.fetchMoreCityPetPosts', snap.size);
      return {
        posts: snap.docs
          .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
          .filter((p) => !p.retentionArchived),
        lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
        hasMore: snap.docs.length === pageSize,
      };
    } catch (error) {
      if (isQuotaResourceError(error)) {
        return { posts: [], lastDoc: null, hasMore: false };
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async getPetPostById(postId: string): Promise<PetPost | null> {
    const cleanId = postId.trim();
    if (!cleanId || isFirestoreBlocked()) return null;
    const path = `pet_posts/${cleanId}`;
    return dedupeInFlight(`pet:${cleanId}`, 'petService.getPetPostById', async () => {
      try {
        const snap = await executeWithResilience('petService.getPetPostById', () =>
          getDoc(doc(db, 'pet_posts', cleanId))
        );
        trackFirestoreDocsRead('petService.getPetPostById', 1);
        if (!snap.exists()) return null;
        return mapPetPostDoc(snap.id, snap.data() as Record<string, unknown>);
      } catch (error) {
        if (isQuotaResourceError(error)) return null;
        handleFirestoreError(error, OperationType.GET, path);
      }
    });
  },

  async fetchUserAuthoredPetPosts(uid: string, maxItems = 40): Promise<PetPost[]> {
    const cached = firestoreCache.readAuthoredPets(uid, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('petService.fetchUserAuthoredPetPosts');
      return cached.slice(0, maxItems);
    }
    if (isFirestoreBlocked()) return [];

    const path = 'pet_posts';
    return dedupeInFlight(
      `authored_pets:${uid}:${maxItems}`,
      'petService.fetchUserAuthoredPetPosts',
      async () => {
        try {
          try {
            const snap = await executeWithResilience('petService.fetchUserAuthoredPetPosts', () =>
              getDocs(
                query(
                  collection(db, 'pet_posts'),
                  where('authorId', '==', uid),
                  orderBy('createdAt', 'desc'),
                  limit(maxItems)
                )
              )
            );
            trackFirestoreDocsRead('petService.fetchUserAuthoredPetPosts', snap.size);
            const mapped = snap.docs.map((d) =>
              mapPetPostDoc(d.id, d.data() as Record<string, unknown>)
            );
            firestoreCache.writeAuthoredPets(uid, mapped);
            return mapped;
          } catch (err) {
            const code =
              typeof err === 'object' && err !== null && 'code' in err
                ? String((err as { code?: unknown }).code)
                : '';
            if (code !== 'failed-precondition') throw err;
            const fallbackSnap = await executeWithResilience(
              'petService.fetchUserAuthoredPetPosts.fallback',
              () =>
                getDocs(
                  query(collection(db, 'pet_posts'), where('authorId', '==', uid), limit(maxItems))
                )
            );
            trackFirestoreDocsRead('petService.fetchUserAuthoredPetPosts.fallback', fallbackSnap.size);
            const mapped = fallbackSnap.docs
              .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            firestoreCache.writeAuthoredPets(uid, mapped);
            return mapped;
          }
        } catch (error) {
          if (isQuotaResourceError(error)) return [];
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  async fetchMySubmittedPetInterests(uid: string, maxItems = 40): Promise<PetInterest[]> {
    const cached = firestoreCache.readSubmittedPetInterests(uid, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('petService.fetchMySubmittedPetInterests');
      return cached.slice(0, maxItems);
    }
    if (isFirestoreBlocked()) return [];

    const path = 'interests (collectionGroup)';
    return dedupeInFlight(
      `pet_interests:${uid}:${maxItems}`,
      'petService.fetchMySubmittedPetInterests',
      async () => {
        try {
          try {
            const snap = await executeWithResilience(
              'petService.fetchMySubmittedPetInterests',
              () =>
                getDocs(
                  query(
                    collectionGroup(db, 'interests'),
                    where('applicantUid', '==', uid),
                    orderBy('createdAt', 'desc'),
                    limit(maxItems)
                  )
                )
            );
            trackFirestoreDocsRead('petService.fetchMySubmittedPetInterests', snap.size);
            const mapped = snap.docs.map((d) =>
              mapPetInterestDoc(d.id, d.data() as Record<string, unknown>)
            );
            firestoreCache.writeSubmittedPetInterests(uid, mapped);
            return mapped;
          } catch (err) {
            const code =
              typeof err === 'object' && err !== null && 'code' in err
                ? String((err as { code?: unknown }).code)
                : '';
            if (code === 'failed-precondition') {
              try {
                const fallbackSnap = await executeWithResilience(
                  'petService.fetchMySubmittedPetInterests.fallback',
                  () =>
                    getDocs(
                      query(
                        collectionGroup(db, 'interests'),
                        where('applicantUid', '==', uid),
                        limit(maxItems)
                      )
                    )
                );
                trackFirestoreDocsRead(
                  'petService.fetchMySubmittedPetInterests.fallback',
                  fallbackSnap.size
                );
                const mapped = fallbackSnap.docs
                  .map((d) => mapPetInterestDoc(d.id, d.data() as Record<string, unknown>))
                  .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
                firestoreCache.writeSubmittedPetInterests(uid, mapped);
                return mapped;
              } catch {
                return [];
              }
            }
            throw err;
          }
        } catch (error) {
          if (isQuotaResourceError(error)) return [];
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  subscribeToPetComments(
    postId: string,
    onUpdate: (comments: PetComment[]) => void,
    maxComments = 50
  ): Unsubscribe {
    const path = `pet_posts/${postId}/comments`;
    return acquireSharedListener<PetComment[]>(
      `pet_comments:${postId}:${maxComments}`,
      'petService.subscribeToPetComments',
      (emit, emitError) => {
        const commentsQuery = query(
          collection(db, 'pet_posts', postId, 'comments'),
          orderBy('createdAt', 'asc'),
          limit(maxComments)
        );
        return onSnapshot(
          commentsQuery,
          (snapshot) => {
            trackFirestoreDocsRead('petService.subscribeToPetComments', snapshot.size);
            const list = snapshot.docs
              .map((d) => mapPetCommentDoc(d.id, postId, d.data() as Record<string, unknown>))
              .sort((a, b) => {
                if (a.isOfficial && !b.isOfficial) return -1;
                if (!a.isOfficial && b.isOfficial) return 1;
                return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
              });
            emit(list);
          },
          emitError
        );
      },
      onUpdate,
      (error) => {
        if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  subscribeToPostInterests(
    postId: string,
    postAuthorId: string,
    onUpdate: (interests: PetInterest[]) => void,
    onError?: (err: unknown) => void
  ): Unsubscribe {
    const path = `pet_posts/${postId}/interests`;
    return acquireSharedListener<PetInterest[]>(
      `pet_post_interests:${postId}:${postAuthorId}`,
      'petService.subscribeToPostInterests',
      (emit, emitError) => {
        const q = query(
          collection(db, 'pet_posts', postId, 'interests'),
          where('postAuthorId', '==', postAuthorId),
          limit(50)
        );
        return onSnapshot(
          q,
          (snapshot) => {
            trackFirestoreDocsRead('petService.subscribeToPostInterests', snapshot.size);
            const list = snapshot.docs
              .map((d) => mapPetInterestDoc(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            emit(list);
          },
          emitError
        );
      },
      onUpdate,
      (error) => {
        if (onError) onError(error);
        else if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.LIST, path);
        }
      }
    );
  },

  subscribeToMyPostInterest(
    postId: string,
    applicantUid: string,
    onUpdate: (interest: PetInterest | null) => void,
    onError?: (err: unknown) => void
  ): Unsubscribe {
    const path = `pet_posts/${postId}/interests/${applicantUid}`;
    return acquireSharedListener<PetInterest | null>(
      `pet_my_interest:${postId}:${applicantUid}`,
      'petService.subscribeToMyPostInterest',
      (emit, emitError) =>
        onSnapshot(
          doc(db, 'pet_posts', postId, 'interests', applicantUid),
          (snap) => {
            trackFirestoreDocsRead('petService.subscribeToMyPostInterest', 1);
            if (!snap.exists()) {
              emit(null);
              return;
            }
            emit(mapPetInterestDoc(snap.id, snap.data() as Record<string, unknown>));
          },
          emitError
        ),
      onUpdate,
      (error) => {
        if (onError) onError(error);
        else if (!isQuotaResourceError(error)) {
          handleFirestoreError(error, OperationType.GET, path);
        }
      }
    );
  },

  async createPetPost(
    input: CreatePetPostInput,
    user: UserProfile,
    options?: { isOperator?: boolean }
  ): Promise<string> {
    const cleanNeighborhood = input.neighborhood.trim().slice(0, 80);
    const cleanTitle = input.title.trim().slice(0, 100);
    const cleanDescription = input.description.trim().slice(0, 1000);
    const cleanPhotoUrl = input.photoUrl.trim();

    if (cleanNeighborhood.length < 2) {
      throw new Error('Informe o bairro antes de publicar na Causa Animal.');
    }
    if (cleanTitle.length < 3) {
      throw new Error('Informe um título curto com pelo menos 3 caracteres.');
    }
    if (cleanDescription.length < 1) {
      throw new Error('Descreva o pet ou a situação para ajudar a comunidade.');
    }
    if (!cleanPhotoUrl || cleanPhotoUrl.length > 320000) {
      throw new Error('Envie uma foto válida do animal (máximo 320 KB em fallback).');
    }
    if (input.postType === 'rescue' && !input.situation) {
      throw new Error('Selecione a situação do resgate (Abandonado, Ferido ou Perdido).');
    }

    const rateStep = await storageService.prepareCloudRateLimitStep(
      user.uid,
      'pets',
      user.email,
      Boolean(options?.isOperator)
    );

    const postRef = doc(collection(db, 'pet_posts'));
    const postId = postRef.id;
    const rateLimitRef = doc(db, 'users_private', user.uid, 'rate_limits', 'pets');
    const targetCityId = input.city.id.slice(0, 100);
    const verifiedInfo = await fetchVerifiedAccountPayload(user.uid, targetCityId).catch(() => null);

    const payload: Record<string, unknown> = {
      postType: input.postType,
      status: input.postType === 'adoption' ? 'available' : 'needs_help',
      cityId: targetCityId,
      cityName: input.city.name.trim().slice(0, 80),
      cityState: input.city.state.trim().slice(0, 4),
      neighborhood: cleanNeighborhood,
      species: input.species,
      size: input.size,
      ageGroup: input.ageGroup,
      title: cleanTitle,
      description: cleanDescription,
      photoUrl: cleanPhotoUrl,
      authorId: user.uid,
      authorName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
      commentsCount: 0,
      interestCount: 0,
      supportCount: 0,
      shareCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(verifiedInfo
        ? {
            authorIsOfficial: true,
            authorOfficialRole: verifiedInfo.officialRole,
            authorBadgeType: verifiedInfo.badgeType,
          }
        : {}),
    };

    if (typeof input.vaccinated === 'boolean') {
      payload.vaccinated = input.vaccinated;
    }
    if (typeof input.neutered === 'boolean') {
      payload.neutered = input.neutered;
    }
    if (user.photoUrl && user.photoUrl.length <= 45000) {
      payload.authorPhotoUrl = user.photoUrl;
    }

    if (input.postType === 'adoption') {
      // Strict Option B privacy: NEVER attach coordinates, referencePoint, or rescue situation on adoption posts
      const defaultExpiryIso = new Date(
        Date.now() + DEFAULT_ADOPTION_DURATION_DAYS * 86400_000
      ).toISOString();
      const rawExpiry = input.adoptionExpiresAt?.trim();
      payload.adoptionExpiresAt =
        rawExpiry && rawExpiry.length >= 10 && rawExpiry.length <= 40
          ? rawExpiry
          : defaultExpiryIso;
    } else {
      payload.situation = input.situation;
      const cleanRef = input.referencePoint?.trim().slice(0, 160);
      if (cleanRef) {
        payload.referencePoint = cleanRef;
      }
      if (
        typeof input.lat === 'number' &&
        Number.isFinite(input.lat) &&
        input.lat >= -90 &&
        input.lat <= 90 &&
        typeof input.lng === 'number' &&
        Number.isFinite(input.lng) &&
        input.lng >= -180 &&
        input.lng <= 180
      ) {
        payload.lat = input.lat;
        payload.lng = input.lng;
      }
    }

    const buildBatch = (includeRateLimit: boolean, includeVerifiedBadge: boolean) => {
      const b = writeBatch(db);
      if (includeRateLimit) {
        b.set(rateLimitRef, rateStep.payload);
      }
      const nextPayload = { ...payload };
      if (!includeVerifiedBadge) {
        delete nextPayload.authorIsOfficial;
        delete nextPayload.authorOfficialRole;
        delete nextPayload.authorBadgeType;
      }
      b.set(postRef, nextPayload);
      return b;
    };

    const isAdminUser =
      Boolean(options?.isOperator) || user.email?.toLowerCase() === 'hacker3d22@gmail.com';
    const getCode = (err: unknown): string =>
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';

    try {
      await buildBatch(true, Boolean(verifiedInfo)).commit();
      return postId;
    } catch (error) {
      if (getCode(error) === 'permission-denied') {
        if (isAdminUser) {
          try {
            await buildBatch(false, Boolean(verifiedInfo)).commit();
            return postId;
          } catch (adminErr) {
            if (getCode(adminErr) !== 'permission-denied') {
              handleFirestoreError(adminErr, OperationType.CREATE, `pet_posts/${postId}`);
            }
          }
        }
        if (verifiedInfo) {
          try {
            await buildBatch(!isAdminUser, false).commit();
            return postId;
          } catch (badgeErr) {
            handleFirestoreError(badgeErr, OperationType.CREATE, `pet_posts/${postId}`);
          }
        }
      }
      handleFirestoreError(error, OperationType.CREATE, `pet_posts/${postId}`);
    }
  },

  async updatePetPostStatus(
    postId: string,
    status: PetPostStatus,
    adoptionExpiresAt?: string
  ): Promise<void> {
    const path = `pet_posts/${postId}`;
    const isClosed = status === 'adopted' || status === 'rescued';
    const patch: Record<string, unknown> = {
      status,
      closedAt: isClosed ? serverTimestamp() : deleteField(),
      updatedAt: serverTimestamp(),
    };
    if (adoptionExpiresAt && adoptionExpiresAt.length >= 10 && adoptionExpiresAt.length <= 40) {
      patch.adoptionExpiresAt = adoptionExpiresAt;
    }
    try {
      await updateDoc(doc(db, 'pet_posts', postId), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async updateOwnPetPost(
    post: PetPost,
    input: UpdatePetPostInput,
    uid: string
  ): Promise<PetPost> {
    if (!post.authorId || post.authorId !== uid) {
      throw new Error('Somente quem publicou este anúncio pode editá-lo.');
    }
    if (isClosedPetStatus(post.status)) {
      throw new Error('Publicações já concluídas não podem ser editadas.');
    }

    const cleanNeighborhood = input.neighborhood.trim().slice(0, 80);
    const cleanTitle = input.title.trim().slice(0, 100);
    const cleanDescription = input.description.trim().slice(0, 1000);
    const cleanPhotoUrl = input.photoUrl.trim();

    if (cleanNeighborhood.length < 2) {
      throw new Error('Informe o bairro antes de salvar as alterações.');
    }
    if (cleanTitle.length < 3) {
      throw new Error('Informe um título curto com pelo menos 3 caracteres.');
    }
    if (cleanDescription.length < 1) {
      throw new Error('Descreva o pet ou a situação para ajudar a comunidade.');
    }
    if (!cleanPhotoUrl || cleanPhotoUrl.length > 320000) {
      throw new Error('Mantenha ou envie uma foto válida do animal.');
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      neighborhood: cleanNeighborhood,
      species: input.species,
      size: input.size,
      ageGroup: input.ageGroup,
      title: cleanTitle,
      description: cleanDescription,
      photoUrl: cleanPhotoUrl,
      editedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (typeof input.vaccinated === 'boolean') {
      patch.vaccinated = input.vaccinated;
    }
    if (typeof input.neutered === 'boolean') {
      patch.neutered = input.neutered;
    }

    let nextSituation: PetRescueSituation | undefined;
    let nextReferencePoint: string | undefined;
    let nextLat: number | undefined;
    let nextLng: number | undefined;

    if (post.postType === 'rescue') {
      nextSituation = input.situation ?? post.situation ?? 'abandoned';
      patch.situation = nextSituation;

      const cleanRef = input.referencePoint?.trim().slice(0, 160);
      if (cleanRef) {
        patch.referencePoint = cleanRef;
        nextReferencePoint = cleanRef;
      } else if (post.referencePoint) {
        patch.referencePoint = deleteField();
      }

      if (
        typeof input.lat === 'number' &&
        Number.isFinite(input.lat) &&
        input.lat >= -90 &&
        input.lat <= 90 &&
        typeof input.lng === 'number' &&
        Number.isFinite(input.lng) &&
        input.lng >= -180 &&
        input.lng <= 180
      ) {
        patch.lat = input.lat;
        patch.lng = input.lng;
        nextLat = input.lat;
        nextLng = input.lng;
      } else {
        if (typeof post.lat === 'number') patch.lat = deleteField();
        if (typeof post.lng === 'number') patch.lng = deleteField();
      }
    }

    const updatedPost: PetPost = {
      ...post,
      neighborhood: cleanNeighborhood,
      species: input.species,
      size: input.size,
      ageGroup: input.ageGroup,
      title: cleanTitle,
      description: cleanDescription,
      photoUrl: cleanPhotoUrl,
      vaccinated:
        typeof input.vaccinated === 'boolean' ? input.vaccinated : post.vaccinated,
      neutered: typeof input.neutered === 'boolean' ? input.neutered : post.neutered,
      situation: post.postType === 'rescue' ? nextSituation : undefined,
      referencePoint: post.postType === 'rescue' ? nextReferencePoint : undefined,
      lat: post.postType === 'rescue' ? nextLat : undefined,
      lng: post.postType === 'rescue' ? nextLng : undefined,
      updatedAt: nowIso,
      editedAt: nowIso,
    };

    const path = `pet_posts/${post.id}`;
    try {
      await updateDoc(doc(db, 'pet_posts', post.id), patch);
      if (post.photoUrl && post.photoUrl !== cleanPhotoUrl) {
        void deleteStorageAssetByUrl(post.photoUrl);
      }
      return updatedPost;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async fetchPetCityStatsOnce(
    cityId: string,
    forceRefresh = false
  ): Promise<PetCityStatsDocument | null> {
    const cleanCityId = cityId.trim();
    if (!cleanCityId || !/^[a-z0-9-]{2,100}$/.test(cleanCityId)) {
      return null;
    }

    if (!forceRefresh) {
      const cached = firestoreCache.readPetCityStats(cleanCityId, isFirestoreBlocked());
      if (cached) {
        trackFirestoreCacheHit('petService.fetchPetCityStatsOnce');
        return cached;
      }
    }

    if (isFirestoreBlocked()) {
      return firestoreCache.readPetCityStats(cleanCityId, true);
    }

    return dedupeInFlight(
      `pet_city_stats:${cleanCityId}`,
      'petService.fetchPetCityStatsOnce',
      async () => {
        try {
          const snap = await executeWithResilience('petService.fetchPetCityStatsOnce', () =>
            getDoc(doc(db, 'pet_city_stats', cleanCityId))
          );
          trackFirestoreDocsRead('petService.fetchPetCityStatsOnce', 1);
          if (!snap.exists()) return null;
          const d = snap.data() as Record<string, unknown>;
          const rescueCountsRaw =
            d.rescueNeighborhoodCounts && typeof d.rescueNeighborhoodCounts === 'object'
              ? (d.rescueNeighborhoodCounts as Record<string, unknown>)
              : {};
          const rescueNeighborhoodCounts: Record<string, number> = {};
          for (const [k, v] of Object.entries(rescueCountsRaw)) {
            const n = Math.max(0, Math.round(Number(v || 0)));
            if (k.trim() && n > 0) rescueNeighborhoodCounts[k.trim()] = n;
          }

          const mapped: PetCityStatsDocument = {
            cityId: String(d.cityId || cleanCityId),
            stateUF: typeof d.stateUF === 'string' ? d.stateUF : undefined,
            totalPosts: Math.max(0, Math.round(Number(d.totalPosts || 0))),
            adoptionTotal: Math.max(0, Math.round(Number(d.adoptionTotal || 0))),
            adoptionAvailable: Math.max(0, Math.round(Number(d.adoptionAvailable || 0))),
            adoptionCompleted: Math.max(0, Math.round(Number(d.adoptionCompleted || 0))),
            totalAdoptionDays: Math.max(0, Number(d.totalAdoptionDays || 0)),
            rescueTotal: Math.max(0, Math.round(Number(d.rescueTotal || 0))),
            rescueActive: Math.max(0, Math.round(Number(d.rescueActive || 0))),
            rescueCompleted: Math.max(0, Math.round(Number(d.rescueCompleted || 0))),
            totalRescueDays: Math.max(0, Number(d.totalRescueDays || 0)),
            topRescueNeighborhoodName:
              typeof d.topRescueNeighborhoodName === 'string'
                ? d.topRescueNeighborhoodName
                : undefined,
            topRescueNeighborhoodCount:
              typeof d.topRescueNeighborhoodCount === 'number'
                ? Math.max(0, Math.round(d.topRescueNeighborhoodCount))
                : undefined,
            rescueNeighborhoodCounts,
            updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
          };
          firestoreCache.writePetCityStats(cleanCityId, mapped);
          return mapped;
        } catch {
          return firestoreCache.readPetCityStats(cleanCityId, true);
        }
      }
    );
  },

  subscribeToPetCityStats(
    cityId: string,
    onUpdate: (doc: PetCityStatsDocument | null) => void
  ): Unsubscribe {
    const cleanCityId = cityId.trim();
    if (!cleanCityId || !/^[a-z0-9-]{2,100}$/.test(cleanCityId)) {
      onUpdate(null);
      return () => undefined;
    }

    const cached = firestoreCache.readPetCityStats(cleanCityId, true);
    if (cached) {
      onUpdate(cached);
    }

    return acquireSharedListener<PetCityStatsDocument | null>(
      `pet_city_stats:${cleanCityId}`,
      'petService.subscribeToPetCityStats',
      (emit, emitError) =>
        onSnapshot(
          doc(db, 'pet_city_stats', cleanCityId),
          (snap) => {
            trackFirestoreDocsRead('petService.subscribeToPetCityStats', 1);
            if (!snap.exists()) {
              emit(null);
              return;
            }
            const d = snap.data() as Record<string, unknown>;
            const rescueCountsRaw =
              d.rescueNeighborhoodCounts && typeof d.rescueNeighborhoodCounts === 'object'
                ? (d.rescueNeighborhoodCounts as Record<string, unknown>)
                : {};
            const rescueNeighborhoodCounts: Record<string, number> = {};
            for (const [k, v] of Object.entries(rescueCountsRaw)) {
              const n = Math.max(0, Math.round(Number(v || 0)));
              if (k.trim() && n > 0) rescueNeighborhoodCounts[k.trim()] = n;
            }

            const mapped: PetCityStatsDocument = {
              cityId: String(d.cityId || cleanCityId),
              stateUF: typeof d.stateUF === 'string' ? d.stateUF : undefined,
              totalPosts: Math.max(0, Math.round(Number(d.totalPosts || 0))),
              adoptionTotal: Math.max(0, Math.round(Number(d.adoptionTotal || 0))),
              adoptionAvailable: Math.max(0, Math.round(Number(d.adoptionAvailable || 0))),
              adoptionCompleted: Math.max(0, Math.round(Number(d.adoptionCompleted || 0))),
              totalAdoptionDays: Math.max(0, Number(d.totalAdoptionDays || 0)),
              rescueTotal: Math.max(0, Math.round(Number(d.rescueTotal || 0))),
              rescueActive: Math.max(0, Math.round(Number(d.rescueActive || 0))),
              rescueCompleted: Math.max(0, Math.round(Number(d.rescueCompleted || 0))),
              totalRescueDays: Math.max(0, Number(d.totalRescueDays || 0)),
              topRescueNeighborhoodName:
                typeof d.topRescueNeighborhoodName === 'string'
                  ? d.topRescueNeighborhoodName
                  : undefined,
              topRescueNeighborhoodCount:
                typeof d.topRescueNeighborhoodCount === 'number'
                  ? Math.max(0, Math.round(d.topRescueNeighborhoodCount))
                  : undefined,
              rescueNeighborhoodCounts,
              updatedAt: d.updatedAt ? timestampToIso(d.updatedAt) : undefined,
            };
            firestoreCache.writePetCityStats(cleanCityId, mapped);
            emit(mapped);
          },
          emitError
        ),
      onUpdate,
      () => {
        onUpdate(firestoreCache.readPetCityStats(cleanCityId, true));
      }
    );
  },

  petCityStatsDocToPetCityStats(docData: PetCityStatsDocument): PetCityStats {
    const adoptionRate =
      docData.adoptionTotal > 0
        ? Math.round((docData.adoptionCompleted / docData.adoptionTotal) * 100)
        : 0;
    const avgAdoptionDays =
      docData.adoptionCompleted > 0
        ? Math.round((docData.totalAdoptionDays / docData.adoptionCompleted) * 10) / 10
        : null;
    const rescueRate =
      docData.rescueTotal > 0
        ? Math.round((docData.rescueCompleted / docData.rescueTotal) * 100)
        : 0;
    const avgRescueDays =
      docData.rescueCompleted > 0
        ? Math.round((docData.totalRescueDays / docData.rescueCompleted) * 10) / 10
        : null;

    let topRescueNeighborhood: { name: string; count: number } | null = null;
    if (docData.topRescueNeighborhoodName && (docData.topRescueNeighborhoodCount ?? 0) > 0) {
      topRescueNeighborhood = {
        name: docData.topRescueNeighborhoodName,
        count: docData.topRescueNeighborhoodCount ?? 0,
      };
    } else if (docData.rescueNeighborhoodCounts) {
      for (const [name, count] of Object.entries(docData.rescueNeighborhoodCounts)) {
        if (!topRescueNeighborhood || count > topRescueNeighborhood.count) {
          topRescueNeighborhood = { name, count };
        }
      }
    }

    return {
      totalPosts: docData.totalPosts,
      adoptionTotal: docData.adoptionTotal,
      adoptionAvailable: docData.adoptionAvailable,
      adoptionCompleted: docData.adoptionCompleted,
      adoptionRate,
      avgAdoptionDays,
      rescueTotal: docData.rescueTotal,
      rescueActive: docData.rescueActive,
      rescueCompleted: docData.rescueCompleted,
      rescueRate,
      avgRescueDays,
      topRescueNeighborhood,
    };
  },

  computePetCityStatsFromPosts(posts: PetPost[]): PetCityStats {
    let adoptionTotal = 0;
    let adoptionAvailable = 0;
    let adoptionCompleted = 0;
    let totalAdoptionDays = 0;
    let rescueTotal = 0;
    let rescueActive = 0;
    let rescueCompleted = 0;
    let totalRescueDays = 0;
    const rescueNeighborhoods: Record<string, number> = {};

    const getDays = (createdIso: string, closedIso?: string) => {
      const start = Date.parse(createdIso);
      const end = closedIso ? Date.parse(closedIso) : Date.now();
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
      return Math.min(3650, Math.round(((end - start) / 86400_000) * 10) / 10);
    };

    for (const post of posts) {
      if (post.retentionArchived) continue;
      if (post.postType === 'adoption') {
        adoptionTotal += 1;
        if (post.status === 'adopted') {
          adoptionCompleted += 1;
          totalAdoptionDays += getDays(post.createdAt, post.closedAt ?? post.updatedAt);
        } else {
          adoptionAvailable += 1;
        }
      } else {
        rescueTotal += 1;
        if (post.status === 'rescued') {
          rescueCompleted += 1;
          totalRescueDays += getDays(post.createdAt, post.closedAt ?? post.updatedAt);
        } else {
          rescueActive += 1;
        }
        const n = (post.neighborhood || 'Centro').trim();
        if (n) {
          rescueNeighborhoods[n] = (rescueNeighborhoods[n] ?? 0) + 1;
        }
      }
    }

    let topRescueNeighborhood: { name: string; count: number } | null = null;
    for (const [name, count] of Object.entries(rescueNeighborhoods)) {
      if (!topRescueNeighborhood || count > topRescueNeighborhood.count) {
        topRescueNeighborhood = { name, count };
      }
    }

    return {
      totalPosts: adoptionTotal + rescueTotal,
      adoptionTotal,
      adoptionAvailable,
      adoptionCompleted,
      adoptionRate: adoptionTotal > 0 ? Math.round((adoptionCompleted / adoptionTotal) * 100) : 0,
      avgAdoptionDays:
        adoptionCompleted > 0
          ? Math.round((totalAdoptionDays / adoptionCompleted) * 10) / 10
          : null,
      rescueTotal,
      rescueActive,
      rescueCompleted,
      rescueRate: rescueTotal > 0 ? Math.round((rescueCompleted / rescueTotal) * 100) : 0,
      avgRescueDays:
        rescueCompleted > 0 ? Math.round((totalRescueDays / rescueCompleted) * 10) / 10 : null,
      topRescueNeighborhood,
    };
  },

  async renewAdoptionPost(postId: string, days = DEFAULT_ADOPTION_DURATION_DAYS): Promise<void> {
    const nextExpiryIso = new Date(Date.now() + days * 86400_000).toISOString();
    return this.updatePetPostStatus(postId, 'available', nextExpiryIso);
  },

  async deletePetPost(post: PetPost): Promise<void> {
    const path = `pet_posts/${post.id}`;
    try {
      const petRef = doc(db, 'pet_posts', post.id);
      const groupRefs: Array<ReturnType<typeof doc>> = [];

      const modRef = doc(db, 'moderation_queue', post.id);
      const modSnap = await getDoc(modRef).catch(() => null);
      if (modSnap?.exists()) {
        groupRefs.push(modRef);
      }

      const [interestsSnap, commentsSnap, supportsSnap] = await Promise.all([
        getDocs(collection(db, 'pet_posts', post.id, 'interests')).catch(() => null),
        getDocs(collection(db, 'pet_posts', post.id, 'comments')).catch(() => null),
        getDocs(collection(db, 'pet_posts', post.id, 'supports')).catch(() => null),
      ]);

      interestsSnap?.docs.forEach((d) => {
        if (groupRefs.length < 440) groupRefs.push(d.ref);
      });
      commentsSnap?.docs.forEach((d) => {
        if (groupRefs.length < 440) groupRefs.push(d.ref);
      });
      supportsSnap?.docs.forEach((d) => {
        if (groupRefs.length < 440) groupRefs.push(d.ref);
      });

      if (groupRefs.length > 0) {
        const batch = writeBatch(db);
        groupRefs.forEach((ref) => batch.delete(ref));
        batch.delete(petRef);
        await batch.commit();
      } else {
        await deleteDoc(petRef);
      }

      void deleteStorageAssetByUrl(post.photoUrl);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },

  async loadUserSupportedPetIds(uid: string): Promise<string[]> {
    const cached = firestoreCache.readSupportedPetIds(uid, isFirestoreBlocked());
    if (cached) {
      trackFirestoreCacheHit('petService.loadUserSupportedPetIds');
      return cached;
    }
    if (isFirestoreBlocked()) return [];

    const path = `users_private/${uid}/pet_supports`;
    return dedupeInFlight(`pet_supports:${uid}`, 'petService.loadUserSupportedPetIds', async () => {
      try {
        const q = query(
          collection(db, 'users_private', uid, 'pet_supports'),
          where('uid', '==', uid),
          limit(500)
        );
        const snap = await executeWithResilience('petService.loadUserSupportedPetIds', () =>
          getDocs(q)
        );
        trackFirestoreDocsRead('petService.loadUserSupportedPetIds', snap.size);
        const ids = snap.docs.map((d) => d.id);
        firestoreCache.writeSupportedPetIds(uid, ids);
        return ids;
      } catch (error) {
        if (isQuotaResourceError(error)) {
          return firestoreCache.readSupportedPetIds(uid, true) || [];
        }
        handleFirestoreError(error, OperationType.LIST, path);
      }
    });
  },

  async toggleSupportPetPost(
    post: PetPost,
    uid: string,
    _currentlySupported: boolean
  ): Promise<{ supported: boolean; supportCount: number }> {
    const postRef = doc(db, 'pet_posts', post.id);
    const supportRef = doc(db, 'pet_posts', post.id, 'supports', uid);
    const privateSupportRef = doc(db, 'users_private', uid, 'pet_supports', post.id);

    try {
      return await runTransaction(db, async (tx) => {
        const [postSnap, supportSnap] = await Promise.all([
          tx.get(postRef),
          tx.get(supportRef),
        ]);

        if (!postSnap.exists()) {
          throw new Error('Esta publicação não está mais disponível.');
        }

        const fresh = postSnap.data() as Record<string, unknown>;
        const status = String(fresh.status || '');
        if (status === 'adopted' || status === 'rescued') {
          throw new Error('Esta publicação já foi encerrada.');
        }

        const currentCount = Math.max(0, Math.trunc(Number(fresh.supportCount || 0)));
        const alreadySupported = supportSnap.exists();

        if (alreadySupported) {
          const nextCount = Math.max(0, currentCount - 1);
          tx.delete(supportRef);
          tx.delete(privateSupportRef);
          tx.update(postRef, {
            supportCount: nextCount,
            updatedAt: serverTimestamp(),
          });
          return { supported: false, supportCount: nextCount };
        }

        const nextCount = currentCount + 1;
        tx.set(supportRef, {
          uid,
          postId: post.id,
          createdAt: serverTimestamp(),
        });
        tx.set(privateSupportRef, {
          uid,
          postId: post.id,
          createdAt: serverTimestamp(),
        });
        tx.update(postRef, {
          supportCount: nextCount,
          updatedAt: serverTimestamp(),
        });
        return { supported: true, supportCount: nextCount };
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Esta publicação') || error.message.includes('já foi encerrada'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, `pet_posts/${post.id}/supports/${uid}`);
    }
  },

  async trackPetPostShare(postId: string): Promise<number | null> {
    if (!auth.currentUser) return null;

    let trackedIds: string[] = [];
    try {
      if (typeof window !== 'undefined') {
        const raw = window.sessionStorage.getItem(SESSION_SHARED_PET_POSTS_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(parsed)) {
          trackedIds = parsed.filter((id): id is string => typeof id === 'string');
        }
      }
    } catch {
      trackedIds = [];
    }

    if (trackedIds.includes(postId)) {
      return null;
    }

    try {
      const postRef = doc(db, 'pet_posts', postId);
      const nextCount = await runTransaction(db, async (tx) => {
        const snap = await tx.get(postRef);
        if (!snap.exists()) return null;
        const fresh = snap.data() as Record<string, unknown>;
        const updated = Math.max(0, Math.trunc(Number(fresh.shareCount || 0))) + 1;
        tx.update(postRef, {
          shareCount: updated,
          updatedAt: serverTimestamp(),
        });
        return updated;
      });

      try {
        if (typeof window !== 'undefined' && nextCount !== null) {
          const nextIds = [...trackedIds, postId].slice(-60);
          window.sessionStorage.setItem(SESSION_SHARED_PET_POSTS_KEY, JSON.stringify(nextIds));
        }
      } catch {
        // Ignore sessionStorage restrictions
      }

      return nextCount;
    } catch {
      return null;
    }
  },

  async addPetComment(
    post: PetPost,
    user: UserProfile,
    text: string,
    options?: { isOperator?: boolean; replyTo?: CommentReplyTarget }
  ): Promise<void> {
    const cleanText = text.trim().slice(0, 500);
    if (!cleanText) {
      throw new Error('Escreva uma dúvida ou comentário antes de enviar.');
    }

    const isOperator = Boolean(options?.isOperator);
    const cleanReply = sanitizeReplyToTarget(options?.replyTo);

    const rateStep = await storageService.prepareCloudRateLimitStep(
      user.uid,
      'comments',
      user.email,
      isOperator
    );

    const postRef = doc(db, 'pet_posts', post.id);
    const commentRef = doc(collection(db, 'pet_posts', post.id, 'comments'));
    const rateLimitRef = doc(db, 'users_private', user.uid, 'rate_limits', 'comments');

    const verifiedInfo = await fetchVerifiedAccountPayload(user.uid, post.cityId).catch(() => null);

    const basePayload: Record<string, unknown> = {
      postId: post.id,
      authorId: user.uid,
      authorName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
      text: cleanText,
      ...cleanReply,
      createdAt: serverTimestamp(),
    };
    if (user.photoUrl && user.photoUrl.length <= 45000) {
      basePayload.authorPhotoUrl = user.photoUrl;
    }

    const buildPayload = (includeVerifiedBadge: boolean): Record<string, unknown> => {
      if (!includeVerifiedBadge || !verifiedInfo) return basePayload;
      return {
        ...basePayload,
        isOfficial: true,
        officialRole: verifiedInfo.officialRole,
        badgeType: verifiedInfo.badgeType,
      };
    };

    const runPetCommentTx = (includeRateLimit: boolean, includeVerifiedBadge: boolean) =>
      runTransaction(db, async (tx) => {
        const postSnap = await tx.get(postRef);
        if (!postSnap.exists()) {
          throw new Error('Esta publicação não está mais disponível.');
        }
        const fresh = postSnap.data() as Record<string, unknown>;
        const currentCommentsCount = Math.max(
          0,
          Math.trunc(Number(fresh.commentsCount ?? 0))
        );

        if (includeRateLimit) {
          tx.set(rateLimitRef, rateStep.payload);
        }
        tx.set(commentRef, buildPayload(includeVerifiedBadge));
        tx.update(postRef, {
          commentsCount: currentCommentsCount + 1,
          lastCommentId: commentRef.id,
          updatedAt: serverTimestamp(),
        });
      });

    try {
      await runPetCommentTx(true, Boolean(verifiedInfo));
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('Esta publicação não está mais disponível')
      ) {
        throw error;
      }
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      if (code === 'permission-denied') {
        if (isOperator) {
          try {
            await runPetCommentTx(false, Boolean(verifiedInfo));
            return;
          } catch (opErr) {
            const opCode =
              typeof opErr === 'object' && opErr !== null && 'code' in opErr
                ? String((opErr as { code?: unknown }).code ?? '')
                : '';
            if (opCode !== 'permission-denied') {
              handleFirestoreError(opErr, OperationType.CREATE, `pet_posts/${post.id}/comments`);
            }
          }
        }
        if (verifiedInfo) {
          try {
            await runPetCommentTx(!isOperator, false);
            return;
          } catch (badgeErr) {
            handleFirestoreError(badgeErr, OperationType.CREATE, `pet_posts/${post.id}/comments`);
          }
        }
      }
      handleFirestoreError(error, OperationType.CREATE, `pet_posts/${post.id}/comments`);
    }
  },

  async submitAdoptionInterest(
    post: PetPost,
    user: UserProfile,
    input: {
      housingType: PetHousingType;
      message: string;
      applicantContact?: string;
    }
  ): Promise<void> {
    if (post.postType !== 'adoption') {
      throw new Error('Interesses privados são exclusivos para anúncios de adoção responsável.');
    }
    if (post.authorId === user.uid) {
      throw new Error('Você já é o responsável por este anúncio.');
    }
    if (post.status !== 'available') {
      throw new Error('Este pet não está mais disponível para novas solicitações de adoção.');
    }

    const cleanMessage = input.message.trim().slice(0, 500);
    if (cleanMessage.length < 5) {
      throw new Error('Conte um pouco sobre como o pet será cuidado (mínimo 5 caracteres).');
    }
    const cleanContact = input.applicantContact?.trim().slice(0, 60);

    const postRef = doc(db, 'pet_posts', post.id);
    const interestRef = doc(db, 'pet_posts', post.id, 'interests', user.uid);
    const path = `pet_posts/${post.id}/interests/${user.uid}`;

    try {
      await runTransaction(db, async (tx) => {
        const [postSnap, existingInterestSnap] = await Promise.all([
          tx.get(postRef),
          tx.get(interestRef),
        ]);

        if (!postSnap.exists()) {
          throw new Error('Este anúncio não está mais disponível.');
        }

        const freshPost = postSnap.data() as Record<string, unknown>;
        if (freshPost.postType !== 'adoption' || freshPost.status !== 'available') {
          throw new Error('Este pet já foi adotado ou encerrado.');
        }
        if (String(freshPost.authorId || '') === user.uid) {
          throw new Error('Você é o autor deste anúncio.');
        }
        if (existingInterestSnap.exists()) {
          throw new Error('Você já enviou uma manifestação de interesse para este anúncio.');
        }

        const currentInterestCount = Math.max(
          0,
          Math.trunc(Number(freshPost.interestCount || 0))
        );

        const interestPayload: Record<string, unknown> = {
          postId: post.id,
          postAuthorId: String(freshPost.authorId || post.authorId),
          postTitle: String(freshPost.title || post.title).slice(0, 100),
          postCityId: String(freshPost.cityId || post.cityId).slice(0, 100),
          applicantUid: user.uid,
          applicantName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
          housingType: input.housingType,
          message: cleanMessage,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        const rawPostPhoto = String(freshPost.photoUrl || post.photoUrl || '').trim();
        if (rawPostPhoto && rawPostPhoto.length <= 320000) {
          interestPayload.postPhotoUrl = rawPostPhoto;
        }
        if (user.photoUrl && user.photoUrl.length <= 45000) {
          interestPayload.applicantPhotoUrl = user.photoUrl;
        }
        if (cleanContact) {
          interestPayload.applicantContact = cleanContact;
        }

        tx.set(interestRef, interestPayload);
        tx.update(postRef, {
          interestCount: currentInterestCount + 1,
          updatedAt: serverTimestamp(),
        });
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('Você já') ||
          error.message.includes('Este anúncio') ||
          error.message.includes('Este pet') ||
          error.message.includes('Você é o autor'))
      ) {
        throw error;
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  },

  async updatePendingAdoptionInterest(
    postId: string,
    applicantUid: string,
    input: {
      housingType: PetHousingType;
      message: string;
      applicantContact?: string;
      applicantName?: string;
      applicantPhotoUrl?: string;
    }
  ): Promise<void> {
    const cleanMessage = input.message.trim().slice(0, 500);
    if (cleanMessage.length < 5) {
      throw new Error('A mensagem de interesse precisa ter pelo menos 5 caracteres.');
    }
    const cleanContact = input.applicantContact?.trim().slice(0, 60);
    const patch: Record<string, unknown> = {
      housingType: input.housingType,
      message: cleanMessage,
      applicantContact: cleanContact ? cleanContact : deleteField(),
      updatedAt: serverTimestamp(),
    };
    if (input.applicantName && input.applicantName.trim()) {
      patch.applicantName = input.applicantName.trim().slice(0, 80);
    }
    if (input.applicantPhotoUrl !== undefined) {
      patch.applicantPhotoUrl =
        input.applicantPhotoUrl && input.applicantPhotoUrl.length <= 45000
          ? input.applicantPhotoUrl
          : deleteField();
    }

    const path = `pet_posts/${postId}/interests/${applicantUid}`;
    try {
      await updateDoc(doc(db, 'pet_posts', postId, 'interests', applicantUid), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async withdrawAdoptionInterest(postId: string, applicantUid: string): Promise<void> {
    const path = `pet_posts/${postId}/interests/${applicantUid}`;
    try {
      await updateDoc(doc(db, 'pet_posts', postId, 'interests', applicantUid), {
        status: 'withdrawn',
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async respondToAdoptionInterest(
    postId: string,
    applicantUid: string,
    decision: 'accepted' | 'declined',
    input: {
      donorContact?: string;
      donorReply?: string;
    }
  ): Promise<void> {
    const cleanContact = input.donorContact?.trim().slice(0, 60) || '';
    const cleanReply = input.donorReply?.trim().slice(0, 300) || '';

    if (decision === 'accepted' && !cleanContact) {
      throw new Error(
        'Informe seu WhatsApp ou outro contato privado para liberar o contato ao interessado.'
      );
    }

    const path = `pet_posts/${postId}/interests/${applicantUid}`;
    const patch: Record<string, unknown> = {
      status: decision,
      donorContact: decision === 'accepted' && cleanContact ? cleanContact : deleteField(),
      donorReply: cleanReply ? cleanReply : deleteField(),
      updatedAt: serverTimestamp(),
    };

    try {
      await updateDoc(doc(db, 'pet_posts', postId, 'interests', applicantUid), patch);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async hasUserFlaggedPetPost(postId: string, uid: string): Promise<boolean> {
    const path = `pet_posts/${postId}/abuse_reports/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'pet_posts', postId, 'abuse_reports', uid));
      return snap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async reportPetPostAbuse(
    post: PetPost,
    user: UserProfile,
    reason: AbuseReason,
    details?: string
  ): Promise<void> {
    const cleanDetails = (details || '').trim().slice(0, 300);
    const abuseRef = doc(db, 'pet_posts', post.id, 'abuse_reports', user.uid);
    const queueRef = doc(db, 'moderation_queue', post.id);

    let abuseSnap;
    let queueSnap;
    try {
      [abuseSnap, queueSnap] = await Promise.all([getDoc(abuseRef), getDoc(queueRef)]);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.GET,
        `pet_posts/${post.id}/abuse_reports/${user.uid}`
      );
    }

    if (abuseSnap.exists()) {
      throw new Error('Você já enviou uma denúncia para esta publicação.');
    }

    const batch = writeBatch(db);
    const abusePayload: Record<string, unknown> = {
      reportId: post.id,
      reporterId: user.uid,
      reporterName: (user.displayName.trim() || 'Morador(a)').slice(0, 80),
      reason,
      createdAt: serverTimestamp(),
    };
    if (cleanDetails) {
      abusePayload.details = cleanDetails;
    }
    batch.set(abuseRef, abusePayload);

    const moderationStateUf = extractStateUfFromCityId(post.cityId);
    if (!queueSnap.exists()) {
      batch.set(queueRef, {
        reportId: post.id,
        targetType: 'pet_post',
        cityId: post.cityId.slice(0, 100),
        stateUF: moderationStateUf,
        reportTitle: post.title.trim().slice(0, 100) || 'Publicação Pet',
        reportCategory: 'Causa Animal',
        reportNeighborhood: (post.neighborhood || 'Centro').trim().slice(0, 80),
        flagsCount: 1,
        lastReason: reason,
        lastDetails: cleanDetails,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const prevCount = Number(queueSnap.data().flagsCount || 0);
      batch.update(queueRef, {
        targetType: 'pet_post',
        stateUF: moderationStateUf,
        flagsCount: Math.max(1, prevCount + 1),
        lastReason: reason,
        lastDetails: cleanDetails,
        status: 'pending',
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `moderation_queue/${post.id}`);
    }
  },

  async fetchDiscoveryPetPosts(options: {
    excludeCityId: string;
    stateUF?: string;
    statusScope?: 'active' | 'closed' | 'all';
    maxItems?: number;
  }): Promise<{ posts: PetPost[]; hasSameStateMatches: boolean }> {
    const excludeCityId = options.excludeCityId.trim();
    const stateUF = (options.stateUF || '').trim().toUpperCase();
    const statusScope = options.statusScope ?? 'active';
    const maxItems = Math.max(1, Math.min(options.maxItems ?? 6, 12));
    const cacheKey = `${excludeCityId}|${stateUF}|${statusScope}|${maxItems}`;
    const now = Date.now();
    const cached = discoveryPetsCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < DISCOVERY_PETS_CACHE_TTL_MS) {
      trackFirestoreCacheHit('petService.fetchDiscoveryPetPosts');
      return {
        posts: cached.posts,
        hasSameStateMatches: cached.hasSameStateMatches,
      };
    }

    if (isFirestoreBlocked()) {
      return { posts: [], hasSameStateMatches: false };
    }

    return dedupeInFlight(`discovery_pets:${cacheKey}`, 'petService.fetchDiscoveryPetPosts', async () => {
      try {
        const snap = await executeWithResilience('petService.fetchDiscoveryPetPosts', () =>
          getDocs(query(collection(db, 'pet_posts'), orderBy('createdAt', 'desc'), limit(20)))
        );
        trackFirestoreDocsRead('petService.fetchDiscoveryPetPosts', snap.size);

        const candidates = snap.docs
          .map((d) => mapPetPostDoc(d.id, d.data() as Record<string, unknown>))
          .filter((p) => {
            if (p.retentionArchived || p.cityId === excludeCityId) return false;
            if (statusScope === 'active' && isClosedPetStatus(p.status)) return false;
            if (statusScope === 'closed' && !isClosedPetStatus(p.status)) return false;
            return true;
          })
          .sort((a, b) => {
            const aSame = /^[A-Z]{2}$/.test(stateUF) && a.cityState.toUpperCase() === stateUF ? 1 : 0;
            const bSame = /^[A-Z]{2}$/.test(stateUF) && b.cityState.toUpperCase() === stateUF ? 1 : 0;
            if (aSame !== bSame) return bSame - aSame;
            return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
          });

        const finalPosts = candidates.slice(0, maxItems);
        const hasSameStateMatches =
          /^[A-Z]{2}$/.test(stateUF) &&
          finalPosts.some((p) => p.cityState.toUpperCase() === stateUF);

        discoveryPetsCache.set(cacheKey, {
          fetchedAt: now,
          posts: finalPosts,
          hasSameStateMatches,
        });
        return { posts: finalPosts, hasSameStateMatches };
      } catch {
        return { posts: [], hasSameStateMatches: false };
      }
    });
  },
};
