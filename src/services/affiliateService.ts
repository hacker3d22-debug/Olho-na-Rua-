import {
  collection,
  deleteDoc,
  deleteField,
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
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AffiliateAccount,
  AffiliateReferral,
  AffiliateReferralAction,
  AffiliateStatus,
  UserProfile,
} from '../types/report';
import { adminService } from './adminService';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { getPublicAppOrigin } from '../utils/shareApp';

const SESSION_PENDING_REF_KEY = 'olhonarua_pending_ref_code_v1';
const LOCAL_REF_PROMPT_DONE_PREFIX = 'olhonarua_ref_prompt_done_v1_';
const LOCAL_REF_STATUS_PREFIX = 'olhonarua_ref_status_v1_';

type ReferralQualCacheState = 'pending' | 'qualified' | 'none';

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return new Date().toISOString();
}

export function normalizeAffiliateCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9_-]+/g, '')
    .slice(0, 24);
}

export function isValidAffiliateCodeFormat(code: string): boolean {
  return /^[A-Z0-9_-]{3,24}$/.test(code);
}

export function generateAffiliateCode(seedName?: string): string {
  const cleanPrefix = (seedName || 'OLHO')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6);
  const prefix = cleanPrefix.length >= 2 ? cleanPrefix : 'OLHO';
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return normalizeAffiliateCode(`${prefix}-${suffix}`);
}

export function buildAffiliateShareUrl(code: string): string {
  const normalized = normalizeAffiliateCode(code);
  const origin = getPublicAppOrigin();
  if (!origin) {
    return `?ref=${encodeURIComponent(normalized)}`;
  }
  try {
    const url = new URL(`${origin}/`);
    url.searchParams.set('ref', normalized);
    return url.toString();
  } catch {
    return `${origin}/?ref=${encodeURIComponent(normalized)}`;
  }
}

export function savePendingReferralCode(rawCode: string): string {
  const normalized = normalizeAffiliateCode(rawCode);
  try {
    if (typeof window === 'undefined') return normalized;
    if (isValidAffiliateCodeFormat(normalized)) {
      window.sessionStorage.setItem(SESSION_PENDING_REF_KEY, normalized);
    } else {
      window.sessionStorage.removeItem(SESSION_PENDING_REF_KEY);
    }
  } catch {
    // Ignore sessionStorage restrictions
  }
  return normalized;
}

export function readPendingReferralCode(): string {
  try {
    if (typeof window === 'undefined') return '';
    const stored = window.sessionStorage.getItem(SESSION_PENDING_REF_KEY) || '';
    const normalized = normalizeAffiliateCode(stored);
    return isValidAffiliateCodeFormat(normalized) ? normalized : '';
  } catch {
    return '';
  }
}

export function clearPendingReferralCode(): void {
  try {
    if (typeof window === 'undefined') return;
    window.sessionStorage.removeItem(SESSION_PENDING_REF_KEY);
  } catch {
    // Ignore sessionStorage restrictions
  }
}

export function hasCompletedReferralPrompt(uid: string): boolean {
  try {
    if (typeof window === 'undefined' || !uid) return false;
    return window.localStorage.getItem(`${LOCAL_REF_PROMPT_DONE_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markReferralPromptCompleted(uid: string): void {
  try {
    if (typeof window === 'undefined' || !uid) return;
    window.localStorage.setItem(`${LOCAL_REF_PROMPT_DONE_PREFIX}${uid}`, '1');
  } catch {
    // Ignore localStorage restrictions
  }
}

export function readReferralQualificationCache(uid: string): ReferralQualCacheState | null {
  try {
    if (typeof window === 'undefined' || !uid) return null;
    const raw = window.localStorage.getItem(`${LOCAL_REF_STATUS_PREFIX}${uid}`);
    if (raw === 'pending' || raw === 'qualified' || raw === 'none') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeReferralQualificationCache(uid: string, status: ReferralQualCacheState): void {
  try {
    if (typeof window === 'undefined' || !uid) return;
    window.localStorage.setItem(`${LOCAL_REF_STATUS_PREFIX}${uid}`, status);
  } catch {
    // Ignore localStorage restrictions
  }
}

function mapAffiliateAccountDoc(code: string, data: Record<string, unknown>): AffiliateAccount {
  const referralsCount = Math.max(0, Math.trunc(Number(data.referralsCount ?? 0)));
  const rawQualified = Math.max(0, Math.trunc(Number(data.qualifiedCount ?? 0)));
  return {
    code: normalizeAffiliateCode(String(data.code || code)),
    affiliateUid: String(data.affiliateUid || ''),
    affiliateName: String(data.affiliateName || 'Filiado'),
    status: data.status === 'paused' ? 'paused' : 'active',
    note: typeof data.note === 'string' && data.note.trim() ? data.note.trim() : undefined,
    referralsCount,
    qualifiedCount: Math.min(referralsCount, rawQualified),
    createdBy: String(data.createdBy || ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function mapAffiliateReferralDoc(uid: string, data: Record<string, unknown>): AffiliateReferral {
  const actionRaw = data.qualifiedAction;
  const qualifiedAction: AffiliateReferralAction | undefined =
    actionRaw === 'report_created' ||
    actionRaw === 'report_confirmed' ||
    actionRaw === 'comment_added' ||
    actionRaw === 'pet_created' ||
    actionRaw === 'pet_supported'
      ? actionRaw
      : undefined;

  return {
    uid: String(data.uid || uid),
    userDisplayName: String(data.userDisplayName || 'Morador(a)'),
    affiliateCode: normalizeAffiliateCode(String(data.affiliateCode || '')),
    affiliateUid: String(data.affiliateUid || ''),
    cityId: typeof data.cityId === 'string' && data.cityId.trim() ? data.cityId.trim() : undefined,
    source: data.source === 'link' ? 'link' : 'manual',
    isQualified: data.isQualified === true,
    qualifiedAction,
    qualifiedAt: data.qualifiedAt ? timestampToIso(data.qualifiedAt) : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export const affiliateService = {
  async lookupActiveAffiliateCode(rawCode: string): Promise<AffiliateAccount | null> {
    const code = normalizeAffiliateCode(rawCode);
    if (!isValidAffiliateCodeFormat(code)) return null;

    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) return null;

    const path = `affiliates/${code}`;
    try {
      const snap = await getDoc(doc(db, 'affiliates', code));
      if (!snap.exists()) return null;
      const mapped = mapAffiliateAccountDoc(snap.id, snap.data() as Record<string, unknown>);
      return mapped.status === 'active' ? mapped : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async getMyReferralRecord(uid: string): Promise<AffiliateReferral | null> {
    if (!uid) return null;
    const path = `affiliate_referrals/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'affiliate_referrals', uid));
      if (!snap.exists()) return null;
      const mapped = mapAffiliateReferralDoc(snap.id, snap.data() as Record<string, unknown>);
      writeReferralQualificationCache(uid, mapped.isQualified ? 'qualified' : 'pending');
      return mapped;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async redeemAffiliateCode(params: {
    user: UserProfile;
    code: string;
    cityId?: string;
    source: 'link' | 'manual';
  }): Promise<AffiliateReferral> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || firebaseUser.uid !== params.user.uid || !firebaseUser.emailVerified) {
      throw new Error('Entre com uma conta verificada antes de informar um código de indicação.');
    }

    const code = normalizeAffiliateCode(params.code);
    if (!isValidAffiliateCodeFormat(code)) {
      throw new Error(
        'Código inválido. Use de 3 a 24 caracteres com letras, números, hífen ou underline.'
      );
    }

    const affiliateRef = doc(db, 'affiliates', code);
    const referralRef = doc(db, 'affiliate_referrals', params.user.uid);

    let affiliateSnap;
    try {
      affiliateSnap = await getDoc(affiliateRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `affiliates/${code}`);
    }

    if (!affiliateSnap.exists()) {
      throw new Error('Código de indicação não encontrado. Confira com quem te convidou.');
    }

    const affiliate = mapAffiliateAccountDoc(
      affiliateSnap.id,
      affiliateSnap.data() as Record<string, unknown>
    );

    if (affiliate.status !== 'active') {
      throw new Error('Este código de indicação está pausado no momento.');
    }

    if (affiliate.affiliateUid === params.user.uid) {
      throw new Error('Você não pode usar o seu próprio código de filiado.');
    }

    let existingReferralSnap;
    try {
      existingReferralSnap = await getDoc(referralRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `affiliate_referrals/${params.user.uid}`);
    }

    if (existingReferralSnap.exists()) {
      markReferralPromptCompleted(params.user.uid);
      clearPendingReferralCode();
      const existing = mapAffiliateReferralDoc(
        existingReferralSnap.id,
        existingReferralSnap.data() as Record<string, unknown>
      );
      writeReferralQualificationCache(
        params.user.uid,
        existing.isQualified ? 'qualified' : 'pending'
      );
      throw new Error(
        `Sua conta já está vinculada ao código ${existing.affiliateCode}. Cada usuário pode usar apenas 1 código.`
      );
    }

    const cleanDisplayName = (params.user.displayName?.trim() || 'Morador(a)').slice(0, 80);
    const cleanCityId =
      params.cityId && /^[a-z0-9-]{2,100}$/.test(params.cityId)
        ? params.cityId
        : params.user.homeCityId && /^[a-z0-9-]{2,100}$/.test(params.user.homeCityId)
          ? params.user.homeCityId
          : undefined;

    const referralPayload: Record<string, unknown> = {
      uid: params.user.uid,
      userDisplayName: cleanDisplayName,
      affiliateCode: code,
      affiliateUid: affiliate.affiliateUid,
      source: params.source === 'link' ? 'link' : 'manual',
      isQualified: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanCityId) {
      referralPayload.cityId = cleanCityId;
    }

    const batch = writeBatch(db);
    batch.set(referralRef, referralPayload);
    batch.update(affiliateRef, {
      referralsCount: affiliate.referralsCount + 1,
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `affiliate_referrals/${params.user.uid}`);
    }

    markReferralPromptCompleted(params.user.uid);
    clearPendingReferralCode();
    writeReferralQualificationCache(params.user.uid, 'pending');

    const nowIso = new Date().toISOString();
    return {
      uid: params.user.uid,
      userDisplayName: cleanDisplayName,
      affiliateCode: code,
      affiliateUid: affiliate.affiliateUid,
      cityId: cleanCityId,
      source: params.source === 'link' ? 'link' : 'manual',
      isQualified: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  },

  async markReferralQualifiedIfPending(
    uid: string,
    action: AffiliateReferralAction
  ): Promise<void> {
    if (!uid) return;
    const cached = readReferralQualificationCache(uid);
    if (cached === 'none' || cached === 'qualified') return;

    const firebaseUser = auth.currentUser;
    if (!firebaseUser || firebaseUser.uid !== uid || !firebaseUser.emailVerified) return;

    try {
      const referralRef = doc(db, 'affiliate_referrals', uid);
      const referralSnap = await getDoc(referralRef);
      if (!referralSnap.exists()) {
        writeReferralQualificationCache(uid, 'none');
        return;
      }

      const referral = mapAffiliateReferralDoc(
        referralSnap.id,
        referralSnap.data() as Record<string, unknown>
      );
      if (referral.isQualified) {
        writeReferralQualificationCache(uid, 'qualified');
        return;
      }

      const affiliateRef = doc(db, 'affiliates', referral.affiliateCode);
      const affiliateSnap = await getDoc(affiliateRef);
      if (!affiliateSnap.exists()) {
        return;
      }

      const affiliate = mapAffiliateAccountDoc(
        affiliateSnap.id,
        affiliateSnap.data() as Record<string, unknown>
      );

      const batch = writeBatch(db);
      batch.update(referralRef, {
        isQualified: true,
        qualifiedAction: action,
        qualifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(affiliateRef, {
        qualifiedCount: affiliate.qualifiedCount + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      writeReferralQualificationCache(uid, 'qualified');
    } catch {
      // Non-blocking background qualification sync
    }
  },

  async cleanupUserReferralOnAccountDeletion(uid: string): Promise<void> {
    if (!uid) return;
    try {
      const referralRef = doc(db, 'affiliate_referrals', uid);
      const referralSnap = await getDoc(referralRef);
      if (!referralSnap.exists()) {
        writeReferralQualificationCache(uid, 'none');
        return;
      }

      const referral = mapAffiliateReferralDoc(
        referralSnap.id,
        referralSnap.data() as Record<string, unknown>
      );
      const affiliateRef = doc(db, 'affiliates', referral.affiliateCode);
      const affiliateSnap = await getDoc(affiliateRef);

      if (affiliateSnap.exists()) {
        const affiliate = mapAffiliateAccountDoc(
          affiliateSnap.id,
          affiliateSnap.data() as Record<string, unknown>
        );
        if (affiliate.referralsCount > 0) {
          const batch = writeBatch(db);
          batch.delete(referralRef);
          const affiliatePatch: Record<string, unknown> = {
            referralsCount: affiliate.referralsCount - 1,
            updatedAt: serverTimestamp(),
          };
          if (referral.isQualified && affiliate.qualifiedCount > 0) {
            affiliatePatch.qualifiedCount = affiliate.qualifiedCount - 1;
          }
          batch.update(affiliateRef, affiliatePatch);
          try {
            await batch.commit();
            writeReferralQualificationCache(uid, 'none');
            return;
          } catch {
            // Fallback to direct delete below if counter mismatch
          }
        }
      }

      await deleteDoc(referralRef).catch(() => undefined);
      writeReferralQualificationCache(uid, 'none');
    } catch {
      // Non-blocking LGPD cleanup
    }
  },

  async listAffiliates(): Promise<AffiliateAccount[]> {
    const path = 'affiliates';
    try {
      const q = query(collection(db, 'affiliates'), orderBy('createdAt', 'desc'), limit(200));
      const snap = await getDocs(q);
      return snap.docs.map((d) =>
        mapAffiliateAccountDoc(d.id, d.data() as Record<string, unknown>)
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async listAffiliateReferrals(affiliateCode?: string): Promise<AffiliateReferral[]> {
    const path = 'affiliate_referrals';
    const normalizedCode = affiliateCode ? normalizeAffiliateCode(affiliateCode) : '';
    try {
      const q = normalizedCode
        ? query(
            collection(db, 'affiliate_referrals'),
            where('affiliateCode', '==', normalizedCode),
            orderBy('createdAt', 'desc'),
            limit(150)
          )
        : query(collection(db, 'affiliate_referrals'), orderBy('createdAt', 'desc'), limit(200));

      const snap = await getDocs(q);
      return snap.docs.map((d) =>
        mapAffiliateReferralDoc(d.id, d.data() as Record<string, unknown>)
      );
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (normalizedCode && code === 'failed-precondition') {
        try {
          const fallbackSnap = await getDocs(
            query(
              collection(db, 'affiliate_referrals'),
              where('affiliateCode', '==', normalizedCode),
              limit(150)
            )
          );
          return fallbackSnap.docs
            .map((d) => mapAffiliateReferralDoc(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } catch (fallbackErr) {
          handleFirestoreError(fallbackErr, OperationType.LIST, path);
        }
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async createAffiliate(input: {
    code: string;
    affiliateUid: string;
    affiliateName: string;
    note?: string;
    status?: AffiliateStatus;
  }): Promise<AffiliateAccount> {
    const firebaseUser = auth.currentUser;
    if (!firebaseUser || !firebaseUser.emailVerified) {
      throw new Error('Autenticação administrativa necessária.');
    }

    const code = normalizeAffiliateCode(input.code);
    if (!isValidAffiliateCodeFormat(code)) {
      throw new Error(
        'Código inválido. Use de 3 a 24 caracteres (A-Z, 0-9, hífen ou underline).'
      );
    }

    const cleanUid = input.affiliateUid.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
      throw new Error('UID do filiado inválido.');
    }

    const cleanName = input.affiliateName.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Informe o nome de identificação do filiado.');
    }

    const cleanNote = input.note?.trim().slice(0, 120) || '';
    const ref = doc(db, 'affiliates', code);
    const existingSnap = await getDoc(ref).catch((error) => {
      handleFirestoreError(error, OperationType.GET, `affiliates/${code}`);
    });
    if (existingSnap.exists()) {
      throw new Error(`O código ${code} já está em uso. Escolha outro código.`);
    }

    const status: AffiliateStatus = input.status === 'paused' ? 'paused' : 'active';
    const payload: Record<string, unknown> = {
      code,
      affiliateUid: cleanUid,
      affiliateName: cleanName,
      status,
      referralsCount: 0,
      qualifiedCount: 0,
      createdBy: firebaseUser.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanNote) {
      payload.note = cleanNote;
    }

    try {
      await setDoc(ref, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `affiliates/${code}`);
    }

    void adminService.recordAuditLog({
      action: 'affiliate_created',
      actorRole: 'super_admin',
      cityId: 'global',
      targetType: 'affiliate',
      targetId: code,
      summary: `Filiado cadastrado: ${cleanName} (${code})`,
    });

    const nowIso = new Date().toISOString();
    return {
      code,
      affiliateUid: cleanUid,
      affiliateName: cleanName,
      status,
      note: cleanNote || undefined,
      referralsCount: 0,
      qualifiedCount: 0,
      createdBy: firebaseUser.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  },

  async updateAffiliate(
    code: string,
    patch: {
      affiliateUid?: string;
      affiliateName?: string;
      status?: AffiliateStatus;
      note?: string;
    }
  ): Promise<void> {
    const normalizedCode = normalizeAffiliateCode(code);
    if (!isValidAffiliateCodeFormat(normalizedCode)) {
      throw new Error('Código de filiado inválido.');
    }

    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    if (patch.affiliateUid !== undefined) {
      const cleanUid = patch.affiliateUid.trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
        throw new Error('UID do filiado inválido.');
      }
      payload.affiliateUid = cleanUid;
    }

    if (patch.affiliateName !== undefined) {
      const cleanName = patch.affiliateName.trim().slice(0, 80);
      if (!cleanName) {
        throw new Error('Nome do filiado não pode ficar vazio.');
      }
      payload.affiliateName = cleanName;
    }

    if (patch.status !== undefined) {
      payload.status = patch.status === 'paused' ? 'paused' : 'active';
    }

    if (patch.note !== undefined) {
      const cleanNote = patch.note.trim().slice(0, 120);
      payload.note = cleanNote ? cleanNote : deleteField();
    }

    const path = `affiliates/${normalizedCode}`;
    try {
      await updateDoc(doc(db, 'affiliates', normalizedCode), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }

    const statusSummary =
      patch.status === 'paused'
        ? `Código pausado: ${normalizedCode}`
        : patch.status === 'active'
          ? `Código reativado: ${normalizedCode}`
          : `Filiado atualizado: ${normalizedCode}`;

    void adminService.recordAuditLog({
      action: 'affiliate_updated',
      actorRole: 'super_admin',
      cityId: 'global',
      targetType: 'affiliate',
      targetId: normalizedCode,
      summary: statusSummary,
    });
  },

  async deleteAffiliate(code: string): Promise<void> {
    const normalizedCode = normalizeAffiliateCode(code);
    if (!isValidAffiliateCodeFormat(normalizedCode)) {
      throw new Error('Código de filiado inválido.');
    }
    const path = `affiliates/${normalizedCode}`;
    try {
      await deleteDoc(doc(db, 'affiliates', normalizedCode));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }

    void adminService.recordAuditLog({
      action: 'affiliate_deleted',
      actorRole: 'super_admin',
      cityId: 'global',
      targetType: 'affiliate',
      targetId: normalizedCode,
      summary: `Código de filiado removido: ${normalizedCode}`,
    });
  },
};
