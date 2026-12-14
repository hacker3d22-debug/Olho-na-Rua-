"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStreetGeometry = exports.backfillCitizenBadges = exports.syncCitizenBadgeOnPetSupportWritten = exports.cleanupAffiliateOnUserDeleted = exports.rebuildPetCityStats = exports.enforcePetRetentionPolicy = exports.syncPetCityStatsOnWrite = exports.onPetPostDeleted = exports.onPetCommentCreated = exports.onPetInterestUpdated = exports.onPetInterestCreated = exports.notifyOnAdminRequestUpdated = exports.notifyOnAdminRequestCreated = exports.syncSponsorSchedules = exports.notifyOnBetaFeedbackWritten = exports.notifyOnModerationQueueWritten = exports.notifyOnReportWritten = exports.notifyOnOutageStreetJoined = exports.notifyOnCommentCreated = exports.syncCitizenBadgeOnReportConfirmationDeleted = exports.notifyOnConfirmationMilestone = exports.rebuildStateStats = exports.syncStateStatsOnCityStatsWrite = exports.rebuildCityStats = exports.enforceReportRetentionPolicy = exports.cleanupSponsorOnDelete = exports.syncAdminStorageClaims = exports.cleanupReportOnDelete = exports.syncCityStatsOnReportWrite = exports.trackSponsorImpressions = exports.trackSponsorClick = exports.reconcileOutageAffectedStreets = exports.reconcileReportCommentsCount = exports.reconcileReportConfirmations = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const storage_1 = require("firebase-admin/storage");
const v2_1 = require("firebase-functions/v2");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID ||
    'ai-studio-olhonarua-53ac7510-4c32-43e2-be48-0373214df4d8';
const FUNCTION_REGION = process.env.FUNCTION_REGION || 'southamerica-east1';
(0, v2_1.setGlobalOptions)({
    region: FUNCTION_REGION,
    cpu: 'gcf_gen1',
    maxInstances: 5,
});
const RETENTION_MEDIA_DAYS = Math.max(7, Number(process.env.RETENTION_MEDIA_DAYS || 90));
const RETENTION_ARCHIVE_DAYS = Math.max(RETENTION_MEDIA_DAYS + 30, Number(process.env.RETENTION_ARCHIVE_DAYS || 365));
const PET_RETENTION_MEDIA_DAYS = Math.max(7, Number(process.env.PET_RETENTION_MEDIA_DAYS || 30));
const PET_RETENTION_ARCHIVE_DAYS = Math.max(PET_RETENTION_MEDIA_DAYS + 30, Number(process.env.PET_RETENTION_ARCHIVE_DAYS || 180));
const PET_EXPIRED_ADOPTION_PURGE_DAYS = Math.max(15, Number(process.env.PET_EXPIRED_ADOPTION_PURGE_DAYS || 60));
const app = (0, app_1.initializeApp)();
const db = (0, firestore_1.getFirestore)(app, FIRESTORE_DATABASE_ID);
function getDaysOpenFromData(data) {
    const createdVal = data.createdAt;
    const resolvedVal = data.resolvedAt;
    const startMs = createdVal instanceof firestore_1.Timestamp
        ? createdVal.toMillis()
        : typeof createdVal === 'string'
            ? Date.parse(createdVal)
            : Date.now();
    const endMs = resolvedVal instanceof firestore_1.Timestamp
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
function sanitizeNumberMap(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {};
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
        const cleanKey = key.trim().slice(0, 80);
        if (!cleanKey)
            continue;
        const n = Number(value);
        if (Number.isFinite(n) && n > 0) {
            result[cleanKey] = Math.round(n);
        }
    }
    return result;
}
function pickTopNeighborhood(counts, totalCap) {
    let topName = '';
    let topCount = 0;
    for (const [name, count] of Object.entries(counts)) {
        if (count > topCount) {
            topName = name;
            topCount = count;
        }
    }
    if (!topName || topCount <= 0)
        return null;
    return {
        name: topName.slice(0, 80),
        count: Math.min(topCount, Math.max(totalCap, 0)),
    };
}
function sanitizeDecimalNumberMap(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {};
    const result = {};
    for (const [key, value] of Object.entries(raw)) {
        const cleanKey = key.trim().slice(0, 80);
        if (!cleanKey)
            continue;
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
];
function computeCitizenAccountAgeDaysServer(createdVal) {
    const createdMs = createdVal instanceof firestore_1.Timestamp
        ? createdVal.toMillis()
        : typeof createdVal === 'string'
            ? Date.parse(createdVal)
            : NaN;
    if (!Number.isFinite(createdMs) || createdMs > Date.now())
        return 0;
    return Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000));
}
function evaluateCitizenTierServer(metrics) {
    for (const def of CITIZEN_TIER_THRESHOLDS_SERVER) {
        if (def.tier === 0)
            continue;
        if (metrics.validPostsCount >= def.minPosts &&
            metrics.impactScore >= def.minImpactScore &&
            metrics.resolvedCount >= def.minResolved &&
            metrics.accountAgeDays >= def.minAccountDays) {
            return { tier: def.tier, label: def.title };
        }
    }
    return { tier: 0, label: 'Vizinho Chegando' };
}
async function recomputeUserCitizenBadge(uid) {
    const cleanUid = uid.trim();
    if (!cleanUid || !/^[a-zA-Z0-9_-]{4,128}$/.test(cleanUid))
        return null;
    const userRef = db.collection('users').doc(cleanUid);
    const userSnap = await userRef.get();
    if (!userSnap.exists)
        return null;
    const userData = (userSnap.data() || {});
    const accountAgeDays = computeCitizenAccountAgeDaysServer(userData.createdAt);
    const [reportsSnap, petPostsSnap, reportConfirmCountSnap, petSupportCountSnap] = await Promise.all([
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
        const d = docSnap.data();
        if (d.hidden === true)
            continue;
        validPostsCount += 1;
        if (d.status === 'Resolvido') {
            resolvedCount += 1;
        }
        const communitySupports = Math.max(0, Math.trunc(Number(d.confirmations || 0)) - 1);
        receivedSupportPoints += Math.min(10, communitySupports);
    }
    for (const docSnap of petPostsSnap.docs) {
        const d = docSnap.data();
        if (d.hidden === true)
            continue;
        validPostsCount += 1;
        if (d.status === 'adopted' || d.status === 'rescued') {
            resolvedCount += 1;
        }
        const petSupports = Math.max(0, Math.trunc(Number(d.supportCount || 0)));
        receivedSupportPoints += Math.min(10, petSupports);
    }
    const supportsGivenCount = Math.max(0, Math.trunc(reportConfirmCountSnap.data().count || 0)) +
        Math.max(0, Math.trunc(petSupportCountSnap.data().count || 0));
    const impactScore = validPostsCount * 4 + resolvedCount * 8 + supportsGivenCount + receivedSupportPoints;
    const evaluated = evaluateCitizenTierServer({
        validPostsCount,
        resolvedCount,
        impactScore,
        accountAgeDays,
    });
    const prev = (userData.citizenBadge || {});
    const unchanged = Number(prev.tier) === evaluated.tier &&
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
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            },
        })
            .catch(() => undefined);
    }
    return evaluated;
}
async function stampAuthorTierOnDoc(docRef, authorId, isOfficial) {
    if (isOfficial || !authorId)
        return;
    const userSnap = await db.collection('users').doc(authorId).get();
    if (!userSnap.exists)
        return;
    const existingBadge = (userSnap.data()?.citizenBadge || {});
    let tier = Math.trunc(Number(existingBadge.tier || 0));
    if (tier <= 0) {
        const recomputed = await recomputeUserCitizenBadge(authorId).catch(() => null);
        tier = recomputed?.tier ?? 0;
    }
    if (tier >= 1 && tier <= 5) {
        await docRef.update({ authorTier: tier }).catch(() => undefined);
    }
}
function sanitizeResolutionBuckets(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? raw
        : {};
    const toInt = (val) => {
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
function getResolutionBucketKey(daysOpen) {
    if (daysOpen < 1)
        return 'under24h';
    if (daysOpen <= 7)
        return 'days1to7';
    if (daysOpen <= 30)
        return 'days7to30';
    return 'over30d';
}
function formatCityNameFallback(cityId) {
    const withoutUf = cityId.replace(/-[a-z]{2}$/i, '');
    const words = withoutUf.split('-').filter(Boolean);
    if (words.length === 0)
        return cityId;
    return words
        .map((w) => (w.length <= 2 ? w.toLowerCase() : `${w.charAt(0).toUpperCase()}${w.slice(1)}`))
        .join(' ')
        .slice(0, 80);
}
const BRAZIL_STATE_NAMES = {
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
function extractStateUfFromCityId(cityId) {
    const clean = cityId.trim().toLowerCase();
    const match = clean.match(/-([a-z]{2})$/);
    return match ? match[1].toUpperCase() : 'GLOBAL';
}
function extractStorageObjectLocation(url) {
    if (typeof url !== 'string')
        return null;
    const trimmed = url.trim();
    if (!trimmed.startsWith('https://firebasestorage.googleapis.com/'))
        return null;
    try {
        const parsed = new URL(trimmed);
        const marker = '/o/';
        const idx = parsed.pathname.indexOf(marker);
        if (idx === -1)
            return null;
        const encodedPath = parsed.pathname.slice(idx + marker.length);
        const bucketMatch = parsed.pathname.match(/\/v0\/b\/([^/]+)\/o\//);
        return {
            bucket: bucketMatch?.[1] ? decodeURIComponent(bucketMatch[1]) : undefined,
            path: decodeURIComponent(encodedPath),
        };
    }
    catch {
        return null;
    }
}
/**
 * ETAPA 4.1 — Reconciliação autoritativa de confirmações ("Também me afeta")
 */
exports.reconcileReportConfirmations = (0, firestore_2.onDocumentWritten)({
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists)
        return;
    const countSnap = await reportRef.collection('confirmations').count().get();
    const actualCount = countSnap.data().count;
    const storedCount = Number(reportSnap.data()?.confirmations ?? 0);
    if (storedCount !== actualCount) {
        await reportRef.update({
            confirmations: actualCount,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
});
/**
 * ETAPA 4.1 — Reconciliação autoritativa de comentários e vínculo de lastCommentId
 */
exports.reconcileReportCommentsCount = (0, firestore_2.onDocumentCreated)({
    document: 'reports/{reportId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId, commentId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists)
        return;
    const countSnap = await reportRef.collection('comments').count().get();
    const actualCount = countSnap.data().count;
    const data = reportSnap.data();
    if (Number(data?.commentsCount ?? 0) !== actualCount || data?.lastCommentId !== commentId) {
        await reportRef.update({
            commentsCount: actualCount,
            lastCommentId: commentId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
});
/**
 * ETAPA 4.1 — Reconciliação escalável de ruas sem energia (/affected_streets)
 */
exports.reconcileOutageAffectedStreets = (0, firestore_2.onDocumentCreated)({
    document: 'reports/{reportId}/affected_streets/{streetId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId, streetId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists)
        return;
    const reportData = reportSnap.data();
    if (reportData?.category !== 'Sem Energia' && reportData?.category !== 'Sem Água')
        return;
    const countSnap = await reportRef.collection('affected_streets').count().get();
    const subCount = countSnap.data().count;
    const legacyCount = Array.isArray(reportData?.affectedStreets)
        ? reportData.affectedStreets.length
        : 0;
    const targetCount = Math.max(1, subCount, legacyCount);
    if (Number(reportData?.affectedStreetsCount ?? 0) !== targetCount ||
        reportData?.lastStreetId !== streetId) {
        await reportRef.update({
            affectedStreetsCount: targetCount,
            lastStreetId: streetId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
});
/**
 * ETAPA 4.1 + PLANO C — Contagem segura server-side de cliques em anunciantes (protegida por App Check)
 */
exports.trackSponsorClick = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
}, async (request) => {
    const rawSponsorId = request.data?.sponsorId;
    if (typeof rawSponsorId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(rawSponsorId)) {
        throw new https_1.HttpsError('invalid-argument', 'Identificador de anunciante inválido.');
    }
    const sponsorRef = db.collection('sponsors').doc(rawSponsorId);
    const sponsorSnap = await sponsorRef.get();
    if (!sponsorSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Anunciante não encontrado.');
    }
    await sponsorRef.update({
        clicks: firestore_1.FieldValue.increment(1),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    return { ok: true };
});
/**
 * PLANO C — Contagem em lote anti-flood de impressões de anunciantes (protegida por App Check)
 */
exports.trackSponsorImpressions = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
}, async (request) => {
    const rawIds = request.data?.sponsorIds;
    if (!Array.isArray(rawIds)) {
        throw new https_1.HttpsError('invalid-argument', 'Lista de anunciantes inválida.');
    }
    const uniqueIds = Array.from(new Set(rawIds.filter((id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)))).slice(0, 15);
    if (uniqueIds.length === 0) {
        return { ok: true, updated: 0 };
    }
    const refs = uniqueIds.map((id) => db.collection('sponsors').doc(id));
    const snaps = await db.getAll(...refs);
    const batch = db.batch();
    let updated = 0;
    for (const snap of snaps) {
        if (!snap.exists)
            continue;
        batch.update(snap.ref, {
            impressions: firestore_1.FieldValue.increment(1),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        updated += 1;
    }
    if (updated > 0) {
        await batch.commit();
    }
    return { ok: true, updated };
});
async function computeLiveCityStatsFromServer(cityId, existingArchived) {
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
    const catTotals = { ...archivedCatTotals };
    const catOpens = {};
    const catResolved = { ...archivedCatResolved };
    const catResDays = { ...archivedCatResDays };
    const resolutionBuckets = { ...archivedBuckets };
    const nCounts = { ...archivedNeighborhoods };
    let cursorDoc = null;
    while (true) {
        let batchQuery = db
            .collection('reports')
            .where('cityId', '==', cityId)
            .select('cityName', 'status', 'category', 'neighborhood', 'createdAt', 'resolvedAt', 'retentionArchived');
        if (cursorDoc) {
            batchQuery = batchQuery.startAfter(cursorDoc);
        }
        const batchSnap = await batchQuery.limit(1000).get();
        if (batchSnap.empty)
            break;
        for (const docSnap of batchSnap.docs) {
            const d = docSnap.data();
            if (d.retentionArchived === true)
                continue;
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
            }
            else if (status === 'Aguardando confirmação') {
                awaitingCount += 1;
            }
            else {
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
        if (batchSnap.docs.length < 1000)
            break;
        cursorDoc = batchSnap.docs[batchSnap.docs.length - 1];
    }
    const resolvedCount = liveResolvedCount + archivedResolved;
    const total = openCount + awaitingCount + resolvedCount;
    const totalResolutionDays = Math.round((liveResolutionDays + archivedDays) * 10) / 10;
    const top = pickTopNeighborhood(nCounts, total);
    const resolvedCityName = (detectedCityName || formatCityNameFallback(cityId)).slice(0, 80);
    const stateUF = extractStateUfFromCityId(cityId);
    const firestorePayload = {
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
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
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
            ...(existingArchived.lastArchivedAt instanceof firestore_1.Timestamp
                ? { lastArchivedAt: existingArchived.lastArchivedAt.toDate().toISOString() }
                : typeof existingArchived.lastArchivedAt === 'string'
                    ? { lastArchivedAt: existingArchived.lastArchivedAt }
                    : {}),
        }
        : undefined;
    const clientPayload = {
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
exports.syncCityStatsOnReportWrite = (0, firestore_2.onDocumentWritten)({
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    const cityId = String(afterData?.cityId || beforeData?.cityId || '');
    if (!cityId || !/^[a-z0-9-]{2,100}$/.test(cityId))
        return;
    const beforeStatus = beforeData ? String(beforeData.status || 'Em aberto') : null;
    const afterStatus = afterData ? String(afterData.status || 'Em aberto') : null;
    // Relatos expurgados pela política de retenção já foram preservados em archivedStats; não descontar
    if (!afterData && beforeData?.retentionArchived === true) {
        return;
    }
    // Ignorar edições que não afetam métricas agregadas (ex: cliques, comentários, votos, limpeza de mídia)
    if (beforeData && afterData && beforeStatus === afterStatus) {
        return;
    }
    const statsRef = db.collection('city_stats').doc(cityId);
    const category = String(afterData?.category || beforeData?.category || '');
    const neighborhood = String(afterData?.neighborhood || beforeData?.neighborhood || 'Centro')
        .trim()
        .slice(0, 80);
    // Bootstrap paginado fora da transação (sem limite fixo de 2.000 docs) caso /city_stats/{cityId} ainda não exista
    const initialStatsSnap = await statsRef.get();
    const bootstrapped = !initialStatsSnap.exists
        ? await computeLiveCityStatsFromServer(cityId, null)
        : null;
    await db.runTransaction(async (tx) => {
        const statsSnap = await tx.get(statsRef);
        if (!statsSnap.exists) {
            const finalBootstrap = bootstrapped ?? (await computeLiveCityStatsFromServer(cityId, null));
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
                totalResolutionDays = Math.max(0, Math.round((totalResolutionDays - prevDays) * 10) / 10);
                if (category) {
                    const nextCatRes = Math.max(0, (catResolved[category] ?? 0) - 1);
                    if (nextCatRes > 0)
                        catResolved[category] = nextCatRes;
                    else
                        delete catResolved[category];
                    const nextCatDays = Math.max(0, Math.round(((catResDays[category] ?? 0) - prevDays) * 10) / 10);
                    if (nextCatDays > 0)
                        catResDays[category] = nextCatDays;
                    else
                        delete catResDays[category];
                }
                const prevBucket = getResolutionBucketKey(prevDays);
                resolutionBuckets[prevBucket] = Math.max(0, resolutionBuckets[prevBucket] - 1);
            }
            else if (beforeStatus === 'Aguardando confirmação') {
                awaitingCount = Math.max(0, awaitingCount - 1);
            }
            else {
                openCount = Math.max(0, openCount - 1);
            }
            if (category) {
                const nextCatTotal = Math.max(0, (catTotals[category] ?? 0) - 1);
                if (nextCatTotal > 0)
                    catTotals[category] = nextCatTotal;
                else
                    delete catTotals[category];
                if (beforeStatus !== 'Resolvido') {
                    const nextCatOpen = Math.max(0, (catOpens[category] ?? 0) - 1);
                    if (nextCatOpen > 0)
                        catOpens[category] = nextCatOpen;
                    else
                        delete catOpens[category];
                }
            }
            if (neighborhood && neighborhood in nCounts) {
                const nextN = Math.max(0, (nCounts[neighborhood] ?? 0) - 1);
                if (nextN > 0)
                    nCounts[neighborhood] = nextN;
                else
                    delete nCounts[neighborhood];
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
                if (category) {
                    catResolved[category] = (catResolved[category] ?? 0) + 1;
                    catResDays[category] =
                        Math.round(((catResDays[category] ?? 0) + nextDays) * 10) / 10;
                }
                const nextBucket = getResolutionBucketKey(nextDays);
                resolutionBuckets[nextBucket] += 1;
            }
            else if (afterStatus === 'Aguardando confirmação') {
                awaitingCount += 1;
            }
            else {
                openCount += 1;
            }
            if (category) {
                catTotals[category] = (catTotals[category] ?? 0) + 1;
                if (afterStatus !== 'Resolvido') {
                    catOpens[category] = (catOpens[category] ?? 0) + 1;
                }
            }
            if (neighborhood && (neighborhood in nCounts || Object.keys(nCounts).length < 480)) {
                nCounts[neighborhood] = (nCounts[neighborhood] ?? 0) + 1;
            }
        }
        const top = pickTopNeighborhood(nCounts, total);
        const rawCityName = String(afterData?.cityName || beforeData?.cityName || prev.cityName || '').trim();
        const resolvedCityName = (rawCityName || formatCityNameFallback(cityId)).slice(0, 80);
        const updatePayload = {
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
            topNeighborhoodName: top ? top.name : firestore_1.FieldValue.delete(),
            topNeighborhoodCount: top ? top.count : firestore_1.FieldValue.delete(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        tx.update(statsRef, updatePayload);
    });
});
/**
 * ETAPA 4.2 — Deleção recursiva de subcoleções, espelhos de usuário e imagens órfãs
 */
exports.cleanupReportOnDelete = (0, firestore_2.onDocumentDeleted)({
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap)
        return;
    const reportId = event.params.reportId;
    const deletedData = deletedSnap.data();
    // 1. Coleta UIDs em /reports/{reportId}/confirmations antes da exclusão recursiva (evita query collectionGroup)
    const reportConfirmationsSnap = await deletedSnap.ref
        .collection('confirmations')
        .select()
        .get();
    const mirrorRefs = reportConfirmationsSnap.docs.map((d) => db.collection('users_private').doc(d.id).collection('confirmations').doc(reportId));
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
    ].filter((loc) => Boolean(loc));
    if (storageLocations.length > 0) {
        const storageInstance = (0, storage_1.getStorage)(app);
        await Promise.allSettled(storageLocations.map((loc) => storageInstance
            .bucket(loc.bucket)
            .file(loc.path)
            .delete({ ignoreNotFound: true })));
    }
    if (deletedData.retentionArchived !== true && typeof deletedData.authorId === 'string' && deletedData.authorId) {
        await recomputeUserCitizenBadge(deletedData.authorId).catch(() => null);
    }
});
/**
 * Sincroniza custom claim `olhonaruaRole` com /admins/{uid} para autorizar upload/exclusão de mídia no Storage por operadores
 */
exports.syncAdminStorageClaims = (0, firestore_2.onDocumentWritten)({
    document: 'admins/{uid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const uid = event.params.uid;
    if (!uid)
        return;
    const afterData = event.data?.after?.data();
    const rawRole = afterData?.role;
    const nextRole = rawRole === 'super_admin' ||
        rawRole === 'state_admin' ||
        rawRole === 'regional_moderator'
        ? rawRole
        : null;
    const authAdmin = (0, auth_1.getAuth)(app);
    try {
        const userRecord = await authAdmin.getUser(uid);
        const currentClaims = { ...(userRecord.customClaims || {}) };
        if (nextRole) {
            currentClaims.olhonaruaRole = nextRole;
        }
        else {
            delete currentClaims.olhonaruaRole;
        }
        await authAdmin.setCustomUserClaims(uid, currentClaims);
    }
    catch {
        // Usuário pode já ter sido removido do Firebase Auth
    }
});
/**
 * Limpeza best-effort de banner/mídia no Firebase Storage ao excluir anunciante
 */
exports.cleanupSponsorOnDelete = (0, firestore_2.onDocumentDeleted)({
    document: 'sponsors/{sponsorId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap)
        return;
    const deletedData = deletedSnap.data();
    const storageLocations = [
        extractStorageObjectLocation(deletedData.mediaUrl),
        extractStorageObjectLocation(deletedData.logoUrl),
    ].filter((loc) => Boolean(loc));
    if (storageLocations.length === 0)
        return;
    await Promise.all(storageLocations.map((loc) => (0, storage_1.getStorage)(app)
        .bucket(loc.bucket)
        .file(loc.path)
        .delete({ ignoreNotFound: true })
        .catch(() => undefined)));
});
/**
 * Política de Retenção em 2 Estágios (Escala Nacional):
 * 1) Após RETENTION_MEDIA_DAYS (padrão 90d) de Resolvido: remove mídias do Storage preservando texto e estatísticas.
 * 2) Após RETENTION_ARCHIVE_DAYS (padrão 365d) de Resolvido: consolida métricas em archivedStats de /city_stats/{cityId}
 *    e exclui o documento/subcoleções sem perder o histórico estatístico da cidade.
 */
exports.enforceReportRetentionPolicy = (0, scheduler_1.onSchedule)({
    schedule: 'every 1 hours',
    timeZone: 'America/Sao_Paulo',
    region: FUNCTION_REGION,
    timeoutSeconds: 300,
    memory: '512MiB',
}, async () => {
    const nowMs = Date.now();
    const mediaCutoff = firestore_1.Timestamp.fromMillis(nowMs - RETENTION_MEDIA_DAYS * 24 * 60 * 60 * 1000);
    const archiveCutoff = firestore_1.Timestamp.fromMillis(nowMs - RETENTION_ARCHIVE_DAYS * 24 * 60 * 60 * 1000);
    const storageInstance = (0, storage_1.getStorage)(app);
    const cursorRef = db.collection('_system').doc('retention_cursor');
    // Estágio 1: Limpeza de imagens antigas no Storage (mantendo registro e estatísticas)
    const cursorSnap = await cursorRef.get();
    const lastMediaResolvedAt = cursorSnap.exists && cursorSnap.data()?.lastMediaResolvedAt instanceof firestore_1.Timestamp
        ? cursorSnap.data()?.lastMediaResolvedAt
        : null;
    let mediaScanned = 0;
    let mediaCursorDoc = null;
    let latestMediaResolvedAt = null;
    for (let page = 0; page < 3; page += 1) {
        let mediaQuery = db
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
        if (mediaSnap.empty)
            break;
        for (const docSnap of mediaSnap.docs) {
            mediaScanned += 1;
            const d = docSnap.data();
            if (d.resolvedAt instanceof firestore_1.Timestamp) {
                latestMediaResolvedAt = d.resolvedAt;
            }
            if (d.mediaArchivedAt)
                continue;
            const storageLocations = [
                extractStorageObjectLocation(d.photoUrl),
                extractStorageObjectLocation(d.resolutionPhotoUrl),
            ].filter((loc) => Boolean(loc));
            if (storageLocations.length > 0) {
                await Promise.allSettled(storageLocations.map((loc) => storageInstance
                    .bucket(loc.bucket)
                    .file(loc.path)
                    .delete({ ignoreNotFound: true })));
            }
            const hasInlineOrCloudMedia = typeof d.photoUrl === 'string' || typeof d.resolutionPhotoUrl === 'string';
            if (hasInlineOrCloudMedia) {
                await docSnap.ref
                    .update({
                    photoUrl: firestore_1.FieldValue.delete(),
                    resolutionPhotoUrl: firestore_1.FieldValue.delete(),
                    mediaArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                })
                    .catch(() => undefined);
            }
        }
        if (mediaSnap.docs.length < 200)
            break;
        mediaCursorDoc = mediaSnap.docs[mediaSnap.docs.length - 1];
        if (mediaScanned >= 500)
            break;
    }
    if (latestMediaResolvedAt) {
        await cursorRef.set({
            lastMediaResolvedAt: latestMediaResolvedAt,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
    }
    // Estágio 2: Expurgo de documentos resolvidos após RETENTION_ARCHIVE_DAYS com preservação em archivedStats
    let archivedCount = 0;
    let archiveCursorDoc = null;
    for (let page = 0; page < 2; page += 1) {
        let archiveQuery = db
            .collection('reports')
            .where('status', '==', 'Resolvido')
            .where('resolvedAt', '<=', archiveCutoff)
            .orderBy('resolvedAt', 'asc');
        if (archiveCursorDoc) {
            archiveQuery = archiveQuery.startAfter(archiveCursorDoc);
        }
        const archiveSnap = await archiveQuery.limit(125).get();
        if (archiveSnap.empty)
            break;
        for (const docSnap of archiveSnap.docs) {
            if (archivedCount >= 250)
                break;
            let shouldDelete = false;
            await db.runTransaction(async (tx) => {
                const freshSnap = await tx.get(docSnap.ref);
                if (!freshSnap.exists)
                    return;
                const data = freshSnap.data();
                if (String(data.status || '') !== 'Resolvido')
                    return;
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
                        const bucketsInit = {
                            under24h: bucketKey === 'under24h' ? 1 : 0,
                            days1to7: bucketKey === 'days1to7' ? 1 : 0,
                            days7to30: bucketKey === 'days7to30' ? 1 : 0,
                            over30d: bucketKey === 'over30d' ? 1 : 0,
                        };
                        const nMap = neighborhood ? { [neighborhood]: 1 } : {};
                        const top = pickTopNeighborhood(nMap, 1);
                        const cityNameRaw = String(data.cityName || '').trim();
                        const resolvedCityName = (cityNameRaw || formatCityNameFallback(cityId)).slice(0, 80);
                        const initPayload = {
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
                                lastArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                            },
                            updatedAt: firestore_1.FieldValue.serverTimestamp(),
                        };
                        if (top) {
                            initPayload.topNeighborhoodName = top.name;
                            initPayload.topNeighborhoodCount = top.count;
                        }
                        tx.set(statsRef, initPayload);
                    }
                    else {
                        const prevStats = statsSnap.data() || {};
                        const prevArchived = prevStats.archivedStats && typeof prevStats.archivedStats === 'object'
                            ? prevStats.archivedStats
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
                        if (neighborhood &&
                            (neighborhood in archivedNeighborhoods ||
                                Object.keys(archivedNeighborhoods).length < 480)) {
                            archivedNeighborhoods[neighborhood] =
                                (archivedNeighborhoods[neighborhood] ?? 0) + 1;
                        }
                        const nextArchivedTotal = Number(prevArchived.total || 0) + 1;
                        const nextArchivedResolved = Number(prevArchived.resolvedCount || 0) + 1;
                        const nextArchivedDays = Math.round((Number(prevArchived.totalResolutionDays || 0) + daysOpen) * 10) / 10;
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
                                lastArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                            },
                            updatedAt: firestore_1.FieldValue.serverTimestamp(),
                        });
                    }
                }
                tx.update(docSnap.ref, {
                    retentionArchived: true,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                shouldDelete = true;
            });
            if (shouldDelete) {
                await docSnap.ref.delete().catch(() => undefined);
                archivedCount += 1;
            }
        }
        if (archiveSnap.docs.length < 125 || archivedCount >= 250)
            break;
        archiveCursorDoc = archiveSnap.docs[archiveSnap.docs.length - 1];
    }
});
/**
 * Recálculo server-side completo de /city_stats/{cityId} sem limite fixo de documentos,
 * preservando métricas consolidadas em archivedStats e validando RBAC (/admins/{uid}).
 */
exports.rebuildCityStats = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
}, async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação verificada necessária para recalcular estatísticas.');
    }
    const rawCityId = request.data?.cityId;
    if (typeof rawCityId !== 'string' || !/^[a-z0-9-]{2,100}$/.test(rawCityId)) {
        throw new https_1.HttpsError('invalid-argument', 'Identificador de município inválido.');
    }
    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let isAuthorized = callerEmail === 'hacker3d22@gmail.com';
    if (!isAuthorized) {
        const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
        if (adminSnap.exists) {
            const adminData = adminSnap.data();
            const role = adminData.role;
            const cityIds = Array.isArray(adminData.cityIds) ? adminData.cityIds : [];
            const stateUFs = Array.isArray(adminData.stateUFs) ? adminData.stateUFs.map(String) : [];
            const cityUf = extractStateUfFromCityId(rawCityId);
            if (role === 'super_admin' ||
                (role === 'state_admin' && stateUFs.includes(cityUf)) ||
                (role === 'regional_moderator' && cityIds.includes(rawCityId))) {
                isAuthorized = true;
            }
        }
    }
    if (!isAuthorized) {
        throw new https_1.HttpsError('permission-denied', 'Acesso restrito à moderação autorizada deste município.');
    }
    const statsRef = db.collection('city_stats').doc(rawCityId);
    const existingSnap = await statsRef.get();
    const existingArchived = existingSnap.exists &&
        existingSnap.data()?.archivedStats &&
        typeof existingSnap.data()?.archivedStats === 'object'
        ? existingSnap.data()?.archivedStats
        : null;
    const computed = await computeLiveCityStatsFromServer(rawCityId, existingArchived);
    await statsRef.set(computed.firestorePayload);
    return computed.clientPayload;
});
async function computeStateStatsFromCities(uf) {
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
    const resolutionBuckets = {
        under24h: 0,
        days1to7: 0,
        days7to30: 0,
        over30d: 0,
    };
    const catTotals = {};
    const catOpens = {};
    const catResolved = {};
    const catResDays = {};
    for (const cityDoc of citiesSnap.docs) {
        const d = cityDoc.data();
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
    const firestorePayload = {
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
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    };
    const clientPayload = {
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
exports.syncStateStatsOnCityStatsWrite = (0, firestore_2.onDocumentWritten)({
    document: 'city_stats/{cityId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const afterData = event.data?.after?.data();
    const beforeData = event.data?.before?.data();
    const cityId = event.params.cityId;
    const rawUf = String(afterData?.stateUF || beforeData?.stateUF || extractStateUfFromCityId(cityId))
        .trim()
        .toUpperCase();
    if (!/^[A-Z]{2}$/.test(rawUf) || !(rawUf in BRAZIL_STATE_NAMES)) {
        return;
    }
    const computed = await computeStateStatsFromCities(rawUf);
    if (!computed)
        return;
    const stateRef = db.collection('state_stats').doc(rawUf);
    if (Number(computed.firestorePayload.total || 0) === 0 && Number(computed.firestorePayload.activeCitiesCount || 0) === 0) {
        await stateRef.delete().catch(() => undefined);
    }
    else {
        await stateRef.set(computed.firestorePayload);
    }
});
/**
 * PLANO A — Recálculo sob demanda de /state_stats/{uf} (e backfill de SLA de cidades pendentes)
 */
exports.rebuildStateStats = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
}, async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação verificada necessária para recalcular estatísticas estaduais.');
    }
    const rawUf = String(request.data?.uf || 'ALL')
        .trim()
        .toUpperCase();
    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let role = callerEmail === 'hacker3d22@gmail.com' ? 'super_admin' : null;
    let stateUFs = [];
    if (!role) {
        const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
        if (adminSnap.exists) {
            const adminData = adminSnap.data();
            role = String(adminData.role || '');
            stateUFs = Array.isArray(adminData.stateUFs)
                ? adminData.stateUFs.map((u) => String(u).trim().toUpperCase())
                : [];
        }
    }
    const isSuperAdmin = role === 'super_admin';
    const isStateAdmin = role === 'state_admin';
    if (!isSuperAdmin && !isStateAdmin) {
        throw new https_1.HttpsError('permission-denied', 'Apenas Super Admin ou Admin Estadual podem recalcular estatísticas estaduais.');
    }
    let targetUfs = [];
    if (rawUf === 'ALL') {
        if (isSuperAdmin) {
            const allCityDocs = await db.collection('city_stats').select('stateUF', 'cityId').get();
            const foundUfs = new Set();
            allCityDocs.docs.forEach((docSnap) => {
                const d = docSnap.data();
                const u = String(d.stateUF || extractStateUfFromCityId(String(d.cityId || docSnap.id)))
                    .trim()
                    .toUpperCase();
                if (/^[A-Z]{2}$/.test(u) && u in BRAZIL_STATE_NAMES) {
                    foundUfs.add(u);
                }
            });
            targetUfs = Array.from(foundUfs);
        }
        else {
            targetUfs = stateUFs.filter((u) => u in BRAZIL_STATE_NAMES);
        }
    }
    else {
        if (!/^[A-Z]{2}$/.test(rawUf) || !(rawUf in BRAZIL_STATE_NAMES)) {
            throw new https_1.HttpsError('invalid-argument', 'Sigla de UF inválida.');
        }
        if (!isSuperAdmin && !stateUFs.includes(rawUf)) {
            throw new https_1.HttpsError('permission-denied', 'Acesso negado para esta UF.');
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
            const d = cityDoc.data();
            const needsBackfill = !d.resolutionBuckets ||
                !d.categoryResolvedCounts ||
                !d.categoryResolutionDays ||
                !d.cityName;
            if (needsBackfill) {
                const existingArchived = d.archivedStats && typeof d.archivedStats === 'object'
                    ? d.archivedStats
                    : null;
                const rebuilt = await computeLiveCityStatsFromServer(cityDoc.id, existingArchived);
                await cityDoc.ref.set(rebuilt.firestorePayload);
            }
        }
    }
    const results = [];
    for (const uf of targetUfs) {
        const computed = await computeStateStatsFromCities(uf);
        if (!computed)
            continue;
        const stateRef = db.collection('state_stats').doc(uf);
        if (Number(computed.firestorePayload.total || 0) === 0 &&
            Number(computed.firestorePayload.activeCitiesCount || 0) === 0) {
            await stateRef.delete().catch(() => undefined);
        }
        else {
            await stateRef.set(computed.firestorePayload);
            results.push(computed.clientPayload);
        }
    }
    results.sort((a, b) => Number(b.total || 0) - Number(a.total || 0));
    return { states: results };
});
async function dispatchNotificationToUser(targetUid, notif) {
    if (!targetUid || typeof targetUid !== 'string')
        return;
    try {
        const userPrivRef = db.collection('users_private').doc(targetUid);
        const userPrivSnap = await userPrivRef.get();
        if (!userPrivSnap.exists)
            return;
        const data = userPrivSnap.data() || {};
        const prefs = (data.notificationPrefs || {});
        if (prefs.enabled === false)
            return;
        if (notif.requiredPrefKey && prefs[notif.requiredPrefKey] === false)
            return;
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
            createdAt: firestore_1.FieldValue.serverTimestamp(),
        });
        if (prefs.pushEnabled === true) {
            const tokensSnap = await userPrivRef.collection('fcm_tokens').get();
            if (tokensSnap.empty) {
                console.info('[push] pushEnabled=true sem tokens FCM registrados para usuário', {
                    uid: targetUid,
                    notifId: notifRef.id,
                });
            }
            else {
                const tokens = [];
                const tokenRefs = [];
                tokensSnap.docs.forEach((tDoc) => {
                    const tData = tDoc.data();
                    if (typeof tData.token === 'string' && tData.token.trim()) {
                        tokens.push(tData.token.trim());
                        tokenRefs.push(tDoc.ref);
                    }
                });
                if (tokens.length > 0) {
                    const linkParams = new URLSearchParams();
                    if (notif.cityId)
                        linkParams.set('city', notif.cityId);
                    if (notif.reportId) {
                        linkParams.set('report', notif.reportId);
                    }
                    else if (notif.petPostId) {
                        linkParams.set('pet', notif.petPostId);
                    }
                    const targetUrl = linkParams.toString() ? `/?${linkParams.toString()}` : '/';
                    const messagingAdmin = (0, messaging_1.getMessaging)(app);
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
                    const failedTokenRefs = [];
                    response.responses.forEach((res, idx) => {
                        if (!res.success) {
                            const errCode = res.error?.code;
                            console.error('[push] Falha FCM ao enviar notificação:', {
                                uid: targetUid,
                                notifId: notifRef.id,
                                errCode,
                                errMessage: res.error?.message,
                            });
                            if (errCode === 'messaging/registration-token-not-registered' ||
                                errCode === 'messaging/invalid-registration-token') {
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
    }
    catch (err) {
        console.error('Erro ao despachar notificação para usuário:', err);
    }
}
const BOOTSTRAP_SUPER_ADMIN_UID = 'yL3vpoEcs0dRcftl4jON2zFWl5a2';
async function hasAdminNotificationPrefEnabled(uid, prefKey) {
    try {
        const privSnap = await db.collection('users_private').doc(uid).get();
        if (!privSnap.exists)
            return true;
        const privData = privSnap.data() || {};
        const prefs = (privData.notificationPrefs || {});
        return prefs.enabled !== false && prefs[prefKey] !== false;
    }
    catch {
        return true;
    }
}
async function resolveAdminUids(options) {
    const candidateUids = new Set([BOOTSTRAP_SUPER_ADMIN_UID]);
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
            }
            else if (!options.superAdminsOnly &&
                role === 'state_admin' &&
                cityUf &&
                cityUf !== 'GLOBAL' &&
                stateUFs.includes(cityUf)) {
                candidateUids.add(uid);
            }
            else if (!options.superAdminsOnly &&
                role === 'regional_moderator' &&
                options.cityId &&
                cityIds.includes(options.cityId)) {
                candidateUids.add(uid);
            }
        }
    }
    catch {
        // Fallback to bootstrap super admin
    }
    const enabledUids = [];
    for (const uid of candidateUids) {
        if (await hasAdminNotificationPrefEnabled(uid, options.prefKey)) {
            enabledUids.push(uid);
        }
    }
    return enabledUids;
}
async function getAdminUidsForCity(cityId, prefKey) {
    return resolveAdminUids({ cityId, prefKey });
}
async function getSuperAdminUids(prefKey) {
    return resolveAdminUids({ prefKey, superAdminsOnly: true });
}
exports.notifyOnConfirmationMilestone = (0, firestore_2.onDocumentCreated)({
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId, userId } = event.params;
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    const reportData = reportSnap.exists ? reportSnap.data() || {} : {};
    const authorId = String(reportData.authorId || '');
    await recomputeUserCitizenBadge(userId).catch(() => null);
    if (authorId && authorId !== userId) {
        await recomputeUserCitizenBadge(authorId).catch(() => null);
    }
    if (!reportSnap.exists)
        return;
    if (!authorId || authorId === userId)
        return;
    const confirmationsCount = Number(reportData.confirmations || 0);
    const milestones = [2, 3, 5, 10, 25, 50, 100, 250, 500, 1000];
    if (!milestones.includes(confirmationsCount) && confirmationsCount % 50 !== 0)
        return;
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
});
exports.syncCitizenBadgeOnReportConfirmationDeleted = (0, firestore_2.onDocumentDeleted)({
    document: 'reports/{reportId}/confirmations/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId, userId } = event.params;
    await recomputeUserCitizenBadge(userId).catch(() => null);
    const reportSnap = await db.collection('reports').doc(reportId).get().catch(() => null);
    const authorId = reportSnap?.exists ? String(reportSnap.data()?.authorId || '') : '';
    if (authorId && authorId !== userId) {
        await recomputeUserCitizenBadge(authorId).catch(() => null);
    }
});
exports.notifyOnCommentCreated = (0, firestore_2.onDocumentCreated)({
    document: 'reports/{reportId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId } = event.params;
    const commentData = (event.data?.data() || {});
    const commentAuthorId = String(commentData.authorId || '');
    const commentAuthorName = String(commentData.authorName || 'Morador(a)');
    if (event.data?.ref && commentData.isOfficial !== true && commentAuthorId) {
        await stampAuthorTierOnDoc(event.data.ref, commentAuthorId, false);
    }
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists)
        return;
    const reportData = reportSnap.data() || {};
    const authorId = String(reportData.authorId || '');
    if (!authorId || authorId === commentAuthorId)
        return;
    const title = 'Novo comentário';
    const body = `${commentAuthorName} comentou na sua ocorrência "${String(reportData.title || 'Problema').slice(0, 45)}".`;
    await dispatchNotificationToUser(authorId, {
        type: 'report_comment',
        title,
        body,
        cityId: String(reportData.cityId || ''),
        reportId,
        targetArea: 'report',
        requiredPrefKey: 'reportActivity',
    });
});
exports.notifyOnOutageStreetJoined = (0, firestore_2.onDocumentCreated)({
    document: 'reports/{reportId}/affected_streets/{streetId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { reportId } = event.params;
    const streetData = event.data?.data() || {};
    const streetAuthorId = String(streetData.authorId || '');
    const streetAddress = String(streetData.address || 'Nova rua');
    const reportRef = db.collection('reports').doc(reportId);
    const reportSnap = await reportRef.get();
    if (!reportSnap.exists)
        return;
    const reportData = reportSnap.data() || {};
    const authorId = String(reportData.authorId || '');
    if (!authorId || authorId === streetAuthorId)
        return;
    const isWaterOutage = reportData.category === 'Sem Água';
    const title = isWaterOutage
        ? 'Nova rua afetada pela falta de água'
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
});
exports.notifyOnReportWritten = (0, firestore_2.onDocumentWritten)({
    document: 'reports/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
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
                    if (uId === authorId)
                        continue;
                    const uData = uDoc.data();
                    const prefs = (uData.notificationPrefs || {});
                    const mode = String(prefs.neighborhoodAlerts || 'urgent_only');
                    if (prefs.enabled === false || mode === 'off')
                        continue;
                    if (mode === 'urgent_only' && urgency !== 'Alta/Risco')
                        continue;
                    await dispatchNotificationToUser(uId, {
                        type: 'neighborhood_report',
                        title: `Novo problema no bairro ${neighborhood}`,
                        body: `${titleText.slice(0, 60)} (${urgency})`,
                        cityId,
                        reportId,
                        targetArea: 'report',
                    });
                }
            }
            catch {
                // Non-blocking query
            }
        }
        // 2. Admin urgent alerts (never notify the author for their own publication)
        if (urgency === 'Alta/Risco' && cityId) {
            const adminUids = await getAdminUidsForCity(cityId, 'adminUrgentReportAlerts');
            for (const adminId of adminUids) {
                if (adminId === authorId)
                    continue;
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
        if (authorId &&
            ((prevStatus === 'Resolvido') !== (nextStatus === 'Resolvido') ||
                prevHidden !== nextHidden)) {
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
});
exports.notifyOnModerationQueueWritten = (0, firestore_2.onDocumentWritten)({
    document: 'moderation_queue/{reportId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    const reportId = event.params.reportId;
    if (!afterData)
        return;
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
});
exports.notifyOnBetaFeedbackWritten = (0, firestore_2.onDocumentWritten)({
    document: 'app_feedback/{feedbackId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    const feedbackId = event.params.feedbackId;
    if (!beforeData && afterData) {
        const authorId = String(afterData.authorId || '');
        const authorName = String(afterData.authorName || 'Morador(a)');
        const feedbackType = String(afterData.type || 'bug');
        const cityId = String(afterData.cityId || '');
        const adminUids = await getSuperAdminUids('adminFeedbackAlerts');
        for (const adminId of adminUids) {
            if (authorId && adminId === authorId)
                continue;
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
});
function parseSponsorScheduleMsServer(raw, endOfDay) {
    if (typeof raw !== 'string')
        return null;
    const trimmed = raw.trim();
    if (!trimmed)
        return null;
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
exports.syncSponsorSchedules = (0, scheduler_1.onSchedule)({
    schedule: 'every 10 minutes',
    timeZone: 'America/Sao_Paulo',
    region: FUNCTION_REGION,
    timeoutSeconds: 120,
    memory: '256MiB',
}, async () => {
    const nowMs = Date.now();
    const [activeSnap, scheduledSnap] = await Promise.all([
        db.collection('sponsors').where('status', '==', 'active').limit(300).get(),
        db.collection('sponsors').where('status', '==', 'scheduled').limit(300).get(),
    ]);
    const updates = [];
    for (const docSnap of activeSnap.docs) {
        const data = docSnap.data();
        const endMs = parseSponsorScheduleMsServer(data.endsAt, true);
        if (endMs !== null && nowMs >= endMs) {
            updates.push({ ref: docSnap.ref, status: 'expired' });
        }
    }
    for (const docSnap of scheduledSnap.docs) {
        const data = docSnap.data();
        const startMs = parseSponsorScheduleMsServer(data.startsAt, false);
        const endMs = parseSponsorScheduleMsServer(data.endsAt, true);
        if (endMs !== null && nowMs >= endMs) {
            updates.push({ ref: docSnap.ref, status: 'expired' });
        }
        else if (startMs !== null && nowMs >= startMs) {
            updates.push({ ref: docSnap.ref, status: 'active' });
        }
    }
    for (let i = 0; i < updates.length; i += 400) {
        const chunk = updates.slice(i, i + 400);
        const batch = db.batch();
        for (const item of chunk) {
            batch.update(item.ref, {
                status: item.status,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        await batch.commit();
    }
});
/**
 * Notifica Super Admins quando um Admin Estadual com modo "approval_required"
 * solicita inclusão, edição ou remoção de Admin Local.
 */
exports.notifyOnAdminRequestCreated = (0, firestore_2.onDocumentCreated)({
    document: 'admin_requests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const data = event.data?.data();
    if (!data)
        return;
    const requestedByName = String(data.requestedByName || 'Admin Estadual');
    const targetDisplayName = String(data.targetDisplayName || 'Operador Local');
    const stateUF = String(data.stateUF || '');
    const actionType = String(data.actionType || 'add_local');
    const actionVerb = actionType === 'remove_local'
        ? 'remoção de Admin Local'
        : actionType === 'update_local'
            ? 'atualização de Admin Local'
            : 'adição de Admin Local';
    const requestedByUid = String(data.requestedByUid || '');
    const superAdminUids = await getSuperAdminUids('adminModerationAlerts');
    for (const adminId of superAdminUids) {
        if (requestedByUid && adminId === requestedByUid)
            continue;
        await dispatchNotificationToUser(adminId, {
            type: 'admin_team_request',
            title: `Solicitação de Equipe (${stateUF})`,
            body: `${requestedByName} pediu aprovação para ${actionVerb}: ${targetDisplayName}.`,
            targetArea: 'admin_team',
            isAdminAlert: true,
            requiredPrefKey: 'adminModerationAlerts',
        });
    }
});
/**
 * Notifica o Admin Estadual solicitante quando o Super Admin aprova ou recusa o pedido.
 */
exports.notifyOnAdminRequestUpdated = (0, firestore_2.onDocumentWritten)({
    document: 'admin_requests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    if (!beforeData || !afterData)
        return;
    const prevStatus = String(beforeData.status || 'pending');
    const nextStatus = String(afterData.status || 'pending');
    if (prevStatus !== 'pending' || (nextStatus !== 'approved' && nextStatus !== 'rejected')) {
        return;
    }
    const requestedByUid = String(afterData.requestedByUid || '');
    if (!requestedByUid)
        return;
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
});
/**
 * Causa Animal (Opção B) — Notifica o responsável pelo pet quando alguém envia interesse privado
 */
exports.onPetInterestCreated = (0, firestore_2.onDocumentCreated)({
    document: 'pet_posts/{postId}/interests/{applicantUid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { postId, applicantUid } = event.params;
    const interestData = (event.data?.data() || {});
    const applicantName = String(interestData.applicantName || 'Morador(a)').trim();
    const postSnap = await db.collection('pet_posts').doc(postId).get();
    const postData = postSnap.exists ? postSnap.data() : {};
    const postAuthorId = String(postData.authorId || interestData.postAuthorId || '');
    if (!postAuthorId || postAuthorId === applicantUid)
        return;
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
});
/**
 * Causa Animal (Opção B) — Notifica o interessado quando o responsável aceita ou recusa o pedido
 * (Sem expor o contato privado no texto da notificação push)
 */
exports.onPetInterestUpdated = (0, firestore_2.onDocumentUpdated)({
    document: 'pet_posts/{postId}/interests/{applicantUid}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { postId, applicantUid } = event.params;
    const beforeData = (event.data?.before?.data() || {});
    const afterData = (event.data?.after?.data() || {});
    const prevStatus = String(beforeData.status || '');
    const nextStatus = String(afterData.status || '');
    if (prevStatus === nextStatus || (nextStatus !== 'accepted' && nextStatus !== 'declined')) {
        return;
    }
    const postSnap = await db.collection('pet_posts').doc(postId).get();
    const postData = postSnap.exists ? postSnap.data() : {};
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
});
/**
 * Causa Animal — Reconcilia contador de comentários e notifica autor em dúvidas públicas
 */
exports.onPetCommentCreated = (0, firestore_2.onDocumentCreated)({
    document: 'pet_posts/{postId}/comments/{commentId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { postId, commentId } = event.params;
    const commentData = (event.data?.data() || {});
    const commentAuthorId = String(commentData.authorId || '');
    const commentAuthorName = String(commentData.authorName || 'Morador(a)').trim();
    if (event.data?.ref && commentData.isOfficial !== true && commentAuthorId) {
        await stampAuthorTierOnDoc(event.data.ref, commentAuthorId, false);
    }
    const postRef = db.collection('pet_posts').doc(postId);
    const postSnap = await postRef.get();
    if (!postSnap.exists)
        return;
    const postData = (postSnap.data() || {});
    const countSnap = await postRef.collection('comments').count().get();
    const actualCount = countSnap.data().count;
    if (Number(postData.commentsCount ?? 0) !== actualCount || postData.lastCommentId !== commentId) {
        await postRef.update({
            commentsCount: actualCount,
            lastCommentId: commentId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    const authorId = String(postData.authorId || '');
    if (!authorId || authorId === commentAuthorId)
        return;
    const postTitle = String(postData.title || 'Publicação Pet').slice(0, 45);
    await dispatchNotificationToUser(authorId, {
        type: 'report_comment',
        title: 'Nova dúvida sobre seu pet',
        body: `${commentAuthorName} comentou na publicação "${postTitle}".`,
        cityId: String(postData.cityId || ''),
        petPostId: postId,
        targetArea: 'pet_post',
        requiredPrefKey: 'reportActivity',
    });
});
/**
 * Causa Animal — Limpeza recursiva de subcoleções (interests, comments, supports, abuse_reports),
 * espelhos privados em /users_private/{uid}/pet_supports/{postId}, moderação e Storage
 */
exports.onPetPostDeleted = (0, firestore_2.onDocumentDeleted)({
    document: 'pet_posts/{postId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const deletedSnap = event.data;
    if (!deletedSnap)
        return;
    const postId = event.params.postId;
    const deletedData = deletedSnap.data();
    // Remove espelhos privados /users_private/{uid}/pet_supports/{postId} antes da limpeza recursiva
    try {
        const supportsSnap = await deletedSnap.ref.collection('supports').get();
        if (!supportsSnap.empty) {
            for (let i = 0; i < supportsSnap.docs.length; i += 400) {
                const chunk = supportsSnap.docs.slice(i, i + 400);
                const batch = db.batch();
                chunk.forEach((supportDoc) => {
                    batch.delete(db
                        .collection('users_private')
                        .doc(supportDoc.id)
                        .collection('pet_supports')
                        .doc(postId));
                });
                await batch.commit().catch(() => undefined);
            }
        }
    }
    catch {
        // Non-fatal fallback
    }
    await db.recursiveDelete(deletedSnap.ref);
    await db.collection('moderation_queue').doc(postId).delete().catch(() => undefined);
    const mediaLocation = extractStorageObjectLocation(deletedData.photoUrl);
    if (mediaLocation) {
        await (0, storage_1.getStorage)(app)
            .bucket(mediaLocation.bucket)
            .file(mediaLocation.path)
            .delete({ ignoreNotFound: true })
            .catch(() => undefined);
    }
    if (deletedData.retentionArchived !== true && typeof deletedData.authorId === 'string' && deletedData.authorId) {
        await recomputeUserCitizenBadge(deletedData.authorId).catch(() => null);
    }
});
function getPetClosedDaysFromData(data) {
    const createdVal = data.createdAt;
    const closedVal = data.closedAt ?? data.updatedAt;
    const startMs = createdVal instanceof firestore_1.Timestamp
        ? createdVal.toMillis()
        : typeof createdVal === 'string'
            ? Date.parse(createdVal)
            : Date.now();
    const endMs = closedVal instanceof firestore_1.Timestamp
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
async function computeLivePetCityStatsFromServer(cityId, existingArchived) {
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
    const rescueNeighborhoodCounts = {
        ...archivedRescueNeighborhoods,
    };
    let cursorDoc = null;
    while (true) {
        let batchQuery = db
            .collection('pet_posts')
            .where('cityId', '==', cityId)
            .select('postType', 'status', 'neighborhood', 'createdAt', 'closedAt', 'updatedAt', 'retentionArchived');
        if (cursorDoc) {
            batchQuery = batchQuery.startAfter(cursorDoc);
        }
        const batchSnap = await batchQuery.limit(1000).get();
        if (batchSnap.empty)
            break;
        for (const docSnap of batchSnap.docs) {
            const d = docSnap.data();
            if (d.retentionArchived === true)
                continue;
            const postType = String(d.postType || 'adoption');
            const status = String(d.status || (postType === 'adoption' ? 'available' : 'needs_help'));
            if (postType === 'adoption') {
                liveAdoptionTotal += 1;
                if (status === 'adopted') {
                    liveAdoptionCompleted += 1;
                    liveAdoptionDays += getPetClosedDaysFromData(d);
                }
                else {
                    adoptionAvailable += 1;
                }
            }
            else {
                liveRescueTotal += 1;
                if (status === 'rescued') {
                    liveRescueCompleted += 1;
                    liveRescueDays += getPetClosedDaysFromData(d);
                }
                else {
                    rescueActive += 1;
                }
                const n = String(d.neighborhood || 'Centro').trim().slice(0, 80);
                if (n &&
                    (n in rescueNeighborhoodCounts || Object.keys(rescueNeighborhoodCounts).length < 480)) {
                    rescueNeighborhoodCounts[n] = (rescueNeighborhoodCounts[n] ?? 0) + 1;
                }
            }
        }
        if (batchSnap.docs.length < 1000)
            break;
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
    const firestorePayload = {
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
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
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
            ...(existingArchived.lastArchivedAt instanceof firestore_1.Timestamp
                ? { lastArchivedAt: existingArchived.lastArchivedAt.toDate().toISOString() }
                : typeof existingArchived.lastArchivedAt === 'string'
                    ? { lastArchivedAt: existingArchived.lastArchivedAt }
                    : {}),
        }
        : undefined;
    const clientPayload = {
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
exports.syncPetCityStatsOnWrite = (0, firestore_2.onDocumentWritten)({
    document: 'pet_posts/{postId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    const cityId = String(afterData?.cityId || beforeData?.cityId || '');
    if (!cityId || !/^[a-z0-9-]{2,100}$/.test(cityId))
        return;
    // Publicações expurgadas pela política de retenção já foram consolidadas em archivedPetStats; não descontar
    if (!afterData && beforeData?.retentionArchived === true) {
        return;
    }
    const beforeStatus = beforeData ? String(beforeData.status || '') : null;
    const afterStatus = afterData ? String(afterData.status || '') : null;
    const beforeHidden = beforeData?.hidden === true;
    const afterHidden = afterData?.hidden === true;
    // Ignorar edições que não alteram status, visibilidade nem existência
    if (beforeData && afterData && beforeStatus === afterStatus) {
        if (beforeHidden !== afterHidden && typeof afterData.authorId === 'string' && afterData.authorId) {
            await recomputeUserCitizenBadge(afterData.authorId).catch(() => null);
        }
        return;
    }
    const statsRef = db.collection('pet_city_stats').doc(cityId);
    const postType = String(afterData?.postType || beforeData?.postType || 'adoption');
    const neighborhood = String(afterData?.neighborhood || beforeData?.neighborhood || 'Centro')
        .trim()
        .slice(0, 80);
    const initialSnap = await statsRef.get();
    const bootstrapped = !initialSnap.exists
        ? await computeLivePetCityStatsFromServer(cityId, null)
        : null;
    await db.runTransaction(async (tx) => {
        const statsSnap = await tx.get(statsRef);
        if (!statsSnap.exists) {
            const finalBootstrap = bootstrapped ?? (await computeLivePetCityStatsFromServer(cityId, null));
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
                    totalAdoptionDays = Math.max(0, Math.round((totalAdoptionDays - getPetClosedDaysFromData(beforeData)) * 10) / 10);
                }
                else {
                    adoptionAvailable = Math.max(0, adoptionAvailable - 1);
                }
            }
            else {
                rescueTotal = Math.max(0, rescueTotal - 1);
                if (beforeStatus === 'rescued') {
                    rescueCompleted = Math.max(0, rescueCompleted - 1);
                    totalRescueDays = Math.max(0, Math.round((totalRescueDays - getPetClosedDaysFromData(beforeData)) * 10) / 10);
                }
                else {
                    rescueActive = Math.max(0, rescueActive - 1);
                }
                if (neighborhood && neighborhood in rescueNeighborhoodCounts) {
                    const nextN = Math.max(0, (rescueNeighborhoodCounts[neighborhood] ?? 0) - 1);
                    if (nextN > 0)
                        rescueNeighborhoodCounts[neighborhood] = nextN;
                    else
                        delete rescueNeighborhoodCounts[neighborhood];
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
                }
                else {
                    adoptionAvailable += 1;
                }
            }
            else {
                rescueTotal += 1;
                if (afterStatus === 'rescued') {
                    rescueCompleted += 1;
                    totalRescueDays =
                        Math.round((totalRescueDays + getPetClosedDaysFromData(afterData)) * 10) / 10;
                }
                else {
                    rescueActive += 1;
                }
                if (neighborhood &&
                    (neighborhood in rescueNeighborhoodCounts ||
                        Object.keys(rescueNeighborhoodCounts).length < 480)) {
                    rescueNeighborhoodCounts[neighborhood] =
                        (rescueNeighborhoodCounts[neighborhood] ?? 0) + 1;
                }
            }
        }
        const totalPosts = adoptionTotal + rescueTotal;
        const topRescue = pickTopNeighborhood(rescueNeighborhoodCounts, rescueTotal);
        const updatePayload = {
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
            topRescueNeighborhoodName: topRescue ? topRescue.name : firestore_1.FieldValue.delete(),
            topRescueNeighborhoodCount: topRescue ? topRescue.count : firestore_1.FieldValue.delete(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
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
    }
    else if (beforeData && afterData) {
        const wasClosed = beforeStatus === 'adopted' || beforeStatus === 'rescued';
        const isNowClosed = afterStatus === 'adopted' || afterStatus === 'rescued';
        const petAuthorId = String(afterData.authorId || '');
        if (petAuthorId && (wasClosed !== isNowClosed || beforeHidden !== afterHidden)) {
            await recomputeUserCitizenBadge(petAuthorId).catch(() => null);
        }
    }
});
/**
 * Causa Animal — Política automática de retenção em 2 estágios:
 * Estágio 1 (30d após conclusão): remove foto do Storage/Firestore e limpa subcoleção /interests (PII).
 * Estágio 2A (180d após conclusão) e Estágio 2B (60d após expiração de adoção não renovada):
 * consolida métricas históricas em /pet_city_stats/{cityId}.archivedPetStats e remove o documento.
 */
exports.enforcePetRetentionPolicy = (0, scheduler_1.onSchedule)({
    schedule: 'every 24 hours',
    region: FUNCTION_REGION,
    timeZone: 'America/Sao_Paulo',
    timeoutSeconds: 300,
    memory: '512MiB',
}, async () => {
    const nowMs = Date.now();
    const mediaCutoff = firestore_1.Timestamp.fromMillis(nowMs - PET_RETENTION_MEDIA_DAYS * 86400_000);
    const archiveCutoff = firestore_1.Timestamp.fromMillis(nowMs - PET_RETENTION_ARCHIVE_DAYS * 86400_000);
    const expiredAdoptionCutoffIso = new Date(nowMs - PET_EXPIRED_ADOPTION_PURGE_DAYS * 86400_000).toISOString();
    const storageInstance = (0, storage_1.getStorage)(app);
    // Estágio 1: Limpeza de foto + PII de /interests após 30 dias da conclusão (adopted/rescued)
    let mediaScanned = 0;
    let mediaCursorDoc = null;
    for (let page = 0; page < 3; page += 1) {
        let mediaQuery = db
            .collection('pet_posts')
            .where('closedAt', '<=', mediaCutoff)
            .orderBy('closedAt', 'asc');
        if (mediaCursorDoc) {
            mediaQuery = mediaQuery.startAfter(mediaCursorDoc);
        }
        const mediaSnap = await mediaQuery.limit(200).get();
        if (mediaSnap.empty)
            break;
        for (const docSnap of mediaSnap.docs) {
            mediaScanned += 1;
            const d = docSnap.data();
            const status = String(d.status || '');
            if (status !== 'adopted' && status !== 'rescued')
                continue;
            if (d.mediaArchivedAt)
                continue;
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
                }
                catch {
                    // Non-fatal subcollection cleanup
                }
            }
            await docSnap.ref
                .update({
                photoUrl: firestore_1.FieldValue.delete(),
                mediaArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            })
                .catch(() => undefined);
        }
        if (mediaSnap.docs.length < 200 || mediaScanned >= 500)
            break;
        mediaCursorDoc = mediaSnap.docs[mediaSnap.docs.length - 1];
    }
    const archivePetPostWithStats = async (docSnap, mode) => {
        let shouldDelete = false;
        await db.runTransaction(async (tx) => {
            const freshSnap = await tx.get(docSnap.ref);
            if (!freshSnap.exists)
                return;
            const data = freshSnap.data();
            const postType = String(data.postType || 'adoption');
            const status = String(data.status || '');
            if (mode === 'closed' && status !== 'adopted' && status !== 'rescued')
                return;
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
                    const initPayload = {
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
                            lastArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                        },
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    };
                    if (topRescue) {
                        initPayload.topRescueNeighborhoodName = topRescue.name;
                        initPayload.topRescueNeighborhoodCount = topRescue.count;
                    }
                    tx.set(statsRef, initPayload);
                }
                else {
                    const prevStats = statsSnap.data() || {};
                    const prevArchived = prevStats.archivedPetStats && typeof prevStats.archivedPetStats === 'object'
                        ? prevStats.archivedPetStats
                        : {};
                    const archivedNeighborhoods = sanitizeNumberMap(prevArchived.rescueNeighborhoodCounts);
                    if (isRescue &&
                        neighborhood &&
                        (neighborhood in archivedNeighborhoods ||
                            Object.keys(archivedNeighborhoods).length < 480)) {
                        archivedNeighborhoods[neighborhood] =
                            (archivedNeighborhoods[neighborhood] ?? 0) + 1;
                    }
                    tx.update(statsRef, {
                        stateUF: extractStateUfFromCityId(cityId),
                        archivedPetStats: {
                            adoptionTotal: Number(prevArchived.adoptionTotal || 0) + (isAdoption ? 1 : 0),
                            adoptionCompleted: Number(prevArchived.adoptionCompleted || 0) + addAdoptionCompleted,
                            totalAdoptionDays: Math.round((Number(prevArchived.totalAdoptionDays || 0) + addAdoptionDays) * 10) / 10,
                            rescueTotal: Number(prevArchived.rescueTotal || 0) + (isRescue ? 1 : 0),
                            rescueCompleted: Number(prevArchived.rescueCompleted || 0) + addRescueCompleted,
                            totalRescueDays: Math.round((Number(prevArchived.totalRescueDays || 0) + addRescueDays) * 10) / 10,
                            rescueNeighborhoodCounts: archivedNeighborhoods,
                            lastArchivedAt: firestore_1.FieldValue.serverTimestamp(),
                        },
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
            }
            tx.update(docSnap.ref, {
                retentionArchived: true,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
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
    let archiveCursorDoc = null;
    for (let page = 0; page < 2; page += 1) {
        let archiveQuery = db
            .collection('pet_posts')
            .where('closedAt', '<=', archiveCutoff)
            .orderBy('closedAt', 'asc');
        if (archiveCursorDoc) {
            archiveQuery = archiveQuery.startAfter(archiveCursorDoc);
        }
        const archiveSnap = await archiveQuery.limit(125).get();
        if (archiveSnap.empty)
            break;
        for (const docSnap of archiveSnap.docs) {
            if (archivedCount >= 200)
                break;
            const deleted = await archivePetPostWithStats(docSnap, 'closed');
            if (deleted)
                archivedCount += 1;
        }
        if (archiveSnap.docs.length < 125 || archivedCount >= 200)
            break;
        archiveCursorDoc = archiveSnap.docs[archiveSnap.docs.length - 1];
    }
    // Estágio 2B: Expurgo de anúncios de adoção expirados e não renovados (60d após adoptionExpiresAt)
    let expiredArchivedCount = 0;
    let expiredCursorDoc = null;
    for (let page = 0; page < 2; page += 1) {
        let expiredQuery = db
            .collection('pet_posts')
            .where('adoptionExpiresAt', '<=', expiredAdoptionCutoffIso)
            .orderBy('adoptionExpiresAt', 'asc');
        if (expiredCursorDoc) {
            expiredQuery = expiredQuery.startAfter(expiredCursorDoc);
        }
        const expiredSnap = await expiredQuery.limit(100).get();
        if (expiredSnap.empty)
            break;
        for (const docSnap of expiredSnap.docs) {
            if (expiredArchivedCount >= 100)
                break;
            const d = docSnap.data();
            if (String(d.postType || '') !== 'adoption' || String(d.status || '') !== 'available') {
                continue;
            }
            const deleted = await archivePetPostWithStats(docSnap, 'expired_adoption');
            if (deleted)
                expiredArchivedCount += 1;
        }
        if (expiredSnap.docs.length < 100 || expiredArchivedCount >= 100)
            break;
        expiredCursorDoc = expiredSnap.docs[expiredSnap.docs.length - 1];
    }
});
/**
 * Causa Animal — Recálculo server-side de /pet_city_stats/{cityId}
 * preservando métricas históricas em archivedPetStats e validando RBAC (/admins/{uid}).
 */
exports.rebuildPetCityStats = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
}, async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação verificada necessária para recalcular estatísticas da Causa Animal.');
    }
    const rawCityId = request.data?.cityId;
    if (typeof rawCityId !== 'string' || !/^[a-z0-9-]{2,100}$/.test(rawCityId)) {
        throw new https_1.HttpsError('invalid-argument', 'Identificador de município inválido.');
    }
    const callerEmail = String(request.auth.token.email || '').toLowerCase();
    let isAuthorized = callerEmail === 'hacker3d22@gmail.com';
    if (!isAuthorized) {
        const adminSnap = await db.collection('admins').doc(request.auth.uid).get();
        if (adminSnap.exists) {
            const adminData = adminSnap.data();
            const role = adminData.role;
            const cityIds = Array.isArray(adminData.cityIds) ? adminData.cityIds : [];
            const stateUFs = Array.isArray(adminData.stateUFs) ? adminData.stateUFs.map(String) : [];
            const cityUf = extractStateUfFromCityId(rawCityId);
            if (role === 'super_admin' ||
                (role === 'state_admin' && stateUFs.includes(cityUf)) ||
                (role === 'regional_moderator' && cityIds.includes(rawCityId))) {
                isAuthorized = true;
            }
        }
    }
    if (!isAuthorized) {
        throw new https_1.HttpsError('permission-denied', 'Acesso restrito à moderação autorizada deste município.');
    }
    const statsRef = db.collection('pet_city_stats').doc(rawCityId);
    const existingSnap = await statsRef.get();
    const existingArchived = existingSnap.exists &&
        existingSnap.data()?.archivedPetStats &&
        typeof existingSnap.data()?.archivedPetStats === 'object'
        ? existingSnap.data()?.archivedPetStats
        : null;
    const computed = await computeLivePetCityStatsFromServer(rawCityId, existingArchived);
    await statsRef.set(computed.firestorePayload);
    return computed.clientPayload;
});
/**
 * LGPD: Quando uma conta de usuário é excluída, pausa códigos de filiado pertencentes a ela
 * para evitar que códigos órfãos continuem recebendo novas indicações.
 */
exports.cleanupAffiliateOnUserDeleted = (0, firestore_2.onDocumentDeleted)({
    document: 'users/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const userId = event.params.userId;
    if (!userId)
        return;
    const affiliatesSnap = await db
        .collection('affiliates')
        .where('affiliateUid', '==', userId)
        .get();
    if (!affiliatesSnap.empty) {
        const batch = db.batch();
        let hasUpdates = false;
        affiliatesSnap.docs.forEach((docSnap) => {
            const data = docSnap.data();
            if (data.status !== 'paused') {
                batch.update(docSnap.ref, {
                    status: 'paused',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                hasUpdates = true;
            }
        });
        if (hasUpdates) {
            await batch.commit().catch(() => undefined);
        }
    }
});
/**
 * Causa Animal — Atualiza emblema cívico ao apoiar ou retirar apoio de publicação pet
 */
exports.syncCitizenBadgeOnPetSupportWritten = (0, firestore_2.onDocumentWritten)({
    document: 'pet_posts/{postId}/supports/{userId}',
    database: FIRESTORE_DATABASE_ID,
    region: FUNCTION_REGION,
}, async (event) => {
    const { postId, userId } = event.params;
    await recomputeUserCitizenBadge(userId).catch(() => null);
    const postSnap = await db.collection('pet_posts').doc(postId).get().catch(() => null);
    const postAuthorId = postSnap?.exists ? String(postSnap.data()?.authorId || '') : '';
    if (postAuthorId && postAuthorId !== userId) {
        await recomputeUserCitizenBadge(postAuthorId).catch(() => null);
    }
});
/**
 * Super Admin — Recalcula e popula `citizenBadge` nos perfis existentes e carimba `authorTier`
 * nas publicações antigas sem emblema.
 */
exports.backfillCitizenBadges = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: true,
    timeoutSeconds: 300,
    memory: '512MiB',
}, async (request) => {
    if (!request.auth || request.auth.token.email_verified !== true) {
        throw new https_1.HttpsError('unauthenticated', 'Autenticação verificada necessária para recalcular emblemas.');
    }
    const callerUid = request.auth.uid;
    const callerEmail = String(request.auth.token.email || '').trim().toLowerCase();
    let isSuperAdmin = callerEmail === 'hacker3d22@gmail.com';
    if (!isSuperAdmin) {
        const adminSnap = await db.collection('admins').doc(callerUid).get();
        const adminData = adminSnap.exists ? adminSnap.data() : {};
        if (adminData.role === 'super_admin') {
            isSuperAdmin = true;
        }
    }
    if (!isSuperAdmin) {
        throw new https_1.HttpsError('permission-denied', 'Apenas Super Admins podem executar o recálculo em lote de emblemas.');
    }
    const requestedLimit = Math.max(10, Math.min(500, Math.trunc(Number(request.data?.limit || 200))));
    const startAfterUid = typeof request.data?.startAfterUid === 'string' && request.data.startAfterUid.trim()
        ? request.data.startAfterUid.trim()
        : undefined;
    let usersQuery = db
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
        if (!badge || badge.tier < 1)
            continue;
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
            const d = rDoc.data();
            if (d.authorIsOfficial === true)
                continue;
            if (Number(d.authorTier || 0) !== badge.tier) {
                batch.update(rDoc.ref, { authorTier: badge.tier });
                pendingWrites += 1;
                stampedReports += 1;
            }
        }
        for (const pDoc of petsSnap.docs) {
            const d = pDoc.data();
            if (d.authorIsOfficial === true)
                continue;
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
    const lastUid = usersSnap.docs.length > 0 ? usersSnap.docs[usersSnap.docs.length - 1].id : null;
    return {
        processedUsers,
        stampedReports,
        stampedPets,
        hasMore: usersSnap.docs.length === requestedLimit,
        lastUid,
    };
});
const GEOCODER_USER_AGENT_CF = 'OlhoNaRua/2.0 (https://olhonarua.app.br)';
const OVERPASS_ENDPOINTS_CF = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
];
const STREET_GEOMETRY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const STREET_GEOMETRY_EMPTY_TTL_MS = 5 * 60 * 1000;
const STREET_GEOMETRY_CACHE_MAX = 300;
const streetGeometryCacheCF = new Map();
const streetGeometryInFlightCF = new Map();
const STREET_TYPE_EXPANSIONS_CF = [
    [/^r\.?\s+/i, 'rua '],
    [/^av\.?\s+/i, 'avenida '],
    [/^al\.?\s+/i, 'alameda '],
    [/^tv\.?\s+/i, 'travessa '],
    [/^pca\.?\s+|^praca\s+/i, 'praca '],
    [/^estr\.?\s+/i, 'estrada '],
    [/^rod\.?\s+/i, 'rodovia '],
];
function normalizeStreetForMatchCF(raw) {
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
function stripStreetPrefixCF(normalized) {
    return normalized
        .replace(/^(rua|avenida|alameda|travessa|praca|estrada|rodovia|via|largo)\s+/, '')
        .trim();
}
function haversineMetersCF(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function decimatePolylineCF(coords, maxPoints = 48) {
    if (coords.length <= maxPoints)
        return coords;
    const step = (coords.length - 1) / (maxPoints - 1);
    const sampled = [];
    for (let i = 0; i < maxPoints - 1; i++) {
        sampled.push(coords[Math.round(i * step)]);
    }
    sampled.push(coords[coords.length - 1]);
    return sampled;
}
function getStreetGeometryCachedCF(key) {
    const hit = streetGeometryCacheCF.get(key);
    if (!hit)
        return undefined;
    if (Date.now() > hit.expiresAt) {
        streetGeometryCacheCF.delete(key);
        return undefined;
    }
    return hit.value;
}
function setStreetGeometryCachedCF(key, value, ttlMs) {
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
function extractStreetQueryTextCF(raw) {
    return raw
        .split(/,| - | nº | no\.? /i)[0]
        .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
        .replace(/\b\d+[a-z]?\b$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}
function isWayNameMatchCF(candidateName, targetFull, targetCore) {
    const wayFull = normalizeStreetForMatchCF(candidateName);
    const wayCore = stripStreetPrefixCF(wayFull);
    if (!wayCore || wayCore.length < 2)
        return false;
    return (wayFull === targetFull ||
        (targetCore.length >= 3 && wayCore === targetCore) ||
        (targetCore.length >= 5 && (wayCore.includes(targetCore) || targetCore.includes(wayCore))));
}
function extractGeoJsonLineSegmentsCF(geojson) {
    if (!geojson || !geojson.type || !Array.isArray(geojson.coordinates))
        return [];
    const toLatLngCoords = (ring) => {
        const out = [];
        for (const pt of ring) {
            if (!Array.isArray(pt) || pt.length < 2)
                continue;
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
        const lines = [];
        for (const part of geojson.coordinates) {
            if (!Array.isArray(part))
                continue;
            const line = toLatLngCoords(part);
            if (line.length >= 2)
                lines.push(decimatePolylineCF(line));
        }
        return lines;
    }
    return [];
}
function minDistanceToSegmentCoordsCF(lat, lng, coords) {
    let minD = Infinity;
    for (const [ptLat, ptLng] of coords) {
        const d = haversineMetersCF(lat, lng, ptLat, ptLng);
        if (d < minD)
            minD = d;
    }
    return minD;
}
async function fetchStreetGeometryNominatimCF(lat, lng, targetAddress, targetFull, targetCore) {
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
        const items = JSON.parse(rawText);
        if (!Array.isArray(items) || items.length === 0) {
            return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
        }
        const matched = [];
        const matchedWayIds = [];
        const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
        let closestTokenFallback = null;
        for (const item of items) {
            const lines = extractGeoJsonLineSegmentsCF(item.geojson);
            if (lines.length === 0)
                continue;
            const minItemDist = Math.min(...lines.map((line) => minDistanceToSegmentCoordsCF(lat, lng, line)));
            if (minItemDist > 1600)
                continue;
            const candidateName = item.address?.road ||
                item.address?.pedestrian ||
                item.address?.avenue ||
                item.name ||
                (item.display_name ? item.display_name.split(',')[0] : '');
            const wayId = item.osm_type === 'way' &&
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
    }
    catch {
        return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }
}
async function fetchStreetGeometryOverpassCF(lat, lng, targetFull, targetCore) {
    const query = `[out:json][timeout:4];way(around:450,${lat.toFixed(6)},${lng.toFixed(6)})["highway"]["name"];out geom;`;
    let rawData = null;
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
            if (!response.ok)
                continue;
            const rawText = await response.text();
            if (!rawText.trim().startsWith('{'))
                continue;
            rawData = JSON.parse(rawText);
            hadSuccess = true;
            break;
        }
        catch {
            // Try next Overpass mirror
        }
    }
    if (!rawData || !Array.isArray(rawData.elements)) {
        return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: hadSuccess };
    }
    const matchedSegments = [];
    const matchedWayIds = [];
    let closestFallback = null;
    for (const el of rawData.elements) {
        if (el.type !== 'way' ||
            !el.tags?.name ||
            !Array.isArray(el.geometry) ||
            el.geometry.length < 2) {
            continue;
        }
        const wayCoords = el.geometry
            .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lon))
            .map((pt) => [Number(pt.lat.toFixed(6)), Number(pt.lon.toFixed(6))]);
        if (wayCoords.length < 2)
            continue;
        const wayId = typeof el.id === 'number' && Number.isSafeInteger(el.id) && el.id > 0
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
async function fetchStreetGeometryOsmApiCF(lat, lng, targetFull, targetCore) {
    const delta = 0.0024;
    const bbox = `${(lng - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
    try {
        const response = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`, {
            headers: {
                Accept: 'application/json',
                'User-Agent': GEOCODER_USER_AGENT_CF,
            },
            signal: AbortSignal.timeout(5500),
        });
        if (!response.ok) {
            return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
        }
        const data = (await response.json());
        if (!data || !Array.isArray(data.elements)) {
            return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
        }
        const nodeMap = new Map();
        for (const el of data.elements) {
            if (el.type === 'node' &&
                typeof el.id === 'number' &&
                typeof el.lat === 'number' &&
                typeof el.lon === 'number') {
                nodeMap.set(el.id, [Number(el.lat.toFixed(6)), Number(el.lon.toFixed(6))]);
            }
        }
        const matchedSegments = [];
        const matchedWayIds = [];
        let closestFallback = null;
        const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
        for (const el of data.elements) {
            if (el.type !== 'way' || !el.tags?.highway || !el.tags?.name || !Array.isArray(el.nodes)) {
                continue;
            }
            const wayCoords = [];
            for (const nid of el.nodes) {
                const pt = nodeMap.get(nid);
                if (pt)
                    wayCoords.push(pt);
            }
            if (wayCoords.length < 2)
                continue;
            const wayId = typeof el.id === 'number' && Number.isSafeInteger(el.id) && el.id > 0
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
    }
    catch {
        return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: false };
    }
}
async function resolveStreetGeometryCF(lat, lng, targetAddress) {
    const targetFull = normalizeStreetForMatchCF(targetAddress);
    const targetCore = stripStreetPrefixCF(targetFull);
    if (targetCore.length < 2) {
        return { result: { segments: [], osmWayIds: [] }, hadUpstreamSuccess: true };
    }
    const nomRes = await fetchStreetGeometryNominatimCF(lat, lng, targetAddress, targetFull, targetCore);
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
        hadUpstreamSuccess: nomRes.hadUpstreamSuccess || ovRes.hadUpstreamSuccess || osmRes.hadUpstreamSuccess,
    };
}
/**
 * ETAPA 1 — Consulta geometria real da rua (Nominatim + Overpass + OSM API) em produção
 */
exports.getStreetGeometry = (0, https_1.onCall)({
    region: FUNCTION_REGION,
    enforceAppCheck: false,
    timeoutSeconds: 20,
    memory: '256MiB',
}, async (request) => {
    const rawData = (request.data ?? {});
    const lat = Number(rawData.lat);
    const lng = Number(rawData.lng);
    const address = typeof rawData.address === 'string' ? rawData.address.trim().slice(0, 160) : '';
    if (!Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180 ||
        address.length < 2) {
        throw new https_1.HttpsError('invalid-argument', 'Parâmetros inválidos para consulta da geometria da via.');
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
                }
                else if (hadUpstreamSuccess) {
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
    }
    catch {
        return { segments: [], osmWayIds: [], cached: false };
    }
});
//# sourceMappingURL=index.js.map