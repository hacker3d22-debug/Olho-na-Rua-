import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImageOff, RefreshCw } from 'lucide-react';

interface ResilientImageProps {
  src: string;
  alt: string;
  containerClassName?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  ariaLabel?: string;
  onImageClick?: () => void;
  overlay?: React.ReactNode;
}

const MAX_AUTO_RETRIES = 2;
const RETRY_DELAYS_MS = [1400, 3200];

function buildImageSrc(rawSrc: string, attempt: number): string {
  if (attempt <= 0) return rawSrc;
  if (!/^https?:\/\//i.test(rawSrc)) return rawSrc;
  try {
    const parsed = new URL(rawSrc);
    parsed.searchParams.set('_r', String(attempt));
    return parsed.toString();
  } catch {
    const sep = rawSrc.includes('?') ? '&' : '?';
    return `${rawSrc}${sep}_r=${attempt}`;
  }
}

export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  alt,
  containerClassName = 'relative w-full h-full',
  className = 'w-full h-full object-cover',
  loading = 'lazy',
  ariaLabel,
  onImageClick,
  overlay,
}) => {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'retrying' | 'loaded' | 'error'>('loading');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const retryTimerRef = useRef<number | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearRetryTimer();
    setAttempt(0);
    setStatus('loading');
  }, [src, clearRetryTimer]);

  useEffect(() => {
    const imgEl = imgRef.current;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      setStatus('loaded');
    }
  }, [src, attempt]);

  useEffect(() => {
    return () => clearRetryTimer();
  }, [clearRetryTimer]);

  const triggerManualRetry = useCallback(() => {
    clearRetryTimer();
    setStatus('loading');
    setAttempt((prev) => prev + 1);
  }, [clearRetryTimer]);

  useEffect(() => {
    if (status !== 'error' && status !== 'retrying') return;
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      triggerManualRetry();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [status, triggerManualRetry]);

  const handleLoad = () => {
    clearRetryTimer();
    setStatus('loaded');
  };

  const handleError = () => {
    clearRetryTimer();
    const isHttp = /^https?:\/\//i.test(src);
    if (isHttp && attempt < MAX_AUTO_RETRIES) {
      const delayMs = RETRY_DELAYS_MS[attempt] ?? 3000;
      setStatus('retrying');
      retryTimerRef.current = window.setTimeout(() => {
        setStatus('loading');
        setAttempt((prev) => prev + 1);
      }, delayMs);
      return;
    }
    setStatus('error');
  };

  const effectiveSrc = buildImageSrc(src, attempt);

  if (status === 'error') {
    return (
      <div
        className={`${containerClassName} bg-slate-100 flex flex-col items-center justify-center gap-2 px-4 py-4 text-center`}
      >
        <div className="w-10 h-10 rounded-full bg-white border border-slate-200/80 flex items-center justify-center text-slate-400 shadow-2xs">
          <ImageOff size={18} />
        </div>
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-slate-700">
            Não foi possível carregar a foto
          </p>
          <p className="text-[11px] text-slate-500">
            Verifique a conexão e tente novamente
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            triggerManualRetry();
          }}
          className="mt-0.5 min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-teal-800 inline-flex items-center gap-1.5 shadow-2xs transition-colors"
        >
          <RefreshCw size={13} />
          <span>Recarregar foto</span>
        </button>
      </div>
    );
  }

  const imageElement = (
    <img
      ref={imgRef}
      key={`${src}-${attempt}`}
      src={effectiveSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={handleLoad}
      onError={handleError}
      className={`${className} transition-opacity duration-200 ${
        status === 'loaded' ? 'opacity-100' : 'opacity-0'
      }`}
    />
  );

  if (onImageClick) {
    return (
      <div className={`${containerClassName} bg-slate-100 overflow-hidden`}>
        <button
          type="button"
          onClick={onImageClick}
          aria-label={ariaLabel || `Abrir foto de ${alt}`}
          className="relative block w-full h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
        >
          {imageElement}
          {overlay}
        </button>
      </div>
    );
  }

  return (
    <div className={`${containerClassName} bg-slate-100 overflow-hidden`}>
      {imageElement}
      {overlay}
    </div>
  );
};
