import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  FirestoreGuardStatus,
  getFirestoreGuardStatus,
  resetFirestoreCircuitBreaker,
  subscribeFirestoreGuardStatus,
} from '../services/firestoreGuard';

interface OfflineIndicatorProps {
  onRetryFirestore?: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({ onRetryFirestore }) => {
  const isOnline = useOnlineStatus();
  const [guardStatus, setGuardStatus] = useState<FirestoreGuardStatus>(() =>
    getFirestoreGuardStatus()
  );

  useEffect(() => {
    return subscribeFirestoreGuardStatus((status) => {
      setGuardStatus(status);
    });
  }, []);

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 lg:bottom-5 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg border border-amber-500"
      >
        <WifiOff size={14} className="shrink-0" />
        <span>Modo offline — exibindo dados em cache</span>
      </div>
    );
  }

  if (guardStatus.blocked) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 lg:bottom-5 left-4 right-4 sm:right-auto z-40 flex items-center justify-between sm:justify-start gap-2.5 rounded-xl bg-amber-950/95 px-3.5 py-2 text-xs font-semibold text-amber-50 shadow-lg border border-amber-700/80 max-w-md"
      >
        <div className="flex items-center gap-2 min-w-0">
          <AlertTriangle size={14} className="shrink-0 text-amber-400" />
          <span className="truncate">
            Limite temporário do servidor — exibindo dados salvos
          </span>
        </div>
        {onRetryFirestore && (
          <button
            type="button"
            onClick={() => {
              resetFirestoreCircuitBreaker();
              onRetryFirestore();
            }}
            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 px-2 py-1 text-[11px] font-bold text-amber-100 transition-colors cursor-pointer"
          >
            <RefreshCw size={11} />
            <span>Tentar</span>
          </button>
        )}
      </div>
    );
  }

  return null;
};
