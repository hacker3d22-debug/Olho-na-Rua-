import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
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
import { deleteToken, getToken, MessagePayload, onMessage } from 'firebase/messaging';
import {
  AppNotification,
  AppNotificationTargetArea,
  AppNotificationType,
  DEFAULT_NOTIFICATION_PREFERENCES,
  NeighborhoodAlertMode,
  UserNotificationPreferences,
} from '../types/report';
import {
  db,
  FIREBASE_VAPID_KEY,
  getMessagingIfSupported,
  handleFirestoreError,
  hasPushVapidKey,
  OperationType,
} from './firebase';
import { firestoreCache } from './firestoreCache';
import {
  acquireSharedListener,
  dedupeInFlight,
  executeWithResilience,
  isFirestoreBlocked,
  trackFirestoreCacheHit,
  trackFirestoreDocsRead,
} from './firestoreGuard';

const LOCAL_FCM_TOKEN_DOC_ID_KEY = 'olhonarua_fcm_token_doc_id_v1';
const LOCAL_FCM_DEVICE_MODE_KEY = 'olhonarua_fcm_device_mode_v1';
const FCM_SW_URL = '/firebase-messaging-sw.js';
const FCM_SW_SCOPE = '/firebase-cloud-messaging-push-scope';

export type LocalPushDeviceState = 'registered' | 'local_only' | 'unregistered';

export function hasRegisteredLocalPushDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const tokenId = window.localStorage.getItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
    const mode = window.localStorage.getItem(LOCAL_FCM_DEVICE_MODE_KEY);
    return Boolean(tokenId && mode === 'active');
  } catch {
    return false;
  }
}

export async function verifyLocalPushDeviceRegistered(uid: string): Promise<LocalPushDeviceState> {
  if (typeof window === 'undefined' || !uid) return 'unregistered';
  let tokenId: string | null = null;
  let mode: string | null = null;
  try {
    tokenId = window.localStorage.getItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
    mode = window.localStorage.getItem(LOCAL_FCM_DEVICE_MODE_KEY);
  } catch {
    return 'unregistered';
  }

  if (mode === 'local_only' && !tokenId) {
    return 'local_only';
  }
  if (!tokenId) {
    return 'unregistered';
  }

  if (
    mode === 'active' &&
    (firestoreCache.wasFcmTokenVerifiedRecently(uid, tokenId) || isFirestoreBlocked())
  ) {
    trackFirestoreCacheHit('notificationService.verifyLocalPushDeviceRegistered');
    return 'registered';
  }

  return dedupeInFlight(
    `fcm_verify:${uid}:${tokenId}`,
    'notificationService.verifyLocalPushDeviceRegistered',
    async () => {
      try {
        const snap = await executeWithResilience(
          'notificationService.verifyLocalPushDeviceRegistered',
          () => getDoc(doc(db, 'users_private', uid, 'fcm_tokens', tokenId!))
        );
        trackFirestoreDocsRead('notificationService.verifyLocalPushDeviceRegistered', 1);
        if (snap.exists()) {
          window.localStorage.setItem(LOCAL_FCM_DEVICE_MODE_KEY, 'active');
          firestoreCache.markFcmTokenVerifiedRecently(uid, tokenId!);
          return 'registered';
        }
        window.localStorage.removeItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
        window.localStorage.removeItem(LOCAL_FCM_DEVICE_MODE_KEY);
        firestoreCache.clearFcmTokenVerified(uid);
        return 'unregistered';
      } catch {
        return mode === 'active' ? 'registered' : 'unregistered';
      }
    }
  );
}

const VALID_NOTIFICATION_TYPES: AppNotificationType[] = [
  'report_support',
  'report_comment',
  'outage_joined',
  'neighborhood_report',
  'report_resolution',
  'feedback_status',
  'admin_moderation',
  'admin_feedback',
  'admin_urgent_report',
  'admin_team_request',
  'admin_team_request_result',
  'pet_interest_received',
  'pet_interest_decision',
];

const VALID_TARGET_AREAS: AppNotificationTargetArea[] = [
  'report',
  'pet_post',
  'feedback',
  'admin_moderation',
  'admin_feedback',
  'admin_team',
];

export function normalizeNeighborhoodKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return normalized || undefined;
}

export function mergeNotificationPrefs(raw?: unknown): UserNotificationPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
  const src = raw as Record<string, unknown>;
  const neighborhoodMode: NeighborhoodAlertMode =
    src.neighborhoodAlerts === 'off' ||
    src.neighborhoodAlerts === 'urgent_only' ||
    src.neighborhoodAlerts === 'all'
      ? src.neighborhoodAlerts
      : DEFAULT_NOTIFICATION_PREFERENCES.neighborhoodAlerts;

  return {
    enabled:
      typeof src.enabled === 'boolean' ? src.enabled : DEFAULT_NOTIFICATION_PREFERENCES.enabled,
    pushEnabled:
      typeof src.pushEnabled === 'boolean'
        ? src.pushEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.pushEnabled,
    reportActivity:
      typeof src.reportActivity === 'boolean'
        ? src.reportActivity
        : DEFAULT_NOTIFICATION_PREFERENCES.reportActivity,
    neighborhoodAlerts: neighborhoodMode,
    resolutionUpdates:
      typeof src.resolutionUpdates === 'boolean'
        ? src.resolutionUpdates
        : DEFAULT_NOTIFICATION_PREFERENCES.resolutionUpdates,
    feedbackUpdates:
      typeof src.feedbackUpdates === 'boolean'
        ? src.feedbackUpdates
        : DEFAULT_NOTIFICATION_PREFERENCES.feedbackUpdates,
    adminModerationAlerts:
      typeof src.adminModerationAlerts === 'boolean'
        ? src.adminModerationAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.adminModerationAlerts,
    adminFeedbackAlerts:
      typeof src.adminFeedbackAlerts === 'boolean'
        ? src.adminFeedbackAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.adminFeedbackAlerts,
    adminUrgentReportAlerts:
      typeof src.adminUrgentReportAlerts === 'boolean'
        ? src.adminUrgentReportAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.adminUrgentReportAlerts,
    adminSoundEnabled:
      typeof src.adminSoundEnabled === 'boolean'
        ? src.adminSoundEnabled
        : DEFAULT_NOTIFICATION_PREFERENCES.adminSoundEnabled,
  };
}

export interface NotificationDeviceStatus {
  notificationsSupported: boolean;
  serviceWorkerSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  hasVapidKey: boolean;
  isIos: boolean;
  isAndroid: boolean;
  isStandalonePwa: boolean;
  isEmbeddedIframe: boolean;
}

export function getNotificationDeviceStatus(): NotificationDeviceStatus {
  if (typeof window === 'undefined') {
    return {
      notificationsSupported: false,
      serviceWorkerSupported: false,
      permission: 'unsupported',
      hasVapidKey: hasPushVapidKey,
      isIos: false,
      isAndroid: false,
      isStandalonePwa: false,
      isEmbeddedIframe: false,
    };
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isStandalonePwa =
    Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
    Boolean((navigator as { standalone?: boolean }).standalone);

  let isEmbeddedIframe = false;
  try {
    isEmbeddedIframe = window.self !== window.top;
  } catch {
    isEmbeddedIframe = true;
  }

  const notificationsSupported = 'Notification' in window;
  const serviceWorkerSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;

  return {
    notificationsSupported,
    serviceWorkerSupported,
    permission: notificationsSupported ? Notification.permission : 'unsupported',
    hasVapidKey: hasPushVapidKey,
    isIos,
    isAndroid,
    isStandalonePwa,
    isEmbeddedIframe,
  };
}

let sharedAudioContext: AudioContext | null = null;

export function playAdminNotificationSound(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    if (!sharedAudioContext) {
      sharedAudioContext = new AudioCtx();
    }
    const ctx = sharedAudioContext;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const now = ctx.currentTime;
    const tones = [
      { freq: 659.25, start: 0, dur: 0.14 }, // E5
      { freq: 880, start: 0.11, dur: 0.24 }, // A5
    ];

    tones.forEach(({ freq, start, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);

      gain.gain.setValueAtTime(0.001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.14, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.02);
    });

    return true;
  } catch {
    return false;
  }
}

async function resolveNotificationServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined;
  }

  const scopedReg = await navigator.serviceWorker
    .getRegistration(FCM_SW_SCOPE)
    .catch(() => undefined);
  if (scopedReg?.showNotification) {
    return scopedReg;
  }

  const rootReg = await navigator.serviceWorker
    .getRegistration('/')
    .catch(() => undefined);
  if (rootReg?.showNotification) {
    return rootReg;
  }

  const defaultReg = await navigator.serviceWorker
    .getRegistration()
    .catch(() => undefined);
  if (defaultReg?.showNotification) {
    return defaultReg;
  }

  const readyReg = await Promise.race([
    navigator.serviceWorker.ready.catch(() => undefined),
    new Promise<undefined>((resolve) => {
      window.setTimeout(() => resolve(undefined), 800);
    }),
  ]);
  return readyReg?.showNotification ? readyReg : undefined;
}

export async function showLocalNotification(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  renotify?: boolean;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    const reg = await resolveNotificationServiceWorker();
    if (reg?.showNotification) {
      const swOptions: NotificationOptions & { renotify?: boolean } = {
        body: payload.body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: payload.tag || 'olhonarua-local',
        renotify: Boolean(payload.renotify),
        data: { url: payload.url || '/' },
      };
      await reg.showNotification(payload.title, swOptions);
      return true;
    }
    const n = new Notification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      tag: payload.tag || 'olhonarua-local',
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    // Ignore browser notification errors in restricted contexts
    return false;
  }
}

export async function saveUserNotificationPreferences(
  uid: string,
  prefs: UserNotificationPreferences
): Promise<UserNotificationPreferences> {
  const sanitized = mergeNotificationPrefs(prefs);
  const path = `users_private/${uid}`;
  try {
    await updateDoc(doc(db, 'users_private', uid), {
      notificationPrefs: sanitized,
      updatedAt: serverTimestamp(),
    });
    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function detectTokenPlatform(): 'android' | 'ios' | 'desktop' | 'web' {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
  if (/Windows|Macintosh|Linux/i.test(ua)) return 'desktop';
  return 'web';
}

function computeTokenDocId(token: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    const ch = token.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `tok_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

async function waitForServiceWorkerActive(
  registration: ServiceWorkerRegistration
): Promise<ServiceWorkerRegistration> {
  if (registration.active?.state === 'activated') {
    return registration;
  }
  const sw = registration.installing || registration.waiting || registration.active;
  if (!sw) {
    return registration;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      sw.removeEventListener('statechange', onStateChange);
      window.clearTimeout(timer);
      resolve();
    };
    const onStateChange = () => {
      if (sw.state === 'activated' || sw.state === 'redundant') {
        finish();
      }
    };
    const timer = window.setTimeout(finish, 4000);
    sw.addEventListener('statechange', onStateChange);
    if (sw.state === 'activated' || sw.state === 'redundant') {
      finish();
    }
  });

  return registration;
}

export type PushRegistrationResult =
  | {
      status: 'active';
      prefs: UserNotificationPreferences;
      message: string;
    }
  | {
      status: 'pending_vapid_key';
      prefs: UserNotificationPreferences;
      message: string;
    }
  | {
      status: 'local_only';
      prefs: UserNotificationPreferences;
      message: string;
    }
  | {
      status: 'denied';
      prefs?: UserNotificationPreferences;
      message: string;
    }
  | {
      status: 'unsupported';
      message: string;
    };

function isPushServiceUnavailableError(err: unknown): boolean {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name?: unknown }).name).toLowerCase()
      : '';
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code).toLowerCase()
      : '';
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();

  return (
    name === 'aborterror' ||
    name === 'invalidaccesserror' ||
    msg.includes('push service') ||
    msg.includes('applicationserverkey') ||
    msg.includes('registration failed') ||
    msg.includes('failed-service-worker-registration') ||
    code.includes('failed-service-worker-registration') ||
    code.includes('unsupported-browser')
  );
}

export async function registerDeviceForPushNotifications(
  uid: string,
  currentPrefs: UserNotificationPreferences
): Promise<PushRegistrationResult> {
  const device = getNotificationDeviceStatus();
  if (!device.notificationsSupported) {
    return {
      status: 'unsupported',
      message:
        device.isIos && !device.isStandalonePwa
          ? 'No iPhone/iPad, instale o app na Tela de Início (Compartilhar → Adicionar à Tela de Início) para ativar alertas no celular.'
          : 'Este navegador não oferece suporte a notificações na tela.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }

  if (permission !== 'granted') {
    const updated = currentPrefs.pushEnabled
      ? await saveUserNotificationPreferences(uid, {
          ...currentPrefs,
          pushEnabled: false,
        })
      : currentPrefs;

    return {
      status: 'denied',
      prefs: updated,
      message: device.isEmbeddedIframe
        ? 'O app está aberto dentro de uma janela incorporada (preview), onde o navegador bloqueia o aviso de permissão. Abra em uma nova aba para ativar.'
        : 'A permissão está bloqueada neste navegador. Libere "Notificações" nas permissões do site e toque em "Já liberei, tentar ativar agora".',
    };
  }

  // Graceful configuration path when user still hasn't pasted VITE_FIREBASE_VAPID_KEY
  if (!hasPushVapidKey) {
    try {
      window.localStorage.removeItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
      window.localStorage.setItem(LOCAL_FCM_DEVICE_MODE_KEY, 'local_only');
    } catch {
      // Ignore storage errors
    }
    const nextPrefs = await saveUserNotificationPreferences(uid, {
      ...currentPrefs,
      enabled: true,
      pushEnabled: true,
    });
    return {
      status: 'pending_vapid_key',
      prefs: nextPrefs,
      message:
        'Permissão do navegador concedida e alertas salvos! Quando você colar a chave Web Push (VITE_FIREBASE_VAPID_KEY), o dispositivo receberá notificações mesmo com o app fechado.',
    };
  }

  const messaging = await getMessagingIfSupported();
  if (!messaging || !device.serviceWorkerSupported) {
    try {
      window.localStorage.removeItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
      window.localStorage.setItem(LOCAL_FCM_DEVICE_MODE_KEY, 'local_only');
    } catch {
      // Ignore storage errors
    }
    const nextPrefs = await saveUserNotificationPreferences(uid, {
      ...currentPrefs,
      enabled: true,
      pushEnabled: true,
    });
    return {
      status: 'local_only',
      prefs: nextPrefs,
      message:
        'Notificações ativadas com o app aberto! Este navegador não completou o serviço de Push em segundo plano, mas os avisos na tela enquanto você usa o app seguem ativos.',
    };
  }

  let token = '';
  try {
    const rawRegistration = await navigator.serviceWorker.register(FCM_SW_URL, {
      scope: FCM_SW_SCOPE,
    });
    const registration = await waitForServiceWorkerActive(rawRegistration);

    try {
      token = await getToken(messaging, {
        vapidKey: FIREBASE_VAPID_KEY,
        serviceWorkerRegistration: registration,
      });
    } catch (firstTokenErr) {
      if (!isPushServiceUnavailableError(firstTokenErr)) {
        throw firstTokenErr;
      }
      // Retry once after clearing any stale PushSubscription
      const existingSub = await registration.pushManager?.getSubscription().catch(() => null);
      if (existingSub) {
        await existingSub.unsubscribe().catch(() => undefined);
        token = await getToken(messaging, {
          vapidKey: FIREBASE_VAPID_KEY,
          serviceWorkerRegistration: registration,
        });
      } else {
        throw firstTokenErr;
      }
    }
  } catch (pushErr) {
    if (isPushServiceUnavailableError(pushErr)) {
      try {
        window.localStorage.removeItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
        window.localStorage.setItem(LOCAL_FCM_DEVICE_MODE_KEY, 'local_only');
      } catch {
        // Ignore storage errors
      }
      const nextPrefs = await saveUserNotificationPreferences(uid, {
        ...currentPrefs,
        enabled: true,
        pushEnabled: true,
      });
      const isBrave =
        typeof navigator !== 'undefined' &&
        Boolean((navigator as { brave?: unknown }).brave);
      return {
        status: 'local_only',
        prefs: nextPrefs,
        message: isBrave
          ? 'Notificações ativadas com o app aberto! No navegador Brave, ative "Usar serviços do Google para mensagens push" nas configurações para receber também com o app fechado.'
          : 'Notificações ativadas com o app aberto! Este navegador ou janela (ex.: aba anônima ou rede restrita) está com o serviço de Push em segundo plano indisponível.',
      };
    }
    throw pushErr;
  }

  if (!token) {
    throw new Error('Não foi possível obter o token de notificação deste dispositivo.');
  }

  const tokenId = computeTokenDocId(token);
  const tokenPath = `users_private/${uid}/fcm_tokens/${tokenId}`;
  const tokenRef = doc(db, 'users_private', uid, 'fcm_tokens', tokenId);
  const sanitizedToken = token.slice(0, 512);
  const platform = detectTokenPlatform();
  const userAgent = (typeof navigator !== 'undefined' ? navigator.userAgent : 'web').slice(0, 160);

  try {
    const existingTokenSnap = await getDoc(tokenRef);
    if (existingTokenSnap.exists()) {
      await updateDoc(tokenRef, {
        token: sanitizedToken,
        platform,
        userAgent,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(tokenRef, {
        uid,
        token: sanitizedToken,
        platform,
        userAgent,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, tokenPath);
  }

  try {
    window.localStorage.setItem(LOCAL_FCM_TOKEN_DOC_ID_KEY, tokenId);
    window.localStorage.setItem(LOCAL_FCM_DEVICE_MODE_KEY, 'active');
  } catch {
    // Ignore localStorage restrictions
  }

  const nextPrefs = await saveUserNotificationPreferences(uid, {
    ...currentPrefs,
    enabled: true,
    pushEnabled: true,
  });

  return {
    status: 'active',
    prefs: nextPrefs,
    message: 'Notificações na tela deste dispositivo ativadas com sucesso!',
  };
}

export async function disableDevicePushNotifications(
  uid: string,
  currentPrefs: UserNotificationPreferences
): Promise<UserNotificationPreferences> {
  try {
    const tokenId = window.localStorage.getItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
    if (tokenId) {
      await deleteDoc(doc(db, 'users_private', uid, 'fcm_tokens', tokenId)).catch(() => undefined);
      window.localStorage.removeItem(LOCAL_FCM_TOKEN_DOC_ID_KEY);
    }
    window.localStorage.removeItem(LOCAL_FCM_DEVICE_MODE_KEY);
  } catch {
    // Ignore storage errors
  }

  if (hasPushVapidKey) {
    const messaging = await getMessagingIfSupported();
    if (messaging) {
      await deleteToken(messaging).catch(() => undefined);
    }
  }

  return saveUserNotificationPreferences(uid, {
    ...currentPrefs,
    pushEnabled: false,
  });
}

export function listenForegroundPushMessages(
  onPayload: (payload: MessagePayload) => void
): () => void {
  if (!hasPushVapidKey) return () => undefined;

  let disposed = false;
  let unsubscribeMsg: (() => void) | null = null;

  void getMessagingIfSupported().then((messaging) => {
    if (disposed || !messaging) return;
    unsubscribeMsg = onMessage(messaging, onPayload);
  });

  return () => {
    disposed = true;
    if (unsubscribeMsg) {
      unsubscribeMsg();
    }
  };
}

function mapNotificationDoc(
  id: string,
  data: Record<string, unknown>,
  fallbackUid: string
): AppNotification {
  const rawType = String(data.type || '');
  const type: AppNotificationType = VALID_NOTIFICATION_TYPES.includes(
    rawType as AppNotificationType
  )
    ? (rawType as AppNotificationType)
    : 'report_support';

  const rawTargetArea = String(data.targetArea || '');
  const targetArea = VALID_TARGET_AREAS.includes(rawTargetArea as AppNotificationTargetArea)
    ? (rawTargetArea as AppNotificationTargetArea)
    : undefined;

  const createdVal = data.createdAt;
  const createdAt =
    createdVal instanceof Timestamp
      ? createdVal.toDate().toISOString()
      : typeof createdVal === 'string'
        ? createdVal
        : new Date().toISOString();

  return {
    id,
    uid: typeof data.uid === 'string' ? data.uid : fallbackUid,
    type,
    title: typeof data.title === 'string' ? data.title : 'Olho na Rua',
    body: typeof data.body === 'string' ? data.body : '',
    cityId: typeof data.cityId === 'string' ? data.cityId : undefined,
    reportId: typeof data.reportId === 'string' ? data.reportId : undefined,
    petPostId: typeof data.petPostId === 'string' ? data.petPostId : undefined,
    feedbackId: typeof data.feedbackId === 'string' ? data.feedbackId : undefined,
    targetArea,
    isRead: Boolean(data.isRead),
    isAdminAlert: Boolean(data.isAdminAlert),
    createdAt,
  };
}

export interface NotificationsPageUpdate {
  items: AppNotification[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export const NOTIFICATIONS_PAGE_SIZE = 20;

export function subscribeUserNotificationsPaged(
  uid: string,
  onUpdate: (page: NotificationsPageUpdate) => void,
  pageSize = NOTIFICATIONS_PAGE_SIZE
): () => void {
  const safeSize = Math.max(5, Math.min(40, pageSize));
  const cached = firestoreCache.readNotifications(uid, true);
  if (cached && cached.length > 0) {
    onUpdate({
      items: cached,
      lastDoc: null,
      hasMore: false,
    });
  }

  const listenerKey = `notifications:${uid}:${safeSize}`;
  return acquireSharedListener<NotificationsPageUpdate>(
    listenerKey,
    'notificationService.subscribeUserNotifications',
    (emit, emitError) => {
      let activeUnsubscribe: (() => void) | null = null;
      let disposed = false;
      let usedFallback = false;

      const attachListener = (withOrderBy: boolean) => {
        const colRef = collection(db, 'users_private', uid, 'notifications');
        const q = withOrderBy
          ? query(
              colRef,
              where('uid', '==', uid),
              orderBy('createdAt', 'desc'),
              limit(safeSize)
            )
          : query(colRef, where('uid', '==', uid), limit(safeSize));

        activeUnsubscribe = onSnapshot(
          q,
          (snap) => {
            trackFirestoreDocsRead('notificationService.subscribeUserNotifications', snap.size);
            const items = snap.docs
              .map((d) => mapNotificationDoc(d.id, d.data() as Record<string, unknown>, uid))
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            firestoreCache.writeNotifications(uid, items);
            emit({
              items,
              lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
              hasMore: withOrderBy && snap.docs.length === safeSize,
            });
          },
          (err) => {
            const code =
              typeof err === 'object' && err !== null && 'code' in err
                ? String((err as { code?: unknown }).code)
                : '';
            if (withOrderBy && !usedFallback && code === 'failed-precondition') {
              usedFallback = true;
              if (activeUnsubscribe) activeUnsubscribe();
              if (!disposed) {
                attachListener(false);
              }
              return;
            }
            console.warn('Erro ao ouvir notificações:', err);
            emitError(err);
          }
        );
      };

      attachListener(true);

      return () => {
        disposed = true;
        if (activeUnsubscribe) {
          activeUnsubscribe();
        }
      };
    },
    onUpdate,
    () => {
      const fallbackCached = firestoreCache.readNotifications(uid, true);
      if (fallbackCached) {
        onUpdate({
          items: fallbackCached,
          lastDoc: null,
          hasMore: false,
        });
      }
    }
  );
}

export async function fetchMoreUserNotifications(
  uid: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData>,
  pageSize = NOTIFICATIONS_PAGE_SIZE
): Promise<NotificationsPageUpdate> {
  if (!uid || isFirestoreBlocked()) {
    return { items: [], lastDoc: null, hasMore: false };
  }
  const safeSize = Math.max(5, Math.min(40, pageSize));
  const colRef = collection(db, 'users_private', uid, 'notifications');
  try {
    const snap = await executeWithResilience('notificationService.fetchMoreUserNotifications', () =>
      getDocs(
        query(
          colRef,
          where('uid', '==', uid),
          orderBy('createdAt', 'desc'),
          startAfter(cursorDoc),
          limit(safeSize)
        )
      )
    );
    trackFirestoreDocsRead('notificationService.fetchMoreUserNotifications', snap.size);
    const items = snap.docs
      .map((d) => mapNotificationDoc(d.id, d.data() as Record<string, unknown>, uid))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return {
      items,
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === safeSize,
    };
  } catch {
    return { items: [], lastDoc: null, hasMore: false };
  }
}

export function subscribeUserNotifications(
  uid: string,
  onUpdate: (items: AppNotification[]) => void
): () => void {
  return subscribeUserNotificationsPaged(uid, (page) => {
    onUpdate(page.items);
  });
}

export async function markNotificationRead(uid: string, notificationId: string): Promise<void> {
  const path = `users_private/${uid}/notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'users_private', uid, 'notifications', notificationId), {
      isRead: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAllNotificationsRead(
  uid: string,
  items: AppNotification[]
): Promise<void> {
  const unread = items.filter((n) => !n.isRead);
  if (unread.length === 0) return;

  const batch = writeBatch(db);
  unread.forEach((item) => {
    batch.update(doc(db, 'users_private', uid, 'notifications', item.id), {
      isRead: true,
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users_private/${uid}/notifications`);
  }
}

export async function deleteNotification(uid: string, notificationId: string): Promise<void> {
  const path = `users_private/${uid}/notifications/${notificationId}`;
  try {
    await deleteDoc(doc(db, 'users_private', uid, 'notifications', notificationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearReadNotifications(
  uid: string,
  items: AppNotification[]
): Promise<void> {
  const readItems = items.filter((n) => n.isRead);
  if (readItems.length === 0) return;

  const batch = writeBatch(db);
  readItems.forEach((item) => {
    batch.delete(doc(db, 'users_private', uid, 'notifications', item.id));
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users_private/${uid}/notifications`);
  }
}
