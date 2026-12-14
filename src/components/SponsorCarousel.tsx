import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { LocalSponsor } from '../types/report';
import { SponsorCard } from './SponsorCard';

interface SponsorCarouselProps {
  sponsors: LocalSponsor[];
  initialIndex?: number;
  autoPlayMs?: number;
  onTrackClick?: (sponsor: LocalSponsor) => void;
  onTrackImpression?: (sponsor: LocalSponsor) => void;
}

export const SponsorCarousel: React.FC<SponsorCarouselProps> = ({
  sponsors,
  initialIndex = 0,
  autoPlayMs = 6000,
  onTrackClick,
  onTrackImpression,
}) => {
  const safeInitial =
    sponsors.length > 0 ? ((initialIndex % sponsors.length) + sponsors.length) % sponsors.length : 0;

  const [currentIndex, setCurrentIndex] = useState(safeInitial);
  const [isPaused, setIsPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const sponsorIdsKey = sponsors.map((s) => s.id).join('|');

  useEffect(() => {
    setCurrentIndex((prev) => {
      if (sponsors.length === 0) return 0;
      if (prev >= sponsors.length) return 0;
      return prev;
    });
  }, [sponsors.length, sponsorIdsKey]);

  useEffect(() => {
    if (sponsors.length <= 1 || isPaused) return;

    const timer = window.setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % sponsors.length);
    }, autoPlayMs);

    return () => window.clearInterval(timer);
  }, [sponsors.length, isPaused, autoPlayMs]);

  if (sponsors.length === 0) return null;

  const activeSponsor = sponsors[currentIndex % sponsors.length] ?? sponsors[0];

  const handlePrev = () => {
    setCurrentIndex((prev) => (prev - 1 + sponsors.length) % sponsors.length);
  };

  const handleNext = () => {
    setCurrentIndex((prev) => (prev + 1) % sponsors.length);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (sponsors.length <= 1) return;
    touchStartX.current = e.touches[0]?.clientX ?? null;
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (sponsors.length <= 1) return;
    const startX = touchStartX.current;
    const endX = e.changedTouches[0]?.clientX;
    touchStartX.current = null;

    if (startX !== null && typeof endX === 'number') {
      const delta = endX - startX;
      if (delta > 45) {
        handlePrev();
      } else if (delta < -45) {
        handleNext();
      }
    }
    setIsPaused(false);
  };

  return (
    <div
      className="relative group"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onFocusCapture={() => setIsPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsPaused(false);
        }
      }}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      aria-roledescription={sponsors.length > 1 ? 'carousel' : undefined}
      aria-label="Anunciantes locais"
    >
      <SponsorCard
        key={activeSponsor.id}
        sponsor={activeSponsor}
        onTrackClick={onTrackClick}
        onTrackImpression={onTrackImpression}
      />

      {sponsors.length > 1 && (
        <div className="mt-2 flex items-center justify-between px-1">
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Selecionar anunciante">
            {sponsors.map((sponsor, idx) => {
              const isActive = idx === currentIndex % sponsors.length;
              return (
                <button
                  key={sponsor.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Ver anúncio ${idx + 1} de ${sponsors.length}: ${sponsor.businessName}`}
                  onClick={() => setCurrentIndex(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    isActive
                      ? 'w-5 bg-teal-700'
                      : 'w-1.5 bg-slate-300 hover:bg-slate-400'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[11px] font-medium text-slate-500 tabular-nums mr-1">
              {(currentIndex % sponsors.length) + 1}/{sponsors.length}
            </span>
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Anúncio anterior"
              className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="Próximo anúncio"
              className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center transition-colors"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
