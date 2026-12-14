import React, { useEffect, useState } from 'react';
import { CitizenTierNumber } from '../types/report';
import { getCitizenTierDefinition } from '../utils/citizenBadges';
import { CitizenTierCrestSvg } from './CitizenTierEmblem';

interface CitizenMedalToastProps {
  tier: CitizenTierNumber | null;
  onDismiss: () => void;
  onViewProfile?: () => void;
}

const DISPLAY_DURATION_MS = 4600;
const EXIT_FADE_MS = 320;

export const CitizenMedalToast: React.FC<CitizenMedalToastProps> = ({
  tier,
  onDismiss,
  onViewProfile,
}) => {
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (!tier || tier <= 0) {
      setIsExiting(false);
      return;
    }

    setIsExiting(false);
    const exitTimer = window.setTimeout(() => {
      setIsExiting(true);
    }, DISPLAY_DURATION_MS);

    const dismissTimer = window.setTimeout(() => {
      onDismiss();
    }, DISPLAY_DURATION_MS + EXIT_FADE_MS);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [tier, onDismiss]);

  if (!tier || tier <= 0) return null;

  const def = getCitizenTierDefinition(tier);
  const isDarkTier = def.tier === 5;

  const handleClose = () => {
    if (isExiting) return;
    setIsExiting(true);
    window.setTimeout(() => {
      onDismiss();
    }, 200);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`Nova medalha conquistada: ${def.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center px-5 pointer-events-none"
    >
      <div
        onClick={handleClose}
        className={`pointer-events-auto relative w-full max-w-[340px] rounded-3xl px-6 pt-7 pb-5 overflow-hidden cursor-pointer select-none backdrop-blur-xl transition-all duration-300 ease-out ${
          isDarkTier
            ? 'bg-slate-900/82 border border-amber-400/45 ring-1 ring-white/10 text-white shadow-[0_24px_64px_-12px_rgba(2,6,23,0.55)]'
            : 'bg-white/78 border border-white/85 ring-1 ring-teal-900/10 text-slate-900 shadow-[0_24px_64px_-12px_rgba(15,23,42,0.28)]'
        } ${
          isExiting
            ? 'opacity-0 scale-95 translate-y-2'
            : 'olho-medal-enter opacity-100 scale-100 translate-y-0'
        }`}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute -top-12 left-1/2 -translate-x-1/2 w-52 h-52 rounded-full blur-2xl ${
            isDarkTier
              ? 'bg-amber-400/20'
              : def.tier >= 3
              ? 'bg-emerald-500/18'
              : 'bg-teal-500/18'
          }`}
        />

        <div className="relative flex flex-col items-center text-center">
          <p
            className={`text-xs font-semibold tracking-wide mb-3 ${
              isDarkTier ? 'text-amber-300' : 'text-teal-700'
            }`}
          >
            Medalha conquistada
          </p>

          <div className="relative flex items-center justify-center mb-3.5">
            <CitizenTierCrestSvg
              tier={def.tier}
              className="w-24 h-24 sm:w-28 sm:h-28 drop-shadow-[0_10px_22px_rgba(15,23,42,0.18)]"
            />
          </div>

          <h2
            className={`text-2xl font-extrabold tracking-tight leading-tight ${
              isDarkTier ? 'text-white' : 'text-slate-900'
            }`}
          >
            {def.title}
          </h2>

          <p
            className={`mt-1.5 text-sm leading-relaxed max-w-[260px] ${
              isDarkTier ? 'text-slate-200' : 'text-slate-600'
            }`}
          >
            {def.subtitle}
          </p>

          <div className="mt-4 flex items-center justify-center gap-1">
            {onViewProfile && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onViewProfile();
                  }}
                  className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    isDarkTier
                      ? 'text-amber-300 hover:bg-white/10'
                      : 'text-teal-700 hover:bg-teal-900/5'
                  }`}
                >
                  Ver no perfil
                </button>
                <span
                  aria-hidden="true"
                  className={isDarkTier ? 'text-slate-600' : 'text-slate-300'}
                >
                  ·
                </span>
              </>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClose();
              }}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                isDarkTier
                  ? 'text-slate-300 hover:bg-white/10'
                  : 'text-slate-500 hover:bg-slate-900/5'
              }`}
            >
              Fechar
            </button>
          </div>
        </div>

        <div
          aria-hidden="true"
          className={`mt-2 h-1 w-full rounded-full overflow-hidden ${
            isDarkTier ? 'bg-white/15' : 'bg-slate-900/10'
          }`}
        >
          <div
            key={def.tier}
            className={`h-full w-full origin-left olho-medal-countdown ${
              isDarkTier ? 'bg-amber-400/90' : 'bg-teal-600/80'
            }`}
            style={{ animationDuration: `${DISPLAY_DURATION_MS}ms` }}
          />
        </div>
      </div>
    </div>
  );
};
