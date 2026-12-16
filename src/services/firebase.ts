import { initializeApp } from 'firebase/app';
import {
  AppCheck,
  getToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
} from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  Firestore,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';
import { getMessaging, isSupported, Messaging } from 'firebase/messaging';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { isQuotaResourceError, recordFirestoreFailure } from './firestoreGuard';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const storage = getStorage(app);
storage.maxUploadRetryTime = 15000;
storage.maxOperationRetryTime = 15000;
export const functions = getFunctions(app, 'southamerica-east1');
export const IS_CLOUD_FUNCTIONS_ENABLED =
  import.meta.env.VITE_USE_CLOUD_FUNCTIONS !== 'false';
export const IS_FIREBASE_STORAGE_ENABLED =
  import.meta.env.VITE_USE_FIREBASE_STORAGE !== 'false';

export const FIREBASE_VAPID_KEY = (
  import.meta.env.VITE_FIREBASE_VAPID_KEY ||
  (firebaseConfig as any).vapidKey ||
  ''
).trim();
export const hasPushVapidKey = Boolean(FIREBASE_VAPID_KEY);

let messagingPromise: Promise<Messaging | null> | null = null;

export function getMessagingIfSupported(): Promise<Messaging | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!messagingPromise) {
    messagingPromise = isSupported()
      .then((supported) => (supported ? getMessaging(app) : null))
      .catch(() => null);
  }
  return messagingPromise;
}

// Optional Firebase App Check (activates automatically via env var or firebase-applet-config.json)
let appCheckInstance: AppCheck | null = null;
const recaptchaSiteKey =
  import.meta.env.VITE_RECAPTCHA_SITE_KEY || (firebaseConfig as any).recaptchaSiteKey;
if (typeof window !== 'undefined' && recaptchaSiteKey) {
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('App Check não pôde ser inicializado:', err);
  }
}

export async function getAppCheckFailureReason(
  forceRefresh = false
): Promise<string | null> {
  if (!appCheckInstance) return null;
  try {
    const tokenRes = await getToken(appCheckInstance, forceRefresh);
    if (!tokenRes?.token) {
      return 'Token de verificação App Check vazio.';
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  errorCode?: string | null;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  recordFirestoreFailure(error, `${operationType}:${path || 'unknown'}`);

  const errorCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : null;

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    errorCode: errorCode || null,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isQuotaExceededError(error: unknown): boolean {
  return isQuotaResourceError(error);
}

export function getFriendlyErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let internalMsg = raw;
  let parsed: Partial<FirestoreErrorInfo> | null = null;

  if (raw.trim().startsWith('{')) {
    try {
      parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (typeof parsed.error === 'string') {
        internalMsg = parsed.error;
      }
    } catch {
      return fallback;
    }
  }

  const lower = internalMsg.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient permissions')) {
    const activeUser = auth.currentUser;
    const hasUid = Boolean(activeUser?.uid || parsed?.authInfo?.userId);
    const isVerified = activeUser
      ? activeUser.emailVerified
      : parsed?.authInfo?.emailVerified !== false;

    if (!hasUid) {
      return 'Sua sessão expirou. Entre novamente com sua conta para continuar.';
    }
    if (!isVerified) {
      return 'Confirme seu e-mail antes de participar ou enviar registros.';
    }
    const codeSuffix = parsed?.errorCode ? ` · ${parsed.errorCode}` : '';
    const targetRef = parsed?.path
      ? ` (${parsed.operationType || 'write'}: ${parsed.path}${codeSuffix})`
      : codeSuffix
        ? ` (${parsed?.errorCode})`
        : '';
    return `Permissão negada ao gravar os dados${targetRef}. Atualize a página ou entre novamente.`;
  }
  if (lower.includes('quota exceeded')) {
    return 'Limite diário de uso atingido temporariamente. Tente novamente mais tarde.';
  }
  if (lower.includes('offline') || lower.includes('network')) {
    return 'Sem conexão com a internet. Verifique sua rede e tente novamente.';
  }

  if (raw.trim().startsWith('{')) {
    return fallback;
  }

  return internalMsg || fallback;
}
