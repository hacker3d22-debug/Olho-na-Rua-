import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  MessageCircle,
  Share2,
  Sparkles,
  Store,
} from 'lucide-react';
import {
  getEffectiveBoostTier,
  getSponsorCountdown,
} from '../services/sponsorService';
import { LocalSponsor } from '../types/report';
import {
  getSafeExternalUrl,
  getSocialButtonLabel,
  getSponsorScopePresentation,
  getVideoEmbedInfo,
  isWhatsAppExternalUrl,
} from '../utils/sponsorPresentation';

interface SponsorCardProps {
  sponsor: LocalSponsor;
  onTrackClick?: (sponsor: LocalSponsor) => void;
  onTrackImpression?: (sponsor: LocalSponsor) => void;
}

export const SponsorCard: React.FC<SponsorCardProps> = ({
  sponsor,
  onTrackClick,
  onTrackImpression,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const trackedSponsorIdRef = useRef<string | null>(null);
  const onTrackImpressionRef = useRef(onTrackImpression);
  onTrackImpressionRef.current = onTrackImpression;

  useEffect(() => {
    const node = cardRef.current;
    if (!node || !onTrackImpressionRef.current) return;
    if (trackedSponsorIdRef.current === sponsor.id) return;

    if (typeof IntersectionObserver === 'undefined') {
      trackedSponsorIdRef.current = sponsor.id;
      onTrackImpressionRef.current(sponsor);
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
              if (trackedSponsorIdRef.current !== sponsor.id) {
                trackedSponsorIdRef.current = sponsor.id;
                onTrackImpressionRef.current?.(sponsor);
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
  }, [sponsor]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const shouldShowPublicCountdown = Boolean(sponsor.showCountdown && sponsor.endsAt);

  useEffect(() => {
    if (!shouldShowPublicCountdown) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [shouldShowPublicCountdown, sponsor.id, sponsor.endsAt]);

  const countdown = shouldShowPublicCountdown ? getSponsorCountdown(sponsor, nowMs) : null;
  const trimmedOffer = sponsor.offerText.trim();
  const hasActiveCountdown = Boolean(countdown && countdown.phase === 'until_end');

  const rawActionUrl = getSafeExternalUrl(sponsor.actionUrl);
  const safeWhatsappUrl =
    getSafeExternalUrl(sponsor.whatsappUrl) ??
    (rawActionUrl && isWhatsAppExternalUrl(rawActionUrl) ? rawActionUrl : null);
  const safeWebsiteUrl = getSafeExternalUrl(sponsor.websiteUrl);
  const safeSocialUrl = getSafeExternalUrl(sponsor.socialUrl);

  const knownLinks = new Set(
    [safeWhatsappUrl, safeWebsiteUrl, safeSocialUrl].filter(Boolean) as string[]
  );
  const safeLegacyActionUrl =
    rawActionUrl && !knownLinks.has(rawActionUrl) ? rawActionUrl : null;
  const hasAnyLink = Boolean(
    safeWhatsappUrl || safeWebsiteUrl || safeSocialUrl || safeLegacyActionUrl
  );

  const videoInfo =
    sponsor.mediaType === 'video' ? getVideoEmbedInfo(sponsor.mediaUrl) : null;
  const hasImage =
    sponsor.mediaType === 'image' &&
    Boolean(sponsor.mediaUrl) &&
    (sponsor.mediaUrl!.startsWith('data:image/') ||
      Boolean(getSafeExternalUrl(sponsor.mediaUrl)));

  const [failedLogo, setFailedLogo] = useState(false);
  const [failedImage, setFailedImage] = useState(false);

  useEffect(() => {
    setFailedLogo(false);
    setFailedImage(false);
  }, [sponsor.id, sponsor.logoUrl, sponsor.mediaUrl]);

  const scopeMeta = getSponsorScopePresentation(sponsor);
  const boostTier = getEffectiveBoostTier(sponsor);
  const isBoosted = boostTier !== 'local_standard';

  const hasValidLogo =
    !failedLogo &&
    Boolean(sponsor.logoUrl) &&
    (sponsor.logoUrl!.startsWith('data:image/') || Boolean(getSafeExternalUrl(sponsor.logoUrl)));

  return (
    <aside
      ref={cardRef}
      aria-label={`${scopeMeta.label}: ${sponsor.businessName}`}
      className="rounded-2xl bg-slate-100/80 border border-slate-200/90 p-4 flex flex-col justify-between gap-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {hasValidLogo ? (
            <img
              src={sponsor.logoUrl}
              alt={`Logo ${sponsor.businessName}`}
              referrerPolicy="no-referrer"
              onError={() => setFailedLogo(true)}
              className="w-9 h-9 rounded-xl bg-white border border-slate-200 p-0.5 object-contain shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 text-teal-700">
              {scopeMeta.isBroad ? <Globe size={18} /> : <Store size={18} />}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="text-[11px] font-medium text-slate-500 truncate">
                {scopeMeta.label} · {sponsor.segment}
              </p>
              {isBoosted && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200/80 px-1.5 py-0.5 rounded-md shrink-0">
                  <Sparkles size={10} />
                  Destaque
                </span>
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {sponsor.businessName}
            </h3>
          </div>
        </div>
      </div>

      {hasImage && !failedImage && (
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-white flex items-center justify-center">
          <img
            src={sponsor.mediaUrl}
            alt={`Anúncio ${sponsor.businessName}`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailedImage(true)}
            className="w-full max-h-40 object-contain"
          />
        </div>
      )}

      {videoInfo && (
        <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 aspect-video">
          {videoInfo.kind === 'iframe' ? (
            <iframe
              src={videoInfo.src}
              title={`Vídeo de ${sponsor.businessName}`}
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

      <p className="text-xs leading-relaxed text-slate-600">{sponsor.message}</p>

      {(trimmedOffer || hasActiveCountdown) && (
        <div className="rounded-xl bg-white border border-slate-200/80 px-3 py-2 text-xs text-slate-700 space-y-1.5">
          {trimmedOffer && <div>{trimmedOffer}</div>}
          {hasActiveCountdown && countdown && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold tabular-nums ${
                countdown.isUrgent
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <Clock size={12} className="shrink-0" />
              <span>Oferta encerra em {countdown.compactLabel}</span>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5 min-w-0 flex-1">
          <MapPin size={13} className="shrink-0 text-slate-400" />
          <span className="truncate">
            {sponsor.contactLabel} · {scopeMeta.coverageLabel}
          </span>
        </span>

        {hasAnyLink && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {safeWhatsappUrl && (
              <a
                href={safeWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onTrackClick?.(sponsor)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold transition-colors"
              >
                <MessageCircle size={12} />
                <span>WhatsApp</span>
              </a>
            )}

            {safeWebsiteUrl && (
              <a
                href={safeWebsiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onTrackClick?.(sponsor)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-semibold transition-colors"
              >
                <Globe size={12} className="text-teal-700" />
                <span>Site</span>
              </a>
            )}

            {safeSocialUrl && (
              <a
                href={safeSocialUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onTrackClick?.(sponsor)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-semibold transition-colors"
              >
                <Share2 size={12} className="text-teal-700" />
                <span>{getSocialButtonLabel(safeSocialUrl)}</span>
              </a>
            )}

            {safeLegacyActionUrl && (
              <a
                href={safeLegacyActionUrl}
                target={safeLegacyActionUrl.startsWith('mailto:') ? undefined : '_blank'}
                rel={safeLegacyActionUrl.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
                onClick={() => onTrackClick?.(sponsor)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold transition-colors"
              >
                <span>{safeLegacyActionUrl.startsWith('mailto:') ? 'Anunciar' : 'Saiba mais'}</span>
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
