type ListenerUnsubscribe = () => void;

export type FirestoreBlockReason = 'quota_exceeded' | 'permission_denied' | null;

export interface FirestoreGuardStatus {
  blocked: boolean;
  reason: FirestoreBlockReason;
  blockedUntilMs: number | null;
  lastErrorMessage: string | null;
  quotaErrorCount: number;
  permissionErrorCount: number;
}

export interface TelemetryOriginStats {
  queries: number;
  estimatedDocsRead: number;
  cacheHits: number;
  dedupedRequests: number;
  errors: number;
}

export interface FirestoreTelemetrySnapshot {
  environment: 'development';
  billingNote: string;
  totalQueriesExecuted: number;
  totalEstimatedDocsRead: number;
  totalCacheHits: number;
  totalDedupedRequests: number;
  activeSharedListeners: number;
  activeListenerKeys: string[];
  quotaErrors: number;
  permissionErrors: number;
  circuitBreaker: FirestoreGuardStatus;
  byOrigin: Record<string, TelemetryOriginStats>;
}

const QUOTA_COOLDOWN_MS = 5 * 60_000;
const QUOTA_STORAGE_KEY = 'olhonarua_fs_quota_breaker_v1';
const TRANSIENT_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'aborted',
  'internal',
  'unknown',
]);

let quotaBlockedUntilMs = 0;
let lastBlockReason: FirestoreBlockReason = null;
let lastErrorMessage: string | null = null;
let quotaErrorCount = 0;
let permissionErrorCount = 0;

if (typeof window !== 'undefined') {
  try {
    const raw = window.sessionStorage.getItem(QUOTA_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { until?: number; msg?: string } | null;
      if (parsed && typeof parsed.until === 'number' && parsed.until > Date.now()) {
        quotaBlockedUntilMs = parsed.until;
        lastBlockReason = 'quota_exceeded';
        lastErrorMessage = typeof parsed.msg === 'string' ? parsed.msg : null;
      } else {
        window.sessionStorage.removeItem(QUOTA_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage restrictions
  }
}

const guardListeners = new Set<(status: FirestoreGuardStatus) => void>();
const inFlightRequests = new Map<string, Promise<unknown>>();

interface SharedListenerEntry {
  subscribers: Map<number, { onData: (value: unknown) => void; onError?: (err: unknown) => void }>;
  nextSubId: number;
  hasLastValue: boolean;
  lastValue: unknown;
  unsubscribeSource: (() => void) | null;
}

const sharedListeners = new Map<string, SharedListenerEntry>();

const telemetryState = {
  totalQueriesExecuted: 0,
  totalEstimatedDocsRead: 0,
  totalCacheHits: 0,
  totalDedupedRequests: 0,
  byOrigin: new Map<string, TelemetryOriginStats>(),
};

function getOrCreateOriginStats(origin: string): TelemetryOriginStats {
  const key = origin || 'unknown';
  let entry = telemetryState.byOrigin.get(key);
  if (!entry) {
    entry = {
      queries: 0,
      estimatedDocsRead: 0,
      cacheHits: 0,
      dedupedRequests: 0,
      errors: 0,
    };
    telemetryState.byOrigin.set(key, entry);
  }
  return entry;
}

export function extractFirestoreErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code?: unknown }).code ?? '').toLowerCase();
    if (code) return code.replace(/^firestore\//, '');
  }
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  if (msg.includes('resource-exhausted') || msg.includes('quota')) return 'resource-exhausted';
  if (msg.includes('permission-denied') || msg.includes('insufficient permissions')) {
    return 'permission-denied';
  }
  if (msg.includes('unavailable')) return 'unavailable';
  if (msg.includes('deadline-exceeded')) return 'deadline-exceeded';
  if (msg.includes('failed-precondition')) return 'failed-precondition';
  return '';
}

export function isPermissionDeniedError(error: unknown): boolean {
  return extractFirestoreErrorCode(error) === 'permission-denied';
}

export function isQuotaResourceError(error: unknown): boolean {
  const code = extractFirestoreErrorCode(error);
  if (code === 'resource-exhausted') return true;
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return msg.includes('quota') || msg.includes('free daily read units');
}

export function isTransientFirestoreError(error: unknown): boolean {
  const code = extractFirestoreErrorCode(error);
  return TRANSIENT_CODES.has(code);
}

export function getFirestoreGuardStatus(): FirestoreGuardStatus {
  const now = Date.now();
  const isQuotaActive = quotaBlockedUntilMs > now;
  if (!isQuotaActive && lastBlockReason === 'quota_exceeded') {
    lastBlockReason = null;
  }
  return {
    blocked: isQuotaActive,
    reason: isQuotaActive ? 'quota_exceeded' : lastBlockReason,
    blockedUntilMs: isQuotaActive ? quotaBlockedUntilMs : null,
    lastErrorMessage,
    quotaErrorCount,
    permissionErrorCount,
  };
}

function notifyGuardSubscribers(): void {
  const status = getFirestoreGuardStatus();
  guardListeners.forEach((cb) => {
    try {
      cb(status);
    } catch {
      // Ignore subscriber failure
    }
  });
}

export function subscribeFirestoreGuardStatus(
  cb: (status: FirestoreGuardStatus) => void
): () => void {
  guardListeners.add(cb);
  cb(getFirestoreGuardStatus());
  return () => {
    guardListeners.delete(cb);
  };
}

export function isFirestoreBlocked(): boolean {
  return quotaBlockedUntilMs > Date.now();
}

export function tripQuotaCircuitBreaker(message?: string): void {
  const now = Date.now();
  quotaBlockedUntilMs = now + QUOTA_COOLDOWN_MS;
  lastBlockReason = 'quota_exceeded';
  lastErrorMessage =
    message ||
    'Limite diário de leituras do banco atingido. Exibindo dados salvos no dispositivo.';
  quotaErrorCount += 1;

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        QUOTA_STORAGE_KEY,
        JSON.stringify({ until: quotaBlockedUntilMs, msg: lastErrorMessage })
      );
    } catch {
      // Ignore storage restrictions
    }
  }
  notifyGuardSubscribers();
}

export function recordFirestoreFailure(error: unknown, origin = 'unknown'): void {
  if (import.meta.env.DEV) {
    getOrCreateOriginStats(origin).errors += 1;
  }
  if (isQuotaResourceError(error)) {
    const msg = error instanceof Error ? error.message : String(error ?? '');
    tripQuotaCircuitBreaker(msg);
    return;
  }
  if (isPermissionDeniedError(error)) {
    permissionErrorCount += 1;
    notifyGuardSubscribers();
  }
}

export function resetFirestoreCircuitBreaker(): void {
  quotaBlockedUntilMs = 0;
  lastBlockReason = null;
  lastErrorMessage = null;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(QUOTA_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }
  notifyGuardSubscribers();
}

export function trackFirestoreQuery(origin: string, docsRead = 0): void {
  if (!import.meta.env.DEV) return;
  telemetryState.totalQueriesExecuted += 1;
  telemetryState.totalEstimatedDocsRead += Math.max(0, docsRead);
  const entry = getOrCreateOriginStats(origin);
  entry.queries += 1;
  entry.estimatedDocsRead += Math.max(0, docsRead);
}

export function trackFirestoreDocsRead(origin: string, docsRead: number): void {
  if (!import.meta.env.DEV || docsRead <= 0) return;
  telemetryState.totalEstimatedDocsRead += docsRead;
  getOrCreateOriginStats(origin).estimatedDocsRead += docsRead;
}

export function trackFirestoreCacheHit(origin: string): void {
  if (!import.meta.env.DEV) return;
  telemetryState.totalCacheHits += 1;
  getOrCreateOriginStats(origin).cacheHits += 1;
}

export function trackFirestoreDeduped(origin: string): void {
  if (!import.meta.env.DEV) return;
  telemetryState.totalDedupedRequests += 1;
  getOrCreateOriginStats(origin).dedupedRequests += 1;
}

export function getFirestoreTelemetrySnapshot(): FirestoreTelemetrySnapshot {
  const byOrigin: Record<string, TelemetryOriginStats> = {};
  telemetryState.byOrigin.forEach((stats, origin) => {
    byOrigin[origin] = { ...stats };
  });

  return {
    environment: 'development',
    billingNote:
      'Estimativa local de sessão no navegador (sem PII). A contagem oficial de faturamento e cotas sempre reside no Google Cloud / Firebase Console.',
    totalQueriesExecuted: telemetryState.totalQueriesExecuted,
    totalEstimatedDocsRead: telemetryState.totalEstimatedDocsRead,
    totalCacheHits: telemetryState.totalCacheHits,
    totalDedupedRequests: telemetryState.totalDedupedRequests,
    activeSharedListeners: sharedListeners.size,
    activeListenerKeys: Array.from(sharedListeners.keys()),
    quotaErrors: quotaErrorCount,
    permissionErrors: permissionErrorCount,
    circuitBreaker: getFirestoreGuardStatus(),
    byOrigin,
  };
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  (
    window as unknown as {
      __OLHO_FIRESTORE_MONITOR__?: {
        getReport: () => FirestoreTelemetrySnapshot;
        resetBreaker: () => void;
      };
    }
  ).__OLHO_FIRESTORE_MONITOR__ = {
    getReport: getFirestoreTelemetrySnapshot,
    resetBreaker: resetFirestoreCircuitBreaker,
  };
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class FirestoreCircuitOpenError extends Error {
  readonly code = 'resource-exhausted';
  constructor(message = 'Firestore circuit breaker is open due to quota limit') {
    super(message);
    this.name = 'FirestoreCircuitOpenError';
  }
}

export async function executeWithResilience<T>(
  origin: string,
  operation: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number; skipIfCircuitOpen?: boolean }
): Promise<T> {
  const skipIfOpen = options?.skipIfCircuitOpen !== false;
  if (skipIfOpen && isFirestoreBlocked()) {
    throw new FirestoreCircuitOpenError();
  }

  const maxRetries = Math.min(2, Math.max(0, options?.maxRetries ?? 2));
  const baseDelayMs = options?.baseDelayMs ?? 300;
  let attempt = 0;

  while (true) {
    try {
      trackFirestoreQuery(origin, 0);
      return await operation();
    } catch (error) {
      recordFirestoreFailure(error, origin);

      // NEVER retry on quota exhaustion or permission denied
      if (isQuotaResourceError(error) || isPermissionDeniedError(error)) {
        throw error;
      }

      if (!isTransientFirestoreError(error) || attempt >= maxRetries) {
        throw error;
      }

      attempt += 1;
      const jitter = Math.floor(Math.random() * 140);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await waitMs(delay);
    }
  }
}

export function dedupeInFlight<T>(
  key: string,
  origin: string,
  factory: () => Promise<T>
): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) {
    trackFirestoreDeduped(origin);
    return existing;
  }

  const promise = factory().finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });

  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Singleton ref-counted onSnapshot hub so identical queries/paths never open duplicate listeners.
 */
export function acquireSharedListener<T>(
  key: string,
  origin: string,
  subscribeFactory: (
    emit: (value: T) => void,
    emitError: (error: unknown) => void
  ) => ListenerUnsubscribe,
  onData: (value: T) => void,
  onError?: (error: unknown) => void
): ListenerUnsubscribe {
  let entry = sharedListeners.get(key);

  if (!entry) {
    entry = {
      subscribers: new Map(),
      nextSubId: 1,
      hasLastValue: false,
      lastValue: undefined,
      unsubscribeSource: null,
    };
    sharedListeners.set(key, entry);

    if (isFirestoreBlocked()) {
      // Do not attach a live listener while quota circuit breaker is active
      sharedListeners.delete(key);
      if (onError) {
        onError(new FirestoreCircuitOpenError());
      }
      return () => undefined;
    }

    trackFirestoreQuery(origin, 0);

    const emit = (value: T) => {
      const current = sharedListeners.get(key);
      if (!current) return;
      current.hasLastValue = true;
      current.lastValue = value;
      current.subscribers.forEach((sub) => {
        try {
          sub.onData(value);
        } catch {
          // Ignore individual subscriber failure
        }
      });
    };

    const emitError = (error: unknown) => {
      recordFirestoreFailure(error, origin);
      const current = sharedListeners.get(key);
      if (!current) return;
      current.subscribers.forEach((sub) => {
        if (sub.onError) {
          try {
            sub.onError(error);
          } catch {
            // Ignore subscriber error handler failure
          }
        }
      });
      if (isQuotaResourceError(error) && current.unsubscribeSource) {
        try {
          current.unsubscribeSource();
        } catch {
          // Ignore cleanup errors
        }
        current.unsubscribeSource = null;
        sharedListeners.delete(key);
      }
    };

    entry.unsubscribeSource = subscribeFactory(emit, emitError);
  } else {
    trackFirestoreDeduped(origin);
  }

  const subId = entry.nextSubId++;
  entry.subscribers.set(subId, {
    onData: onData as (value: unknown) => void,
    onError,
  });

  if (entry.hasLastValue) {
    try {
      onData(entry.lastValue as T);
    } catch {
      // Ignore replay error
    }
  }

  return () => {
    const current = sharedListeners.get(key);
    if (!current) return;
    current.subscribers.delete(subId);
    if (current.subscribers.size === 0) {
      if (current.unsubscribeSource) {
        try {
          current.unsubscribeSource();
        } catch {
          // Ignore unsubscribe failure
        }
      }
      sharedListeners.delete(key);
    }
  };
}
