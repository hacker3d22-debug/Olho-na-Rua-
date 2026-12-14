import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  MapPin,
  Maximize2,
  MessageSquare,
  Share2,
  ThumbsUp,
} from 'lucide-react';
import {
  CATEGORY_MAP,
  formatDateBR,
  getDaysOpen,
  isUtilityOutageCategory,
  OUTAGE_COVERAGE_MAP,
  STATUS_META,
  URGENCY_META,
} from '../constants/categories';
import { getReportAffectedStreetsCount } from '../services/storageService';
import { CivicReport } from '../types/report';
import { getPublicAppOrigin } from '../utils/shareApp';
import { formatApproximateDistance } from '../utils/searchFilter';
import { CategoryIcon } from './CategoryIcon';
import { UserAvatar } from './UserAvatar';
import { VerifiedBadgePill } from './VerifiedBadgePill';
import { useLiveVerifiedBadge } from '../hooks/useLiveVerifiedBadge';

interface ReportCardProps {
  report: CivicReport;
  currentUserId?: string;
  isConfirmed: boolean;
  isConfirming?: boolean;
  showCityName?: boolean;
  distanceMeters?: number | null;
  onToggleConfirm: (reportId: string) => void;
  onOpenDetail: (report: CivicReport) => void;
}

const normalizeComparableText = (value?: string): string =>
  (value || '').trim().replace(/\s+/g, ' ').toLowerCase();

export const ReportCard: React.FC<ReportCardProps> = ({
  report,
  currentUserId,
  isConfirmed,
  isConfirming = false,
  showCityName = false,
  distanceMeters = null,
  onToggleConfirm,
  onOpenDetail,
}) => {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [isDescExpanded, setIsDescExpanded] = useState(false);
  const [hasDescOverflow, setHasDescOverflow] = useState(false);
  const descRef = useRef<HTMLParagraphElement | null>(null);

  const cleanDescription = report.description?.trim() || '';
  const showDescription =
    Boolean(cleanDescription) &&
    normalizeComparableText(cleanDescription) !== normalizeComparableText(report.title);

  useEffect(() => {
    setPhotoFailed(false);
    setIsDescExpanded(false);
  }, [report.id, report.photoUrl, cleanDescription]);

  useEffect(() => {
    const el = descRef.current;
    if (!el || isDescExpanded || !showDescription) return;

    const measureOverflow = () => {
      setHasDescOverflow(el.scrollHeight > el.clientHeight + 2);
    };

    measureOverflow();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureOverflow);
    observer.observe(el);
    return () => observer.disconnect();
  }, [cleanDescription, isDescExpanded, showDescription]);

  const isAuthor = Boolean(
    currentUserId && report.authorId && currentUserId === report.authorId
  );
  const categoryMeta = CATEGORY_MAP[report.category];
  const urgencyMeta = URGENCY_META[report.urgency];
  const statusMeta = STATUS_META[report.status];
  const daysOpen = getDaysOpen(report.createdAt, report.resolution?.resolvedAt);
  const isOutageCategory = isUtilityOutageCategory(report.category);
  const isWaterOutage = report.category === 'Sem Água';
  const isFloodOutage = report.category === 'Alagamento';
  const outageStreetsCount = isOutageCategory
    ? getReportAffectedStreetsCount(report)
    : 0;
  const outageCoverageLabel =
    isOutageCategory && report.outageCoverage
      ? OUTAGE_COVERAGE_MAP[report.outageCoverage]?.shortLabel
      : undefined;
  const authorDisplayName = (report.authorName || '').trim() || 'Morador(a)';
  const showPhoto = Boolean(report.photoUrl && !photoFailed);
  const isResolvedLocked = report.status === 'Resolvido' && !report.isSeed;
  const distanceLabel = formatApproximateDistance(distanceMeters ?? null);
  const liveAuthorBadge = useLiveVerifiedBadge({
    uid: report.authorId,
    cityId: report.cityId,
    isOfficial: report.authorIsOfficial,
    badgeType: report.authorBadgeType,
    label: report.authorOfficialRole,
    isSeed: report.isSeed,
  });

  const shortAgeLabel =
    report.status === 'Resolvido'
      ? `Solucionado em ${daysOpen} ${daysOpen === 1 ? 'dia' : 'dias'}`
      : daysOpen === 0
      ? 'Hoje'
      : daysOpen === 1
      ? 'Há 1 dia'
      : `Há ${daysOpen} dias`;

  const statusBadgeStyle =
    report.status === 'Resolvido'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
      : report.status === 'Aguardando confirmação'
      ? 'bg-sky-50 border-sky-200 text-sky-800'
      : 'bg-amber-50 border-amber-200 text-amber-800';

  const statusBadgeShortLabel =
    report.status === 'Aguardando confirmação' ? 'Aguardando' : statusMeta.label;

  const renderStatusIcon = () => {
    if (report.status === 'Resolvido') {
      return <CheckCircle2 size={12} className="text-emerald-700 shrink-0" />;
    }
    if (report.status === 'Aguardando confirmação') {
      return <Clock size={12} className="text-sky-700 shrink-0" />;
    }
    return <AlertTriangle size={12} className="text-amber-700 shrink-0" />;
  };

  const handleShareQuick = async () => {
    const shareUrlObj = new URL(`${getPublicAppOrigin()}/`);
    shareUrlObj.searchParams.set('city', report.cityId);
    shareUrlObj.searchParams.set('report', report.id);
    const shareUrl = shareUrlObj.toString();

    const shareText = [
      `📍 *Olho na Rua — ${report.cityName} - ${report.cityState}*`,
      `⚠️ ${report.title} (${report.category})`,
      `📌 ${report.address} · Bairro ${report.neighborhood}`,
      `👥 ${report.confirmations} ${report.confirmations === 1 ? 'apoio' : 'apoios'}`,
      `🔗 ${shareUrl}`,
    ].join('\n');

    try {
      if (navigator.share) {
        await navigator.share({
          title: `Olho na Rua: ${report.title}`,
          text: shareText,
          url: shareUrl,
        });
        setShareCopied(true);
      } else {
        await navigator.clipboard.writeText(shareText);
        setShareCopied(true);
      }
    } catch {
      try {
        await navigator.clipboard.writeText(shareText);
        setShareCopied(true);
      } catch {
        // Ignore if user cancelled native share or clipboard denied
      }
    }

    window.setTimeout(() => setShareCopied(false), 2000);
  };

  return (
    <article className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between transition-shadow duration-150 hover:shadow-md hover:shadow-slate-900/5">
      <div>
        {/* Compact Author Header + Top-Right Status Badge */}
        <div className="px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenDetail(report)}
            className="flex items-center gap-2 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-lg"
          >
            <UserAvatar src={report.authorPhotoUrl} name={authorDisplayName} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="text-xs font-semibold text-slate-900 truncate leading-tight">
                  {authorDisplayName}
                </p>
                {liveAuthorBadge.isOfficial && (
                  <VerifiedBadgePill
                    badgeType={liveAuthorBadge.badgeType}
                    label={liveAuthorBadge.label}
                    size="xs"
                  />
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate leading-tight mt-0.5 tabular-nums">
                {formatDateBR(report.createdAt)} · {shortAgeLabel}
                {report.editedAt ? ' · Editado' : ''}
              </p>
            </div>
          </button>

          <span
            title={statusMeta.label}
            className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold leading-tight ${statusBadgeStyle}`}
          >
            {renderStatusIcon()}
            <span>{statusBadgeShortLabel}</span>
          </span>
        </div>

        {/* Featured Full-Width 16:9 Photo (only rendered when image exists) */}
        {showPhoto && (
          <button
            type="button"
            onClick={() => onOpenDetail(report)}
            aria-label={`Abrir detalhes e foto de ${report.title}`}
            className="relative block w-full aspect-[16/9] bg-slate-100 overflow-hidden group focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
          >
            <img
              src={report.photoUrl}
              alt={report.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setPhotoFailed(true)}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
            <span
              aria-hidden="true"
              className="absolute bottom-2 right-2 w-7 h-7 rounded-lg bg-slate-950/65 text-white flex items-center justify-center backdrop-blur-[2px] shadow-xs"
            >
              <Maximize2 size={13} />
            </span>
          </button>
        )}

        {/* Clean Text Body: Category + Title + Expandable Description ('ver mais') + Address */}
        <div className={`px-3.5 sm:px-4 pb-3 space-y-1.5 ${showPhoto ? 'pt-3' : 'pt-1'}`}>
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 min-w-0">
              <CategoryIcon
                category={report.category}
                size={13}
                className={`${categoryMeta.iconTextClass} shrink-0`}
              />
              <span className="font-semibold text-slate-700 truncate">
                {report.category}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className={`font-semibold tabular-nums ${urgencyMeta.textClass}`}>
              {report.urgency}
            </span>
            {showCityName && report.cityName && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-teal-800 font-medium truncate">
                  {report.cityName}
                  {report.cityState ? ` - ${report.cityState}` : ''}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenDetail(report)}
            className="block w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-md"
          >
            <h3 className="text-[15px] sm:text-base font-bold text-slate-900 leading-snug line-clamp-2 hover:text-teal-900 transition-colors">
              {report.title}
            </h3>
          </button>

          {showDescription && (
            <div>
              <p
                ref={descRef}
                className={`text-xs sm:text-[13px] text-slate-600 leading-relaxed ${
                  isDescExpanded ? 'whitespace-pre-line' : 'line-clamp-2'
                }`}
              >
                {cleanDescription}
              </p>
              {(hasDescOverflow || isDescExpanded) && (
                <button
                  type="button"
                  onClick={() => setIsDescExpanded((prev) => !prev)}
                  className="mt-0.5 text-xs font-semibold text-teal-700 hover:text-teal-900 focus:outline-none focus-visible:underline"
                >
                  {isDescExpanded ? 'ver menos' : 'ver mais'}
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 min-w-0 text-xs text-slate-500 pt-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <MapPin size={13} className="text-slate-400 shrink-0" />
              <span className="truncate">
                {report.address} · Bairro {report.neighborhood}
              </span>
            </div>
            {distanceLabel && (
              <span className="shrink-0 text-[11px] font-semibold text-teal-800 tabular-nums whitespace-nowrap">
                {distanceLabel}
              </span>
            )}
          </div>

          {isOutageCategory && report.status !== 'Resolvido' && (
            <div
              className={`text-[11px] font-medium truncate ${
                isWaterOutage
                  ? 'text-sky-800'
                  : isFloodOutage
                    ? 'text-teal-800'
                    : 'text-amber-800'
              }`}
            >
              {isWaterOutage ? '💧' : isFloodOutage ? '🌊' : '⚡'} {outageStreetsCount}{' '}
              {outageStreetsCount === 1 ? 'rua afetada' : 'ruas afetadas'}
              {outageCoverageLabel ? ` · ${outageCoverageLabel}` : ''}
            </div>
          )}

          {!report.photoUrl && report.mediaArchivedAt && (
            <p className="text-[11px] text-slate-400 italic">
              Foto arquivada após período de resolução
            </p>
          )}

          {isAuthor && report.status === 'Aguardando confirmação' && (
            <button
              type="button"
              onClick={() => onOpenDetail(report)}
              className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
            >
              <CheckCircle2 size={13} className="shrink-0" />
              <span>Solução enviada · Confirmar</span>
            </button>
          )}
        </div>
      </div>

      {/* Balanced Card Footer Actions: Confirm + Comments + Share */}
      <div className="px-3 sm:px-3.5 py-2 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-1.5">
        <button
          type="button"
          disabled={isResolvedLocked || isConfirming}
          onClick={() => onToggleConfirm(report.id)}
          aria-pressed={isConfirmed}
          aria-busy={isConfirming}
          className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold transition-all duration-150 flex items-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums active:scale-[0.97] ${
            isResolvedLocked
              ? 'disabled:opacity-75 disabled:cursor-default'
              : 'disabled:cursor-wait'
          } ${
            isConfirmed
              ? 'bg-teal-700 text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-800 hover:bg-slate-100'
          }`}
        >
          <ThumbsUp size={14} className={isConfirmed ? 'fill-white/20' : 'text-teal-700'} />
          <span>
            {isResolvedLocked
              ? 'Apoios'
              : isConfirmed
              ? 'Confirmado'
              : 'Também me afeta'}
          </span>
          <span className="font-mono text-[11px] opacity-90">{report.confirmations}</span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onOpenDetail(report)}
            aria-label={`Ver ${report.commentsCount ?? report.comments.length} comentários`}
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/60 transition-colors flex items-center justify-center gap-1.5 tabular-nums"
          >
            <MessageSquare size={15} />
            <span>{report.commentsCount ?? report.comments.length}</span>
          </button>

          <button
            type="button"
            onClick={handleShareQuick}
            aria-label="Compartilhar ocorrência"
            title="Compartilhar cobrança"
            className={`min-h-[40px] min-w-[40px] px-2.5 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1 whitespace-nowrap ${
              shareCopied
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            {shareCopied ? (
              <>
                <Check size={14} className="shrink-0" />
                <span className="text-[11px]">Copiado</span>
              </>
            ) : (
              <Share2 size={15} />
            )}
          </button>
        </div>
      </div>
    </article>
  );
};
