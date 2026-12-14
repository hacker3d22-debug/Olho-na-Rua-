import React, { useEffect, useRef, useState } from 'react';
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  MessageCircle,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { getSponsorCountdown } from '../services/sponsorService';
import { LocalSponsor } from '../types/report';
import {
  getBrandInitials,
  getSafeExternalUrl,
  getSocialButtonLabel,
  getVideoEmbedInfo,
  isWhatsAppExternalUrl,
} from '../utils/sponsorPresentation';

interface OfficialSponsorShowcaseProps {
  sponsors: LocalSponsor[];
  cityName: string;
  variant?: 'hero' | 'compact';
  autoPlayMs?: number;
  onTrackClick?: (sponsor: LocalSponsor) => void;
  onTrackImpression?: (sponsor: LocalSponsor) => void;
}

export const OfficialSponsorShowcase: React.FC<OfficialSponsorShowcaseProps> = ({
  sponsors,
  cityName,
  variant = 'hero',
  autoPlayMs = 7000,
  onTrackClick,
  onTrackImpression,
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [failedImageIds, setFailedImageIds] = useState<Record<string, boolean>>({});
  const [failedLogoIds, setFailedLogoIds] = useState<Record<string, boolean>>({});
  const [imageAspectById, setImageAspectById] = useState<Record<string, number>>({});
  const containerRef = useRef<HTMLElement | null>(null);
  const trackedIdsRef = useRef<Set<string>>(new Set());
  const onTrackImpressionRef = useRef(onTrackImpression);
  const touchStartX = useRef<number | null>(null);
  onTrackImpressionRef.current = onTrackImpression;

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

  const activeSponsor =
    sponsors.length > 0 ? sponsors[currentIndex % sponsors.length] ?? sponsors[0] : undefined;

  const shouldShowCountdown = Boolean(activeSponsor?.showCountdown && activeSponsor?.endsAt);

  useEffect(() => {
    if (!shouldShowCountdown) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [shouldShowCountdown, activeSponsor?.id, activeSponsor?.endsAt]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || !activeSponsor || !onTrackImpressionRef.current) return;
    const targetSponsor = activeSponsor;
    if (trackedIdsRef.current.has(targetSponsor.id)) return;

    if (typeof IntersectionObserver === 'undefined') {
      trackedIdsRef.current.add(targetSponsor.id);
      onTrackImpressionRef.current(targetSponsor);
      return;
    }

    let dwellTimer: number | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.4) {
          if (dwellTimer === null) {
            dwellTimer = window.setTimeout(() => {
              if (!trackedIdsRef.current.has(targetSponsor.id)) {
                trackedIdsRef.current.add(targetSponsor.id);
                onTrackImpressionRef.current?.(targetSponsor);
              }
              observer.disconnect();
            }, 900);
          }
        } else if (dwellTimer !== null) {
          window.clearTimeout(dwellTimer);
          dwellTimer = null;
        }
      },
      { threshold: [0.4] }
    );

    observer.observe(node);

    return () => {
      if (dwellTimer !== null) window.clearTimeout(dwellTimer);
      observer.disconnect();
    };
  }, [activeSponsor]);

  if (!activeSponsor) return null;

  const handlePrev = () => {
    setCurrentIndex((prev) => (prev - 1 + sponsors.length) % sponsors.length);
  };

  const handleNext = () => {
    setCurrentIndex((prev) => (prev + 1) % sponsors.length);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (sponsors.length <= 1) return;
    touchStartX.current = e.touches[0]?.clientX ?? null;
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (sponsors.length <= 1) return;
    const startX = touchStartX.current;
    const endX = e.changedTouches[0]?.clientX;
    touchStartX.current = null;
    if (startX !== null && typeof endX === 'number') {
      const delta = endX - startX;
      if (delta > 45) handlePrev();
      else if (delta < -45) handleNext();
    }
    setIsPaused(false);
  };

  const countdown = shouldShowCountdown ? getSponsorCountdown(activeSponsor, nowMs) : null;
  const hasActiveCountdown = Boolean(countdown && countdown.phase === 'until_end');
  const trimmedOffer = activeSponsor.offerText.trim();

  const rawActionUrl = getSafeExternalUrl(activeSponsor.actionUrl);
  const safeWhatsappUrl =
    getSafeExternalUrl(activeSponsor.whatsappUrl) ??
    (rawActionUrl && isWhatsAppExternalUrl(rawActionUrl) ? rawActionUrl : null);
  const safeWebsiteUrl = getSafeExternalUrl(activeSponsor.websiteUrl);
  const safeSocialUrl = getSafeExternalUrl(activeSponsor.socialUrl);

  const knownLinks = new Set(
    [safeWhatsappUrl, safeWebsiteUrl, safeSocialUrl].filter(Boolean) as string[]
  );
  const safeLegacyActionUrl =
    rawActionUrl && !knownLinks.has(rawActionUrl) ? rawActionUrl : null;
  const hasAnyLink = Boolean(
    safeWhatsappUrl || safeWebsiteUrl || safeSocialUrl || safeLegacyActionUrl
  );

  const videoInfo =
    activeSponsor.mediaType === 'video' ? getVideoEmbedInfo(activeSponsor.mediaUrl) : null;
  const hasImageUrl =
    activeSponsor.mediaType === 'image' &&
    Boolean(activeSponsor.mediaUrl) &&
    (activeSponsor.mediaUrl!.startsWith('data:image/') ||
      Boolean(getSafeExternalUrl(activeSponsor.mediaUrl)));
  const showImage = hasImageUrl && !failedImageIds[activeSponsor.id];
  const hasMedia = Boolean(showImage || videoInfo);

  const hasLogoUrl =
    Boolean(activeSponsor.logoUrl) &&
    (activeSponsor.logoUrl!.startsWith('data:image/') ||
      Boolean(getSafeExternalUrl(activeSponsor.logoUrl)));
  const showLogo = hasLogoUrl && !failedLogoIds[activeSponsor.id];

  const initials = getBrandInitials(activeSponsor.businessName);

  const trimmedContact = activeSponsor.contactLabel.trim();
  const effectiveScope = activeSponsor.scopeType ?? 'city';
  const supportSubtitle =
    effectiveScope === 'neighborhood' && activeSponsor.neighborhood.trim()
      ? `Apoia ${cityName} · ${activeSponsor.neighborhood.trim()}`
      : effectiveScope === 'national' && !activeSponsor.targetStateUFs?.length
      ? `Apoia ${cityName} · Todo o Brasil`
      : `Apoia ${cityName}`;

  const imageRatio = imageAspectById[activeSponsor.id];
  const isCompactSquareImage = Boolean(
    showImage && typeof imageRatio === 'number' && imageRatio < 1.45
  );

  const renderBrandLogo = (sizeClass = 'w-11 h-11 sm:w-12 sm:h-12') =>
    showLogo ? (
      <div
        className={`${sizeClass} rounded-xl border border-amber-200/85 bg-white p-0.5 shrink-0 flex items-center justify-center overflow-hidden shadow-2xs`}
      >
        <img
          src={activeSponsor.logoUrl}
          alt={`Logo ${activeSponsor.businessName}`}
          referrerPolicy="no-referrer"
          onError={() =>
            setFailedLogoIds((prev) => ({ ...prev, [activeSponsor.id]: true }))
          }
          className="w-full h-full object-contain rounded-[10px]"
        />
      </div>
    ) : (
      <div
        className={`${sizeClass} rounded-xl border border-amber-200/90 bg-gradient-to-br from-amber-50 to-white text-amber-900 font-bold text-xs sm:text-sm tracking-tight flex items-center justify-center shrink-0 shadow-2xs`}
      >
        {initials}
      </div>
    );

  const renderActionButtons = (compactHeight = false) => {
    if (!hasAnyLink) return null;
    const btnHeight = compactHeight ? 'min-h-[44px] sm:min-h-[38px]' : 'min-h-[44px]';
    return (
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        {safeWhatsappUrl && (
          <a
            href={safeWhatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onTrackClick?.(activeSponsor)}
            className={`${btnHeight} inline-flex items-center gap-1.5 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors whitespace-nowrap`}
          >
            <MessageCircle size={13} />
            <span>WhatsApp</span>
          </a>
        )}
        {safeWebsiteUrl && (
          <a
            href={safeWebsiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onTrackClick?.(activeSponsor)}
            className={`${btnHeight} inline-flex items-center gap-1.5 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-amber-300 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap`}
          >
            <Globe size={13} className="text-teal-700" />
            <span>Site</span>
          </a>
        )}
        {safeSocialUrl && (
          <a
            href={safeSocialUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onTrackClick?.(activeSponsor)}
            className={`${btnHeight} inline-flex items-center gap-1.5 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-amber-300 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap`}
          >
            <Share2 size={13} className="text-teal-700" />
            <span>{getSocialButtonLabel(safeSocialUrl)}</span>
          </a>
        )}
        {safeLegacyActionUrl && (
          <a
            href={safeLegacyActionUrl}
            target={safeLegacyActionUrl.startsWith('mailto:') ? undefined : '_blank'}
            rel={
              safeLegacyActionUrl.startsWith('mailto:') ? undefined : 'noopener noreferrer'
            }
            onClick={() => onTrackClick?.(activeSponsor)}
            className={`${btnHeight} inline-flex items-center gap-1.5 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap`}
          >
            <span>
              {safeLegacyActionUrl.startsWith('mailto:') ? 'Anunciar' : 'Saiba mais'}
            </span>
            <ExternalLink size={12} />
          </a>
        )}
      </div>
    );
  };

  if (variant === 'compact') {
    return (
      <section
        ref={containerRef}
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        aria-label={`Patrocinador Oficial de ${cityName}: ${activeSponsor.businessName}`}
        className="rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50/45 via-white to-teal-50/25 p-3.5 sm:p-4 shadow-xs space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900 min-w-0">
            <Award size={13} className="text-amber-700 shrink-0" />
            <span className="truncate">
              Patrocinador Oficial · {activeSponsor.segment}
            </span>
          </div>
          {sponsors.length > 1 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                {(currentIndex % sponsors.length) + 1}/{sponsors.length}
              </span>
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Patrocinador oficial anterior"
                className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Próximo patrocinador oficial"
                className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {renderBrandLogo('w-11 h-11')}
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {activeSponsor.businessName}
                </h3>
                <ShieldCheck size={14} className="text-emerald-700 shrink-0" />
              </div>
              <p className="text-xs text-slate-600 leading-snug line-clamp-2">
                {activeSponsor.message}
              </p>
              {trimmedOffer && (
                <p className="text-[11px] font-medium text-amber-900 truncate">{trimmedOffer}</p>
              )}
            </div>
          </div>

          {renderActionButtons(true)}
        </div>
      </section>
    );
  }

  return (
    <section
      ref={containerRef}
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
      aria-label={`Patrocinador Oficial: ${activeSponsor.businessName}`}
      className="rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50/45 via-white to-emerald-50/25 p-3.5 sm:px-5 sm:py-3.5 shadow-xs"
    >
      <div className="space-y-2.5">
        <div
          className={`flex gap-3 ${
            isCompactSquareImage
              ? 'flex-row items-center justify-between'
              : 'flex-col md:flex-row md:items-center justify-between md:gap-5'
          }`}
        >
          {/* Main Brand + Copy (and on Desktop/wide layout, contact + CTA) */}
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                {renderBrandLogo('w-11 h-11 sm:w-12 sm:h-12')}
                <div className="min-w-0">
                  <p className="flex items-center gap-1 text-[11px] font-semibold text-amber-900 truncate">
                    <Award size={12} className="text-amber-700 shrink-0" />
                    <span className="truncate">
                      Patrocinador Oficial · {activeSponsor.segment}
                    </span>
                  </p>
                  <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                    <h2 className="text-[15px] sm:text-base font-bold text-slate-900 tracking-tight truncate">
                      {activeSponsor.businessName}
                    </h2>
                    <ShieldCheck
                      size={15}
                      className="text-emerald-700 shrink-0"
                      aria-label="Patrocinador Oficial verificado"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">{supportSubtitle}</p>
                </div>
              </div>

              {sponsors.length > 1 && (
                <div className="flex items-center gap-1 shrink-0 pt-0.5">
                  <span className="text-[11px] font-medium text-slate-500 tabular-nums mr-0.5">
                    {(currentIndex % sponsors.length) + 1}/{sponsors.length}
                  </span>
                  <button
                    type="button"
                    onClick={handlePrev}
                    aria-label="Patrocinador oficial anterior"
                    className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={handleNext}
                    aria-label="Próximo patrocinador oficial"
                    className="w-8 h-8 sm:w-7 sm:h-7 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>

            <p className="text-xs sm:text-[13px] text-slate-700 leading-snug line-clamp-2">
              {activeSponsor.message}
            </p>

            {(trimmedOffer || hasActiveCountdown) && (
              <div className="rounded-xl bg-amber-50/60 border border-amber-200/75 px-3 py-1.5 text-[11px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
                {trimmedOffer && <span className="font-medium">{trimmedOffer}</span>}
                {hasActiveCountdown && countdown && (
                  <span
                    className={`inline-flex items-center gap-1 font-semibold tabular-nums ${
                      countdown.isUrgent ? 'text-red-700' : 'text-amber-900'
                    }`}
                  >
                    <Clock size={11} className="shrink-0" />
                    <span>Encerra em {countdown.compactLabel}</span>
                  </span>
                )}
              </div>
            )}

            {/* Desktop inline contact & buttons for wide/text-only cards */}
            {!isCompactSquareImage && (trimmedContact || hasAnyLink) && (
              <div className="hidden md:flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {trimmedContact && (
                  <span className="flex items-center gap-1 text-[11px] text-slate-500 min-w-0">
                    <MapPin size={12} className="text-amber-700/80 shrink-0" />
                    <span className="truncate">{trimmedContact}</span>
                  </span>
                )}
                {renderActionButtons(true)}
              </div>
            )}
          </div>

          {/* Media Preview: compact square side-by-side on mobile/PC, or wide banner/video on right on PC */}
          {hasMedia && (
            <div
              className={
                isCompactSquareImage
                  ? 'shrink-0 self-center'
                  : 'w-full md:w-52 lg:w-60 shrink-0 flex justify-center md:justify-end'
              }
            >
              {showImage && (
                <div className="inline-flex items-center justify-center rounded-xl overflow-hidden border border-amber-200/75 bg-white max-w-full">
                  <img
                    src={activeSponsor.mediaUrl}
                    alt={`Vitrine oficial ${activeSponsor.businessName}`}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        const ratio = img.naturalWidth / img.naturalHeight;
                        setImageAspectById((prev) =>
                          prev[activeSponsor.id] === ratio
                            ? prev
                            : { ...prev, [activeSponsor.id]: ratio }
                        );
                      }
                    }}
                    onError={() =>
                      setFailedImageIds((prev) => ({ ...prev, [activeSponsor.id]: true }))
                    }
                    className={
                      isCompactSquareImage
                        ? 'w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28 object-contain block'
                        : 'max-h-24 sm:max-h-28 md:max-h-[116px] lg:max-h-[124px] w-auto max-w-full object-contain block'
                    }
                  />
                </div>
              )}

              {videoInfo && (
                <div className="w-full h-28 sm:h-32 md:h-[116px] lg:h-[124px] rounded-xl overflow-hidden border border-amber-200/75 bg-slate-950">
                  {videoInfo.kind === 'iframe' ? (
                    <iframe
                      src={videoInfo.src}
                      title={`Vídeo oficial de ${activeSponsor.businessName}`}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="w-full h-full border-0"
                    />
                  ) : (
                    <video
                      src={videoInfo.src}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Contact + CTA bar: always anchors the base on mobile, and across full width for compact square cards */}
        {(trimmedContact || hasAnyLink) && (
          <div
            className={`${
              isCompactSquareImage ? 'flex' : 'flex md:hidden'
            } flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-amber-200/45`}
          >
            {trimmedContact ? (
              <span className="flex items-center gap-1 text-[11px] text-slate-500 min-w-0">
                <MapPin size={12} className="text-amber-700/80 shrink-0" />
                <span className="truncate">{trimmedContact}</span>
              </span>
            ) : (
              <span />
            )}
            {renderActionButtons(true)}
          </div>
        )}
      </div>
    </section>
  );
};
