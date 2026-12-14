import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  DocumentReference,
  getDoc,
  getDocs,
  limit,
  Query,
  query,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { CitizenBadgeStats, UserProfile } from '../types/report';
import { getCitizenTierDefinition, parseCitizenTierNumber } from '../utils/citizenBadges';
import { affiliateService } from './affiliateService';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  IS_CLOUD_FUNCTIONS_ENABLED,
  OperationType,
} from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  executeWithResilience,
  isFirestoreBlocked,
  isPermissionDeniedError,
  isQuotaResourceError,
  isTransientFirestoreError,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';
import { deleteStorageAssetByUrl } from './imageService';
import { mergeNotificationPrefs, normalizeNeighborhoodKey } from './notificationService';
import { storageService } from './storageService';

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  return new Date().toISOString();
}

const inFlightSyncs = new Map<string, Promise<UserProfile>>();
const PROFILE_CACHE_KEY = 'olhonarua_profile_cache_v1';

function readCachedUserProfile(uid: string): UserProfile | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile> | null;
    if (!parsed || parsed.uid !== uid || typeof parsed.displayName !== 'string') {
      return null;
    }
    return {
      uid: parsed.uid,
      displayName: parsed.displayName.trim() || 'Morador(a)',
      photoUrl:
        typeof parsed.photoUrl === 'string' && parsed.photoUrl.trim()
          ? parsed.photoUrl.trim()
          : undefined,
      neighborhood:
        typeof parsed.neighborhood === 'string' && parsed.neighborhood.trim()
          ? parsed.neighborhood.trim()
          : undefined,
      homeCityId:
        typeof parsed.homeCityId === 'string' && parsed.homeCityId.trim()
          ? parsed.homeCityId.trim()
          : undefined,
      homeState:
        typeof parsed.homeState === 'string' && parsed.homeState.trim()
          ? parsed.homeState.trim()
          : undefined,
      citizenBadge: parseCitizenBadgeStats(parsed.citizenBadge),
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      notificationPrefs: parsed.notificationPrefs
        ? mergeNotificationPrefs(parsed.notificationPrefs)
        : undefined,
      createdAt:
        typeof parsed.createdAt === 'string' && parsed.createdAt.trim()
          ? parsed.createdAt
          : new Date().toISOString(),
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim()
          ? parsed.updatedAt
          : new Date().toISOString(),
      isNewlyCreated: false,
    };
  } catch {
    return null;
  }
}

export function cacheUserProfileSnapshot(profile: UserProfile): void {
  if (typeof window === 'undefined' || !profile?.uid) return;
  try {
    const compact: UserProfile = {
      uid: profile.uid,
      displayName: profile.displayName,
      photoUrl:
        profile.photoUrl && profile.photoUrl.length <= 45_000
          ? profile.photoUrl
          : undefined,
      neighborhood: profile.neighborhood,
      homeCityId: profile.homeCityId,
      homeState: profile.homeState,
      citizenBadge: profile.citizenBadge,
      email: profile.email,
      notificationPrefs: profile.notificationPrefs,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      isNewlyCreated: false,
    };
    window.localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore quota or storage restrictions
  }
}

export function clearCachedUserProfile(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PROFILE_CACHE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

export function buildInstantUserProfile(
  user: User,
  defaultCity?: { id: string; state: string }
): UserProfile {
  const cached = readCachedUserProfile(user.uid);
  const fallbackName = (
    user.displayName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    'Morador(a)'
  ).slice(0, 80);
  const safePhoto = user.photoURL?.trim() ? user.photoURL.trim().slice(0, 1000) : undefined;
  const defaultCityId =
    defaultCity?.id && /^[a-z0-9-]+$/.test(defaultCity.id)
      ? defaultCity.id.slice(0, 100)
      : undefined;
  const defaultState = normalizeUfCode(defaultCity?.state);

  if (cached) {
    return {
      ...cached,
      displayName: cached.displayName || fallbackName,
      photoUrl: cached.photoUrl || safePhoto,
      homeCityId: cached.homeCityId || defaultCityId,
      homeState: cached.homeState || defaultState,
      email: user.email || cached.email,
      isNewlyCreated: false,
    };
  }

  const nowIso = new Date().toISOString();
  return {
    uid: user.uid,
    displayName: fallbackName,
    photoUrl: safePhoto,
    homeCityId: defaultCityId,
    homeState: defaultState,
    email: user.email || undefined,
    notificationPrefs: mergeNotificationPrefs(),
    createdAt: user.metadata?.creationTime
      ? new Date(user.metadata.creationTime).toISOString()
      : nowIso,
    updatedAt: nowIso,
    isNewlyCreated: false,
  };
}

function normalizeUfCode(raw?: string): string | undefined {
  const clean = (raw || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : undefined;
}

function inferUfFromCitySlug(cityId?: string): string | undefined {
  if (!cityId) return undefined;
  const match = cityId.trim().match(/-([a-z]{2})$/);
  return match ? match[1].toUpperCase() : undefined;
}

function parseCitizenBadgeStats(raw: unknown): CitizenBadgeStats | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const tier = parseCitizenTierNumber(obj.tier);
  if (tier === undefined) return undefined;
  const def = getCitizenTierDefinition(tier);
  return {
    tier,
    label:
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim().slice(0, 60)
        : def.title,
    validPostsCount: Math.max(0, Math.trunc(Number(obj.validPostsCount || 0))),
    resolvedCount: Math.max(0, Math.trunc(Number(obj.resolvedCount || 0))),
    supportsGivenCount: Math.max(0, Math.trunc(Number(obj.supportsGivenCount || 0))),
    impactScore: Math.max(0, Math.trunc(Number(obj.impactScore || 0))),
    updatedAt:
      obj.updatedAt instanceof Timestamp
        ? obj.updatedAt.toDate().toISOString()
        : typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
        ? obj.updatedAt.trim()
        : undefined,
  };
}

function buildIdentitySignature(displayName: string, photoUrl?: string): string {
  const cleanName = displayName.trim().slice(0, 80) || 'Morador(a)';
  const cleanPhoto = typeof photoUrl === 'string' ? photoUrl.trim().slice(0, 120) : '';
  return `${cleanName}::${cleanPhoto.length}:${cleanPhoto}`;
}

async function performSyncUserDocuments(
  user: User,
  defaultCity?: { id: string; state: string },
  options?: { forceRefresh?: boolean }
): Promise<UserProfile> {
  // Firestore rules strictly require email_verified == true before any document creation/update.
  if (!user.emailVerified) {
    return buildInstantUserProfile(user, defaultCity);
  }

  const cachedProfile = readCachedUserProfile(user.uid);
  if (
    !options?.forceRefresh &&
    cachedProfile &&
    (isFirestoreBlocked() || firestoreCache.wasProfileSyncedRecently(user.uid))
  ) {
    trackFirestoreCacheHit('authService.syncUserDocuments');
    return buildInstantUserProfile(user, defaultCity);
  }

  if (isFirestoreBlocked()) {
    return buildInstantUserProfile(user, defaultCity);
  }

  const publicPath = `users/${user.uid}`;
  const privatePath = `users_private/${user.uid}`;

  const publicRef = doc(db, 'users', user.uid);
  const privateRef = doc(db, 'users_private', user.uid);

  let existingPublicSnap: Awaited<ReturnType<typeof getDoc>>;
  let existingPrivateSnap: Awaited<ReturnType<typeof getDoc>>;

  try {
    [existingPublicSnap, existingPrivateSnap] = await Promise.all([
      executeWithResilience('authService.getPublicProfile', () => getDoc(publicRef)),
      executeWithResilience('authService.getPrivateProfile', () => getDoc(privateRef)),
    ]);
    trackFirestoreDocsRead('authService.syncUserDocuments', 2);
  } catch (error) {
    // CRITICAL FIX: Never return a synthetic `{ exists: () => false }` snapshot on read failure!
    // Doing so caused `isNewAccount = true` -> `setDoc(users/{uid})` overwriting an existing doc
    // with `createdAt: serverTimestamp()`, failing `allow update` -> `permission-denied`.
    if (isQuotaResourceError(error) || isTransientFirestoreError(error)) {
      return buildInstantUserProfile(user, defaultCity);
    }
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.GET, publicPath);
    }
    return buildInstantUserProfile(user, defaultCity);
  }

  const fallbackName = (
    user.displayName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    'Morador(a)'
  ).slice(0, 80);
  const safePhoto = user.photoURL?.trim() ? user.photoURL.trim().slice(0, 1000) : undefined;
  const defaultCityId =
    defaultCity?.id && /^[a-z0-9-]+$/.test(defaultCity.id)
      ? defaultCity.id.slice(0, 100)
      : undefined;
  const defaultState = normalizeUfCode(defaultCity?.state);

  const isNewAccount = !existingPublicSnap.exists();
  let pubData: Record<string, unknown>;
  const nowIso = new Date().toISOString();

  if (isNewAccount) {
    const publicPayload: Record<string, unknown> = {
      uid: user.uid,
      displayName: fallbackName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (safePhoto) {
      publicPayload.photoUrl = safePhoto;
    }
    if (defaultCityId) {
      publicPayload.homeCityId = defaultCityId;
    }
    if (defaultState) {
      publicPayload.homeState = defaultState;
    }

    try {
      await executeWithResilience('authService.createPublicProfile', () =>
        setDoc(publicRef, publicPayload)
      );
    } catch (error) {
      if (isQuotaResourceError(error) || isTransientFirestoreError(error)) {
        return buildInstantUserProfile(user, defaultCity);
      }
      handleFirestoreError(error, OperationType.CREATE, publicPath);
    }

    // Construct profile locally instead of issuing a redundant 3rd getDoc(publicRef)
    pubData = {
      uid: user.uid,
      displayName: fallbackName,
      ...(safePhoto ? { photoUrl: safePhoto } : {}),
      ...(defaultCityId ? { homeCityId: defaultCityId } : {}),
      ...(defaultState ? { homeState: defaultState } : {}),
      createdAt: Timestamp.fromDate(new Date(nowIso)),
      updatedAt: Timestamp.fromDate(new Date(nowIso)),
    };
  } else {
    const existingData = (existingPublicSnap.data() || {}) as Record<string, unknown>;
    const existingCityId =
      typeof existingData.homeCityId === 'string' ? existingData.homeCityId : undefined;
    const existingState =
      typeof existingData.homeState === 'string'
        ? normalizeUfCode(existingData.homeState)
        : undefined;

    const patch: Record<string, unknown> = {};
    if (!existingCityId && defaultCityId) {
      patch.homeCityId = defaultCityId;
    }
    const resolvedState =
      existingState || inferUfFromCitySlug(existingCityId || defaultCityId) || defaultState;
    if (!existingState && resolvedState) {
      patch.homeState = resolvedState;
    }

    if (Object.keys(patch).length > 0) {
      void updateDoc(publicRef, {
        ...patch,
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    pubData = {
      ...existingData,
      ...patch,
    };
  }

  const resolvedHomeCityId =
    typeof pubData.homeCityId === 'string' ? pubData.homeCityId : defaultCityId;
  const resolvedHomeState =
    typeof pubData.homeState === 'string'
      ? normalizeUfCode(pubData.homeState)
      : inferUfFromCitySlug(resolvedHomeCityId) || defaultState;
  const resolvedNeighborhood =
    typeof pubData.neighborhood === 'string' && pubData.neighborhood.trim()
      ? pubData.neighborhood.trim().slice(0, 80)
      : undefined;
  const resolvedNeighborhoodKey = normalizeNeighborhoodKey(resolvedNeighborhood);

  const safeEmail = (user.email?.trim() || 'sem-email@google.com').slice(0, 160);
  let resolvedNotificationPrefs = mergeNotificationPrefs();

  if (!existingPrivateSnap.exists()) {
    const privateInitPayload: Record<string, unknown> = {
      uid: user.uid,
      email: safeEmail,
      notificationPrefs: resolvedNotificationPrefs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (resolvedHomeCityId) {
      privateInitPayload.homeCityId = resolvedHomeCityId;
    }
    if (resolvedNeighborhood) {
      privateInitPayload.neighborhood = resolvedNeighborhood;
    }
    if (resolvedNeighborhoodKey) {
      privateInitPayload.neighborhoodKey = resolvedNeighborhoodKey;
    }

    try {
      await executeWithResilience('authService.createPrivateProfile', () =>
        setDoc(privateRef, privateInitPayload)
      );
    } catch (error) {
      if (!isQuotaResourceError(error) && !isTransientFirestoreError(error)) {
        handleFirestoreError(error, OperationType.CREATE, privatePath);
      }
    }
  } else {
    const privData = (existingPrivateSnap.data() || {}) as Record<string, unknown>;
    resolvedNotificationPrefs = mergeNotificationPrefs(privData.notificationPrefs);

    const privatePatch: Record<string, unknown> = {};
    if (!privData.notificationPrefs) {
      privatePatch.notificationPrefs = resolvedNotificationPrefs;
    }
    if (resolvedHomeCityId && privData.homeCityId !== resolvedHomeCityId) {
      privatePatch.homeCityId = resolvedHomeCityId;
    }
    if (resolvedNeighborhood && privData.neighborhood !== resolvedNeighborhood) {
      privatePatch.neighborhood = resolvedNeighborhood;
    }
    if (resolvedNeighborhoodKey && privData.neighborhoodKey !== resolvedNeighborhoodKey) {
      privatePatch.neighborhoodKey = resolvedNeighborhoodKey;
    }

    if (Object.keys(privatePatch).length > 0) {
      privatePatch.updatedAt = serverTimestamp();
      void updateDoc(privateRef, privatePatch).catch(() => undefined);
    }
  }

  const profile: UserProfile = {
    uid: user.uid,
    displayName: typeof pubData.displayName === 'string' ? pubData.displayName : fallbackName,
    photoUrl:
      typeof pubData.photoUrl === 'string' && pubData.photoUrl.trim()
        ? pubData.photoUrl.trim()
        : undefined,
    neighborhood: resolvedNeighborhood,
    homeCityId: resolvedHomeCityId,
    homeState: resolvedHomeState,
    citizenBadge: parseCitizenBadgeStats(pubData.citizenBadge),
    email: user.email || undefined,
    notificationPrefs: resolvedNotificationPrefs,
    createdAt: timestampToIso(pubData.createdAt),
    updatedAt: timestampToIso(pubData.updatedAt),
    isNewlyCreated: isNewAccount,
  };

  cacheUserProfileSnapshot(profile);
  firestoreCache.markProfileSyncedRecently(user.uid);
  if (!firestoreCache.readIdentityDriftSignature(user.uid)) {
    firestoreCache.writeIdentityDriftSignature(
      user.uid,
      buildIdentitySignature(profile.displayName, profile.photoUrl)
    );
  }
  return profile;
}

export function syncUserDocuments(
  user: User,
  defaultCity?: { id: string; state: string },
  options?: { forceRefresh?: boolean }
): Promise<UserProfile> {
  const dedupeKey = `${user.uid}:${options?.forceRefresh ? 'force' : 'normal'}`;
  const existing = inFlightSyncs.get(dedupeKey);
  if (existing) {
    return existing;
  }

  const syncPromise = performSyncUserDocuments(user, defaultCity, options).finally(() => {
    inFlightSyncs.delete(dedupeKey);
  });
  inFlightSyncs.set(dedupeKey, syncPromise);
  return syncPromise;
}

export type EmailAuthResult =
  | { status: 'authenticated'; profile: UserProfile }
  | { status: 'verification_required'; email: string };

export async function signInWithGoogleAccountPicker(
  defaultCity?: { id: string; state: string }
): Promise<UserProfile> {
  const credential = await signInWithPopup(auth, googleProvider);
  return syncUserDocuments(credential.user, defaultCity);
}

export async function registerWithEmail(
  input: { displayName: string; email: string; password: string },
  defaultCity?: { id: string; state: string }
): Promise<EmailAuthResult> {
  const cleanName = input.displayName.trim().slice(0, 80) || 'Morador(a)';
  const cleanEmail = input.email.trim();
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);

  try {
    await updateProfile(credential.user, { displayName: cleanName });
  } catch {
    // Non-blocking: displayName fallback handled during syncUserDocuments
  }

  auth.languageCode = 'pt-BR';
  await sendEmailVerification(credential.user);

  if (credential.user.emailVerified) {
    const profile = await syncUserDocuments(credential.user, defaultCity);
    return { status: 'authenticated', profile };
  }

  return {
    status: 'verification_required',
    email: credential.user.email || cleanEmail,
  };
}

export async function signInWithEmail(
  email: string,
  password: string,
  defaultCity?: { id: string; state: string }
): Promise<EmailAuthResult> {
  const cleanEmail = email.trim();
  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);

  if (!credential.user.emailVerified) {
    return {
      status: 'verification_required',
      email: credential.user.email || cleanEmail,
    };
  }

  const profile = await syncUserDocuments(credential.user, defaultCity);
  return { status: 'authenticated', profile };
}

export async function completeVerifiedEmailSession(
  defaultCity?: { id: string; state: string }
): Promise<EmailAuthResult | null> {
  const user = auth.currentUser;
  if (!user) return null;

  await user.reload();
  await user.getIdToken(true);

  const refreshedUser = auth.currentUser;
  if (!refreshedUser) return null;

  if (!refreshedUser.emailVerified) {
    return {
      status: 'verification_required',
      email: refreshedUser.email || '',
    };
  }

  const profile = await syncUserDocuments(refreshedUser, defaultCity);
  return { status: 'authenticated', profile };
}

export async function resendVerificationEmail(): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Nenhuma sessão aguardando verificação foi encontrada.');
  }
  auth.languageCode = 'pt-BR';
  await sendEmailVerification(user);
}

export async function sendPasswordReset(email: string): Promise<void> {
  auth.languageCode = 'pt-BR';
  await sendPasswordResetEmail(auth, email.trim());
}

async function commitUpdatesResilient(
  refs: DocumentReference[],
  buildPatch: () => Record<string, unknown>
): Promise<{ total: number; updatedCount: number; failedCount: number }> {
  if (refs.length === 0) {
    return { total: 0, updatedCount: 0, failedCount: 0 };
  }

  let updatedCount = 0;
  let failedCount = 0;
  const BATCH_LIMIT = 400;

  for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
    const slice = refs.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const targetRef of slice) {
      batch.update(targetRef, buildPatch());
    }
    try {
      await batch.commit();
      updatedCount += slice.length;
    } catch {
      const results = await Promise.allSettled(
        slice.map((targetRef) => updateDoc(targetRef, buildPatch()))
      );
      for (const res of results) {
        if (res.status === 'fulfilled') {
          updatedCount += 1;
        } else {
          failedCount += 1;
        }
      }
    }
  }

  return { total: refs.length, updatedCount, failedCount };
}

function docNeedsIdentitySync(
  data: Record<string, unknown>,
  cleanDisplayName: string,
  syncPhoto: boolean,
  normalizedPhotoUrl?: string
): boolean {
  const existingName = typeof data.authorName === 'string' ? data.authorName.trim() : '';
  if (existingName !== cleanDisplayName) {
    return true;
  }
  if (syncPhoto) {
    const existingPhoto =
      typeof data.authorPhotoUrl === 'string' ? data.authorPhotoUrl.trim() : '';
    const targetPhoto = normalizedPhotoUrl || '';
    if (existingPhoto !== targetPhoto) {
      return true;
    }
  }
  return false;
}

async function fetchAuthoredDocsPaginated(
  buildPageQuery: (cursor?: QueryDocumentSnapshot<DocumentData>) => Query<DocumentData>,
  origin: string,
  pageLimit = 30,
  maxPages = 4
): Promise<QueryDocumentSnapshot<DocumentData>[]> {
  const collected: QueryDocumentSnapshot<DocumentData>[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    if (isFirestoreBlocked()) break;
    const snap = await executeWithResilience(origin, () =>
      getDocs(buildPageQuery(cursor))
    );
    trackFirestoreDocsRead(origin, snap.size);
    collected.push(...snap.docs);
    if (snap.docs.length < pageLimit) break;
    cursor = snap.docs[snap.docs.length - 1];
  }

  return collected;
}

async function syncAuthoredIdentity(
  uid: string,
  options: {
    displayName: string;
    syncPhoto: boolean;
    photoUrl?: string;
    onlyDrifted?: boolean;
  }
): Promise<{ reportsUpdatedCount: number; reportsFailedCount: number }> {
  if (isFirestoreBlocked()) {
    return { reportsUpdatedCount: 0, reportsFailedCount: 0 };
  }

  const cleanDisplayName = options.displayName.trim().slice(0, 80) || 'Morador(a)';
  const normalizedPhotoUrl =
    typeof options.photoUrl === 'string' && options.photoUrl.trim()
      ? options.photoUrl.trim().slice(0, 45000)
      : undefined;

  let reportsUpdatedCount = 0;
  let reportsFailedCount = 0;
  const pageSize = 30;

  try {
    const authoredReportsDocs = await fetchAuthoredDocsPaginated(
      (cursor) =>
        cursor
          ? query(
              collection(db, 'reports'),
              where('authorId', '==', uid),
              startAfter(cursor),
              limit(pageSize)
            )
          : query(collection(db, 'reports'), where('authorId', '==', uid), limit(pageSize)),
      'authService.syncAuthoredIdentity.reports',
      pageSize
    );
    if (authoredReportsDocs.length > 0) {
      const targetDocs = options.onlyDrifted
        ? authoredReportsDocs.filter((d) =>
            docNeedsIdentitySync(
              d.data() as Record<string, unknown>,
              cleanDisplayName,
              options.syncPhoto,
              normalizedPhotoUrl
            )
          )
        : authoredReportsDocs;

      if (targetDocs.length > 0) {
        const res = await commitUpdatesResilient(
          targetDocs.map((d) => d.ref),
          () => {
            const patch: Record<string, unknown> = {
              authorName: cleanDisplayName,
              updatedAt: serverTimestamp(),
            };
            if (options.syncPhoto) {
              patch.authorPhotoUrl = normalizedPhotoUrl ? normalizedPhotoUrl : deleteField();
            }
            return patch;
          }
        );
        reportsUpdatedCount = res.updatedCount;
        reportsFailedCount = res.failedCount;
      }
    }
  } catch (err) {
    reportsFailedCount = 1;
    console.warn('Não foi possível sincronizar o nome/foto nas publicações antigas:', err);
  }

  if (!isFirestoreBlocked()) {
    try {
      const authoredCommentsDocs = await fetchAuthoredDocsPaginated(
        (cursor) =>
          cursor
            ? query(
                collectionGroup(db, 'comments'),
                where('authorId', '==', uid),
                startAfter(cursor),
                limit(pageSize)
              )
            : query(
                collectionGroup(db, 'comments'),
                where('authorId', '==', uid),
                limit(pageSize)
              ),
        'authService.syncAuthoredIdentity.comments',
        pageSize
      );
      if (authoredCommentsDocs.length > 0) {
        const targetComments = options.onlyDrifted
          ? authoredCommentsDocs.filter((d) =>
              docNeedsIdentitySync(
                d.data() as Record<string, unknown>,
                cleanDisplayName,
                options.syncPhoto,
                normalizedPhotoUrl
              )
            )
          : authoredCommentsDocs;

        if (targetComments.length > 0) {
          await commitUpdatesResilient(
            targetComments.map((d) => d.ref),
            () => {
              const patch: Record<string, unknown> = {
                authorName: cleanDisplayName,
              };
              if (options.syncPhoto) {
                patch.authorPhotoUrl = normalizedPhotoUrl ? normalizedPhotoUrl : deleteField();
              }
              return patch;
            }
          );
        }
      }
    } catch {
      // Non-blocking until COLLECTION_GROUP index on comments.authorId is deployed
    }
  }

  if (!isFirestoreBlocked()) {
    try {
      const authoredPetDocs = await fetchAuthoredDocsPaginated(
        (cursor) =>
          cursor
            ? query(
                collection(db, 'pet_posts'),
                where('authorId', '==', uid),
                startAfter(cursor),
                limit(pageSize)
              )
            : query(collection(db, 'pet_posts'), where('authorId', '==', uid), limit(pageSize)),
        'authService.syncAuthoredIdentity.pets',
        pageSize
      );
      if (authoredPetDocs.length > 0) {
        const targetPetDocs = options.onlyDrifted
          ? authoredPetDocs.filter((d) =>
              docNeedsIdentitySync(
                d.data() as Record<string, unknown>,
                cleanDisplayName,
                options.syncPhoto,
                normalizedPhotoUrl
              )
            )
          : authoredPetDocs;

        if (targetPetDocs.length > 0) {
          await commitUpdatesResilient(
            targetPetDocs.map((d) => d.ref),
            () => {
              const patch: Record<string, unknown> = {
                authorName: cleanDisplayName,
                updatedAt: serverTimestamp(),
              };
              if (options.syncPhoto) {
                patch.authorPhotoUrl = normalizedPhotoUrl ? normalizedPhotoUrl : deleteField();
              }
              return patch;
            }
          );
        }
      }
    } catch {
      // Non-blocking sync for pet_posts
    }
  }

  if (reportsFailedCount === 0) {
    firestoreCache.writeIdentityDriftSignature(
      uid,
      buildIdentitySignature(cleanDisplayName, normalizedPhotoUrl)
    );
  }

  return { reportsUpdatedCount, reportsFailedCount };
}

export async function repairAuthoredIdentityDrift(profile: UserProfile): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== profile.uid) return;
  if (isFirestoreBlocked()) return;

  const currentSig = buildIdentitySignature(profile.displayName, profile.photoUrl);
  const lastSyncedSig = firestoreCache.readIdentityDriftSignature(profile.uid);
  if (lastSyncedSig === currentSig) {
    trackFirestoreCacheHit('authService.repairAuthoredIdentityDrift');
    return;
  }

  await syncAuthoredIdentity(profile.uid, {
    displayName: profile.displayName,
    syncPhoto: true,
    photoUrl: profile.photoUrl,
    onlyDrifted: true,
  });
}

export async function updateUserProfile(
  uid: string,
  updates: {
    displayName: string;
    photoUrl?: string | null;
    neighborhood?: string;
    homeCityId?: string;
    homeState?: string;
  }
): Promise<{ reportsUpdatedCount: number; reportsFailedCount: number }> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const cleanDisplayName = updates.displayName.trim().slice(0, 80) || 'Morador(a)';
  const hasPhotoUpdate = updates.photoUrl !== undefined;
  const normalizedPhotoUrl =
    typeof updates.photoUrl === 'string' && updates.photoUrl.trim()
      ? updates.photoUrl.trim().slice(0, 45000)
      : undefined;

  const payload: Record<string, unknown> = {
    displayName: cleanDisplayName,
    updatedAt: serverTimestamp(),
  };

  if (hasPhotoUpdate) {
    payload.photoUrl = normalizedPhotoUrl ? normalizedPhotoUrl : deleteField();
  }

  if (updates.neighborhood !== undefined) {
    const cleanNeighborhood = updates.neighborhood.trim().slice(0, 80);
    payload.neighborhood = cleanNeighborhood ? cleanNeighborhood : deleteField();
  }
  if (updates.homeCityId && /^[a-z0-9-]+$/.test(updates.homeCityId)) {
    payload.homeCityId = updates.homeCityId.slice(0, 100);
  }
  const normalizedState =
    normalizeUfCode(updates.homeState) || inferUfFromCitySlug(updates.homeCityId);
  if (normalizedState) {
    payload.homeState = normalizedState;
  }

  try {
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const privatePatch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  let hasPrivateSync = false;
  if (updates.neighborhood !== undefined) {
    const cleanNeighborhood = updates.neighborhood.trim().slice(0, 80);
    const cleanKey = normalizeNeighborhoodKey(cleanNeighborhood);
    privatePatch.neighborhood = cleanNeighborhood ? cleanNeighborhood : deleteField();
    privatePatch.neighborhoodKey = cleanKey ? cleanKey : deleteField();
    hasPrivateSync = true;
  }
  if (updates.homeCityId && /^[a-z0-9-]+$/.test(updates.homeCityId)) {
    privatePatch.homeCityId = updates.homeCityId.slice(0, 100);
    hasPrivateSync = true;
  }
  if (hasPrivateSync) {
    void updateDoc(doc(db, 'users_private', uid), privatePatch).catch(() => undefined);
  }

  // Keep Firebase Auth profile synced when using standard HTTPS photo URLs
  if (auth.currentUser && auth.currentUser.uid === uid) {
    const authProfilePatch: { displayName?: string; photoURL?: string } = {
      displayName: cleanDisplayName,
    };
    if (updates.photoUrl === null) {
      authProfilePatch.photoURL = '';
    } else if (
      normalizedPhotoUrl &&
      !normalizedPhotoUrl.startsWith('data:') &&
      normalizedPhotoUrl.length <= 1000
    ) {
      authProfilePatch.photoURL = normalizedPhotoUrl;
    }
    void updateProfile(auth.currentUser, authProfilePatch).catch(() => undefined);
  }

  const existingCached = readCachedUserProfile(uid);
  if (existingCached) {
    cacheUserProfileSnapshot({
      ...existingCached,
      displayName: cleanDisplayName,
      ...(hasPhotoUpdate ? { photoUrl: normalizedPhotoUrl } : {}),
      ...(updates.neighborhood !== undefined
        ? { neighborhood: updates.neighborhood.trim().slice(0, 80) || undefined }
        : {}),
      ...(updates.homeCityId && /^[a-z0-9-]+$/.test(updates.homeCityId)
        ? { homeCityId: updates.homeCityId.slice(0, 100) }
        : {}),
      ...(normalizedState ? { homeState: normalizedState } : {}),
      updatedAt: new Date().toISOString(),
    });
  }
  firestoreCache.markProfileSyncedRecently(uid);

  const identityChanged =
    !existingCached ||
    existingCached.displayName !== cleanDisplayName ||
    (hasPhotoUpdate && (existingCached.photoUrl || '') !== (normalizedPhotoUrl || ''));

  if (!identityChanged) {
    return { reportsUpdatedCount: 0, reportsFailedCount: 0 };
  }

  return syncAuthoredIdentity(uid, {
    displayName: cleanDisplayName,
    syncPhoto: hasPhotoUpdate,
    photoUrl: normalizedPhotoUrl,
    onlyDrifted: true,
  });
}

export async function signOutUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (uid) {
    firestoreCache.clearProfileSyncedRecently(uid);
  }
  clearCachedUserProfile();
  await signOut(auth);
}

export function getCurrentUserAuthProviders(): {
  hasPasswordProvider: boolean;
  hasGoogleProvider: boolean;
} {
  const user = auth.currentUser;
  const providerIds = user?.providerData.map((p) => p.providerId) ?? [];
  return {
    hasPasswordProvider: providerIds.includes('password'),
    hasGoogleProvider: providerIds.includes('google.com'),
  };
}

export async function deleteCurrentUserAccountAndData(options?: {
  password?: string;
}): Promise<{ deletedReportsCount: number }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Nenhuma sessão autenticada foi encontrada.');
  }

  const { hasPasswordProvider, hasGoogleProvider } = getCurrentUserAuthProviders();

  // 1. Reauthenticate BEFORE touching any Firestore document so auth/requires-recent-login never leaves partial state
  if (hasPasswordProvider && (!hasGoogleProvider || Boolean(options?.password?.trim()))) {
    const cleanPassword = options?.password ?? '';
    if (!cleanPassword.trim()) {
      throw new Error('Informe sua senha atual para confirmar a exclusão permanente.');
    }
    if (!user.email) {
      throw new Error('Conta sem e-mail associado para reautenticação.');
    }
    const credential = EmailAuthProvider.credential(user.email, cleanPassword);
    await reauthenticateWithCredential(user, credential);
  } else if (hasGoogleProvider) {
    await reauthenticateWithPopup(user, googleProvider);
  } else if (options?.password?.trim() && user.email) {
    const credential = EmailAuthProvider.credential(user.email, options.password);
    await reauthenticateWithCredential(user, credential);
  }

  await user.getIdToken(true);
  const uid = user.uid;

  // 2. Delete all civic reports authored by this user across all cities (+ moderation queue + affected streets + Storage photos)
  const authoredSnap = await getDocs(
    query(collection(db, 'reports'), where('authorId', '==', uid))
  );

  const authoredReportIds = new Set<string>();
  const affectedCityIds = new Set<string>();
  const assetUrlsToDelete: string[] = [];
  const reportDeletionGroups: DocumentReference[][] = [];

  for (const repDoc of authoredSnap.docs) {
    const data = repDoc.data();
    authoredReportIds.add(repDoc.id);

    if (typeof data.cityId === 'string' && data.cityId.trim()) {
      affectedCityIds.add(data.cityId.trim());
    }
    if (typeof data.photoUrl === 'string' && data.photoUrl.trim()) {
      assetUrlsToDelete.push(data.photoUrl.trim());
    }
    if (
      data.resolutionSubmittedById === uid &&
      typeof data.resolutionPhotoUrl === 'string' &&
      data.resolutionPhotoUrl.trim()
    ) {
      assetUrlsToDelete.push(data.resolutionPhotoUrl.trim());
    }

    const groupRefs: DocumentReference[] = [];

    if (
      data.category === 'Sem Energia' ||
      data.category === 'Sem Água' ||
      data.category === 'Alagamento'
    ) {
      try {
        const streetsSnap = await getDocs(
          collection(db, 'reports', repDoc.id, 'affected_streets')
        );
        streetsSnap.docs.forEach((streetDoc) => {
          groupRefs.push(streetDoc.ref);
        });
      } catch {
        // Best-effort subcollection cleanup
      }
    }

    try {
      const modRef = doc(db, 'moderation_queue', repDoc.id);
      const modSnap = await getDoc(modRef);
      if (modSnap.exists()) {
        groupRefs.push(modRef);
      }
    } catch {
      // Non-blocking moderation check
    }

    groupRefs.push(repDoc.ref);
    reportDeletionGroups.push(groupRefs);
  }

  // Commit in report-aligned batches so moderation_queue and affected_streets stay atomic with parent report
  let activeBatch = writeBatch(db);
  let activeBatchOps = 0;

  for (const groupRefs of reportDeletionGroups) {
    if (activeBatchOps > 0 && activeBatchOps + groupRefs.length > 400) {
      await activeBatch.commit();
      activeBatch = writeBatch(db);
      activeBatchOps = 0;
    }

    for (const ref of groupRefs) {
      activeBatch.delete(ref);
      activeBatchOps += 1;
      if (activeBatchOps >= 450) {
        await activeBatch.commit();
        activeBatch = writeBatch(db);
        activeBatchOps = 0;
      }
    }
  }

  if (activeBatchOps > 0) {
    try {
      await activeBatch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'reports');
    }
  }

  // 2b. Delete all Causa Animal posts authored by this user (+ moderation_queue + subcollections + Storage photos)
  const authoredPetPostIds = new Set<string>();
  try {
    const authoredPetsSnap = await getDocs(
      query(collection(db, 'pet_posts'), where('authorId', '==', uid))
    );
    const petDeletionGroups: DocumentReference[][] = [];

    for (const petDoc of authoredPetsSnap.docs) {
      authoredPetPostIds.add(petDoc.id);
      const data = petDoc.data();
      if (typeof data.photoUrl === 'string' && data.photoUrl.trim()) {
        assetUrlsToDelete.push(data.photoUrl.trim());
      }

      const groupRefs: DocumentReference[] = [];
      try {
        const modRef = doc(db, 'moderation_queue', petDoc.id);
        const modSnap = await getDoc(modRef);
        if (modSnap.exists()) {
          groupRefs.push(modRef);
        }
      } catch {
        // Non-blocking moderation check
      }

      try {
        const [interestsSnap, commentsSnap, supportsSnap] = await Promise.all([
          getDocs(collection(db, 'pet_posts', petDoc.id, 'interests')),
          getDocs(collection(db, 'pet_posts', petDoc.id, 'comments')),
          getDocs(collection(db, 'pet_posts', petDoc.id, 'supports')),
        ]);
        interestsSnap.docs.forEach((d) => {
          if (groupRefs.length < 400) groupRefs.push(d.ref);
        });
        commentsSnap.docs.forEach((d) => {
          if (groupRefs.length < 400) groupRefs.push(d.ref);
        });
        supportsSnap.docs.forEach((d) => {
          if (groupRefs.length < 400) groupRefs.push(d.ref);
        });
      } catch {
        // Best-effort subcollection cleanup (Cloud Function onPetPostDeleted also cleans recursively)
      }

      groupRefs.push(petDoc.ref);
      petDeletionGroups.push(groupRefs);
    }

    let petBatch = writeBatch(db);
    let petBatchOps = 0;

    for (const groupRefs of petDeletionGroups) {
      if (petBatchOps > 0 && petBatchOps + groupRefs.length > 400) {
        await petBatch.commit();
        petBatch = writeBatch(db);
        petBatchOps = 0;
      }

      for (const ref of groupRefs) {
        petBatch.delete(ref);
        petBatchOps += 1;
        if (petBatchOps >= 450) {
          await petBatch.commit();
          petBatch = writeBatch(db);
          petBatchOps = 0;
        }
      }
    }

    if (petBatchOps > 0) {
      await petBatch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'pet_posts');
  }

  // 3. Remove user's stored Storage images best-effort
  if (assetUrlsToDelete.length > 0) {
    await Promise.allSettled(
      assetUrlsToDelete.map((url) => deleteStorageAssetByUrl(url))
    );
  }

  // 4. Remove private confirmation records (and best-effort decrement open reports from other authors)
  try {
    const confirmationsSnap = await getDocs(
      collection(db, 'users_private', uid, 'confirmations')
    );

    for (const confDoc of confirmationsSnap.docs) {
      const reportId = confDoc.id;
      if (!authoredReportIds.has(reportId)) {
        try {
          const targetReportRef = doc(db, 'reports', reportId);
          const targetReportSnap = await getDoc(targetReportRef);
          if (targetReportSnap.exists()) {
            const reportData = targetReportSnap.data();
            const currentCount = Number(reportData.confirmations || 0);
            if (reportData.status !== 'Resolvido' && currentCount > 0) {
              const confirmBatch = writeBatch(db);
              confirmBatch.update(targetReportRef, {
                confirmations: currentCount - 1,
                updatedAt: serverTimestamp(),
              });
              confirmBatch.delete(doc(db, 'reports', reportId, 'confirmations', uid));
              confirmBatch.delete(confDoc.ref);
              await confirmBatch.commit();
              continue;
            }
          }
        } catch {
          // Fallback to deleting private confirmation record below
        }
      }

      await deleteDoc(confDoc.ref).catch(() => undefined);
    }
  } catch {
    // Non-blocking private confirmations cleanup
  }

  // 4b. Remove user's launch beta feedback entries best-effort (LGPD)
  try {
    const feedbackSnap = await getDocs(
      query(collection(db, 'app_feedback'), where('authorId', '==', uid))
    );
    if (!feedbackSnap.empty) {
      await Promise.allSettled(
        feedbackSnap.docs.map((fbDoc) => deleteDoc(fbDoc.ref))
      );
    }
  } catch {
    // Non-blocking feedback cleanup
  }

  // 4c. Remove user's private notifications & FCM device tokens best-effort (LGPD)
  try {
    const [notifsSnap, tokensSnap] = await Promise.all([
      getDocs(query(collection(db, 'users_private', uid, 'notifications'), where('uid', '==', uid))),
      getDocs(query(collection(db, 'users_private', uid, 'fcm_tokens'), where('uid', '==', uid))),
    ]);
    await Promise.allSettled([
      ...notifsSnap.docs.map((nDoc) => deleteDoc(nDoc.ref)),
      ...tokensSnap.docs.map((tDoc) => deleteDoc(tDoc.ref)),
    ]);
  } catch {
    // Non-blocking notifications/tokens cleanup
  }

  // 4d. Remove user's private adoption interests submitted on other users' pet posts (LGPD)
  try {
    const myInterestsSnap = await getDocs(
      query(collectionGroup(db, 'interests'), where('applicantUid', '==', uid))
    );
    if (!myInterestsSnap.empty) {
      const remainingInterests = myInterestsSnap.docs.filter((iDoc) => {
        const postId = String(iDoc.data().postId || iDoc.ref.parent.parent?.id || '');
        return !authoredPetPostIds.has(postId);
      });
      if (remainingInterests.length > 0) {
        await Promise.allSettled(remainingInterests.map((iDoc) => deleteDoc(iDoc.ref)));
      }
    }
  } catch {
    // Non-blocking adoption interests cleanup
  }

  // 4e. Remove private pet_support records (and best-effort decrement open pet_posts from other authors)
  try {
    const petSupportsSnap = await getDocs(
      collection(db, 'users_private', uid, 'pet_supports')
    );

    for (const supDoc of petSupportsSnap.docs) {
      const postId = supDoc.id;
      if (!authoredPetPostIds.has(postId)) {
        try {
          const targetPetRef = doc(db, 'pet_posts', postId);
          const targetPetSnap = await getDoc(targetPetRef);
          if (targetPetSnap.exists()) {
            const petData = targetPetSnap.data();
            const currentCount = Math.max(0, Math.trunc(Number(petData.supportCount || 0)));
            const isOpenStatus =
              petData.status === 'available' ||
              petData.status === 'needs_help' ||
              petData.status === 'in_care';
            if (isOpenStatus && currentCount > 0) {
              const supportBatch = writeBatch(db);
              supportBatch.update(targetPetRef, {
                supportCount: currentCount - 1,
                updatedAt: serverTimestamp(),
              });
              supportBatch.delete(doc(db, 'pet_posts', postId, 'supports', uid));
              supportBatch.delete(supDoc.ref);
              await supportBatch.commit();
              continue;
            }
          }
        } catch {
          // Fallback to deleting private support record below
        }
      }

      await deleteDoc(supDoc.ref).catch(() => undefined);
    }
  } catch {
    // Non-blocking private pet supports cleanup
  }

  // 4f. Remove user's affiliate referral attribution and decrement affiliate counters best-effort (LGPD)
  try {
    await affiliateService.cleanupUserReferralOnAccountDeletion(uid);
  } catch {
    // Non-blocking referral cleanup
  }

  // 5. Rebuild city_stats for every city where this user had reports (only when client-side stats are active)
  if (!IS_CLOUD_FUNCTIONS_ENABLED) {
    for (const cityId of affectedCityIds) {
      try {
        const statsSnap = await getDoc(doc(db, 'city_stats', cityId));
        if (statsSnap.exists()) {
          await storageService.rebuildCityStatsFromCloud(cityId);
        }
      } catch {
        // Non-blocking stats rebuild
      }
    }
  }

  // 6. Atomically delete private rate limits, private user doc, and public profile doc
  const accountBatch = writeBatch(db);
  accountBatch.delete(doc(db, 'users_private', uid, 'rate_limits', 'reports'));
  accountBatch.delete(doc(db, 'users_private', uid, 'rate_limits', 'comments'));
  accountBatch.delete(doc(db, 'users_private', uid, 'rate_limits', 'pets'));
  accountBatch.delete(doc(db, 'users_private', uid));
  accountBatch.delete(doc(db, 'users', uid));

  try {
    await accountBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }

  // 7. Clear local rate-limit/profile caches and delete Firebase Authentication user last
  clearCachedUserProfile();
  try {
    window.localStorage.removeItem('olhonarua_rate_limits_v1');
  } catch {
    // Ignore localStorage restrictions
  }

  await deleteUser(user);

  return { deletedReportsCount: authoredReportIds.size };
}
