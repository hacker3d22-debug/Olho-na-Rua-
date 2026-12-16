import React from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  Heart,
  HeartHandshake,
  MapPin,
  Megaphone,
  MessageSquare,
  PawPrint,
  Share2,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import { formatDateBR } from '../constants/categories';
import {
  PET_AGE_LABELS,
  PET_POST_TYPE_META,
  PET_RESCUE_SITUATION_MAP,
  PET_SIZE_LABELS,
  PET_SPECIES_LABELS,
  PET_STATUS_META,
} from '../constants/pets';
import { isClosedPetStatus } from '../constants/pets';
import { isPetPostExpired } from '../services/petService';
import { PetPost } from '../types/report';
import { ResilientImage } from './ResilientImage';
import { UserAvatar } from './UserAvatar';
import { VerifiedBadgePill } from './VerifiedBadgePill';
import { useLiveVerifiedBadge } from '../hooks/useLiveVerifiedBadge';

interface PetPostCardProps {
  post: PetPost;
  isSupported?: boolean;
  showCityState?: boolean;
  onToggleSupport?: (post: PetPost) => void;
  onOpenDetail: (post: PetPost) => void;
}

export const PetPostCard: React.FC<PetPostCardProps> = ({
  post,
  isSupported = false,
  showCityState = false,
  onToggleSupport,
  onOpenDetail,
}) => {
  const isClosed = isClosedPetStatus(post.status);
  const supportCount = post.supportCount ?? 0;
  const shareCount = post.shareCount ?? 0;
  const supportLabel = isClosed
    ? 'Apoios'
    : post.postType === 'adoption'
    ? isSupported
      ? 'Apoiado'
      : 'Apoiar'
    : isSupported
    ? 'Reforçado'
    : 'Reforçar';

  const typeMeta = PET_POST_TYPE_META[post.postType];
  const statusMeta = PET_STATUS_META[post.status];
  const situationMeta =
    post.postType === 'rescue' && post.situation
      ? PET_RESCUE_SITUATION_MAP[post.situation]
      : undefined;
  const expired = isPetPostExpired(post);
  const authorDisplayName = (post.authorName || '').trim() || 'Morador(a)';
  const liveAuthorBadge = useLiveVerifiedBadge({
    uid: post.authorId,
    cityId: post.cityId,
    isOfficial: post.authorIsOfficial,
    badgeType: post.authorBadgeType,
    label: post.authorOfficialRole,
  });

  const profileLine = [
    PET_SPECIES_LABELS[post.species],
    PET_SIZE_LABELS[post.size],
    PET_AGE_LABELS[post.ageGroup],
  ].join(' · ');

  const healthNotes = [
    post.vaccinated ? 'Vacinado' : null,
    post.neutered ? 'Castrado' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <article className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col justify-between transition-shadow duration-150 hover:shadow-md hover:shadow-slate-900/5">
      <div>
        {/* Author header */}
        <button
          type="button"
          onClick={() => onOpenDetail(post)}
          className="w-full text-left px-4 py-3 flex items-center justify-between gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <UserAvatar src={post.authorPhotoUrl} name={authorDisplayName} size="sm" />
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
              <p className="text-[11px] text-slate-500 truncate leading-tight mt-0.5">
                {formatDateBR(post.createdAt)}
                {post.editedAt ? ' · Editado' : ''}
              </p>
            </div>
          </div>

          <span
            className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold whitespace-nowrap ${typeMeta.badgeClass}`}
          >
            {post.postType === 'adoption' ? (
              <HeartHandshake size={12} className="shrink-0" />
            ) : (
              <Siren size={12} className="shrink-0" />
            )}
            <span>{typeMeta.shortLabel}</span>
          </span>
        </button>

        {/* Animal Photo */}
        <div className="relative bg-slate-100">
          {post.photoUrl ? (
            <ResilientImage
              src={post.photoUrl}
              alt={post.title}
              containerClassName="relative w-full aspect-[4/3]"
              className="w-full h-full object-cover bg-slate-100"
              ariaLabel={`Abrir detalhes e foto de ${post.title}`}
              onImageClick={() => onOpenDetail(post)}
            />
          ) : post.mediaArchivedAt ? (
            <button
              type="button"
              onClick={() => onOpenDetail(post)}
              className="w-full aspect-[4/3] bg-slate-100 flex flex-col items-center justify-center gap-1.5 text-slate-400 px-4 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
            >
              <Archive size={28} className="text-slate-400" />
              <span className="text-xs font-medium text-slate-500">
                Foto arquivada após conclusão
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenDetail(post)}
              className="w-full aspect-[4/3] bg-slate-100 flex flex-col items-center justify-center gap-2 text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
            >
              <PawPrint size={32} />
              <span className="text-xs font-medium text-slate-500">Sem foto disponível</span>
            </button>
          )}

          {expired && (
            <span className="pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-950/80 text-white text-[11px] font-semibold">
              <Clock size={12} />
              <span>Aguardando renovação</span>
            </span>
          )}
        </div>

        {/* Card Body */}
        <button
          type="button"
          onClick={() => onOpenDetail(post)}
          className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-inset"
        >
          <div className="p-4 pb-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-medium text-slate-700 truncate">{profileLine}</span>
              {situationMeta && (
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${situationMeta.badgeClass}`}
                >
                  {situationMeta.label}
                </span>
              )}
            </div>

            <h3 className="text-[15px] font-semibold text-slate-900 leading-snug line-clamp-2">
              {post.title}
            </h3>

            {post.description && (
              <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                {post.description}
              </p>
            )}

            {post.postType === 'adoption' && healthNotes && (
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-teal-800 pt-0.5">
                <ShieldCheck size={13} className="text-teal-700 shrink-0" />
                <span>{healthNotes}</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 min-w-0 text-xs text-slate-500 pt-0.5">
              <MapPin size={13} className="text-slate-400 shrink-0" />
              <span className="truncate">
                {showCityState && post.cityName ? (
                  <>
                    <span className="font-medium text-teal-800">
                      {post.cityName}
                      {post.cityState ? ` - ${post.cityState}` : ''}
                    </span>
                    {' · '}Bairro {post.neighborhood}
                    {post.postType === 'rescue' && post.referencePoint
                      ? ` · ${post.referencePoint}`
                      : ''}
                  </>
                ) : (
                  <>
                    Bairro {post.neighborhood}
                    {post.postType === 'rescue' && post.referencePoint
                      ? ` · ${post.referencePoint}`
                      : ` · ${post.cityName}`}
                  </>
                )}
              </span>
            </div>
          </div>
        </button>
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-slate-100 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0 font-medium">
            {post.status === 'adopted' || post.status === 'rescued' ? (
              <CheckCircle2 size={14} className="text-emerald-600 shrink-0" />
            ) : (
              <PawPrint size={14} className={`${statusMeta.textClass} shrink-0`} />
            )}
            <span className={`truncate ${statusMeta.textClass}`}>{statusMeta.label}</span>
          </div>

          <div className="flex items-center gap-2.5 text-[11px] text-slate-500 shrink-0 tabular-nums">
            {shareCount > 0 && (
              <span
                className="inline-flex items-center gap-1"
                title={`${shareCount} ${shareCount === 1 ? 'compartilhamento' : 'compartilhamentos'}`}
              >
                <Share2 size={12} className="text-slate-400" />
                <span>{shareCount}</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => onOpenDetail(post)}
              aria-label={`Ver ${post.commentsCount} comentários`}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium py-0.5"
            >
              <MessageSquare size={13} />
              <span>{post.commentsCount}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isClosed}
            onClick={() => onToggleSupport?.(post)}
            aria-pressed={isSupported}
            aria-label={
              post.postType === 'adoption'
                ? `${supportLabel} divulgação (${supportCount})`
                : `${supportLabel} alerta (${supportCount})`
            }
            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold transition-all duration-150 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 tabular-nums active:scale-[0.97] disabled:opacity-70 disabled:cursor-default ${
              isSupported
                ? post.postType === 'adoption'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-rose-700 text-white shadow-xs'
                : 'bg-slate-100 text-slate-800 hover:bg-slate-200/80'
            }`}
          >
            {post.postType === 'adoption' ? (
              <Heart size={13} className={isSupported ? 'fill-white/30' : ''} />
            ) : (
              <Megaphone size={13} />
            )}
            <span>{supportLabel}</span>
            <span className="font-mono text-[11px] opacity-90">{supportCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetail(post)}
            className="flex-1 min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap tabular-nums text-center"
          >
            {post.postType === 'adoption' && post.status === 'available'
              ? `Quero adotar${post.interestCount > 0 ? ` (${post.interestCount})` : ''}`
              : 'Ver detalhes'}
          </button>
        </div>
      </div>
    </article>
  );
};
