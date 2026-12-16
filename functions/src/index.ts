import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { setGlobalOptions } from 'firebase-functions/v2';
import {
  onDocumentCreated,
  onDocumentDeleted,
  onDocumentUpdated,
  onDocumentWritten,
} from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID ||
  'ai-studio-olhonarua-53ac7510-4c32-43e2-be48-0373214df4d8';
const FUNCTION_REGION = process.env.FUNCTION_REGION || 'southamerica-east1';

setGlobalOptions({
  region: FUNCTION_REGION,
  cpu: 'gcf_gen1',
  maxInstances: 5,
});
const RETENTION_MEDIA_DAYS = Math.max(7, Number(process.env.RETENTION_MEDIA_DAYS || 90));
const RETENTION_ARCHIVE_DAYS = Math.max(
  RETENTION_MEDIA_DAYS + 30,
  Number(process.env.RETENTION_ARCHIVE_DAYS || 365)
);
const PET_RETENTION_MEDIA_DAYS = Math.max(7, Number(process.env.PET_RETENTION_MEDIA_DAYS || 30));
const PET_RETENTION_ARCHIVE_DAYS = Math.max(
  PET_RETENTION_MEDIA_DAYS + 30,
  Number(process.env.PET_RETENTION_ARCHIVE_DAYS || 180)
);
const PET_EXPIRED_ADOPTION_PURGE_DAYS = Math.max(
  15,
  Number(process.env.PET_EXPIRED_ADOPTION_PURGE_DAYS || 60)
);

const app = initializeApp();
const db = getFirestore(app, FIRESTORE_DATABASE_ID);

function getDaysOpenFromData(data: Record<string, unknown>): number {
  const createdVal = data.createdAt;
  const resolvedVal = data.resolvedAt;
  const startMs =
    createdVal instanceof Timestamp
      ? createdVal.toMillis()
      : typeof createdVal === 'string'
        ? Date.parse(createdVal)
        : Date.now();
  const endMs =
    resolvedVal instanceof Timestamp
      ? resolvedVal.toMillis()
      : typeof resolvedVal === 'string'
        ? Date.parse(resolvedVal)
        : Date.now();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  const days = (endMs - startMs) / (1000 * 60 * 60 * 24);
  return Math.min(3650, Math.round(days * 10) / 10);
}

function sanitizeNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) {
      result[cleanKey] = Math.round(n);
    }
  }
  return result;
}

function pickTopNeighborhood(
  counts: Record<string, number>,
  totalCap: number
): { name: string; count: number } | null {
  let topName = '';
  let topCount = 0;
  for (const [name, count] of Object.entries(counts)) {
    if (count > topCount) {
      topName = name;
      topCount = count;
    }
  }
  if (!topName || topCount <= 0) return null;
  return {
    name: topName.slice(0, 80),
    count: Math.min(topCount, Math.max(totalCap, 0)),
  };
}

function sanitizeDecimalNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) {
      result[cleanKey] = Math.round(n * 10) / 10;
    }
  }
  return result;
}

const CITIZEN_TIER_THRESHOLDS_SERVER = [
  {
    tier: 5,
    title: 'Pilar da Cidade',
    minPosts: 25,
    minImpactScore: 250,
    minResolved: 10,
    minAccountDays: 730,
  },
  {
    tier: 4,
    title: 'Referência Urbana',
    minPosts: 15,
    minImpactScore: 120,
    minResolved: 5,
    minAccountDays: 365,
  },
  {
    tier: 3,
    title: 'Guardião do Bairro',
    minPosts: 8,
    minImpactScore: 50,
    minResolved: 2,
    minAccountDays: 180,
  },
  {
    tier: 2,
    title: 'Morador Ativo',
    minPosts: 3,
    minImpactScore: 15,
    minResolved: 0,
    minAccountDays: 30,
  },
  {
    tier: 1,
    title: 'Primeiro Olhar',
    minPosts: 1,
    minImpactScore: 4,
    minResolved: 0,
    minAccountDays: 0,
  },
  {
    tier: 0,
    title: 'Vizinho Chegando',
    minPosts: 0,
    minImpactScore: 0,
    minResolved: 0,
    minAccountDays: 0,
  },
] as const;

function computeCitizenAccountAgeDaysServer(createdVal: unknown): number {
  const createdMs =
    createdVal instanceof Timestamp
      ? createdVal.toMillis()
      : typeof createdVal === 'string'
        ? Date.parse(createdVal)
        : NaN;
  if (!Number.isFinite(createdMs) || createdMs > Date.now()) return 0;
  return Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000));
}

function evaluateCitizenTierServer(metrics: {
  validPostsCount: number;
  resolvedCount: number;
  impactScore: number;
  accountAgeDays: number;
}): { tier: number; label: string } {
  for (const def of CITIZEN_TIER_THRESHOLDS_SERVER) {
    if (def.tier === 0) continue;
    if (
      metrics.validPostsCount >= def.minPosts &&
      metrics.impactScore >= def.minImpactScore &&
      metrics.resolvedCount >= def.minResolved &&
      metrics.accountAgeDays >= def.minAccountDays
    ) {
      return { tier: def.tier, label: def.title };
    }
  }
  return { tier: 0, label: 'Vizinho Chegando' };
}

async function recomputeUserCitizenBadge(
  uid: string
): Promise<{ tier: number; label: string } | null> {
  const cleanUid = uid.trim();
  if (!cleanUid || !/^[a-zA-Z0-9_-]{4,128}$/.test(cleanUid)) return null;

  const userRef = db.collection('users').doc(cleanUid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) return null;

  const userData = (userSnap.data() || {}) as Record<string, unknown>;
  const accountAgeDays = computeCitizenAccountAgeDaysServer(userData.createdAt);

  const [reportsSnap, petPostsSnap, reportConfirmCountSnap, petSupportCountSnap] =
    await Promise.all([
      db
        .collection('reports')
        .where('authorId', '==', cleanUid)
        .select('status', 'confirmations', 'hidden')
        .get(),
      db
        .collection('pet_posts')
        .where('authorId', '==', cleanUid)
        .select('status', 'supportCount', 'hidden')
        .get(),
      db
        .collection('users_private')
        .doc(cleanUid)
        .collection('confirmations')
        .count()
        .get(),
      db
        .collection('users_private')
        .doc(cleanUid)
        .collection('pet_supports')
        .count()
        .get(),
    ]);

  let validPostsCount = 0;
  let resolvedCount = 0;
  let receivedSupportPoints = 0;

  for (const docSnap of reportsSnap.docs) {
    const d = docSnap.data() as Record<string, unknown>;
    if (d.hidden === true) continue;
    validPostsCount += 1;
    if (d.status === 'Resolvido') {
      resolvedCount += 1;
    }
    const communitySupports = Math.max(0, Math.trunc(Number(d.confirmations || 0)) - 1);
    receivedSupportPoints += Math.min(10, communitySupports);
  }

  for (const docSnap of petPostsSnap.docs) {
    const d = docSnap.data() as Record<string, unknown>;
    if (d.hidden === true) continue;
    validPostsCount += 1;
    if (d.status === 'adopted' || d.status === 'rescued') {
      resolvedCount += 1;
    }
    const petSupports = Math.max(0, Math.trunc(Number(d.supportCount || 0)));
    receivedSupportPoints += Math.min(10, petSupports);
  }

  const supportsGivenCount =
    Math.max(0, Math.trunc(reportConfirmCountSnap.data().count || 0)) +
    Math.max(0, Math.trunc(petSupportCountSnap.data().count || 0));

  const impactScore =
    validPostsCount * 4 + resolvedCount * 8 + supportsGivenCount + receivedSupportPoints;

  const evaluated = evaluateCitizenTierServer({
    validPostsCount,
    resolvedCount,
    impactScore,
    accountAgeDays,
  });

  const prev = (userData.citizenBadge || {}) as Record<string, unknown>;
  const unchanged =
    Number(prev.tier) === evaluated.tier &&
    String(prev.label || '') === evaluated.label &&
    Number(prev.validPostsCount) === validPostsCount &&
    Number(prev.resolvedCount) === resolvedCount &&
    Number(prev.supportsGivenCount) === supportsGivenCount &&
    Number(prev.impactScore) === impactScore;

  if (!unchanged) {
    await userRef
      .update({
        citizenBadge: {
          tier: evaluated.tier,
          label: evaluated.label,
          validPostsCount,
          resolvedCount,
          supportsGivenCount,
          impactScore,
          updatedAt: FieldValue.serverTimestamp(),
        },
      })
      .catch(() => undefined);
  }

  return evaluated;
}

async function stampAuthorTierOnDoc(
  docRef: FirebaseFirestore.DocumentReference,
  authorId: string,
  isOfficial: boolean
): Promise<void> {
  if (isOfficial || !authorId) return;
  const userSnap = await db.collection('users').doc(authorId).get();
  if (!userSnap.exists) return;

  const existingBadge = (userSnap.data()?.citizenBadge || {}) as Record<string, unknown>;
  let tier = Math.trunc(Number(existingBadge.tier || 0));
  if (tier <= 0) {
    const recomputed = await recomputeUserCitizenBadge(authorId).catch(() => null);
    tier = recomputed?.tier ?? 0;
  }

  if (tier >= 1 && tier <= 5) {
    await docRef.update({ authorTier: tier }).catch(() => undefined);
  }
}

interface ResolutionBucketsServer {
  under24h: number;
  days1to7: number;
  days7to30: number;
  over30d: number;
}

function sanitizeResolutionBuckets(raw: unknown): ResolutionBucketsServer {
  const src =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const toInt = (val: unknown) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  return {
    under24h: toInt(src.under24h),
    days1to7: toInt(src.days1to7),
    days7to30: toInt(src.days7to30),
    over30d: toInt(src.over30d),
  };
}

function getResolutionBucketKey(daysOpen: number): keyof ResolutionBucketsServer {
  if (daysOpen < 1) return 'under24h';
  if (daysOpen <= 7) return 'days1to7';
  if (daysOpen <= 30) return 'days7to30';
  return 'over30d';
}

function formatCityNameFallback(cityId: string): string {
  const withoutUf = cityId.replace(/-[a-z]{2}$/i, '');
  const words = withoutUf.split('-').filter(Boolean);
  if (words.length === 0) return cityId;
  return words
    .map((w) => (w.length <= 2 ? w.toLowerCase() : `${w.charAt(0).toUpperCase()}${w.slice(1)}`))
    .join(' ')
    .slice(0, 80);
}

const BRAZIL_STATE_NAMES: Record<string, string> = {
  AC: 'Acre',
  AL: 'Alagoas',
  AP: 'Amapá',
  AM: 'Amazonas',
  BA: 'Bahia',
  CE: 'Ceará',
  DF: 'Distrito Federal',
  ES: 'Espírito Santo',
  GO: 'Goiás',
  MA: 'Maranhão',
  MT: 'Mato Grosso',
  MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais',
  PA: 'Pará',
  PB: 'Paraíba',
  PR: 'Paraná',
  PE: 'Pernambuco',
  PI: 'Piauí',
  RJ: 'Rio de Janeiro',
  RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul',
  RO: 'Rondônia',
  RR: 'Roraima',
  SC: 'Santa Catarina',
  SP: 'São Paulo',
  SE: 'Sergipe',
  TO: 'Tocantins',
};

function extractStateUfFromCityId(cityId: string): string {
  const clean = cityId.trim().toLowerCase();
  const match = clean.match(/-([a-z]{2})$/);
  return match ? match[1].toUpperCase() : 'GLOBAL';
}

function extractStorageObjectLocation(
  url: unknown
): { bucket?: string; path: string } | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://firebasestorage.googleapis.com/')) return null;

  try {
    const parsed = new URL(trimmed);
    const marker = '/o/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return null;
    const encodedPath = parsed.pathname.slice(idx + marker.length);
    const bucketMatch = parsed.pathname.match(/\/v0\/b\/([^/]+)\/o\//);
    return {
      bucket: bucketMatch?.[1] ? decodeURIComponent(bucketMatch[1]) : undefined,
      path: decodeURIComponent(encodedPath),
    };
  } catch {
    return null;
  }
}

/**
 * ETAPA 4.1 — Reconciliação autoritativa de confirmações ("Também me afeta")
 */
export const reconcileReportConfirmations = onDocumentWritten(
  {
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) return;

    const countSnap = await reportRef.collection('confirmations').count().get();
    const actualCount = countSnap.data().count;
    const storedCount = Number(reportSnap.data()?.confirmations ?? 0);

    if (storedCount !== actualCount) {
      await reportRef.update({
        confirmations: actualCount,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
);

/**
 * ETAPA 4.1 — Reconciliação autoritativa de comentários e vínculo de lastCommentId
 */
export const reconcileReportCommentsCount = onDocumentCreated(
  {
    document: 'reports/{reportId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId, commentId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) return;

    const countSnap = await reportRef.collection('comments').count().get();
    const actualCount = countSnap.data().count;
    const data = reportSnap.data();

    if (Number(data?.commentsCount ?? 0) !== actualCount || data?.lastCommentId !== commentId) {
      await reportRef.update({
        commentsCount: actualCount,
        lastCommentId: commentId,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
);

/**
 * ETAPA 4.1 — Reconciliação escalável de ruas sem energia (/affected_streets)
 */
export const reconcileOutageAffectedStreets = onDocumentCreated(
  {
    document: 'reports/{reportId}/affected_streets/{streetId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId, streetId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) return;

    const reportData = reportSnap.data();
    if (
      reportData?.category !== 'Sem Energia' &&
      reportData?.category !== 'Sem Água' &&
      reportData?.category !== 'Alagamento'
    ) {
      return;
    }

    const countSnap = await reportRef.collection('affected_streets').count().get();
    const subCount = countSnap.data().count;
    const legacyCount = Array.isArray(reportData?.affectedStreets)
      ? reportData.affectedStreets.length
      : 0;
    const targetCount = Math.max(1, subCount, legacyCount);

    if (
      Number(reportData?.affectedStreetsCount ?? 0) !== targetCount ||
      reportData?.lastStreetId !== streetId
    ) {
      await reportRef.update({
        affectedStreetsCount: targetCount,
        lastStreetId: streetId,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
);

/**
 * ETAPA 4.1 + PLANO C — Contagem segura server-side de cliques em anunciantes (protegida por App Check)
 */
export const trackSponsorClick = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
  },
  async (request) => {
    const rawSponsorId = (request.data as { sponsorId?: unknown })?.sponsorId;
    if (typeof rawSponsorId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(rawSponsorId)) {
      throw new HttpsError('invalid-argument', 'Identificador de anunciante inválido.');
    }

    const sponsorRef = db.collection('sponsors').doc(rawSponsorId);
    const sponsorSnap = await sponsorRef.get();
    if (!sponsorSnap.exists) {
      throw new HttpsError('not-found', 'Anunciante não encontrado.');
    }

    await sponsorRef.update({
      clicks: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { ok: true };
  }
);

/**
 * PLANO C — Contagem em lote anti-flood de impressões de anunciantes (protegida por App Check)
 */
export const trackSponsorImpressions = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
  },
  async (request) => {
    const rawIds = (request.data as { sponsorIds?: unknown })?.sponsorIds;
    if (!Array.isArray(rawIds)) {
      throw new HttpsError('invalid-argument', 'Lista de anunciantes inválida.');
    }

    const uniqueIds = Array.from(
      new Set(
        rawIds.filter(
          (id): id is string =>
            typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
        )
      )
    ).slice(0, 15);

    if (uniqueIds.length === 0) {
      return { ok: true, updated: 0 };
    }

    const refs = uniqueIds.map((id) => db.collection('sponsors').doc(id));
    const snaps = await db.getAll(...refs);
    const batch = db.batch();
    let updated = 0;

    for (const snap of snaps) {
      if (!snap.exists) continue;
      batch.update(snap.ref, {
        impressions: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
      updated += 1;
    }

    if (updated > 0) {
      await batch.commit();
    }

    return { ok: true, updated };
  }
);

async function computeLiveCityStatsFromServer(
  cityId: string,
  existingArchived: Record<string, unknown> | null
): Promise<{
  firestorePayload: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
}> {
  const archivedTotal = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.total || 0)))
    : 0;
  const archivedResolved = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.resolvedCount || 0)))
    : 0;
  const archivedDays = existingArchived
    ? Math.max(0, Number(existingArchived.totalResolutionDays || 0))
    : 0;
  const archivedCatTotals = existingArchived
    ? sanitizeNumberMap(existingArchived.categoryTotalCounts)
    : {};
  const archivedCatResolved = existingArchived
    ? sanitizeNumberMap(existingArchived.categoryResolvedCounts)
    : {};
  const archivedCatResDays = existingArchived
    ? sanitizeDecimalNumberMap(existingArchived.categoryResolutionDays)
    : {};
  const archivedBuckets = existingArchived
    ? sanitizeResolutionBuckets(existingArchived.resolutionBuckets)
    : { under24h: 0, days1to7: 0, days7to30: 0, over30d: 0 };
  const archivedNeighborhoods = existingArchived
    ? sanitizeNumberMap(existingArchived.neighborhoodCounts)
    : {};

  let openCount = 0;
  let awaitingCount = 0;
  let liveResolvedCount = 0;
  let liveResolutionDays = 0;
  let detectedCityName = '';
  const catTotals: Record<string, number> = { ...archivedCatTotals };
  const catOpens: Record<string, number> = {};
  const catResolved: Record<string, number> = { ...archivedCatResolved };
  const catResDays: Record<string, number> = { ...archivedCatResDays };
  const resolutionBuckets: ResolutionBucketsServer = { ...archivedBuckets };
  const nCounts: Record<string, number> = { ...archivedNeighborhoods };

  let cursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  while (true) {
    let batchQuery: FirebaseFirestore.Query = db
      .collection('reports')
      .where('cityId', '==', cityId)
      .select(
        'cityName',
        'status',
        'category',
        'neighborhood',
        'createdAt',
        'resolvedAt',
        'retentionArchived'
      );

    if (cursorDoc) {
      batchQuery = batchQuery.startAfter(cursorDoc);
    }

    const batchSnap = await batchQuery.limit(1000).get();
    if (batchSnap.empty) break;

    for (const docSnap of batchSnap.docs) {
      const d = docSnap.data() as Record<string, unknown>;
      if (d.retentionArchived === true) continue;

      if (!detectedCityName && typeof d.cityName === 'string' && d.cityName.trim().length >= 2) {
        detectedCityName = d.cityName.trim().slice(0, 80);
      }

      const status = String(d.status || 'Em aberto');
      const cat = String(d.category || '');
      if (status === 'Resolvido') {
        const daysOpen = getDaysOpenFromData(d);
        liveResolvedCount += 1;
        liveResolutionDays += daysOpen;
        if (cat) {
          catResolved[cat] = (catResolved[cat] ?? 0) + 1;
          catResDays[cat] = Math.round(((catResDays[cat] ?? 0) + daysOpen) * 10) / 10;
        }
        const bucketKey = getResolutionBucketKey(daysOpen);
        resolutionBuckets[bucketKey] += 1;
      } else if (status === 'Aguardando confirmação') {
        awaitingCount += 1;
      } else {
        openCount += 1;
      }

      if (cat) {
        catTotals[cat] = (catTotals[cat] ?? 0) + 1;
        if (status !== 'Resolvido') {
          catOpens[cat] = (catOpens[cat] ?? 0) + 1;
        }
      }

      const n = String(d.neighborhood || 'Centro').trim().slice(0, 80);
      if (n && (n in nCounts || Object.keys(nCounts).length < 480)) {
        nCounts[n] = (nCounts[n] ?? 0) + 1;
      }
    }

    if (batchSnap.docs.length < 1000) break;
    cursorDoc = batchSnap.docs[batchSnap.docs.length - 1];
  }

  const resolvedCount = liveResolvedCount + archivedResolved;
  const total = openCount + awaitingCount + resolvedCount;
  const totalResolutionDays =
    Math.round((liveResolutionDays + archivedDays) * 10) / 10;
  const top = pickTopNeighborhood(nCounts, total);
  const resolvedCityName = (detectedCityName || formatCityNameFallback(cityId)).slice(0, 80);

  const stateUF = extractStateUfFromCityId(cityId);
  const firestorePayload: Record<string, unknown> = {
    cityId,
    stateUF,
    ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
    total,
    openCount,
    awaitingCount,
    resolvedCount,
    totalResolutionDays,
    categoryTotalCounts: catTotals,
    categoryOpenCounts: catOpens,
    categoryResolvedCounts: catResolved,
    categoryResolutionDays: catResDays,
    resolutionBuckets,
    neighborhoodCounts: nCounts,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (existingArchived) {
    firestorePayload.archivedStats = existingArchived;
  }
  if (top) {
    firestorePayload.topNeighborhoodName = top.name;
    firestorePayload.topNeighborhoodCount = top.count;
  }

  const clientArchived = existingArchived
    ? {
        total: archivedTotal,
        resolvedCount: archivedResolved,
        totalResolutionDays: Math.round(archivedDays * 10) / 10,
        categoryTotalCounts: archivedCatTotals,
        categoryResolvedCounts: archivedCatResolved,
        categoryResolutionDays: archivedCatResDays,
        resolutionBuckets: archivedBuckets,
        neighborhoodCounts: archivedNeighborhoods,
        ...(existingArchived.lastArchivedAt instanceof Timestamp
          ? { lastArchivedAt: existingArchived.lastArchivedAt.toDate().toISOString() }
          : typeof existingArchived.lastArchivedAt === 'string'
            ? { lastArchivedAt: existingArchived.lastArchivedAt }
            : {}),
      }
    : undefined;

  const clientPayload: Record<string, unknown> = {
    cityId,
    stateUF,
    ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
    total,
    openCount,
    awaitingCount,
    resolvedCount,
    totalResolutionDays,
    categoryTotalCounts: catTotals,
    categoryOpenCounts: catOpens,
    categoryResolvedCounts: catResolved,
    categoryResolutionDays: catResDays,
    resolutionBuckets,
    neighborhoodCounts: nCounts,
    updatedAt: new Date().toISOString(),
  };
  if (top) {
    clientPayload.topNeighborhoodName = top.name;
    clientPayload.topNeighborhoodCount = top.count;
  }
  if (clientArchived) {
    clientPayload.archivedStats = clientArchived;
  }

  return { firestorePayload, clientPayload };
}

/**
 * ETAPA 4.1 — Atualização server-side de /city_stats/{cityId} ao criar, atualizar ou excluir relato
 */
export const syncCityStatsOnReportWrite = onDocumentWritten(
  {
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;

    const cityId = String(afterData?.cityId || beforeData?.cityId || '');
    if (!cityId || !/^[a-z0-9-]{2,100}$/.test(cityId)) return;

    const beforeStatus = beforeData ? String(beforeData.status || 'Em aberto') : null;
    const afterStatus = afterData ? String(afterData.status || 'Em aberto') : null;

    // Relatos expurgados pela política de retenção já foram preservados em archivedStats; não descontar
    if (!afterData && beforeData?.retentionArchived === true) {
      return;
    }

    const beforeCategory = beforeData ? String(beforeData.category || '') : '';
    const afterCategory = afterData ? String(afterData.category || '') : '';
    const beforeNeighborhood = beforeData
      ? String(beforeData.neighborhood || 'Centro').trim().slice(0, 80)
      : '';
    const afterNeighborhood = afterData
      ? String(afterData.neighborhood || 'Centro').trim().slice(0, 80)
      : '';

    // Ignorar edições que não afetam métricas agregadas (ex: cliques, comentários, votos, limpeza de mídia)
    if (
      beforeData &&
      afterData &&
      beforeStatus === afterStatus &&
      beforeCategory === afterCategory &&
      beforeNeighborhood === afterNeighborhood
    ) {
      return;
    }

    const statsRef = db.collection('city_stats').doc(cityId);

    // Bootstrap paginado fora da transação (sem limite fixo de 2.000 docs) caso /city_stats/{cityId} ainda não exista
    const initialStatsSnap = await statsRef.get();
    const bootstrapped = !initialStatsSnap.exists
      ? await computeLiveCityStatsFromServer(cityId, null)
      : null;

    await db.runTransaction(async (tx) => {
      const statsSnap = await tx.get(statsRef);
      if (!statsSnap.exists) {
        const finalBootstrap =
          bootstrapped ?? (await computeLiveCityStatsFromServer(cityId, null));
        tx.set(statsRef, finalBootstrap.firestorePayload);
        return;
      }

      const prev = statsSnap.data() || {};
      let total = Number(prev.total || 0);
      let openCount = Number(prev.openCount || 0);
      let awaitingCount = Number(prev.awaitingCount || 0);
      let resolvedCount = Number(prev.resolvedCount || 0);
      let totalResolutionDays = Number(prev.totalResolutionDays || 0);

      const catTotals = sanitizeNumberMap(prev.categoryTotalCounts);
      const catOpens = sanitizeNumberMap(prev.categoryOpenCounts);
      const catResolved = sanitizeNumberMap(prev.categoryResolvedCounts);
      const catResDays = sanitizeDecimalNumberMap(prev.categoryResolutionDays);
      const resolutionBuckets = sanitizeResolutionBuckets(prev.resolutionBuckets);
      const nCounts = sanitizeNumberMap(prev.neighborhoodCounts);

      // Desconta estado anterior se existia
      if (beforeData) {
        total = Math.max(0, total - 1);
        if (beforeStatus === 'Resolvido') {
          const prevDays = getDaysOpenFromData(beforeData);
          resolvedCount = Math.max(0, resolvedCount - 1);
          totalResolutionDays = Math.max(
            0,
            Math.round((totalResolutionDays - prevDays) * 10) / 10
          );
          if (beforeCategory) {
            const nextCatRes = Math.max(0, (catResolved[beforeCategory] ?? 0) - 1);
            if (nextCatRes > 0) catResolved[beforeCategory] = nextCatRes;
            else delete catResolved[beforeCategory];

            const nextCatDays = Math.max(
              0,
              Math.round(((catResDays[beforeCategory] ?? 0) - prevDays) * 10) / 10
            );
            if (nextCatDays > 0) catResDays[beforeCategory] = nextCatDays;
            else delete catResDays[beforeCategory];
          }
          const prevBucket = getResolutionBucketKey(prevDays);
          resolutionBuckets[prevBucket] = Math.max(0, resolutionBuckets[prevBucket] - 1);
        } else if (beforeStatus === 'Aguardando confirmação') {
          awaitingCount = Math.max(0, awaitingCount - 1);
        } else {
          openCount = Math.max(0, openCount - 1);
        }

        if (beforeCategory) {
          const nextCatTotal = Math.max(0, (catTotals[beforeCategory] ?? 0) - 1);
          if (nextCatTotal > 0) catTotals[beforeCategory] = nextCatTotal;
          else delete catTotals[beforeCategory];

          if (beforeStatus !== 'Resolvido') {
            const nextCatOpen = Math.max(0, (catOpens[beforeCategory] ?? 0) - 1);
            if (nextCatOpen > 0) catOpens[beforeCategory] = nextCatOpen;
            else delete catOpens[beforeCategory];
          }
        }

        if (beforeNeighborhood && beforeNeighborhood in nCounts) {
          const nextN = Math.max(0, (nCounts[beforeNeighborhood] ?? 0) - 1);
          if (nextN > 0) nCounts[beforeNeighborhood] = nextN;
          else delete nCounts[beforeNeighborhood];
        }
      }

      // Soma novo estado se documento ainda existe
      if (afterData) {
        total += 1;
        if (afterStatus === 'Resolvido') {
          const nextDays = getDaysOpenFromData(afterData);
          resolvedCount += 1;
          totalResolutionDays =
            Math.round((totalResolutionDays + nextDays) * 10) / 10;
          if (afterCategory) {
            catResolved[afterCategory] = (catResolved[afterCategory] ?? 0) + 1;
            catResDays[afterCategory] =
              Math.round(((catResDays[afterCategory] ?? 0) + nextDays) * 10) / 10;
          }
          const nextBucket = getResolutionBucketKey(nextDays);
          resolutionBuckets[nextBucket] += 1;
        } else if (afterStatus === 'Aguardando confirmação') {
          awaitingCount += 1;
        } else {
          openCount += 1;
        }

        if (afterCategory) {
          catTotals[afterCategory] = (catTotals[afterCategory] ?? 0) + 1;
          if (afterStatus !== 'Resolvido') {
            catOpens[afterCategory] = (catOpens[afterCategory] ?? 0) + 1;
          }
        }

        if (
          afterNeighborhood &&
          (afterNeighborhood in nCounts || Object.keys(nCounts).length < 480)
        ) {
          nCounts[afterNeighborhood] = (nCounts[afterNeighborhood] ?? 0) + 1;
        }
      }

      const top = pickTopNeighborhood(nCounts, total);
      const rawCityName = String(afterData?.cityName || beforeData?.cityName || prev.cityName || '').trim();
      const resolvedCityName = (rawCityName || formatCityNameFallback(cityId)).slice(0, 80);
      const updatePayload: Record<string, unknown> = {
        cityId,
        stateUF: extractStateUfFromCityId(cityId),
        ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
        total,
        openCount,
        awaitingCount,
        resolvedCount,
        totalResolutionDays,
        categoryTotalCounts: catTotals,
        categoryOpenCounts: catOpens,
        categoryResolvedCounts: catResolved,
        categoryResolutionDays: catResDays,
        resolutionBuckets,
        neighborhoodCounts: nCounts,
        topNeighborhoodName: top ? top.name : FieldValue.delete(),
        topNeighborhoodCount: top ? top.count : FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      tx.update(statsRef, updatePayload);
    });
  }
);

/**
 * ETAPA 4.2 — Deleção recursiva de subcoleções, espelhos de usuário e imagens órfãs
 */
export const cleanupReportOnDelete = onDocumentDeleted(
  {
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap) return;

    const reportId = event.params.reportId;
    const deletedData = deletedSnap.data() as Record<string, unknown>;

    // 1. Coleta UIDs em /reports/{reportId}/confirmations antes da exclusão recursiva (evita query collectionGroup)
    const reportConfirmationsSnap = await deletedSnap.ref
      .collection('confirmations')
      .select()
      .get();

    const mirrorRefs = reportConfirmationsSnap.docs.map((d) =>
      db.collection('users_private').doc(d.id).collection('confirmations').doc(reportId)
    );

    for (let i = 0; i < mirrorRefs.length; i += 400) {
      const batch = db.batch();
      mirrorRefs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
      await batch.commit();
    }

    // 2. Remove recursivamente comments, confirmations, resolution_confirmations, affected_streets e abuse_reports
    await db.recursiveDelete(deletedSnap.ref);
    await db.collection('moderation_queue').doc(reportId).delete().catch(() => undefined);

    // 3. Limpeza best-effort de imagens anexadas no Firebase Storage
    const storageLocations = [
      extractStorageObjectLocation(deletedData.photoUrl),
      extractStorageObjectLocation(deletedData.resolutionPhotoUrl),
    ].filter((loc): loc is { bucket?: string; path: string } => Boolean(loc));

    if (storageLocations.length > 0) {
      const storageInstance = getStorage(app);
      await Promise.allSettled(
        storageLocations.map((loc) =>
          storageInstance
            .bucket(loc.bucket)
            .file(loc.path)
            .delete({ ignoreNotFound: true })
        )
      );
    }

    if (deletedData.retentionArchived !== true && typeof deletedData.authorId === 'string' && deletedData.authorId) {
      await recomputeUserCitizenBadge(deletedData.authorId).catch(() => null);
    }
  }
);

/**
 * Sincroniza custom claim `olhonaruaRole` com /admins/{uid} para autorizar upload/exclusão de mídia no Storage por operadores
 */
export const syncAdminStorageClaims = onDocumentWritten(
  {
    document: 'admins/{uid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const uid = event.params.uid;
    if (!uid) return;

    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    const rawRole = afterData?.role;
    const nextRole =
      rawRole === 'super_admin' ||
      rawRole === 'state_admin' ||
      rawRole === 'regional_moderator'
        ? rawRole
        : null;

    const authAdmin = getAuth(app);
    try {
      const userRecord = await authAdmin.getUser(uid);
      const currentClaims = { ...(userRecord.customClaims || {}) };
      if (nextRole) {
        currentClaims.olhonaruaRole = nextRole;
      } else {
        delete currentClaims.olhonaruaRole;
      }
      await authAdmin.setCustomUserClaims(uid, currentClaims);
    } catch {
      // Usuário pode já ter sido removido do Firebase Auth
    }
  }
);

/**
 * Limpeza best-effort de banner/mídia no Firebase Storage ao excluir anunciante
 */
export const cleanupSponsorOnDelete = onDocumentDeleted(
  {
    document: 'sponsors/{sponsorId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap) return;

    const deletedData = deletedSnap.data() as Record<string, unknown>;
    const storageLocations = [
      extractStorageObjectLocation(deletedData.mediaUrl),
      extractStorageObjectLocation(deletedData.logoUrl),
    ].filter((loc): loc is NonNullable<typeof loc> => Boolean(loc));

    if (storageLocations.length === 0) return;

    await Promise.all(
      storageLocations.map((loc) =>
        getStorage(app)
          .bucket(loc.bucket)
          .file(loc.path)
          .delete({ ignoreNotFound: true })
          .catch(() => undefined)
      )
    );
  }
);

/**
 * Política de Retenção em 2 Estágios (Escala Nacional):
 * 1) Após RETENTION_MEDIA_DAYS (padrão 90d) de Resolvido: remove mídias do Storage preservando texto e estatísticas.
 * 2) Após RETENTION_ARCHIVE_DAYS (padrão 365d) de Resolvido: consolida métricas em archivedStats de /city_stats/{cityId}
 *    e exclui o documento/subcoleções sem perder o histórico estatístico da cidade.
 */
export const enforceReportRetentionPolicy = onSchedule(
  {
    schedule: 'every 1 hours',
    timeZone: 'America/Sao_Paulo',
    region: FUNCTION_REGION,
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async () => {
    const nowMs = Date.now();
    const mediaCutoff = Timestamp.fromMillis(
      nowMs - RETENTION_MEDIA_DAYS * 24 * 60 * 60 * 1000
    );
    const archiveCutoff = Timestamp.fromMillis(
      nowMs - RETENTION_ARCHIVE_DAYS * 24 * 60 * 60 * 1000
    );

    const storageInstance = getStorage(app);
    const cursorRef = db.collection('_system').doc('retention_cursor');

    // Estágio 1: Limpeza de imagens antigas no Storage (mantendo registro e estatísticas)
    const cursorSnap = await cursorRef.get();
    const lastMediaResolvedAt =
      cursorSnap.exists && cursorSnap.data()?.lastMediaResolvedAt instanceof Timestamp
        ? (cursorSnap.data()?.lastMediaResolvedAt as Timestamp)
        : null;

    let mediaScanned = 0;
    let mediaCursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    let latestMediaResolvedAt: Timestamp | null = null;

    for (let page = 0; page < 3; page += 1) {
      let mediaQuery: FirebaseFirestore.Query = db
        .collection('reports')
        .where('status', '==', 'Resolvido');

      if (lastMediaResolvedAt && !mediaCursorDoc) {
        mediaQuery = mediaQuery.where('resolvedAt', '>', lastMediaResolvedAt);
      }
      mediaQuery = mediaQuery
        .where('resolvedAt', '<=', mediaCutoff)
        .orderBy('resolvedAt', 'asc');

      if (mediaCursorDoc) {
        mediaQuery = mediaQuery.startAfter(mediaCursorDoc);
      }

      const mediaSnap = await mediaQuery.limit(200).get();
      if (mediaSnap.empty) break;

      for (const docSnap of mediaSnap.docs) {
        mediaScanned += 1;
        const d = docSnap.data() as Record<string, unknown>;
        if (d.resolvedAt instanceof Timestamp) {
          latestMediaResolvedAt = d.resolvedAt;
        }
        if (d.mediaArchivedAt) continue;

        const storageLocations = [
          extractStorageObjectLocation(d.photoUrl),
          extractStorageObjectLocation(d.resolutionPhotoUrl),
        ].filter((loc): loc is { bucket?: string; path: string } => Boolean(loc));

        if (storageLocations.length > 0) {
          await Promise.allSettled(
            storageLocations.map((loc) =>
              storageInstance
                .bucket(loc.bucket)
                .file(loc.path)
                .delete({ ignoreNotFound: true })
            )
          );
        }

        const hasInlineOrCloudMedia =
          typeof d.photoUrl === 'string' || typeof d.resolutionPhotoUrl === 'string';
        if (hasInlineOrCloudMedia) {
          await docSnap.ref
            .update({
              photoUrl: FieldValue.delete(),
              resolutionPhotoUrl: FieldValue.delete(),
              mediaArchivedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined);
        }
      }

      if (mediaSnap.docs.length < 200) break;
      mediaCursorDoc = mediaSnap.docs[mediaSnap.docs.length - 1];
      if (mediaScanned >= 500) break;
    }

    if (latestMediaResolvedAt) {
      await cursorRef.set(
        {
          lastMediaResolvedAt: latestMediaResolvedAt,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    // Estágio 2: Expurgo de documentos resolvidos após RETENTION_ARCHIVE_DAYS com preservação em archivedStats
    let archivedCount = 0;
    let archiveCursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

    for (let page = 0; page < 2; page += 1) {
      let archiveQuery: FirebaseFirestore.Query = db
        .collection('reports')
        .where('status', '==', 'Resolvido')
        .where('resolvedAt', '<=', archiveCutoff)
        .orderBy('resolvedAt', 'asc');

      if (archiveCursorDoc) {
        archiveQuery = archiveQuery.startAfter(archiveCursorDoc);
      }

      const archiveSnap = await archiveQuery.limit(125).get();
      if (archiveSnap.empty) break;

      for (const docSnap of archiveSnap.docs) {
        if (archivedCount >= 250) break;

        let shouldDelete = false;
        await db.runTransaction(async (tx) => {
          const freshSnap = await tx.get(docSnap.ref);
          if (!freshSnap.exists) return;

          const data = freshSnap.data() as Record<string, unknown>;
          if (String(data.status || '') !== 'Resolvido') return;

          if (data.retentionArchived === true) {
            shouldDelete = true;
            return;
          }

          const cityId = String(data.cityId || '').trim();
          const category = String(data.category || '').trim();
          const neighborhood = String(data.neighborhood || 'Centro')
            .trim()
            .slice(0, 80);
          const daysOpen = getDaysOpenFromData(data);

          if (/^[a-z0-9-]{2,100}$/.test(cityId)) {
            const statsRef = db.collection('city_stats').doc(cityId);
            const statsSnap = await tx.get(statsRef);

            if (!statsSnap.exists) {
              const catMap = category ? { [category]: 1 } : {};
              const catDaysMap = category ? { [category]: daysOpen } : {};
              const bucketKey = getResolutionBucketKey(daysOpen);
              const bucketsInit: ResolutionBucketsServer = {
                under24h: bucketKey === 'under24h' ? 1 : 0,
                days1to7: bucketKey === 'days1to7' ? 1 : 0,
                days7to30: bucketKey === 'days7to30' ? 1 : 0,
                over30d: bucketKey === 'over30d' ? 1 : 0,
              };
              const nMap = neighborhood ? { [neighborhood]: 1 } : {};
              const top = pickTopNeighborhood(nMap, 1);
              const cityNameRaw = String(data.cityName || '').trim();
              const resolvedCityName = (cityNameRaw || formatCityNameFallback(cityId)).slice(0, 80);
              const initPayload: Record<string, unknown> = {
                cityId,
                stateUF: extractStateUfFromCityId(cityId),
                ...(resolvedCityName.length >= 2 ? { cityName: resolvedCityName } : {}),
                total: 1,
                openCount: 0,
                awaitingCount: 0,
                resolvedCount: 1,
                totalResolutionDays: daysOpen,
                categoryTotalCounts: catMap,
                categoryOpenCounts: {},
                categoryResolvedCounts: catMap,
                categoryResolutionDays: catDaysMap,
                resolutionBuckets: bucketsInit,
                neighborhoodCounts: nMap,
                archivedStats: {
                  total: 1,
                  resolvedCount: 1,
                  totalResolutionDays: daysOpen,
                  categoryTotalCounts: catMap,
                  categoryResolvedCounts: catMap,
                  categoryResolutionDays: catDaysMap,
                  resolutionBuckets: bucketsInit,
                  neighborhoodCounts: nMap,
                  lastArchivedAt: FieldValue.serverTimestamp(),
                },
                updatedAt: FieldValue.serverTimestamp(),
              };
              if (top) {
                initPayload.topNeighborhoodName = top.name;
                initPayload.topNeighborhoodCount = top.count;
              }
              tx.set(statsRef, initPayload);
            } else {
              const prevStats = statsSnap.data() || {};
              const prevArchived =
                prevStats.archivedStats && typeof prevStats.archivedStats === 'object'
                  ? (prevStats.archivedStats as Record<string, unknown>)
                  : {};

              const archivedCatTotals = sanitizeNumberMap(prevArchived.categoryTotalCounts);
              const archivedCatResolved = sanitizeNumberMap(prevArchived.categoryResolvedCounts);
              const archivedCatDays = sanitizeDecimalNumberMap(prevArchived.categoryResolutionDays);
              const archivedBuckets = sanitizeResolutionBuckets(prevArchived.resolutionBuckets);
              if (category) {
                archivedCatTotals[category] = (archivedCatTotals[category] ?? 0) + 1;
                archivedCatResolved[category] = (archivedCatResolved[category] ?? 0) + 1;
                archivedCatDays[category] =
                  Math.round(((archivedCatDays[category] ?? 0) + daysOpen) * 10) / 10;
              }
              const bucketKey = getResolutionBucketKey(daysOpen);
              archivedBuckets[bucketKey] += 1;

              const archivedNeighborhoods = sanitizeNumberMap(prevArchived.neighborhoodCounts);
              if (
                neighborhood &&
                (neighborhood in archivedNeighborhoods ||
                  Object.keys(archivedNeighborhoods).length < 480)
              ) {
                archivedNeighborhoods[neighborhood] =
                  (archivedNeighborhoods[neighborhood] ?? 0) + 1;
              }

              const nextArchivedTotal = Number(prevArchived.total || 0) + 1;
              const nextArchivedResolved = Number(prevArchived.resolvedCount || 0) + 1;
              const nextArchivedDays =
                Math.round((Number(prevArchived.totalResolutionDays || 0) + daysOpen) * 10) / 10;

              tx.update(statsRef, {
                stateUF: extractStateUfFromCityId(cityId),
                archivedStats: {
                  total: nextArchivedTotal,
                  resolvedCount: nextArchivedResolved,
                  totalResolutionDays: nextArchivedDays,
                  categoryTotalCounts: archivedCatTotals,
                  categoryResolvedCounts: archivedCatResolved,
                  categoryResolutionDays: archivedCatDays,
                  resolutionBuckets: archivedBuckets,
                  neighborhoodCounts: archivedNeighborhoods,
                  lastArchivedAt: FieldValue.serverTimestamp(),
                },
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }

          tx.update(docSnap.ref, {
            retentionArchived: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
          shouldDelete = true;
        });

        if (shouldDelete) {
          await docSnap.ref.delete().catch(() => undefined);
          archivedCount += 1;
        }
      }

      if (archiveSnap.docs.length < 125 || archivedCount >= 250) break;
      archiveCursorDoc = archiveSnap.docs[archiveSnap.docs.length - 1];
    }
  }
);

/**
 * Recálculo server-side completo de /city_stats/{cityId} sem limite fixo de documentos,
 * preservando métricas consolidadas em archivedStats e validando RBAC (/admins/{uid}).
 */
export const rebuildCityStats = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
      throw new HttpsError(
        'unauthenticated',
        'Autenticação verificada necessária para recalcular estatísticas.'
      );
    }

    const rawCityId = (request.data as { cityId?: unknown })?.cityId;
    if (typeof rawCityId !== 'string' || !/^[a-z0-9-]{2,100}$/.test(rawCityId)) {
      throw new HttpsError('invalid-argument', 'Identificador de município inválido.');
    }

    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let isAuthorized = callerEmail === 'hacker3d22@gmail.com';
    if (!isAuthorized) {
      const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
      if (adminSnap.exists) {
        const adminData = adminSnap.data() as Record<string, unknown>;
        const role = adminData.role;
        const cityIds = Array.isArray(adminData.cityIds) ? adminData.cityIds : [];
        const stateUFs = Array.isArray(adminData.stateUFs) ? adminData.stateUFs.map(String) : [];
        const cityUf = extractStateUfFromCityId(rawCityId);
        if (
          role === 'super_admin' ||
          (role === 'state_admin' && stateUFs.includes(cityUf)) ||
          (role === 'regional_moderator' && cityIds.includes(rawCityId))
        ) {
          isAuthorized = true;
        }
      }
    }

    if (!isAuthorized) {
      throw new HttpsError(
        'permission-denied',
        'Acesso restrito à moderação autorizada deste município.'
      );
    }

    const statsRef = db.collection('city_stats').doc(rawCityId);
    const existingSnap = await statsRef.get();
    const existingArchived =
      existingSnap.exists &&
      existingSnap.data()?.archivedStats &&
      typeof existingSnap.data()?.archivedStats === 'object'
        ? (existingSnap.data()?.archivedStats as Record<string, unknown>)
        : null;

    const computed = await computeLiveCityStatsFromServer(rawCityId, existingArchived);
    await statsRef.set(computed.firestorePayload);
    return computed.clientPayload;
  }
);

async function computeStateStatsFromCities(uf: string): Promise<{
  firestorePayload: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
} | null> {
  const cleanUf = uf.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cleanUf) || !(cleanUf in BRAZIL_STATE_NAMES)) {
    return null;
  }

  const citiesSnap = await db
    .collection('city_stats')
    .where('stateUF', '==', cleanUf)
    .get();

  let activeCitiesCount = 0;
  let total = 0;
  let openCount = 0;
  let awaitingCount = 0;
  let resolvedCount = 0;
  let totalResolutionDays = 0;
  const resolutionBuckets: ResolutionBucketsServer = {
    under24h: 0,
    days1to7: 0,
    days7to30: 0,
    over30d: 0,
  };
  const catTotals: Record<string, number> = {};
  const catOpens: Record<string, number> = {};
  const catResolved: Record<string, number> = {};
  const catResDays: Record<string, number> = {};

  for (const cityDoc of citiesSnap.docs) {
    const d = cityDoc.data() as Record<string, unknown>;
    const cTotal = Math.max(0, Math.round(Number(d.total || 0)));
    if (cTotal > 0) {
      activeCitiesCount += 1;
    }
    total += cTotal;
    openCount += Math.max(0, Math.round(Number(d.openCount || 0)));
    awaitingCount += Math.max(0, Math.round(Number(d.awaitingCount || 0)));
    resolvedCount += Math.max(0, Math.round(Number(d.resolvedCount || 0)));
    totalResolutionDays =
      Math.round((totalResolutionDays + Math.max(0, Number(d.totalResolutionDays || 0))) * 10) / 10;

    const buckets = sanitizeResolutionBuckets(d.resolutionBuckets);
    resolutionBuckets.under24h += buckets.under24h;
    resolutionBuckets.days1to7 += buckets.days1to7;
    resolutionBuckets.days7to30 += buckets.days7to30;
    resolutionBuckets.over30d += buckets.over30d;

    for (const [k, v] of Object.entries(sanitizeNumberMap(d.categoryTotalCounts))) {
      catTotals[k] = (catTotals[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(sanitizeNumberMap(d.categoryOpenCounts))) {
      catOpens[k] = (catOpens[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(sanitizeNumberMap(d.categoryResolvedCounts))) {
      catResolved[k] = (catResolved[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(sanitizeDecimalNumberMap(d.categoryResolutionDays))) {
      catResDays[k] = Math.round(((catResDays[k] ?? 0) + v) * 10) / 10;
    }
  }

  const stateName = BRAZIL_STATE_NAMES[cleanUf] || cleanUf;
  const firestorePayload: Record<string, unknown> = {
    uf: cleanUf,
    stateName,
    activeCitiesCount,
    total,
    openCount,
    awaitingCount,
    resolvedCount,
    totalResolutionDays,
    resolutionBuckets,
    categoryTotalCounts: catTotals,
    categoryOpenCounts: catOpens,
    categoryResolvedCounts: catResolved,
    categoryResolutionDays: catResDays,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const clientPayload: Record<string, unknown> = {
    uf: cleanUf,
    stateName,
    activeCitiesCount,
    total,
    openCount,
    awaitingCount,
    resolvedCount,
    totalResolutionDays,
    resolutionBuckets,
    categoryTotalCounts: catTotals,
    categoryOpenCounts: catOpens,
    categoryResolvedCounts: catResolved,
    categoryResolutionDays: catResDays,
    updatedAt: new Date().toISOString(),
  };

  return { firestorePayload, clientPayload };
}

/**
 * PLANO A — Sincronização automática de /state_stats/{uf} sempre que /city_stats/{cityId} for atualizado
 */
export const syncStateStatsOnCityStatsWrite = onDocumentWritten(
  {
    document: 'city_stats/{cityId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const cityId = event.params.cityId;
    const rawUf = String(
      afterData?.stateUF || beforeData?.stateUF || extractStateUfFromCityId(cityId)
    )
      .trim()
      .toUpperCase();

    if (!/^[A-Z]{2}$/.test(rawUf) || !(rawUf in BRAZIL_STATE_NAMES)) {
      return;
    }

    const computed = await computeStateStatsFromCities(rawUf);
    if (!computed) return;

    const stateRef = db.collection('state_stats').doc(rawUf);
    if (Number(computed.firestorePayload.total || 0) === 0 && Number(computed.firestorePayload.activeCitiesCount || 0) === 0) {
      await stateRef.delete().catch(() => undefined);
    } else {
      await stateRef.set(computed.firestorePayload);
    }
  }
);

/**
 * PLANO A — Recálculo sob demanda de /state_stats/{uf} (e backfill de SLA de cidades pendentes)
 */
export const rebuildStateStats = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
      throw new HttpsError(
        'unauthenticated',
        'Autenticação verificada necessária para recalcular estatísticas estaduais.'
      );
    }

    const rawUf = String((request.data as { uf?: unknown })?.uf || 'ALL')
      .trim()
      .toUpperCase();

    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let role: string | null = callerEmail === 'hacker3d22@gmail.com' ? 'super_admin' : null;
    let stateUFs: string[] = [];

    if (!role) {
      const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
      if (adminSnap.exists) {
        const adminData = adminSnap.data() as Record<string, unknown>;
        role = String(adminData.role || '');
        stateUFs = Array.isArray(adminData.stateUFs)
          ? adminData.stateUFs.map((u) => String(u).trim().toUpperCase())
          : [];
      }
    }

    const isSuperAdmin = role === 'super_admin';
    const isStateAdmin = role === 'state_admin';
    if (!isSuperAdmin && !isStateAdmin) {
      throw new HttpsError(
        'permission-denied',
        'Apenas Super Admin ou Admin Estadual podem recalcular estatísticas estaduais.'
      );
    }

    let targetUfs: string[] = [];
    if (rawUf === 'ALL') {
      if (isSuperAdmin) {
        const allCityDocs = await db.collection('city_stats').select('stateUF', 'cityId').get();
        const foundUfs = new Set<string>();
        allCityDocs.docs.forEach((docSnap) => {
          const d = docSnap.data() as Record<string, unknown>;
          const u = String(d.stateUF || extractStateUfFromCityId(String(d.cityId || docSnap.id)))
            .trim()
            .toUpperCase();
          if (/^[A-Z]{2}$/.test(u) && u in BRAZIL_STATE_NAMES) {
            foundUfs.add(u);
          }
        });
        targetUfs = Array.from(foundUfs);
      } else {
        targetUfs = stateUFs.filter((u) => u in BRAZIL_STATE_NAMES);
      }
    } else {
      if (!/^[A-Z]{2}$/.test(rawUf) || !(rawUf in BRAZIL_STATE_NAMES)) {
        throw new HttpsError('invalid-argument', 'Sigla de UF inválida.');
      }
      if (!isSuperAdmin && !stateUFs.includes(rawUf)) {
        throw new HttpsError('permission-denied', 'Acesso negado para esta UF.');
      }
      targetUfs = [rawUf];
    }

    // Backfill automático de city_stats que ainda não possuem resolutionBuckets/categoryResolvedCounts
    for (const uf of targetUfs) {
      const ufCitiesSnap = await db
        .collection('city_stats')
        .where('stateUF', '==', uf)
        .get();
      for (const cityDoc of ufCitiesSnap.docs) {
        const d = cityDoc.data() as Record<string, unknown>;
        const needsBackfill =
          !d.resolutionBuckets ||
          !d.categoryResolvedCounts ||
          !d.categoryResolutionDays ||
          !d.cityName;
        if (needsBackfill) {
          const existingArchived =
            d.archivedStats && typeof d.archivedStats === 'object'
              ? (d.archivedStats as Record<string, unknown>)
              : null;
          const rebuilt = await computeLiveCityStatsFromServer(cityDoc.id, existingArchived);
          await cityDoc.ref.set(rebuilt.firestorePayload);
        }
      }
    }

    const results: Array<Record<string, unknown>> = [];
    for (const uf of targetUfs) {
      const computed = await computeStateStatsFromCities(uf);
      if (!computed) continue;
      const stateRef = db.collection('state_stats').doc(uf);
      if (
        Number(computed.firestorePayload.total || 0) === 0 &&
        Number(computed.firestorePayload.activeCitiesCount || 0) === 0
      ) {
        await stateRef.delete().catch(() => undefined);
      } else {
        await stateRef.set(computed.firestorePayload);
        results.push(computed.clientPayload);
      }
    }

    results.sort((a, b) => Number(b.total || 0) - Number(a.total || 0));
    return { states: results };
  }
);

async function dispatchNotificationToUser(
  targetUid: string,
  notif: {
    type: string;
    title: string;
    body: string;
    cityId?: string;
    reportId?: string;
    petPostId?: string;
    feedbackId?: string;
    targetArea?: string;
    isAdminAlert?: boolean;
    requiredPrefKey?: string;
  }
): Promise<void> {
  if (!targetUid || typeof targetUid !== 'string') return;
  try {
    const userPrivRef = db.collection('users_private').doc(targetUid);
    const userPrivSnap = await userPrivRef.get();
    if (!userPrivSnap.exists) return;

    const data = userPrivSnap.data() || {};
    const prefs = (data.notificationPrefs || {}) as Record<string, unknown>;

    if (prefs.enabled === false) return;
    if (notif.requiredPrefKey && prefs[notif.requiredPrefKey] === false) return;

    const notifRef = userPrivRef.collection('notifications').doc();
    await notifRef.set({
      uid: targetUid,
      type: notif.type,
      title: notif.title.slice(0, 120),
      body: notif.body.slice(0, 320),
      ...(notif.cityId ? { cityId: notif.cityId } : {}),
      ...(notif.reportId ? { reportId: notif.reportId } : {}),
      ...(notif.petPostId ? { petPostId: notif.petPostId } : {}),
      ...(notif.feedbackId ? { feedbackId: notif.feedbackId } : {}),
      ...(notif.targetArea ? { targetArea: notif.targetArea } : {}),
      isRead: false,
      isAdminAlert: Boolean(notif.isAdminAlert),
      createdAt: FieldValue.serverTimestamp(),
    });

    if (prefs.pushEnabled === true) {
      const tokensSnap = await userPrivRef.collection('fcm_tokens').get();
      if (tokensSnap.empty) {
        console.info('[push] pushEnabled=true sem tokens FCM registrados para usuário', {
          uid: targetUid,
          notifId: notifRef.id,
        });
      } else {
        const tokens: string[] = [];
        const tokenRefs: FirebaseFirestore.DocumentReference[] = [];
        tokensSnap.docs.forEach((tDoc) => {
          const tData = tDoc.data();
          if (typeof tData.token === 'string' && tData.token.trim()) {
            tokens.push(tData.token.trim());
            tokenRefs.push(tDoc.ref);
          }
        });

        if (tokens.length > 0) {
          const linkParams = new URLSearchParams();
          if (notif.cityId) linkParams.set('city', notif.cityId);
          if (notif.reportId) {
            linkParams.set('report', notif.reportId);
          } else if (notif.petPostId) {
            linkParams.set('pet', notif.petPostId);
          }
          const targetUrl = linkParams.toString() ? `/?${linkParams.toString()}` : '/';

          const messagingAdmin = getMessaging(app);
          const response = await messagingAdmin.sendEachForMulticast({
            tokens,
            notification: {
              title: notif.title,
              body: notif.body,
            },
            webpush: {
              headers: {
                Urgency: 'high',
              },
              fcmOptions: {
                link: targetUrl,
              },
            },
            data: {
              url: targetUrl,
              notificationId: notifRef.id,
              tag: notifRef.id,
              cityId: notif.cityId || '',
              reportId: notif.reportId || '',
              petPostId: notif.petPostId || '',
              feedbackId: notif.feedbackId || '',
              targetArea: notif.targetArea || '',
            },
          });

          const failedTokenRefs: FirebaseFirestore.DocumentReference[] = [];
          response.responses.forEach((res, idx) => {
            if (!res.success) {
              const errCode = res.error?.code;
              console.error('[push] Falha FCM ao enviar notificação:', {
                uid: targetUid,
                notifId: notifRef.id,
                errCode,
                errMessage: res.error?.message,
              });
              if (
                errCode === 'messaging/registration-token-not-registered' ||
                errCode === 'messaging/invalid-registration-token'
              ) {
                failedTokenRefs.push(tokenRefs[idx]);
              }
            }
          });

          if (failedTokenRefs.length > 0) {
            const batch = db.batch();
            failedTokenRefs.forEach((r) => batch.delete(r));
            await batch.commit().catch(() => undefined);
          }
        }
      }
    }
  } catch (err) {
    console.error('Erro ao despachar notificação para usuário:', err);
  }
}

const BOOTSTRAP_SUPER_ADMIN_UID = 'yL3vpoEcs0dRcftl4jON2zFWl5a2';

async function hasAdminNotificationPrefEnabled(uid: string, prefKey: string): Promise<boolean> {
  try {
    const privSnap = await db.collection('users_private').doc(uid).get();
    if (!privSnap.exists) return true;
    const privData = privSnap.data() || {};
    const prefs = (privData.notificationPrefs || {}) as Record<string, unknown>;
    return prefs.enabled !== false && prefs[prefKey] !== false;
  } catch {
    return true;
  }
}

async function resolveAdminUids(options: {
  prefKey: string;
  cityId?: string;
  superAdminsOnly?: boolean;
}): Promise<string[]> {
  const candidateUids = new Set<string>([BOOTSTRAP_SUPER_ADMIN_UID]);
  const cityUf = options.cityId ? extractStateUfFromCityId(options.cityId) : '';
  try {
    const adminsSnap = await db.collection('admins').get();
    for (const docSnap of adminsSnap.docs) {
      const d = docSnap.data();
      const role = String(d.role || '');
      const uid = String(d.uid || docSnap.id);
      const cityIds = Array.isArray(d.cityIds) ? d.cityIds : [];
      const stateUFs = Array.isArray(d.stateUFs) ? d.stateUFs.map(String) : [];

      if (role === 'super_admin') {
        candidateUids.add(uid);
      } else if (
        !options.superAdminsOnly &&
        role === 'state_admin' &&
        cityUf &&
        cityUf !== 'GLOBAL' &&
        stateUFs.includes(cityUf)
      ) {
        candidateUids.add(uid);
      } else if (
        !options.superAdminsOnly &&
        role === 'regional_moderator' &&
        options.cityId &&
        cityIds.includes(options.cityId)
      ) {
        candidateUids.add(uid);
      }
    }
  } catch {
    // Fallback to bootstrap super admin
  }

  const enabledUids: string[] = [];
  for (const uid of candidateUids) {
    if (await hasAdminNotificationPrefEnabled(uid, options.prefKey)) {
      enabledUids.push(uid);
    }
  }
  return enabledUids;
}

async function getAdminUidsForCity(cityId: string, prefKey: string): Promise<string[]> {
  return resolveAdminUids({ cityId, prefKey });
}

async function getSuperAdminUids(prefKey: string): Promise<string[]> {
  return resolveAdminUids({ prefKey, superAdminsOnly: true });
}

export const notifyOnConfirmationMilestone = onDocumentCreated(
  {
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId, userId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    const reportData = reportSnap.exists ? reportSnap.data() || {} : {};
    const authorId = String(reportData.authorId || '');

    await recomputeUserCitizenBadge(userId).catch(() => null);
    if (authorId && authorId !== userId) {
      await recomputeUserCitizenBadge(authorId).catch(() => null);
    }

    if (!reportSnap.exists) return;
    if (!authorId || authorId === userId) return;

    const confirmationsCount = Number(reportData.confirmations || 0);
    const milestones = [2, 3, 5, 10, 25, 50, 100, 250, 500, 1000];
    if (!milestones.includes(confirmationsCount) && confirmationsCount % 50 !== 0) return;

    const title = 'Novo apoio na sua ocorrência!';
    const body = `Sua publicação "${String(reportData.title || 'Ocorrência').slice(0, 50)}" atingiu ${confirmationsCount} apoios da comunidade.`;

    await dispatchNotificationToUser(authorId, {
      type: 'report_support',
      title,
      body,
      cityId: String(reportData.cityId || ''),
      reportId,
      targetArea: 'report',
      requiredPrefKey: 'reportActivity',
    });
  }
);

export const syncCitizenBadgeOnReportConfirmationDeleted = onDocumentDeleted(
  {
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId, userId } = event.params;
    await recomputeUserCitizenBadge(userId).catch(() => null);
    const reportSnap = await db.collection('reports').doc(reportId).get().catch(() => null);
    const authorId = reportSnap?.exists ? String(reportSnap.data()?.authorId || '') : '';
    if (authorId && authorId !== userId) {
      await recomputeUserCitizenBadge(authorId).catch(() => null);
    }
  }
);

export const notifyOnCommentCreated = onDocumentCreated(
  {
    document: 'reports/{reportId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId } = event.params;
    const commentData = (event.data?.data() || {}) as Record<string, unknown>;
    const commentAuthorId = String(commentData.authorId || '');
    const commentAuthorName = String(commentData.authorName || 'Morador(a)');

    if (event.data?.ref && commentData.isOfficial !== true && commentAuthorId) {
      await stampAuthorTierOnDoc(event.data.ref, commentAuthorId, false);
    }

    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) return;

    const reportData = reportSnap.data() || {};
    const reportTitle = String(reportData.title || 'Problema').slice(0, 45);
    const cityId = String(reportData.cityId || '');
    const authorId = String(reportData.authorId || '');

    const notifiedRecipients = new Set<string>();
    if (commentAuthorId) notifiedRecipients.add(commentAuthorId);

    const parentCommentId =
      typeof commentData.parentCommentId === 'string' ? commentData.parentCommentId.trim() : '';
    let replyRecipientId = '';

    if (parentCommentId) {
      const parentSnap = await reportRef.collection('comments').doc(parentCommentId).get().catch(() => null);
      const parentAuthorId = parentSnap?.exists ? String(parentSnap.data()?.authorId || '') : '';
      const rawReplyAuthorId =
        typeof commentData.replyToAuthorId === 'string' ? commentData.replyToAuthorId.trim() : '';

      if (rawReplyAuthorId && rawReplyAuthorId !== parentAuthorId) {
        const participatedSnap = await reportRef
          .collection('comments')
          .where('authorId', '==', rawReplyAuthorId)
          .limit(1)
          .get()
          .catch(() => null);
        replyRecipientId = participatedSnap && !participatedSnap.empty ? rawReplyAuthorId : parentAuthorId;
      } else {
        replyRecipientId = parentAuthorId;
      }
    }

    if (authorId && !notifiedRecipients.has(authorId)) {
      notifiedRecipients.add(authorId);
      const isDirectReplyToPostAuthor = replyRecipientId === authorId;
      await dispatchNotificationToUser(authorId, {
        type: 'report_comment',
        title: isDirectReplyToPostAuthor ? 'Nova resposta ao seu comentário' : 'Novo comentário',
        body: isDirectReplyToPostAuthor
          ? `${commentAuthorName} respondeu ao seu comentário na ocorrência "${reportTitle}".`
          : `${commentAuthorName} comentou na sua ocorrência "${reportTitle}".`,
        cityId,
        reportId,
        targetArea: 'report',
        requiredPrefKey: 'reportActivity',
      });
    }

    if (replyRecipientId && !notifiedRecipients.has(replyRecipientId)) {
      notifiedRecipients.add(replyRecipientId);
      await dispatchNotificationToUser(replyRecipientId, {
        type: 'report_comment',
        title: 'Nova resposta ao seu comentário',
        body: `${commentAuthorName} respondeu ao seu comentário na ocorrência "${reportTitle}".`,
        cityId,
        reportId,
        targetArea: 'report',
        requiredPrefKey: 'reportActivity',
      });
    }
  }
);

export const notifyOnOutageStreetJoined = onDocumentCreated(
  {
    document: 'reports/{reportId}/affected_streets/{streetId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { reportId } = event.params;
    const streetData = event.data?.data() || {};
    const streetAuthorId = String(streetData.authorId || '');
    const streetAddress = String(streetData.address || 'Nova rua');

    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists) return;

    const reportData = reportSnap.data() || {};
    const authorId = String(reportData.authorId || '');
    if (!authorId || authorId === streetAuthorId) return;

    const isWaterOutage = reportData.category === 'Sem Água';
    const isFloodAlert = reportData.category === 'Alagamento';
    const title = isWaterOutage
      ? 'Nova rua afetada pela falta de água'
      : isFloodAlert
        ? 'Nova rua afetada por alagamento'
        : 'Nova rua afetada pela falta de energia';
    const body = `Mais uma rua foi adicionada ao seu alerta na ${streetAddress}.`;

    await dispatchNotificationToUser(authorId, {
      type: 'outage_joined',
      title,
      body,
      cityId: String(reportData.cityId || ''),
      reportId,
      targetArea: 'report',
      requiredPrefKey: 'reportActivity',
    });
  }
);

export const notifyOnReportWritten = onDocumentWritten(
  {
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    const reportId = event.params.reportId;

    // Created
    if (!beforeData && afterData) {
      const cityId = String(afterData.cityId || '');
      const neighborhood = String(afterData.neighborhood || '').trim();
      const authorId = String(afterData.authorId || '');
      const urgency = String(afterData.urgency || '');
      const titleText = String(afterData.title || 'Novo problema');

      if (authorId) {
        const badge = await recomputeUserCitizenBadge(authorId).catch(() => null);
        if (afterData.authorIsOfficial !== true && badge && badge.tier >= 1 && event.data?.after?.ref) {
          await event.data.after.ref.update({ authorTier: badge.tier }).catch(() => undefined);
        }
      }

      // 1. Neighborhood alerts
      if (cityId && neighborhood) {
        const cleanNeighKey = neighborhood
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');

        try {
          const usersSnap = await db
            .collection('users_private')
            .where('homeCityId', '==', cityId)
            .where('neighborhoodKey', '==', cleanNeighKey)
            .get();

          for (const uDoc of usersSnap.docs) {
            const uId = uDoc.id;
            if (uId === authorId) continue;
            const uData = uDoc.data();
            const prefs = (uData.notificationPrefs || {}) as Record<string, unknown>;
            const mode = String(prefs.neighborhoodAlerts || 'urgent_only');
            if (prefs.enabled === false || mode === 'off') continue;
            if (mode === 'urgent_only' && urgency !== 'Alta/Risco') continue;

            await dispatchNotificationToUser(uId, {
              type: 'neighborhood_report',
              title: `Novo problema no bairro ${neighborhood}`,
              body: `${titleText.slice(0, 60)} (${urgency})`,
              cityId,
              reportId,
              targetArea: 'report',
            });
          }
        } catch {
          // Non-blocking query
        }
      }

      // 2. Admin urgent alerts (never notify the author for their own publication)
      if (urgency === 'Alta/Risco' && cityId) {
        const adminUids = await getAdminUidsForCity(cityId, 'adminUrgentReportAlerts');
        for (const adminId of adminUids) {
          if (adminId === authorId) continue;
          await dispatchNotificationToUser(adminId, {
            type: 'admin_urgent_report',
            title: `Alerta Urgente (${cityId})`,
            body: titleText.slice(0, 80),
            cityId,
            reportId,
            targetArea: 'report',
            isAdminAlert: true,
            requiredPrefKey: 'adminUrgentReportAlerts',
          });
        }
      }
    }

    // Updated status resolution or hidden moderation flag
    if (beforeData && afterData) {
      const prevStatus = String(beforeData.status || '');
      const nextStatus = String(afterData.status || '');
      const prevHidden = beforeData.hidden === true;
      const nextHidden = afterData.hidden === true;
      const reportTitle = String(afterData.title || 'Ocorrência');
      const cityId = String(afterData.cityId || '');
      const authorId = String(afterData.authorId || '');

      if (
        authorId &&
        ((prevStatus === 'Resolvido') !== (nextStatus === 'Resolvido') ||
          prevHidden !== nextHidden)
      ) {
        await recomputeUserCitizenBadge(authorId).catch(() => null);
      }

      if (prevStatus !== 'Resolvido' && nextStatus === 'Resolvido') {
        const submittedById = String(afterData.resolutionSubmittedById || '').trim();
        const isSelfResolved = Boolean(authorId && submittedById === authorId);
        if (authorId && !isSelfResolved) {
          await dispatchNotificationToUser(authorId, {
            type: 'report_resolution',
            title: 'Ocorrência resolvida!',
            body: `Sua publicação "${reportTitle.slice(0, 50)}" foi marcada como resolvida.`,
            cityId,
            reportId,
            targetArea: 'report',
            requiredPrefKey: 'resolutionUpdates',
          });
        }
      }
    }
  }
);

export const notifyOnModerationQueueWritten = onDocumentWritten(
  {
    document: 'moderation_queue/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    const reportId = event.params.reportId;

    if (!afterData) return;
    const cityId = String(afterData.cityId || '');
    const reportTitle = String(afterData.reportTitle || 'Ocorrência');
    const flagsCount = Number(afterData.flagsCount || 1);
    const isPetPost = afterData.targetType === 'pet_post';

    if (!beforeData || Number(beforeData.flagsCount || 0) < flagsCount) {
      const adminUids = await getAdminUidsForCity(cityId, 'adminModerationAlerts');
      for (const adminId of adminUids) {
        await dispatchNotificationToUser(adminId, {
          type: 'admin_moderation',
          title: isPetPost ? 'Denúncia na Causa Animal' : 'Nova denúncia de moderação',
          body: `${isPetPost ? 'Publicação Pet' : 'Ocorrência'} "${reportTitle.slice(0, 45)}" recebeu ${flagsCount} denúncias de abuso.`,
          cityId,
          ...(isPetPost ? { petPostId: reportId } : { reportId }),
          targetArea: 'admin_moderation',
          isAdminAlert: true,
          requiredPrefKey: 'adminModerationAlerts',
        });
      }
    }
  }
);

export const notifyOnBetaFeedbackWritten = onDocumentWritten(
  {
    document: 'app_feedback/{feedbackId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    const feedbackId = event.params.feedbackId;

    if (!beforeData && afterData) {
      const authorId = String(afterData.authorId || '');
      const authorName = String(afterData.authorName || 'Morador(a)');
      const feedbackType = String(afterData.type || 'bug');
      const cityId = String(afterData.cityId || '');

      const adminUids = await getSuperAdminUids('adminFeedbackAlerts');
      for (const adminId of adminUids) {
        if (authorId && adminId === authorId) continue;
        await dispatchNotificationToUser(adminId, {
          type: 'admin_feedback',
          title: `Novo feedback (${feedbackType})`,
          body: `${authorName} enviou uma avaliação/relato de teste.`,
          cityId,
          feedbackId,
          targetArea: 'admin_feedback',
          isAdminAlert: true,
          requiredPrefKey: 'adminFeedbackAlerts',
        });
      }
    }

    if (beforeData && afterData) {
      const prevStatus = String(beforeData.status || 'new');
      const nextStatus = String(afterData.status || 'new');
      const authorId = String(afterData.authorId || '');

      if (prevStatus === 'new' && nextStatus !== 'new' && authorId) {
        const typeLabel = nextStatus === 'resolved' ? 'resolvido' : 'analisado';
        await dispatchNotificationToUser(authorId, {
          type: 'feedback_status',
          title: 'Atualização no seu feedback',
          body: `Seu envio de teste foi ${typeLabel} pela moderação.`,
          feedbackId,
          targetArea: 'feedback',
          requiredPrefKey: 'feedbackUpdates',
        });
      }
    }
  }
);

function parseSponsorScheduleMsServer(raw: unknown, endOfDay: boolean): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    // Legacy date-only campaigns run through end of day in BRT (-03:00)
    const suffix = endOfDay ? 'T23:59:59.999-03:00' : 'T00:00:00.000-03:00';
    const ms = new Date(`${trimmed}${suffix}`).getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = new Date(trimmed).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Sincroniza automaticamente a vigência de campanhas no Firestore:
 * - Campanhas 'active' com prazo vencido viram 'expired' (liberando vagas de query)
 * - Campanhas 'scheduled' cuja data/hora de início chegou viram 'active' (se ainda não vencidas)
 */
export const syncSponsorSchedules = onSchedule(
  {
    schedule: 'every 10 minutes',
    timeZone: 'America/Sao_Paulo',
    region: FUNCTION_REGION,
    timeoutSeconds: 120,
    memory: '256MiB',
  },
  async () => {
    const nowMs = Date.now();
    const [activeSnap, scheduledSnap] = await Promise.all([
      db.collection('sponsors').where('status', '==', 'active').limit(300).get(),
      db.collection('sponsors').where('status', '==', 'scheduled').limit(300).get(),
    ]);

    const updates: Array<{ ref: FirebaseFirestore.DocumentReference; status: 'active' | 'expired' }> =
      [];

    for (const docSnap of activeSnap.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      const endMs = parseSponsorScheduleMsServer(data.endsAt, true);
      if (endMs !== null && nowMs >= endMs) {
        updates.push({ ref: docSnap.ref, status: 'expired' });
      }
    }

    for (const docSnap of scheduledSnap.docs) {
      const data = docSnap.data() as Record<string, unknown>;
      const startMs = parseSponsorScheduleMsServer(data.startsAt, false);
      const endMs = parseSponsorScheduleMsServer(data.endsAt, true);
      if (endMs !== null && nowMs >= endMs) {
        updates.push({ ref: docSnap.ref, status: 'expired' });
      } else if (startMs !== null && nowMs >= startMs) {
        updates.push({ ref: docSnap.ref, status: 'active' });
      }
    }

    for (let i = 0; i < updates.length; i += 400) {
      const chunk = updates.slice(i, i + 400);
      const batch = db.batch();
      for (const item of chunk) {
        batch.update(item.ref, {
          status: item.status,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }
  }
);

/**
 * Notifica Super Admins quando um Admin Estadual com modo "approval_required"
 * solicita inclusão, edição ou remoção de Admin Local.
 */
export const notifyOnAdminRequestCreated = onDocumentCreated(
  {
    document: 'admin_requests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const data = event.data?.data() as Record<string, unknown> | undefined;
    if (!data) return;

    const requestedByName = String(data.requestedByName || 'Admin Estadual');
    const targetDisplayName = String(data.targetDisplayName || 'Operador Local');
    const stateUF = String(data.stateUF || '');
    const actionType = String(data.actionType || 'add_local');

    const actionVerb =
      actionType === 'remove_local'
        ? 'remoção de Admin Local'
        : actionType === 'update_local'
          ? 'atualização de Admin Local'
          : 'adição de Admin Local';

    const requestedByUid = String(data.requestedByUid || '');
    const superAdminUids = await getSuperAdminUids('adminModerationAlerts');
    for (const adminId of superAdminUids) {
      if (requestedByUid && adminId === requestedByUid) continue;
      await dispatchNotificationToUser(adminId, {
        type: 'admin_team_request',
        title: `Solicitação de Equipe (${stateUF})`,
        body: `${requestedByName} pediu aprovação para ${actionVerb}: ${targetDisplayName}.`,
        targetArea: 'admin_team',
        isAdminAlert: true,
        requiredPrefKey: 'adminModerationAlerts',
      });
    }
  }
);

/**
 * Notifica o Admin Estadual solicitante quando o Super Admin aprova ou recusa o pedido.
 */
export const notifyOnAdminRequestUpdated = onDocumentWritten(
  {
    document: 'admin_requests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;
    if (!beforeData || !afterData) return;

    const prevStatus = String(beforeData.status || 'pending');
    const nextStatus = String(afterData.status || 'pending');
    if (prevStatus !== 'pending' || (nextStatus !== 'approved' && nextStatus !== 'rejected')) {
      return;
    }

    const requestedByUid = String(afterData.requestedByUid || '');
    if (!requestedByUid) return;

    const targetDisplayName = String(afterData.targetDisplayName || 'Admin Local');
    const stateUF = String(afterData.stateUF || '');
    const isApproved = nextStatus === 'approved';
    const reviewNote = String(afterData.reviewNote || '').trim();

    await dispatchNotificationToUser(requestedByUid, {
      type: 'admin_team_request_result',
      title: isApproved
        ? `Solicitação aprovada (${stateUF})`
        : `Solicitação recusada (${stateUF})`,
      body: isApproved
        ? `Sua solicitação para ${targetDisplayName} foi aprovada e aplicada à equipe.`
        : `Sua solicitação para ${targetDisplayName} foi recusada.${reviewNote ? ` Motivo: ${reviewNote}` : ''}`,
      targetArea: 'admin_team',
      isAdminAlert: true,
    });
  }
);

/**
 * Causa Animal (Opção B) — Notifica o responsável pelo pet quando alguém envia interesse privado
 */
export const onPetInterestCreated = onDocumentCreated(
  {
    document: 'pet_posts/{postId}/interests/{applicantUid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { postId, applicantUid } = event.params;
    const interestData = (event.data?.data() || {}) as Record<string, unknown>;
    const applicantName = String(interestData.applicantName || 'Morador(a)').trim();

    const postSnap = await db.collection('pet_posts').doc(postId).get();
    const postData = postSnap.exists ? (postSnap.data() as Record<string, unknown>) : {};

    const postAuthorId = String(postData.authorId || interestData.postAuthorId || '');
    if (!postAuthorId || postAuthorId === applicantUid) return;

    const postTitle = String(postData.title || interestData.postTitle || 'Pet para adoção').slice(0, 50);
    const cityId = String(postData.cityId || interestData.postCityId || '');

    await dispatchNotificationToUser(postAuthorId, {
      type: 'pet_interest_received',
      title: 'Novo interesse de adoção!',
      body: `${applicantName} demonstrou interesse em "${postTitle}". Abra os detalhes do anúncio para analisar e responder em privado.`,
      cityId,
      petPostId: postId,
      targetArea: 'pet_post',
      requiredPrefKey: 'reportActivity',
    });
  }
);

/**
 * Causa Animal (Opção B) — Notifica o interessado quando o responsável aceita ou recusa o pedido
 * (Sem expor o contato privado no texto da notificação push)
 */
export const onPetInterestUpdated = onDocumentUpdated(
  {
    document: 'pet_posts/{postId}/interests/{applicantUid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { postId, applicantUid } = event.params;
    const beforeData = (event.data?.before?.data() || {}) as Record<string, unknown>;
    const afterData = (event.data?.after?.data() || {}) as Record<string, unknown>;

    const prevStatus = String(beforeData.status || '');
    const nextStatus = String(afterData.status || '');

    if (prevStatus === nextStatus || (nextStatus !== 'accepted' && nextStatus !== 'declined')) {
      return;
    }

    const postSnap = await db.collection('pet_posts').doc(postId).get();
    const postData = postSnap.exists ? (postSnap.data() as Record<string, unknown>) : {};
    const postTitle = String(postData.title || afterData.postTitle || 'Pet para adoção').slice(0, 50);
    const cityId = String(postData.cityId || afterData.postCityId || '');

    const isAccepted = nextStatus === 'accepted';
    await dispatchNotificationToUser(applicantUid, {
      type: 'pet_interest_decision',
      title: isAccepted ? 'Seu pedido de adoção foi aceito!' : 'Atualização no pedido de adoção',
      body: isAccepted
        ? `O responsável por "${postTitle}" aceitou conversar com você! Abra o anúncio para ver o contato privado.`
        : `O responsável por "${postTitle}" atualizou sua manifestação de interesse.`,
      cityId,
      petPostId: postId,
      targetArea: 'pet_post',
      requiredPrefKey: 'reportActivity',
    });
  }
);

/**
 * Causa Animal — Reconcilia contador de comentários e notifica autor em dúvidas públicas
 */
export const onPetCommentCreated = onDocumentCreated(
  {
    document: 'pet_posts/{postId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { postId, commentId } = event.params;
    const commentData = (event.data?.data() || {}) as Record<string, unknown>;
    const commentAuthorId = String(commentData.authorId || '');
    const commentAuthorName = String(commentData.authorName || 'Morador(a)').trim();

    if (event.data?.ref && commentData.isOfficial !== true && commentAuthorId) {
      await stampAuthorTierOnDoc(event.data.ref, commentAuthorId, false);
    }

    const postRef = db.collection('pet_posts').doc(postId);
    const postSnap = await postRef.get();
    if (!postSnap.exists) return;

    const postData = (postSnap.data() || {}) as Record<string, unknown>;
    const countSnap = await postRef.collection('comments').count().get();
    const actualCount = countSnap.data().count;

    if (Number(postData.commentsCount ?? 0) !== actualCount || postData.lastCommentId !== commentId) {
      await postRef.update({
        commentsCount: actualCount,
        lastCommentId: commentId,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const authorId = String(postData.authorId || '');
    const postTitle = String(postData.title || 'Publicação Pet').slice(0, 45);
    const cityId = String(postData.cityId || '');

    const notifiedRecipients = new Set<string>();
    if (commentAuthorId) notifiedRecipients.add(commentAuthorId);

    const parentCommentId =
      typeof commentData.parentCommentId === 'string' ? commentData.parentCommentId.trim() : '';
    let replyRecipientId = '';

    if (parentCommentId) {
      const parentSnap = await postRef.collection('comments').doc(parentCommentId).get().catch(() => null);
      const parentAuthorId = parentSnap?.exists ? String(parentSnap.data()?.authorId || '') : '';
      const rawReplyAuthorId =
        typeof commentData.replyToAuthorId === 'string' ? commentData.replyToAuthorId.trim() : '';

      if (rawReplyAuthorId && rawReplyAuthorId !== parentAuthorId) {
        const participatedSnap = await postRef
          .collection('comments')
          .where('authorId', '==', rawReplyAuthorId)
          .limit(1)
          .get()
          .catch(() => null);
        replyRecipientId = participatedSnap && !participatedSnap.empty ? rawReplyAuthorId : parentAuthorId;
      } else {
        replyRecipientId = parentAuthorId;
      }
    }

    if (authorId && !notifiedRecipients.has(authorId)) {
      notifiedRecipients.add(authorId);
      const isDirectReplyToPostAuthor = replyRecipientId === authorId;
      await dispatchNotificationToUser(authorId, {
        type: 'report_comment',
        title: isDirectReplyToPostAuthor ? 'Nova resposta ao seu comentário' : 'Nova dúvida sobre seu pet',
        body: isDirectReplyToPostAuthor
          ? `${commentAuthorName} respondeu ao seu comentário em "${postTitle}".`
          : `${commentAuthorName} comentou na publicação "${postTitle}".`,
        cityId,
        petPostId: postId,
        targetArea: 'pet_post',
        requiredPrefKey: 'reportActivity',
      });
    }

    if (replyRecipientId && !notifiedRecipients.has(replyRecipientId)) {
      notifiedRecipients.add(replyRecipientId);
      await dispatchNotificationToUser(replyRecipientId, {
        type: 'report_comment',
        title: 'Nova resposta ao seu comentário',
        body: `${commentAuthorName} respondeu ao seu comentário em "${postTitle}".`,
        cityId,
        petPostId: postId,
        targetArea: 'pet_post',
        requiredPrefKey: 'reportActivity',
      });
    }
  }
);

/**
 * Causa Animal — Limpeza recursiva de subcoleções (interests, comments, supports, abuse_reports),
 * espelhos privados em /users_private/{uid}/pet_supports/{postId}, moderação e Storage
 */
export const onPetPostDeleted = onDocumentDeleted(
  {
    document: 'pet_posts/{postId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap) return;

    const postId = event.params.postId;
    const deletedData = deletedSnap.data() as Record<string, unknown>;

    // Remove espelhos privados /users_private/{uid}/pet_supports/{postId} antes da limpeza recursiva
    try {
      const supportsSnap = await deletedSnap.ref.collection('supports').get();
      if (!supportsSnap.empty) {
        for (let i = 0; i < supportsSnap.docs.length; i += 400) {
          const chunk = supportsSnap.docs.slice(i, i + 400);
          const batch = db.batch();
          chunk.forEach((supportDoc) => {
            batch.delete(
              db
                .collection('users_private')
                .doc(supportDoc.id)
                .collection('pet_supports')
                .doc(postId)
            );
          });
          await batch.commit().catch(() => undefined);
        }
      }
    } catch {
      // Non-fatal fallback
    }

    await db.recursiveDelete(deletedSnap.ref);
    await db.collection('moderation_queue').doc(postId).delete().catch(() => undefined);

    const mediaLocation = extractStorageObjectLocation(deletedData.photoUrl);
    if (mediaLocation) {
      await getStorage(app)
        .bucket(mediaLocation.bucket)
        .file(mediaLocation.path)
        .delete({ ignoreNotFound: true })
        .catch(() => undefined);
    }

    if (deletedData.retentionArchived !== true && typeof deletedData.authorId === 'string' && deletedData.authorId) {
      await recomputeUserCitizenBadge(deletedData.authorId).catch(() => null);
    }
  }
);

function getPetClosedDaysFromData(data: Record<string, unknown>): number {
  const createdVal = data.createdAt;
  const closedVal = data.closedAt ?? data.updatedAt;
  const startMs =
    createdVal instanceof Timestamp
      ? createdVal.toMillis()
      : typeof createdVal === 'string'
        ? Date.parse(createdVal)
        : Date.now();
  const endMs =
    closedVal instanceof Timestamp
      ? closedVal.toMillis()
      : typeof closedVal === 'string'
        ? Date.parse(closedVal)
        : Date.now();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }
  const days = (endMs - startMs) / (1000 * 60 * 60 * 24);
  return Math.min(3650, Math.round(days * 10) / 10);
}

async function computeLivePetCityStatsFromServer(
  cityId: string,
  existingArchived: Record<string, unknown> | null
): Promise<{
  firestorePayload: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
}> {
  const archivedAdoptionTotal = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.adoptionTotal || 0)))
    : 0;
  const archivedAdoptionCompleted = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.adoptionCompleted || 0)))
    : 0;
  const archivedAdoptionDays = existingArchived
    ? Math.max(0, Number(existingArchived.totalAdoptionDays || 0))
    : 0;
  const archivedRescueTotal = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.rescueTotal || 0)))
    : 0;
  const archivedRescueCompleted = existingArchived
    ? Math.max(0, Math.round(Number(existingArchived.rescueCompleted || 0)))
    : 0;
  const archivedRescueDays = existingArchived
    ? Math.max(0, Number(existingArchived.totalRescueDays || 0))
    : 0;
  const archivedRescueNeighborhoods = existingArchived
    ? sanitizeNumberMap(existingArchived.rescueNeighborhoodCounts)
    : {};

  let liveAdoptionTotal = 0;
  let adoptionAvailable = 0;
  let liveAdoptionCompleted = 0;
  let liveAdoptionDays = 0;
  let liveRescueTotal = 0;
  let rescueActive = 0;
  let liveRescueCompleted = 0;
  let liveRescueDays = 0;
  const rescueNeighborhoodCounts: Record<string, number> = {
    ...archivedRescueNeighborhoods,
  };

  let cursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
  while (true) {
    let batchQuery: FirebaseFirestore.Query = db
      .collection('pet_posts')
      .where('cityId', '==', cityId)
      .select(
        'postType',
        'status',
        'neighborhood',
        'createdAt',
        'closedAt',
        'updatedAt',
        'retentionArchived'
      );

    if (cursorDoc) {
      batchQuery = batchQuery.startAfter(cursorDoc);
    }

    const batchSnap = await batchQuery.limit(1000).get();
    if (batchSnap.empty) break;

    for (const docSnap of batchSnap.docs) {
      const d = docSnap.data() as Record<string, unknown>;
      if (d.retentionArchived === true) continue;

      const postType = String(d.postType || 'adoption');
      const status = String(d.status || (postType === 'adoption' ? 'available' : 'needs_help'));

      if (postType === 'adoption') {
        liveAdoptionTotal += 1;
        if (status === 'adopted') {
          liveAdoptionCompleted += 1;
          liveAdoptionDays += getPetClosedDaysFromData(d);
        } else {
          adoptionAvailable += 1;
        }
      } else {
        liveRescueTotal += 1;
        if (status === 'rescued') {
          liveRescueCompleted += 1;
          liveRescueDays += getPetClosedDaysFromData(d);
        } else {
          rescueActive += 1;
        }

        const n = String(d.neighborhood || 'Centro').trim().slice(0, 80);
        if (
          n &&
          (n in rescueNeighborhoodCounts || Object.keys(rescueNeighborhoodCounts).length < 480)
        ) {
          rescueNeighborhoodCounts[n] = (rescueNeighborhoodCounts[n] ?? 0) + 1;
        }
      }
    }

    if (batchSnap.docs.length < 1000) break;
    cursorDoc = batchSnap.docs[batchSnap.docs.length - 1];
  }

  const adoptionTotal = liveAdoptionTotal + archivedAdoptionTotal;
  const adoptionCompleted = liveAdoptionCompleted + archivedAdoptionCompleted;
  const totalAdoptionDays = Math.round((liveAdoptionDays + archivedAdoptionDays) * 10) / 10;
  const rescueTotal = liveRescueTotal + archivedRescueTotal;
  const rescueCompleted = liveRescueCompleted + archivedRescueCompleted;
  const totalRescueDays = Math.round((liveRescueDays + archivedRescueDays) * 10) / 10;
  const totalPosts = adoptionTotal + rescueTotal;
  const topRescue = pickTopNeighborhood(rescueNeighborhoodCounts, rescueTotal);
  const stateUF = extractStateUfFromCityId(cityId);

  const firestorePayload: Record<string, unknown> = {
    cityId,
    stateUF,
    totalPosts,
    adoptionTotal,
    adoptionAvailable,
    adoptionCompleted,
    totalAdoptionDays,
    rescueTotal,
    rescueActive,
    rescueCompleted,
    totalRescueDays,
    rescueNeighborhoodCounts,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (existingArchived) {
    firestorePayload.archivedPetStats = existingArchived;
  }
  if (topRescue) {
    firestorePayload.topRescueNeighborhoodName = topRescue.name;
    firestorePayload.topRescueNeighborhoodCount = topRescue.count;
  }

  const clientArchived = existingArchived
    ? {
        adoptionTotal: archivedAdoptionTotal,
        adoptionCompleted: archivedAdoptionCompleted,
        totalAdoptionDays: Math.round(archivedAdoptionDays * 10) / 10,
        rescueTotal: archivedRescueTotal,
        rescueCompleted: archivedRescueCompleted,
        totalRescueDays: Math.round(archivedRescueDays * 10) / 10,
        rescueNeighborhoodCounts: archivedRescueNeighborhoods,
        ...(existingArchived.lastArchivedAt instanceof Timestamp
          ? { lastArchivedAt: existingArchived.lastArchivedAt.toDate().toISOString() }
          : typeof existingArchived.lastArchivedAt === 'string'
            ? { lastArchivedAt: existingArchived.lastArchivedAt }
            : {}),
      }
    : undefined;

  const clientPayload: Record<string, unknown> = {
    cityId,
    stateUF,
    totalPosts,
    adoptionTotal,
    adoptionAvailable,
    adoptionCompleted,
    totalAdoptionDays,
    rescueTotal,
    rescueActive,
    rescueCompleted,
    totalRescueDays,
    rescueNeighborhoodCounts,
    updatedAt: new Date().toISOString(),
  };
  if (topRescue) {
    clientPayload.topRescueNeighborhoodName = topRescue.name;
    clientPayload.topRescueNeighborhoodCount = topRescue.count;
  }
  if (clientArchived) {
    clientPayload.archivedPetStats = clientArchived;
  }

  return { firestorePayload, clientPayload };
}

/**
 * Causa Animal — Atualização server-side de /pet_city_stats/{cityId} ao criar, atualizar ou excluir pet_posts
 */
export const syncPetCityStatsOnWrite = onDocumentWritten(
  {
    document: 'pet_posts/{postId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const beforeData = event.data?.before?.data() as Record<string, unknown> | undefined;
    const afterData = event.data?.after?.data() as Record<string, unknown> | undefined;

    const cityId = String(afterData?.cityId || beforeData?.cityId || '');
    if (!cityId || !/^[a-z0-9-]{2,100}$/.test(cityId)) return;

    // Publicações expurgadas pela política de retenção já foram consolidadas em archivedPetStats; não descontar
    if (!afterData && beforeData?.retentionArchived === true) {
      return;
    }

    const beforeStatus = beforeData ? String(beforeData.status || '') : null;
    const afterStatus = afterData ? String(afterData.status || '') : null;
    const beforeHidden = beforeData?.hidden === true;
    const afterHidden = afterData?.hidden === true;
    const beforeNeighborhood = beforeData
      ? String(beforeData.neighborhood || 'Centro').trim().slice(0, 80)
      : '';
    const afterNeighborhood = afterData
      ? String(afterData.neighborhood || 'Centro').trim().slice(0, 80)
      : '';
    const postType = String(afterData?.postType || beforeData?.postType || 'adoption');

    // Ignorar edições que não alteram status, visibilidade nem bairro de resgate
    if (
      beforeData &&
      afterData &&
      beforeStatus === afterStatus &&
      (postType !== 'rescue' || beforeNeighborhood === afterNeighborhood)
    ) {
      if (beforeHidden !== afterHidden && typeof afterData.authorId === 'string' && afterData.authorId) {
        await recomputeUserCitizenBadge(afterData.authorId).catch(() => null);
      }
      return;
    }

    const statsRef = db.collection('pet_city_stats').doc(cityId);

    const initialSnap = await statsRef.get();
    const bootstrapped = !initialSnap.exists
      ? await computeLivePetCityStatsFromServer(cityId, null)
      : null;

    await db.runTransaction(async (tx) => {
      const statsSnap = await tx.get(statsRef);
      if (!statsSnap.exists) {
        const finalBootstrap =
          bootstrapped ?? (await computeLivePetCityStatsFromServer(cityId, null));
        tx.set(statsRef, finalBootstrap.firestorePayload);
        return;
      }

      const prev = statsSnap.data() || {};
      let adoptionTotal = Number(prev.adoptionTotal || 0);
      let adoptionAvailable = Number(prev.adoptionAvailable || 0);
      let adoptionCompleted = Number(prev.adoptionCompleted || 0);
      let totalAdoptionDays = Number(prev.totalAdoptionDays || 0);
      let rescueTotal = Number(prev.rescueTotal || 0);
      let rescueActive = Number(prev.rescueActive || 0);
      let rescueCompleted = Number(prev.rescueCompleted || 0);
      let totalRescueDays = Number(prev.totalRescueDays || 0);
      const rescueNeighborhoodCounts = sanitizeNumberMap(prev.rescueNeighborhoodCounts);

      if (beforeData) {
        if (postType === 'adoption') {
          adoptionTotal = Math.max(0, adoptionTotal - 1);
          if (beforeStatus === 'adopted') {
            adoptionCompleted = Math.max(0, adoptionCompleted - 1);
            totalAdoptionDays = Math.max(
              0,
              Math.round((totalAdoptionDays - getPetClosedDaysFromData(beforeData)) * 10) / 10
            );
          } else {
            adoptionAvailable = Math.max(0, adoptionAvailable - 1);
          }
        } else {
          rescueTotal = Math.max(0, rescueTotal - 1);
          if (beforeStatus === 'rescued') {
            rescueCompleted = Math.max(0, rescueCompleted - 1);
            totalRescueDays = Math.max(
              0,
              Math.round((totalRescueDays - getPetClosedDaysFromData(beforeData)) * 10) / 10
            );
          } else {
            rescueActive = Math.max(0, rescueActive - 1);
          }

          if (beforeNeighborhood && beforeNeighborhood in rescueNeighborhoodCounts) {
            const nextN = Math.max(0, (rescueNeighborhoodCounts[beforeNeighborhood] ?? 0) - 1);
            if (nextN > 0) rescueNeighborhoodCounts[beforeNeighborhood] = nextN;
            else delete rescueNeighborhoodCounts[beforeNeighborhood];
          }
        }
      }

      if (afterData) {
        if (postType === 'adoption') {
          adoptionTotal += 1;
          if (afterStatus === 'adopted') {
            adoptionCompleted += 1;
            totalAdoptionDays =
              Math.round((totalAdoptionDays + getPetClosedDaysFromData(afterData)) * 10) / 10;
          } else {
            adoptionAvailable += 1;
          }
        } else {
          rescueTotal += 1;
          if (afterStatus === 'rescued') {
            rescueCompleted += 1;
            totalRescueDays =
              Math.round((totalRescueDays + getPetClosedDaysFromData(afterData)) * 10) / 10;
          } else {
            rescueActive += 1;
          }

          if (
            afterNeighborhood &&
            (afterNeighborhood in rescueNeighborhoodCounts ||
              Object.keys(rescueNeighborhoodCounts).length < 480)
          ) {
            rescueNeighborhoodCounts[afterNeighborhood] =
              (rescueNeighborhoodCounts[afterNeighborhood] ?? 0) + 1;
          }
        }
      }

      const totalPosts = adoptionTotal + rescueTotal;
      const topRescue = pickTopNeighborhood(rescueNeighborhoodCounts, rescueTotal);

      const updatePayload: Record<string, unknown> = {
        cityId,
        stateUF: extractStateUfFromCityId(cityId),
        totalPosts,
        adoptionTotal,
        adoptionAvailable,
        adoptionCompleted,
        totalAdoptionDays,
        rescueTotal,
        rescueActive,
        rescueCompleted,
        totalRescueDays,
        rescueNeighborhoodCounts,
        topRescueNeighborhoodName: topRescue ? topRescue.name : FieldValue.delete(),
        topRescueNeighborhoodCount: topRescue ? topRescue.count : FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      tx.update(statsRef, updatePayload);
    });

    if (!beforeData && afterData) {
      const petAuthorId = String(afterData.authorId || '');
      if (petAuthorId) {
        const badge = await recomputeUserCitizenBadge(petAuthorId).catch(() => null);
        if (afterData.authorIsOfficial !== true && badge && badge.tier >= 1 && event.data?.after?.ref) {
          await event.data.after.ref.update({ authorTier: badge.tier }).catch(() => undefined);
        }
      }
    } else if (beforeData && afterData) {
      const wasClosed = beforeStatus === 'adopted' || beforeStatus === 'rescued';
      const isNowClosed = afterStatus === 'adopted' || afterStatus === 'rescued';
      const petAuthorId = String(afterData.authorId || '');
      if (petAuthorId && (wasClosed !== isNowClosed || beforeHidden !== afterHidden)) {
        await recomputeUserCitizenBadge(petAuthorId).catch(() => null);
      }
    }
  }
);

/**
 * Causa Animal — Política automática de retenção em 2 estágios:
 * Estágio 1 (30d após conclusão): remove foto do Storage/Firestore e limpa subcoleção /interests (PII).
 * Estágio 2A (180d após conclusão) e Estágio 2B (60d após expiração de adoção não renovada):
 * consolida métricas históricas em /pet_city_stats/{cityId}.archivedPetStats e remove o documento.
 */
export const enforcePetRetentionPolicy = onSchedule(
  {
    schedule: 'every 24 hours',
    region: FUNCTION_REGION,
    timeZone: 'America/Sao_Paulo',
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async () => {
    const nowMs = Date.now();
    const mediaCutoff = Timestamp.fromMillis(nowMs - PET_RETENTION_MEDIA_DAYS * 86400_000);
    const archiveCutoff = Timestamp.fromMillis(nowMs - PET_RETENTION_ARCHIVE_DAYS * 86400_000);
    const expiredAdoptionCutoffIso = new Date(
      nowMs - PET_EXPIRED_ADOPTION_PURGE_DAYS * 86400_000
    ).toISOString();

    const storageInstance = getStorage(app);

    // Estágio 1: Limpeza de foto + PII de /interests após 30 dias da conclusão (adopted/rescued)
    let mediaScanned = 0;
    let mediaCursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

    for (let page = 0; page < 3; page += 1) {
      let mediaQuery: FirebaseFirestore.Query = db
        .collection('pet_posts')
        .where('closedAt', '<=', mediaCutoff)
        .orderBy('closedAt', 'asc');

      if (mediaCursorDoc) {
        mediaQuery = mediaQuery.startAfter(mediaCursorDoc);
      }

      const mediaSnap = await mediaQuery.limit(200).get();
      if (mediaSnap.empty) break;

      for (const docSnap of mediaSnap.docs) {
        mediaScanned += 1;
        const d = docSnap.data() as Record<string, unknown>;
        const status = String(d.status || '');
        if (status !== 'adopted' && status !== 'rescued') continue;
        if (d.mediaArchivedAt) continue;

        const loc = extractStorageObjectLocation(d.photoUrl);
        if (loc) {
          await storageInstance
            .bucket(loc.bucket)
            .file(loc.path)
            .delete({ ignoreNotFound: true })
            .catch(() => undefined);
        }

        // Remove PII da subcoleção /interests mantendo interestCount agregado no post
        if (String(d.postType || '') === 'adoption') {
          try {
            const interestsSnap = await docSnap.ref.collection('interests').get();
            if (!interestsSnap.empty) {
              for (let i = 0; i < interestsSnap.docs.length; i += 400) {
                const chunk = interestsSnap.docs.slice(i, i + 400);
                const batch = db.batch();
                chunk.forEach((interestDoc) => batch.delete(interestDoc.ref));
                await batch.commit().catch(() => undefined);
              }
            }
          } catch {
            // Non-fatal subcollection cleanup
          }
        }

        await docSnap.ref
          .update({
            photoUrl: FieldValue.delete(),
            mediaArchivedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          })
          .catch(() => undefined);
      }

      if (mediaSnap.docs.length < 200 || mediaScanned >= 500) break;
      mediaCursorDoc = mediaSnap.docs[mediaSnap.docs.length - 1];
    }

    const archivePetPostWithStats = async (
      docSnap: FirebaseFirestore.QueryDocumentSnapshot,
      mode: 'closed' | 'expired_adoption'
    ): Promise<boolean> => {
      let shouldDelete = false;
      await db.runTransaction(async (tx) => {
        const freshSnap = await tx.get(docSnap.ref);
        if (!freshSnap.exists) return;

        const data = freshSnap.data() as Record<string, unknown>;
        const postType = String(data.postType || 'adoption');
        const status = String(data.status || '');

        if (mode === 'closed' && status !== 'adopted' && status !== 'rescued') return;
        if (mode === 'expired_adoption' && (postType !== 'adoption' || status !== 'available')) {
          return;
        }

        if (data.retentionArchived === true) {
          shouldDelete = true;
          return;
        }

        const cityId = String(data.cityId || '').trim();
        const neighborhood = String(data.neighborhood || 'Centro')
          .trim()
          .slice(0, 80);
        const isClosedSuccess = status === 'adopted' || status === 'rescued';
        const closedDays = isClosedSuccess ? getPetClosedDaysFromData(data) : 0;

        if (/^[a-z0-9-]{2,100}$/.test(cityId)) {
          const statsRef = db.collection('pet_city_stats').doc(cityId);
          const statsSnap = await tx.get(statsRef);

          const isAdoption = postType === 'adoption';
          const isRescue = !isAdoption;
          const addAdoptionCompleted = isAdoption && status === 'adopted' ? 1 : 0;
          const addAdoptionDays = addAdoptionCompleted ? closedDays : 0;
          const addRescueCompleted = isRescue && status === 'rescued' ? 1 : 0;
          const addRescueDays = addRescueCompleted ? closedDays : 0;

          if (!statsSnap.exists) {
            const rescueMap = isRescue && neighborhood ? { [neighborhood]: 1 } : {};
            const topRescue = pickTopNeighborhood(rescueMap, isRescue ? 1 : 0);
            const initPayload: Record<string, unknown> = {
              cityId,
              stateUF: extractStateUfFromCityId(cityId),
              totalPosts: 1,
              adoptionTotal: isAdoption ? 1 : 0,
              adoptionAvailable: 0,
              adoptionCompleted: addAdoptionCompleted,
              totalAdoptionDays: addAdoptionDays,
              rescueTotal: isRescue ? 1 : 0,
              rescueActive: 0,
              rescueCompleted: addRescueCompleted,
              totalRescueDays: addRescueDays,
              rescueNeighborhoodCounts: rescueMap,
              archivedPetStats: {
                adoptionTotal: isAdoption ? 1 : 0,
                adoptionCompleted: addAdoptionCompleted,
                totalAdoptionDays: addAdoptionDays,
                rescueTotal: isRescue ? 1 : 0,
                rescueCompleted: addRescueCompleted,
                totalRescueDays: addRescueDays,
                rescueNeighborhoodCounts: rescueMap,
                lastArchivedAt: FieldValue.serverTimestamp(),
              },
              updatedAt: FieldValue.serverTimestamp(),
            };
            if (topRescue) {
              initPayload.topRescueNeighborhoodName = topRescue.name;
              initPayload.topRescueNeighborhoodCount = topRescue.count;
            }
            tx.set(statsRef, initPayload);
          } else {
            const prevStats = statsSnap.data() || {};
            const prevArchived =
              prevStats.archivedPetStats && typeof prevStats.archivedPetStats === 'object'
                ? (prevStats.archivedPetStats as Record<string, unknown>)
                : {};

            const archivedNeighborhoods = sanitizeNumberMap(
              prevArchived.rescueNeighborhoodCounts
            );
            if (
              isRescue &&
              neighborhood &&
              (neighborhood in archivedNeighborhoods ||
                Object.keys(archivedNeighborhoods).length < 480)
            ) {
              archivedNeighborhoods[neighborhood] =
                (archivedNeighborhoods[neighborhood] ?? 0) + 1;
            }

            tx.update(statsRef, {
              stateUF: extractStateUfFromCityId(cityId),
              archivedPetStats: {
                adoptionTotal:
                  Number(prevArchived.adoptionTotal || 0) + (isAdoption ? 1 : 0),
                adoptionCompleted:
                  Number(prevArchived.adoptionCompleted || 0) + addAdoptionCompleted,
                totalAdoptionDays:
                  Math.round(
                    (Number(prevArchived.totalAdoptionDays || 0) + addAdoptionDays) * 10
                  ) / 10,
                rescueTotal: Number(prevArchived.rescueTotal || 0) + (isRescue ? 1 : 0),
                rescueCompleted:
                  Number(prevArchived.rescueCompleted || 0) + addRescueCompleted,
                totalRescueDays:
                  Math.round(
                    (Number(prevArchived.totalRescueDays || 0) + addRescueDays) * 10
                  ) / 10,
                rescueNeighborhoodCounts: archivedNeighborhoods,
                lastArchivedAt: FieldValue.serverTimestamp(),
              },
              updatedAt: FieldValue.serverTimestamp(),
            });
          }
        }

        tx.update(docSnap.ref, {
          retentionArchived: true,
          updatedAt: FieldValue.serverTimestamp(),
        });
        shouldDelete = true;
      });

      if (shouldDelete) {
        await docSnap.ref.delete().catch(() => undefined);
        return true;
      }
      return false;
    };

    // Estágio 2A: Expurgo após 180 dias da conclusão (adopted/rescued)
    let archivedCount = 0;
    let archiveCursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

    for (let page = 0; page < 2; page += 1) {
      let archiveQuery: FirebaseFirestore.Query = db
        .collection('pet_posts')
        .where('closedAt', '<=', archiveCutoff)
        .orderBy('closedAt', 'asc');

      if (archiveCursorDoc) {
        archiveQuery = archiveQuery.startAfter(archiveCursorDoc);
      }

      const archiveSnap = await archiveQuery.limit(125).get();
      if (archiveSnap.empty) break;

      for (const docSnap of archiveSnap.docs) {
        if (archivedCount >= 200) break;
        const deleted = await archivePetPostWithStats(docSnap, 'closed');
        if (deleted) archivedCount += 1;
      }

      if (archiveSnap.docs.length < 125 || archivedCount >= 200) break;
      archiveCursorDoc = archiveSnap.docs[archiveSnap.docs.length - 1];
    }

    // Estágio 2B: Expurgo de anúncios de adoção expirados e não renovados (60d após adoptionExpiresAt)
    let expiredArchivedCount = 0;
    let expiredCursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;

    for (let page = 0; page < 2; page += 1) {
      let expiredQuery: FirebaseFirestore.Query = db
        .collection('pet_posts')
        .where('adoptionExpiresAt', '<=', expiredAdoptionCutoffIso)
        .orderBy('adoptionExpiresAt', 'asc');

      if (expiredCursorDoc) {
        expiredQuery = expiredQuery.startAfter(expiredCursorDoc);
      }

      const expiredSnap = await expiredQuery.limit(100).get();
      if (expiredSnap.empty) break;

      for (const docSnap of expiredSnap.docs) {
        if (expiredArchivedCount >= 100) break;
        const d = docSnap.data() as Record<string, unknown>;
        if (String(d.postType || '') !== 'adoption' || String(d.status || '') !== 'available') {
          continue;
        }
        const deleted = await archivePetPostWithStats(docSnap, 'expired_adoption');
        if (deleted) expiredArchivedCount += 1;
      }

      if (expiredSnap.docs.length < 100 || expiredArchivedCount >= 100) break;
      expiredCursorDoc = expiredSnap.docs[expiredSnap.docs.length - 1];
    }
  }
);

/**
 * Causa Animal — Recálculo server-side de /pet_city_stats/{cityId}
 * preservando métricas históricas em archivedPetStats e validando RBAC (/admins/{uid}).
 */
export const rebuildPetCityStats = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
      throw new HttpsError(
        'unauthenticated',
        'Autenticação verificada necessária para recalcular estatísticas da Causa Animal.'
      );
    }

    const rawCityId = (request.data as { cityId?: unknown })?.cityId;
    if (typeof rawCityId !== 'string' || !/^[a-z0-9-]{2,100}$/.test(rawCityId)) {
      throw new HttpsError('invalid-argument', 'Identificador de município inválido.');
    }

    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let isAuthorized = callerEmail === 'hacker3d22@gmail.com';
    if (!isAuthorized) {
      const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
      if (adminSnap.exists) {
        const adminData = adminSnap.data() as Record<string, unknown>;
        const role = adminData.role;
        const cityIds = Array.isArray(adminData.cityIds) ? adminData.cityIds : [];
        const stateUFs = Array.isArray(adminData.stateUFs) ? adminData.stateUFs.map(String) : [];
        const cityUf = extractStateUfFromCityId(rawCityId);
        if (
          role === 'super_admin' ||
          (role === 'state_admin' && stateUFs.includes(cityUf)) ||
          (role === 'regional_moderator' && cityIds.includes(rawCityId))
        ) {
          isAuthorized = true;
        }
      }
    }

    if (!isAuthorized) {
      throw new HttpsError(
        'permission-denied',
        'Acesso restrito à moderação autorizada deste município.'
      );
    }

    const statsRef = db.collection('pet_city_stats').doc(rawCityId);
    const existingSnap = await statsRef.get();
    const existingArchived =
      existingSnap.exists &&
      existingSnap.data()?.archivedPetStats &&
      typeof existingSnap.data()?.archivedPetStats === 'object'
        ? (existingSnap.data()?.archivedPetStats as Record<string, unknown>)
        : null;

    const computed = await computeLivePetCityStatsFromServer(rawCityId, existingArchived);
    await statsRef.set(computed.firestorePayload);
    return computed.clientPayload;
  }
);

/**
 * LGPD: Quando uma conta de usuário é excluída, pausa códigos de filiado pertencentes a ela
 * para evitar que códigos órfãos continuem recebendo novas indicações.
 */
export const cleanupAffiliateOnUserDeleted = onDocumentDeleted(
  {
    document: 'users/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const userId = event.params.userId;
    if (!userId) return;

    const affiliatesSnap = await db
      .collection('affiliates')
      .where('affiliateUid', '==', userId)
      .get();

    if (!affiliatesSnap.empty) {
      const batch = db.batch();
      let hasUpdates = false;
      affiliatesSnap.docs.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        if (data.status !== 'paused') {
          batch.update(docSnap.ref, {
            status: 'paused',
            updatedAt: FieldValue.serverTimestamp(),
          });
          hasUpdates = true;
        }
      });
      if (hasUpdates) {
        await batch.commit().catch(() => undefined);
      }
    }
  }
);

/**
 * Causa Animal — Atualiza emblema cívico ao apoiar ou retirar apoio de publicação pet
 */
export const syncCitizenBadgeOnPetSupportWritten = onDocumentWritten(
  {
    document: 'pet_posts/{postId}/supports/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
  },
  async (event) => {
    const { postId, userId } = event.params;
    await recomputeUserCitizenBadge(userId).catch(() => null);
    const postSnap = await db.collection('pet_posts').doc(postId).get().catch(() => null);
    const postAuthorId = postSnap?.exists ? String(postSnap.data()?.authorId || '') : '';
    if (postAuthorId && postAuthorId !== userId) {
      await recomputeUserCitizenBadge(postAuthorId).catch(() => null);
    }
  }
);

/**
 * Super Admin — Recalcula e popula `citizenBadge` nos perfis existentes e carimba `authorTier`
 * nas publicações antigas sem emblema.
 */
export const backfillCitizenBadges = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
  },
  async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
      throw new HttpsError(
        'unauthenticated',
        'Autenticação verificada necessária para recalcular emblemas.'
      );
    }

    const callerUid = request.auth.uid;
    const callerEmail = String(request.auth.token.email || '').trim().toLowerCase();
    let isSuperAdmin = callerEmail === 'hacker3d22@gmail.com';
    if (!isSuperAdmin) {
      const adminSnap = await db.collection('admins').doc(callerUid).get();
      const adminData = adminSnap.exists ? (adminSnap.data() as Record<string, unknown>) : {};
      if (adminData.role === 'super_admin') {
        isSuperAdmin = true;
      }
    }

    if (!isSuperAdmin) {
      throw new HttpsError(
        'permission-denied',
        'Apenas Super Admins podem executar o recálculo em lote de emblemas.'
      );
    }

    const requestedLimit = Math.max(10, Math.min(500, Math.trunc(Number(request.data?.limit || 200))));
    const startAfterUid =
      typeof request.data?.startAfterUid === 'string' && request.data.startAfterUid.trim()
        ? request.data.startAfterUid.trim()
        : undefined;

    let usersQuery: FirebaseFirestore.Query = db
      .collection('users')
      .orderBy('__name__')
      .limit(requestedLimit);
    if (startAfterUid) {
      usersQuery = usersQuery.startAfter(startAfterUid);
    }

    const usersSnap = await usersQuery.get();
    let processedUsers = 0;
    let stampedReports = 0;
    let stampedPets = 0;

    for (const userDoc of usersSnap.docs) {
      const uid = userDoc.id;
      const badge = await recomputeUserCitizenBadge(uid).catch(() => null);
      processedUsers += 1;

      if (!badge || badge.tier < 1) continue;

      const [reportsSnap, petsSnap] = await Promise.all([
        db
          .collection('reports')
          .where('authorId', '==', uid)
          .limit(50)
          .get(),
        db
          .collection('pet_posts')
          .where('authorId', '==', uid)
          .limit(50)
          .get(),
      ]);

      const batch = db.batch();
      let pendingWrites = 0;

      for (const rDoc of reportsSnap.docs) {
        const d = rDoc.data() as Record<string, unknown>;
        if (d.authorIsOfficial === true) continue;
        if (Number(d.authorTier || 0) !== badge.tier) {
          batch.update(rDoc.ref, { authorTier: badge.tier });
          pendingWrites += 1;
          stampedReports += 1;
        }
      }

      for (const pDoc of petsSnap.docs) {
        const d = pDoc.data() as Record<string, unknown>;
        if (d.authorIsOfficial === true) continue;
        if (Number(d.authorTier || 0) !== badge.tier) {
          batch.update(pDoc.ref, { authorTier: badge.tier });
          pendingWrites += 1;
          stampedPets += 1;
        }
      }

      if (pendingWrites > 0) {
        await batch.commit().catch(() => undefined);
      }
    }

    const lastUid =
      usersSnap.docs.length > 0 ? usersSnap.docs[usersSnap.docs.length - 1].id : null;

    return {
      processedUsers,
      stampedReports,
      stampedPets,
      hasMore: usersSnap.docs.length === requestedLimit,
      lastUid,
    };
  }
);

const GEOCODER_USER_AGENT_CF = 'OlhoNaRua/2.0 (https://olhonarua.app.br)';
const OVERPASS_ENDPOINTS_CF = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const STREET_GEOMETRY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const STREET_GEOMETRY_EMPTY_TTL_MS = 5 * 60 * 1000;
const STREET_GEOMETRY_CACHE_MAX = 300;

interface StreetGeometryResultCF {
  segments: Array<Array<[number, number]>>;
  osmWayIds: number[];
}

interface StreetGeometryCacheEntryCF {
  value: StreetGeometryResultCF;
  expiresAt: number;
}

const streetGeometryCacheCF = new Map<string, StreetGeometryCacheEntryCF>();
const streetGeometryInFlightCF = new Map<string, Promise<StreetGeometryResultCF>>();

const STREET_TYPE_EXPANSIONS_CF: Array<[RegExp, string]> = [
  [/^r\.?\s+/i, 'rua '],
  [/^av\.?\s+/i, 'avenida '],
  [/^al\.?\s+/i, 'alameda '],
  [/^tv\.?\s+/i, 'travessa '],
  [/^pca\.?\s+|^praca\s+/i, 'praca '],
  [/^estr\.?\s+/i, 'estrada '],
  [/^rod\.?\s+/i, 'rodovia '],
];

function normalizeStreetForMatchCF(raw: string): string {
  let clean = raw
    .split(/,| - | nº | no\.? /i)[0]
    .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
    .replace(/\b\d+[a-z]?\b$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [pattern, replacement] of STREET_TYPE_EXPANSIONS_CF) {
    clean = clean.replace(pattern, replacement);
  }
  return clean.replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

function stripStreetPrefixCF(normalized: string): string {
  return normalized
    .replace(/^(rua|avenida|alameda|travessa|praca|estrada|rodovia|via|largo)\s+/, '')
    .trim();
}

function haversineMetersCF(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function decimatePolylineCF(
  coords: Array<[number, number]>,
  maxPoints = 48
): Array<[number, number]> {
  if (coords.length <= maxPoints) return coords;
  const step = (coords.length - 1) / (maxPoints - 1);
  const sampled: Array<[number, number]> = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    sampled.push(coords[Math.round(i * step)]);
  }
  sampled.push(coords[coords.length - 1]);
  return sampled;
}

interface OverpassGeometryResponseCF {
  elements?: Array<{
    id?: number;
    type?: string;
    tags?: { name?: string };
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

function getStreetGeometryCachedCF(key: string): StreetGeometryResultCF | undefined {
  const hit = streetGeometryCacheCF.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    streetGeometryCacheCF.delete(key);
    return undefined;
  }
  return hit.value;
}

function setStreetGeometryCachedCF(
  key: string,
  value: StreetGeometryResultCF,
  ttlMs: number
): void {
  if (streetGeometryCacheCF.size >= STREET_GEOMETRY_CACHE_MAX) {
    const oldestKey = streetGeometryCacheCF.keys().next().value;
    if (oldestKey !== undefined) {
      streetGeometryCacheCF.delete(oldestKey);
    }
  }
  streetGeometryCacheCF.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

const NOMINATIM_BASE_CF = 'https://nominatim.openstreetmap.org';

interface NominatimGeojsonFeatureCF {
  name?: string;
  display_name?: string;
  addresstype?: string;
  address?: {
    road?: string;
    pedestrian?: string;
    avenue?: string;
  };
  geojson?: {
    type?: string;
    coordinates?: unknown;
  };
}

interface OsmMapJsonResponseCF {
  elements?: Array<{
    type?: string;
    id?: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    tags?: { highway?: string; name?: string };
  }>;
}

interface ResolvedStreetGeometryCF {
  result: StreetGeometryResultCF;
  hadUpstreamSuccess: boolean;
}

function extractStreetQueryTextCF(raw: string): string {
  return raw
    .split(/,| - | nº | no\.? /i)[0]
    .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
    .replace(/\b\d+[a-z]?\b$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWayNameMatchCF(
  candidateName: string,
  targetFull: string,
  targetCore: string
): boolean {
  const wayFull = normalizeStreetForMatchCF(candidateName);
  const wayCore = stripStreetPrefixCF(wayFull);
  if (!wayCore || wayCore.length < 2) return false;
  return (
    wayFull === targetFull ||
    (targetCore.length >= 3 && wayCore === targetCore) ||
    (targetCore.length >= 5 && (wayCore.includes(targetCore) || targetCore.includes(wayCore)))
  );
}

function extractGeoJsonLineSegmentsCF(geojson?: {
  type?: string;
  coordinates?: unknown;
}): Array<Array<[number, number]>> {
  if (!geojson || !geojson.type || !Array.isArray(geojson.coordinates)) return [];
  const toLatLngCoords = (ring: unknown[]): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        out.push([Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
      }
    }
    return out;
  };

  if (geojson.type === 'LineString') {
    const line = toLatLngCoords(geojson.coordinates);
    return line.length >= 2 ? [decimatePolylineCF(line)] : [];
  }
  if (geojson.type === 'MultiLineString') {
    const lines: Array<Array<[number, number]>> = [];
    for (const part of geojson.coordinates) {
      if (!Array.isArray(part)) continue;
      const line = toLatLngCoords(part);
      if (line.length >= 2) lines.push(decimatePolylineCF(line));
    }
    return lines;
  }
  return [];
}

function minDistanceToSegmentCoordsCF(
  lat: number,
  lng: number,
  coords: Array<[number, number]>
): number {
  let minD = Infinity;
  for (const [ptLat, ptLng] of coords) {
    const d = haversineMetersCF(lat, lng, ptLat, ptLng);
    if (d < minD) minD = d;
  }
  return minD;
}

async function fetchStreetGeometryNominatimCF(
  lat: number,
  lng: number,
  targetAddress: string,
  targetFull: string,
  targetCore: string
): Promise<ResolvedStreetGeometryCF> {
  const streetQuery = extractStreetQueryTextCF(targetAddress);
  if (streetQuery.length < 2) {
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
  }

  const dLat = 0.008;
  const dLng = 0.008;
  const viewbox = `${(lng - dLng).toFixed(5)},${(lat + dLat).toFixed(5)},${(lng + dLng).toFixed(5)},${(lat - dLat).toFixed(5)}`;
  const params = new URLSearchParams({
    format: 'jsonv2',
    q: streetQuery,
    viewbox,
    bounded: '1',
    limit: '15',
    polygon_geojson: '1',
    addressdetails: '1',
    countrycodes: 'br',
    'accept-language': 'pt-BR',
  });

  try {
    const response = await fetch(`${NOMINATIM_BASE_CF}/search?${params.toString()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': GEOCODER_USER_AGENT_CF,
      },
      signal: AbortSignal.timeout(5500),
    });
    if (!response.ok) {
      return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }
    const rawText = await response.text();
    if (!rawText.trim().startsWith('[')) {
      return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }
    const items = JSON.parse(rawText) as Array<
      NominatimGeojsonFeatureCF & { osm_type?: string; osm_id?: number }
    >;
    if (!Array.isArray(items) || items.length === 0) {
      return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
    }

    const matched: Array<Array<[number, number]>> = [];
    const matchedWayIds: number[] = [];
    const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
    let closestTokenFallback: {
      dist: number;
      wayId?: number;
      lines: Array<Array<[number, number]>>;
    } | null = null;

    for (const item of items) {
      const lines = extractGeoJsonLineSegmentsCF(item.geojson);
      if (lines.length === 0) continue;

      const minItemDist = Math.min(...lines.map((line) => minDistanceToSegmentCoordsCF(lat, lng, line)));
      if (minItemDist > 1600) continue;

      const candidateName =
        item.address?.road ||
        item.address?.pedestrian ||
        item.address?.avenue ||
        item.name ||
        (item.display_name ? item.display_name.split(',')[0] : '');

      const wayId =
        item.osm_type === 'way' &&
        typeof item.osm_id === 'number' &&
        Number.isSafeInteger(item.osm_id) &&
        item.osm_id > 0
          ? item.osm_id
          : undefined;

      if (candidateName && isWayNameMatchCF(candidateName, targetFull, targetCore)) {
        matched.push(...lines);
        if (wayId !== undefined && !matchedWayIds.includes(wayId)) {
          matchedWayIds.push(wayId);
        }
        continue;
      }

      if (candidateName && minItemDist <= 85 && targetTokens.length > 0) {
        const candCore = stripStreetPrefixCF(normalizeStreetForMatchCF(candidateName));
        const candTokens = candCore.split(' ').filter((t) => t.length >= 4);
        if (targetTokens.some((t) => candTokens.includes(t))) {
          if (!closestTokenFallback || minItemDist < closestTokenFallback.dist) {
            closestTokenFallback = { dist: minItemDist, wayId, lines };
          }
        }
      }
    }

    if (matched.length > 0) {
      return {
        result: {
          segments: matched.slice(0, 24),
          osmWayIds: matchedWayIds.slice(0, 24),
        },
        hadUpstreamSuccess: true,
      };
    }
    if (closestTokenFallback) {
      return {
        result: {
          segments: closestTokenFallback.lines.slice(0, 12),
          osmWayIds: closestTokenFallback.wayId !== undefined ? [closestTokenFallback.wayId] : [],
        },
        hadUpstreamSuccess: true,
      };
    }
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
  } catch {
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
  }
}

async function fetchStreetGeometryOverpassCF(
  lat: number,
  lng: number,
  targetFull: string,
  targetCore: string
): Promise<ResolvedStreetGeometryCF> {
  const query = `[out:json][timeout:4];way(around:450,${lat.toFixed(6)},${lng.toFixed(6)})["highway"]["name"];out geom;`;

  let rawData: OverpassGeometryResponseCF | null = null;
  let hadSuccess = false;

  for (const endpoint of OVERPASS_ENDPOINTS_CF) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': GEOCODER_USER_AGENT_CF,
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(4200),
      });
      if (!response.ok) continue;
      const rawText = await response.text();
      if (!rawText.trim().startsWith('{')) continue;
      rawData = JSON.parse(rawText) as OverpassGeometryResponseCF;
      hadSuccess = true;
      break;
    } catch {
      // Try next Overpass mirror
    }
  }

  if (!rawData || !Array.isArray(rawData.elements)) {
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: hadSuccess };
  }

  const matchedSegments: Array<Array<[number, number]>> = [];
  const matchedWayIds: number[] = [];
  let closestFallback: {
    dist: number;
    wayId?: number;
    geom: Array<[number, number]>;
  } | null = null;

  for (const el of rawData.elements) {
    if (
      el.type !== 'way' ||
      !el.tags?.name ||
      !Array.isArray(el.geometry) ||
      el.geometry.length < 2
    ) {
      continue;
    }

    const wayCoords: Array<[number, number]> = el.geometry
      .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lon))
      .map((pt) => [Number(pt.lat.toFixed(6)), Number(pt.lon.toFixed(6))]);
    if (wayCoords.length < 2) continue;

    const wayId =
      typeof el.id === 'number' && Number.isSafeInteger(el.id) && el.id > 0
        ? el.id
        : undefined;

    if (isWayNameMatchCF(el.tags.name, targetFull, targetCore)) {
      matchedSegments.push(decimatePolylineCF(wayCoords));
      if (wayId !== undefined && !matchedWayIds.includes(wayId)) {
        matchedWayIds.push(wayId);
      }
      continue;
    }

    const wayCore = stripStreetPrefixCF(normalizeStreetForMatchCF(el.tags.name));
    const minWayDist = minDistanceToSegmentCoordsCF(lat, lng, wayCoords);
    if (minWayDist <= 45) {
      const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
      const wayTokens = wayCore.split(' ').filter((t) => t.length >= 4);
      const sharesToken = targetTokens.some((t) => wayTokens.includes(t));
      if (sharesToken && (!closestFallback || minWayDist < closestFallback.dist)) {
        closestFallback = {
          dist: minWayDist,
          wayId,
          geom: decimatePolylineCF(wayCoords),
        };
      }
    }
  }

  if (matchedSegments.length > 0) {
    return {
      result: {
        segments: matchedSegments.slice(0, 24),
        osmWayIds: matchedWayIds.slice(0, 24),
      },
      hadUpstreamSuccess: true,
    };
  }
  if (closestFallback) {
    return {
      result: {
        segments: [closestFallback.geom],
        osmWayIds: closestFallback.wayId !== undefined ? [closestFallback.wayId] : [],
      },
      hadUpstreamSuccess: true,
    };
  }
  return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
}

async function fetchStreetGeometryOsmApiCF(
  lat: number,
  lng: number,
  targetFull: string,
  targetCore: string
): Promise<ResolvedStreetGeometryCF> {
  const delta = 0.0024;
  const bbox = `${(lng - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
  try {
    const response = await fetch(
      `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': GEOCODER_USER_AGENT_CF,
        },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!response.ok) {
      return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }
    const data = (await response.json()) as OsmMapJsonResponseCF;
    if (!data || !Array.isArray(data.elements)) {
      return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }

    const nodeMap = new Map<number, [number, number]>();
    for (const el of data.elements) {
      if (
        el.type === 'node' &&
        typeof el.id === 'number' &&
        typeof el.lat === 'number' &&
        typeof el.lon === 'number'
      ) {
        nodeMap.set(el.id, [Number(el.lat.toFixed(6)), Number(el.lon.toFixed(6))]);
      }
    }

    const matchedSegments: Array<Array<[number, number]>> = [];
    const matchedWayIds: number[] = [];
    let closestFallback: {
      dist: number;
      wayId?: number;
      geom: Array<[number, number]>;
    } | null = null;
    const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);

    for (const el of data.elements) {
      if (el.type !== 'way' || !el.tags?.highway || !el.tags?.name || !Array.isArray(el.nodes)) {
        continue;
      }
      const wayCoords: Array<[number, number]> = [];
      for (const nid of el.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) wayCoords.push(pt);
      }
      if (wayCoords.length < 2) continue;

      const wayId =
        typeof el.id === 'number' && Number.isSafeInteger(el.id) && el.id > 0
          ? el.id
          : undefined;

      if (isWayNameMatchCF(el.tags.name, targetFull, targetCore)) {
        matchedSegments.push(decimatePolylineCF(wayCoords));
        if (wayId !== undefined && !matchedWayIds.includes(wayId)) {
          matchedWayIds.push(wayId);
        }
        continue;
      }

      const wayCore = stripStreetPrefixCF(normalizeStreetForMatchCF(el.tags.name));
      const minWayDist = minDistanceToSegmentCoordsCF(lat, lng, wayCoords);
      if (minWayDist <= 45 && targetTokens.length > 0) {
        const wayTokens = wayCore.split(' ').filter((t) => t.length >= 4);
        if (targetTokens.some((t) => wayTokens.includes(t))) {
          if (!closestFallback || minWayDist < closestFallback.dist) {
            closestFallback = {
              dist: minWayDist,
              wayId,
              geom: decimatePolylineCF(wayCoords),
            };
          }
        }
      }
    }

    if (matchedSegments.length > 0) {
      return {
        result: {
          segments: matchedSegments.slice(0, 24),
          osmWayIds: matchedWayIds.slice(0, 24),
        },
        hadUpstreamSuccess: true,
      };
    }
    if (closestFallback) {
      return {
        result: {
          segments: [closestFallback.geom],
          osmWayIds: closestFallback.wayId !== undefined ? [closestFallback.wayId] : [],
        },
        hadUpstreamSuccess: true,
      };
    }
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
  } catch {
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
  }
}

async function resolveStreetGeometryCF(
  lat: number,
  lng: number,
  targetAddress: string
): Promise<ResolvedStreetGeometryCF> {
  const targetFull = normalizeStreetForMatchCF(targetAddress);
  const targetCore = stripStreetPrefixCF(targetFull);
  if (targetCore.length < 2) {
    return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
  }

  const nomRes = await fetchStreetGeometryNominatimCF(
    lat,
    lng,
    targetAddress,
    targetFull,
    targetCore
  );
  if (nomRes.result.segments.length > 0) {
    return nomRes;
  }

  const ovRes = await fetchStreetGeometryOverpassCF(lat, lng, targetFull, targetCore);
  if (ovRes.result.segments.length > 0) {
    return ovRes;
  }

  const osmRes = await fetchStreetGeometryOsmApiCF(lat, lng, targetFull, targetCore);
  if (osmRes.result.segments.length > 0) {
    return osmRes;
  }

  return {
    result: { segments: [], osmWayIds: [] },
    hadUpstreamSuccess:
      nomRes.hadUpstreamSuccess || ovRes.hadUpstreamSuccess || osmRes.hadUpstreamSuccess,
  };
}

/**
 * ETAPA 1 — Consulta geometria real da rua (Nominatim + Overpass + OSM API) em produção
 */
export const getStreetGeometry = onCall(
  {
    region: FUNCTION_REGION,
    enforceAppCheck: false,
    timeoutSeconds: 20,
    memory: '256MiB',
  },
  async (request) => {
    const rawData = (request.data ?? {}) as {
      lat?: unknown;
      lng?: unknown;
      address?: unknown;
    };

    const lat = Number(rawData.lat);
    const lng = Number(rawData.lng);
    const address =
      typeof rawData.address === 'string' ? rawData.address.trim().slice(0, 160) : '';

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      address.length < 2
    ) {
      throw new HttpsError(
        'invalid-argument',
        'Parâmetros inválidos para consulta da geometria da via.'
      );
    }

    const streetNorm = normalizeStreetForMatchCF(address);
    if (stripStreetPrefixCF(streetNorm).length < 2) {
      return { segments: [], osmWayIds: [], cached: false };
    }

    const cacheKey = `geom:${lat.toFixed(3)},${lng.toFixed(3)}:${streetNorm}`;
    const cached = getStreetGeometryCachedCF(cacheKey);
    if (cached) {
      return {
        segments: cached.segments,
        osmWayIds: cached.osmWayIds,
        cached: true,
      };
    }

    try {
      let pending = streetGeometryInFlightCF.get(cacheKey);
      if (!pending) {
        pending = resolveStreetGeometryCF(lat, lng, address)
          .then(({ result, hadUpstreamSuccess }) => {
            if (result.segments.length > 0) {
              setStreetGeometryCachedCF(cacheKey, result, STREET_GEOMETRY_CACHE_TTL_MS);
            } else if (hadUpstreamSuccess) {
              setStreetGeometryCachedCF(cacheKey, result, Math.min(STREET_GEOMETRY_EMPTY_TTL_MS, 25_000));
            }
            return result;
          })
          .finally(() => {
            streetGeometryInFlightCF.delete(cacheKey);
          });
        streetGeometryInFlightCF.set(cacheKey, pending);
      }

      const result = await pending;
      return {
        segments: result.segments,
        osmWayIds: result.osmWayIds,
        cached: false,
      };
    } catch {
      return { segments: [], osmWayIds: [], cached: false };
    }
  }
);

const OSM_CACHE_TTL_DAYS = 30;

function sanitizeSlugForDocIdCF(raw: unknown, fallback: string, maxLen: number): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function shortFnvHashCF(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function buildOsmStreetCacheDocIdCF(
  cityId: string,
  neighborhoodKey: string,
  streetKey: string
): string {
  const safeCity = sanitizeSlugForDocIdCF(cityId, 'global', 60);
  const safeNeigh = sanitizeSlugForDocIdCF(neighborhoodKey, 'centro', 48);
  const safeStreet = sanitizeSlugForDocIdCF(streetKey, 'rua-principal', 100);
  const streetWithNeigh = safeStreet.includes('--')
    ? safeStreet
    : `${safeStreet}--${safeNeigh}`;
  const rawKey = `${safeCity}__${streetWithNeigh}`;
  if (rawKey.length <= 116) return rawKey;
  const suffix = shortFnvHashCF(rawKey);
  return `${rawKey.slice(0, 116 - suffix.length - 1)}-${suffix}`;
}

function compactStreetSegmentsCF(
  rawSegments: Array<Array<[number, number]>>
): Array<{ points: string[] }> {
  const compacted: Array<{ points: string[] }> = [];
  for (const seg of rawSegments) {
    if (!Array.isArray(seg) || seg.length < 2) continue;
    const sampled = decimatePolylineCF(seg, 22);
    const points = sampled
      .filter(
        ([pLat, pLng]) =>
          Number.isFinite(pLat) &&
          Number.isFinite(pLng) &&
          Math.abs(pLat) <= 90 &&
          Math.abs(pLng) <= 180
      )
      .slice(0, 24)
      .map(([pLat, pLng]) => `${pLat.toFixed(5)},${pLng.toFixed(5)}`);
    if (points.length >= 2) {
      compacted.push({ points });
    }
    if (compacted.length >= 12) break;
  }
  return compacted;
}

function parseCachedSegmentsCF(raw: unknown): Array<{ points: string[] }> {
  if (!Array.isArray(raw)) return [];
  const parsed: Array<{ points: string[] }> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const ptsRaw = (item as { points?: unknown }).points;
    if (!Array.isArray(ptsRaw)) continue;
    const points = ptsRaw
      .map((p) => String(p || '').trim())
      .filter((p) => /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(p) && p.length <= 40)
      .slice(0, 28);
    if (points.length >= 2) {
      parsed.push({ points });
    }
    if (parsed.length >= 16) break;
  }
  return parsed;
}

function sanitizeWayIdsCF(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<number>();
  for (const val of raw) {
    const num = Math.trunc(Number(val));
    if (Number.isFinite(num) && num > 0) {
      unique.add(num);
      if (unique.size >= 40) break;
    }
  }
  return Array.from(unique);
}

/**
 * ETAPA 2.3 — Resolve e persiste geometria da rua em affected_streets com cache compartilhado osm_street_cache
 */
export const enrichAffectedStreetGeometry = onDocumentCreated(
  {
    document: 'reports/{reportId}/affected_streets/{streetId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
    timeoutSeconds: 30,
    memory: '256MiB',
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const streetData = snap.data() as Record<string, unknown>;
    if (typeof streetData.osmResolvedAt === 'string' && streetData.osmResolvedAt.length >= 10) {
      return;
    }

    const address = String(streetData.address || '').trim().slice(0, 160);
    if (address.length < 2) return;

    const { reportId, streetId } = event.params;
    const reportSnap = await db.collection('reports').doc(reportId).get();
    if (!reportSnap.exists) return;

    const reportData = (reportSnap.data() || {}) as Record<string, unknown>;
    if (
      reportData.category !== 'Sem Energia' &&
      reportData.category !== 'Sem Água' &&
      reportData.category !== 'Alagamento'
    ) {
      return;
    }

    const lat =
      typeof streetData.lat === 'number' && Number.isFinite(streetData.lat)
        ? streetData.lat
        : Number(reportData.lat);
    const lng =
      typeof streetData.lng === 'number' && Number.isFinite(streetData.lng)
        ? streetData.lng
        : Number(reportData.lng);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      return;
    }

    const cityId = sanitizeSlugForDocIdCF(reportData.cityId, 'global', 60);
    const neighborhoodKey = sanitizeSlugForDocIdCF(
      streetData.neighborhoodKey ?? reportData.neighborhood,
      'centro',
      48
    );
    const streetKey = sanitizeSlugForDocIdCF(streetData.streetKey ?? streetId, streetId, 100);
    const cacheDocId = buildOsmStreetCacheDocIdCF(cityId, neighborhoodKey, streetKey);
    const cacheRef = db.collection('osm_street_cache').doc(cacheDocId);

    // 1. Verificar cache compartilhado no Firestore antes de consultar APIs externas
    try {
      const cacheSnap = await cacheRef.get();
      if (cacheSnap.exists) {
        const cacheData = (cacheSnap.data() || {}) as Record<string, unknown>;
        const expiresAtMs = Date.parse(String(cacheData.expiresAt || ''));
        const cachedSegments = parseCachedSegmentsCF(cacheData.segments);
        if (
          Number.isFinite(expiresAtMs) &&
          expiresAtMs > Date.now() &&
          cachedSegments.length > 0
        ) {
          const cachedWayIds = sanitizeWayIdsCF(cacheData.osmWayIds);
          const resolvedAt =
            typeof cacheData.resolvedAt === 'string' && cacheData.resolvedAt.length >= 10
              ? cacheData.resolvedAt.slice(0, 40)
              : new Date().toISOString();

          await snap.ref.update({
            geometrySegments: cachedSegments,
            osmWayIds: cachedWayIds,
            osmResolvedAt: resolvedAt,
          });
          return;
        }
      }
    } catch {
      // Fallback gracefully to live OSM resolution
    }

    // 2. Cache miss -> resolver via pipeline multi-fonte (Nominatim -> Overpass -> OSM 0.6)
    const resolved = await resolveStreetGeometryCF(lat, lng, address);
    const compactSegments = compactStreetSegmentsCF(resolved.result.segments);
    if (compactSegments.length === 0) return;

    const cleanWayIds = sanitizeWayIdsCF(resolved.result.osmWayIds);
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(
      Date.now() + OSM_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    await Promise.all([
      cacheRef
        .set({
          cityId,
          neighborhoodKey,
          streetKey,
          osmWayIds: cleanWayIds,
          segments: compactSegments,
          resolvedAt: nowIso,
          expiresAt: expiresAtIso,
        })
        .catch(() => undefined),
      snap.ref.update({
        geometrySegments: compactSegments,
        osmWayIds: cleanWayIds,
        osmResolvedAt: nowIso,
      }),
    ]);
  }
);

function escapeHtmlAttrCF(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateMetaTextCF(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

function inferImageMimeFromUrlCF(url: string): string {
  if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
  if (/\.png(\?|$)/i.test(url)) return 'image/png';
  if (/\.gif(\?|$)/i.test(url)) return 'image/gif';
  return 'image/jpeg';
}

function parseDataImageUriCF(
  value: unknown
): { mimeType: string; buffer: Buffer } | null {
  if (typeof value !== 'string') return null;
  const match = value
    .trim()
    .match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  try {
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) return null;
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

export const sharePreview = onRequest(
  {
    region: FUNCTION_REGION,
    memory: '256MiB',
    timeoutSeconds: 15,
  },
  async (req, res) => {
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const proto =
      String(req.get('x-forwarded-proto') || 'https')
        .split(',')[0]
        .trim() === 'http'
        ? 'http'
        : 'https';
    const origin =
      rawHost &&
      !rawHost.endsWith('.cloudfunctions.net') &&
      !rawHost.endsWith('.run.app')
        ? `${proto}://${rawHost}`
        : 'https://olhonarua.app.br';

    const cleanPath = (req.path || '/').replace(/\/+$/, '') || '/';

    // 1. Endpoint de mídia para fotos antigas salvas em data:image/... (crawlers exigem URL HTTPS)
    const mediaMatch = cleanPath.match(/^\/m\/(r|p)\/([a-zA-Z0-9_-]{4,128})$/);
    if (mediaMatch) {
      const kind = mediaMatch[1];
      const docId = mediaMatch[2];
      const colName = kind === 'r' ? 'reports' : 'pet_posts';

      try {
        const snap = await db.collection(colName).doc(docId).get();
        const data = snap.exists ? ((snap.data() || {}) as Record<string, unknown>) : null;
        if (!data || data.hidden === true) {
          res.redirect(302, `${origin}/og-share.jpg`);
          return;
        }
        const photoUrl = typeof data.photoUrl === 'string' ? data.photoUrl.trim() : '';
        const parsedDataImg = parseDataImageUriCF(photoUrl);
        if (parsedDataImg) {
          res.setHeader('Content-Type', parsedDataImg.mimeType);
          res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
          res.status(200).send(parsedDataImg.buffer);
          return;
        }
        if (photoUrl.startsWith('https://')) {
          res.redirect(302, photoUrl);
          return;
        }
      } catch {
        // Fallback to default app share image
      }

      res.redirect(302, `${origin}/og-share.jpg`);
      return;
    }

    // 2. Endpoint HTML de pré-visualização (/r/:id ou /p/:id)
    const pageMatch = cleanPath.match(/^\/(r|p)\/([a-zA-Z0-9_-]{4,128})$/);
    const queryCityRaw = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    const safeQueryCity = /^[a-z0-9-]{2,100}$/.test(queryCityRaw) ? queryCityRaw : '';

    let metaTitle = 'Olho na Rua — Zeladoria Urbana Colaborativa';
    let metaDescription =
      'Plataforma colaborativa de zeladoria urbana para registrar, priorizar e resolver ocorrências na sua cidade.';
    let imageUrl = `${origin}/og-share.jpg`;
    let imageType = 'image/jpeg';
    let hasDefaultImageDimensions = true;
    let targetUrl = safeQueryCity
      ? `${origin}/?city=${encodeURIComponent(safeQueryCity)}`
      : `${origin}/`;
    let canonicalUrl = `${origin}${cleanPath}`;

    if (pageMatch) {
      const kind = pageMatch[1];
      const docId = pageMatch[2];
      const colName = kind === 'r' ? 'reports' : 'pet_posts';
      const paramKey = kind === 'r' ? 'report' : 'pet';

      targetUrl = safeQueryCity
        ? `${origin}/?city=${encodeURIComponent(safeQueryCity)}&${paramKey}=${encodeURIComponent(docId)}`
        : `${origin}/?${paramKey}=${encodeURIComponent(docId)}`;

      try {
        const snap = await db.collection(colName).doc(docId).get();
        const data = snap.exists ? ((snap.data() || {}) as Record<string, unknown>) : null;

        if (data && data.hidden !== true) {
          const docCityId =
            typeof data.cityId === 'string' && /^[a-z0-9-]{2,100}$/.test(data.cityId.trim())
              ? data.cityId.trim()
              : safeQueryCity;
          const cityName = truncateMetaTextCF(data.cityName, 60);
          const cityState = truncateMetaTextCF(data.cityState, 8);
          const cityLabel =
            cityName && cityState
              ? `${cityName} - ${cityState}`
              : cityName || 'Olho na Rua';
          const neighborhood = truncateMetaTextCF(data.neighborhood, 60);
          const rawTitle = truncateMetaTextCF(data.title, 110);
          const rawDesc = truncateMetaTextCF(data.description, 150);

          if (docCityId) {
            targetUrl = `${origin}/?city=${encodeURIComponent(docCityId)}&${paramKey}=${encodeURIComponent(docId)}`;
            canonicalUrl = `${origin}/${kind}/${encodeURIComponent(docId)}?city=${encodeURIComponent(docCityId)}`;
          }

          if (kind === 'r') {
            const category = truncateMetaTextCF(data.category, 40);
            metaTitle = rawTitle
              ? `${rawTitle} · ${cityLabel} | Olho na Rua`
              : `Ocorrência em ${cityLabel} | Olho na Rua`;
            const locationPrefix = [
              category || 'Ocorrência urbana',
              neighborhood ? `Bairro ${neighborhood}` : '',
              cityLabel !== 'Olho na Rua' ? cityLabel : '',
            ]
              .filter(Boolean)
              .join(' · ');
            metaDescription =
              rawDesc && rawDesc.toLowerCase() !== rawTitle.toLowerCase()
                ? truncateMetaTextCF(`${locationPrefix} — ${rawDesc}`, 200)
                : truncateMetaTextCF(
                    `${locationPrefix}. Acompanhe e apoie esta cobrança de zeladoria no Olho na Rua.`,
                    200
                  );
          } else {
            const postType = String(data.postType || '') === 'rescue' ? 'Resgate Animal' : 'Adoção Responsável';
            metaTitle = rawTitle
              ? `${rawTitle} (${postType}) · ${cityLabel} | Olho na Rua`
              : `${postType} em ${cityLabel} | Olho na Rua`;
            // Privacidade estrita: nunca incluir telefone ou endereço exato em meta tags públicas de pets
            const locationPrefix = [
              postType,
              neighborhood ? `Bairro ${neighborhood}` : '',
              cityLabel !== 'Olho na Rua' ? cityLabel : '',
            ]
              .filter(Boolean)
              .join(' · ');
            metaDescription = rawDesc
              ? truncateMetaTextCF(`${locationPrefix} — ${rawDesc}`, 200)
              : truncateMetaTextCF(
                  `${locationPrefix}. Veja detalhes e ajude pelo Olho na Rua.`,
                  200
                );
          }

          const rawPhotoUrl = typeof data.photoUrl === 'string' ? data.photoUrl.trim() : '';
          if (rawPhotoUrl.startsWith('https://')) {
            imageUrl = rawPhotoUrl;
            imageType = inferImageMimeFromUrlCF(rawPhotoUrl);
            hasDefaultImageDimensions = false;
          } else {
            const parsedDataImg = parseDataImageUriCF(rawPhotoUrl);
            if (parsedDataImg) {
              imageUrl = `${origin}/m/${kind}/${encodeURIComponent(docId)}`;
              imageType = parsedDataImg.mimeType;
              hasDefaultImageDimensions = false;
            }
          }
        }
      } catch {
        // Fallback safely to default OG metadata and redirect to targetUrl
      }
    }

    const escapedTitle = escapeHtmlAttrCF(metaTitle);
    const escapedDesc = escapeHtmlAttrCF(metaDescription);
    const escapedImage = escapeHtmlAttrCF(imageUrl);
    const escapedImageType = escapeHtmlAttrCF(imageType);
    const escapedCanonical = escapeHtmlAttrCF(canonicalUrl);
    const escapedTargetHref = escapeHtmlAttrCF(targetUrl);
    const safeTargetScriptJson = JSON.stringify(targetUrl).replace(/</g, '\\u003c');

    const html = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapedTitle}</title>
    <meta name="description" content="${escapedDesc}" />
    <link rel="canonical" href="${escapedCanonical}" />
    <meta property="og:site_name" content="Olho na Rua" />
    <meta property="og:locale" content="pt_BR" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${escapedCanonical}" />
    <meta property="og:title" content="${escapedTitle}" />
    <meta property="og:description" content="${escapedDesc}" />
    <meta property="og:image" content="${escapedImage}" />
    <meta property="og:image:secure_url" content="${escapedImage}" />
    <meta property="og:image:type" content="${escapedImageType}" />
    ${
      hasDefaultImageDimensions
        ? '<meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />'
        : ''
    }
    <meta property="og:image:alt" content="${escapedTitle}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapedTitle}" />
    <meta name="twitter:description" content="${escapedDesc}" />
    <meta name="twitter:image" content="${escapedImage}" />
    <meta name="twitter:image:alt" content="${escapedTitle}" />
    <script>
      window.location.replace(${safeTargetScriptJson});
    </script>
    <noscript>
      <meta http-equiv="refresh" content="0;url=${escapedTargetHref}" />
    </noscript>
  </head>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <div>
      <p style="font-size:15px;font-weight:600;margin:0 0 12px;">Abrindo publicação no Olho na Rua...</p>
      <a href="${escapedTargetHref}" style="display:inline-block;padding:10px 18px;border-radius:12px;background:#0f766e;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;">Abrir agora</a>
    </div>
  </body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=300');
    res.status(200).send(html);
  }
);

