import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CornerDownRight,
  ExternalLink,
  Flag,
  Heart,
  HeartHandshake,
  Loader2,
  Lock,
  MapPin,
  Megaphone,
  MessageSquare,
  PawPrint,
  Pencil,
  RefreshCw,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Trash2,
  X,
} from 'lucide-react';
import { formatDateBR } from '../constants/categories';
import {
  PET_AGE_LABELS,
  PET_HOUSING_LABELS,
  PET_HOUSING_OPTIONS,
  PET_INTEREST_STATUS_META,
  PET_POST_TYPE_META,
  PET_RESCUE_SITUATION_MAP,
  PET_SIZE_LABELS,
  PET_SPECIES_LABELS,
  PET_STATUS_META,
  buildWhatsAppHref,
  isClosedPetStatus,
} from '../constants/pets';
import { getFriendlyErrorMessage } from '../services/firebase';
import { isPetPostExpired, petService } from '../services/petService';
import {
  AbuseReason,
  CitizenTierNumber,
  CommentReplyTarget,
  PET_ABUSE_REASONS,
  PetComment,
  PetHousingType,
  PetInterest,
  PetPost,
  PetPostStatus,
  UserProfile,
} from '../types/report';
import { ActiveReplyState, buildCommentThreads } from '../utils/commentThreads';
import { getPublicAppOrigin } from '../utils/shareApp';
import { CitizenTierEmblem } from './CitizenTierEmblem';
import { UserAvatar } from './UserAvatar';
import { VerifiedBadgePill } from './VerifiedBadgePill';
import {
  useLiveVerifiedBadge,
  useLiveVerifiedBadges,
} from '../hooks/useLiveVerifiedBadge';

interface PetPostDetailModalProps {
  post: PetPost | null;
  currentUser: UserProfile | null;
  currentUserTier?: CitizenTierNumber;
  isOperator?: boolean;
  isSupported?: boolean;
  onClose: () => void;
  onRequireAuth: (reason: string, onAuthenticated: (user: UserProfile) => void) => void;
  onToggleSupport?: (post: PetPost) => void;
  onShareTracked?: (postId: string, nextShareCount: number) => void;
  onEditPost?: (post: PetPost) => void;
  onPostUpdated?: (updatedPost: PetPost) => void;
  onPostDeleted?: (postId: string) => void;
}

export const PetPostDetailModal: React.FC<PetPostDetailModalProps> = ({
  post,
  currentUser,
  currentUserTier,
  isOperator = false,
  isSupported = false,
  onClose,
  onRequireAuth,
  onToggleSupport,
  onShareTracked,
  onEditPost,
  onPostUpdated,
  onPostDeleted,
}) => {
  const [livePost, setLivePost] = useState<PetPost | null>(post);
  const [comments, setComments] = useState<PetComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [isSendingComment, setIsSendingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [replyingToComment, setReplyingToComment] = useState<ActiveReplyState | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  // Option B Private Adoption Interest State
  const [ownerInterests, setOwnerInterests] = useState<PetInterest[]>([]);
  const [myInterest, setMyInterest] = useState<PetInterest | null>(null);
  const [housingType, setHousingType] = useState<PetHousingType>('house_yard');
  const [interestMessage, setInterestMessage] = useState('');
  const [applicantContact, setApplicantContact] = useState('');
  const [isEditingInterest, setIsEditingInterest] = useState(false);
  const [isSubmittingInterest, setIsSubmittingInterest] = useState(false);
  const [interestError, setInterestError] = useState<string | null>(null);
  const [interestFeedback, setInterestFeedback] = useState<string | null>(null);

  // Owner reply/accept inline state per applicant
  const [replyingUid, setReplyingUid] = useState<string | null>(null);
  const [replyDecision, setReplyDecision] = useState<'accepted' | 'declined'>('accepted');
  const [donorContactInput, setDonorContactInput] = useState('');
  const [donorReplyInput, setDonorReplyInput] = useState('');
  const [isSavingDecision, setIsSavingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [copiedContact, setCopiedContact] = useState(false);

  // Owner status & delete state
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Share & Support reach state
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  // Abuse report state
  const [hasFlaggedAbuse, setHasFlaggedAbuse] = useState(false);
  const [showAbuseForm, setShowAbuseForm] = useState(false);
  const [abuseReason, setAbuseReason] = useState<AbuseReason>('Venda ou golpe');
  const [abuseDetails, setAbuseDetails] = useState('');
  const [isSubmittingAbuse, setIsSubmittingAbuse] = useState(false);
  const [abuseError, setAbuseError] = useState<string | null>(null);
  const [abuseSuccess, setAbuseSuccess] = useState<string | null>(null);

  useEffect(() => {
    setLivePost(post);
    setConfirmDelete(false);
    setStatusError(null);
    setInterestError(null);
    setInterestFeedback(null);
    setShareFeedback(null);
    setIsEditingInterest(false);
    setReplyingUid(null);
    setDecisionError(null);
    setReplyingToComment(null);
    setCommentError(null);
  }, [post?.id, post]);

  useEffect(() => {
    if (!post?.id) {
      setComments([]);
      return;
    }
    const unsub = petService.subscribeToPetComments(post.id, setComments);
    return () => unsub();
  }, [post?.id]);

  useEffect(() => {
    if (!post || !currentUser || post.postType !== 'adoption') {
      setOwnerInterests([]);
      setMyInterest(null);
      return;
    }

    if (currentUser.uid === post.authorId) {
      setMyInterest(null);
      const unsub = petService.subscribeToPostInterests(
        post.id,
        post.authorId,
        setOwnerInterests,
        () => setOwnerInterests([])
      );
      return () => unsub();
    }

    setOwnerInterests([]);
    const unsub = petService.subscribeToMyPostInterest(
      post.id,
      currentUser.uid,
      (entry) => {
        setMyInterest(entry);
        if (entry) {
          setHousingType(entry.housingType);
          setInterestMessage(entry.message);
          setApplicantContact(entry.applicantContact || '');
        }
      },
      () => setMyInterest(null)
    );
    return () => unsub();
  }, [post?.id, post?.postType, post?.authorId, currentUser?.uid]);

  useEffect(() => {
    if (!post?.id || !currentUser?.uid) {
      setHasFlaggedAbuse(false);
      return;
    }
    let cancelled = false;
    void petService
      .hasUserFlaggedPetPost(post.id, currentUser.uid)
      .then((flagged) => {
        if (!cancelled) setHasFlaggedAbuse(flagged);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [post?.id, currentUser?.uid]);

  const activePost = livePost ?? post;

  const liveAuthorBadge = useLiveVerifiedBadge({
    uid: activePost?.authorId,
    cityId: activePost?.cityId,
    isOfficial: activePost?.authorIsOfficial,
    badgeType: activePost?.authorBadgeType,
    label: activePost?.authorOfficialRole,
  });

  const commentBadgeTargets = useMemo(
    () =>
      comments.map((comment) => ({
        uid: comment.authorId,
        isOfficial: comment.isOfficial,
      })),
    [comments]
  );

  const resolveCommentBadge = useLiveVerifiedBadges(commentBadgeTargets);
  const commentThreads = useMemo(() => buildCommentThreads(comments), [comments]);

  if (!activePost) return null;

  const isAuthor = Boolean(currentUser && currentUser.uid === activePost.authorId);
  const isClosed = isClosedPetStatus(activePost.status);
  const supportCount = activePost.supportCount ?? 0;
  const shareCount = activePost.shareCount ?? 0;
  const typeMeta = PET_POST_TYPE_META[activePost.postType];
  const statusMeta = PET_STATUS_META[activePost.status];
  const expired = isPetPostExpired(activePost);
  const situationMeta =
    activePost.postType === 'rescue' && activePost.situation
      ? PET_RESCUE_SITUATION_MAP[activePost.situation]
      : undefined;
  const authorDisplayName = (activePost.authorName || '').trim() || 'Morador(a)';

  const handleSharePetPost = async () => {
    const shareUrlObj = new URL(`${getPublicAppOrigin()}/`);
    shareUrlObj.searchParams.set('city', activePost.cityId);
    shareUrlObj.searchParams.set('pet', activePost.id);
    const shareUrl = shareUrlObj.toString();

    const speciesLine = `${PET_SPECIES_LABELS[activePost.species]} · ${PET_SIZE_LABELS[activePost.size]} · ${PET_AGE_LABELS[activePost.ageGroup]}`;

    // Strict Option B privacy: adoption share text NEVER includes phone, street address, or coordinates
    const shareText =
      activePost.postType === 'adoption'
        ? [
            `🐾 *Olho na Rua — Adoção Responsável*`,
            `🐶 ${activePost.title} (${speciesLine})`,
            `📍 Bairro ${activePost.neighborhood} · ${activePost.cityName} - ${activePost.cityState}`,
            `📌 Status: ${statusMeta.label}`,
            `🔗 Conheça e manifeste interesse com privacidade: ${shareUrl}`,
          ].join('\n')
        : [
            `🚨 *Olho na Rua — Alerta de Resgate Animal*`,
            `🐾 ${activePost.title} (${speciesLine})`,
            `⚠️ Situação: ${situationMeta?.label || 'Precisa de ajuda'}`,
            `📍 Bairro ${activePost.neighborhood}${activePost.referencePoint ? ` · Ref.: ${activePost.referencePoint}` : ''} · ${activePost.cityName} - ${activePost.cityState}`,
            `📌 Status: ${statusMeta.label}`,
            `🔗 Ver detalhes e reforçar alerta: ${shareUrl}`,
          ].join('\n');

    let sharedOrCopied = false;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Olho na Rua: ${activePost.title}`,
          text: shareText,
          url: shareUrl,
        });
        setShareFeedback('Publicação compartilhada!');
        sharedOrCopied = true;
      } else {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('Resumo e link copiados para colar no WhatsApp!');
        sharedOrCopied = true;
      }
    } catch {
      try {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('Resumo e link copiados para colar no WhatsApp!');
        sharedOrCopied = true;
      } catch {
        setShareFeedback('Não foi possível copiar automaticamente.');
      }
    }

    if (sharedOrCopied) {
      void petService.trackPetPostShare(activePost.id).then((nextCount) => {
        if (nextCount === null) return;
        setLivePost((prev) => (prev ? { ...prev, shareCount: nextCount } : prev));
        onShareTracked?.(activePost.id, nextCount);
      });
    }

    window.setTimeout(() => setShareFeedback(null), 3500);
  };

  const handleStatusChange = async (nextStatus: PetPostStatus) => {
    setIsUpdatingStatus(true);
    setStatusError(null);
    try {
      await petService.updatePetPostStatus(activePost.id, nextStatus);
      const nextClosed = nextStatus === 'adopted' || nextStatus === 'rescued';
      const nextPost: PetPost = {
        ...activePost,
        status: nextStatus,
        closedAt: nextClosed ? new Date().toISOString() : undefined,
      };
      setLivePost(nextPost);
      onPostUpdated?.(nextPost);
    } catch (err) {
      setStatusError(getFriendlyErrorMessage(err, 'Não foi possível atualizar o status agora.'));
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleRenewAdoption = async () => {
    setIsUpdatingStatus(true);
    setStatusError(null);
    try {
      const nextExpiry = new Date(Date.now() + 30 * 86400_000).toISOString();
      await petService.renewAdoptionPost(activePost.id, 30);
      const nextPost: PetPost = {
        ...activePost,
        status: 'available',
        adoptionExpiresAt: nextExpiry,
      };
      setLivePost(nextPost);
      onPostUpdated?.(nextPost);
    } catch (err) {
      setStatusError(getFriendlyErrorMessage(err, 'Não foi possível renovar o anúncio agora.'));
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleDeletePost = async () => {
    setIsDeleting(true);
    setStatusError(null);
    try {
      await petService.deletePetPost(activePost);
      onPostDeleted?.(activePost.id);
      onClose();
    } catch (err) {
      setStatusError(getFriendlyErrorMessage(err, 'Não foi possível excluir a publicação agora.'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleSubmitInterest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth('Para enviar interesse privado de adoção, entre com sua conta Google', () => {
        // Re-render enables form directly
      });
      return;
    }
    setIsSubmittingInterest(true);
    setInterestError(null);
    setInterestFeedback(null);
    try {
      if (isEditingInterest && myInterest?.status === 'pending') {
        await petService.updatePendingAdoptionInterest(activePost.id, currentUser.uid, {
          housingType,
          message: interestMessage,
          applicantContact,
          applicantName: currentUser.displayName,
          applicantPhotoUrl: currentUser.photoUrl,
        });
        setIsEditingInterest(false);
        setInterestFeedback('Sua manifestação de interesse foi atualizada.');
      } else {
        await petService.submitAdoptionInterest(activePost, currentUser, {
          housingType,
          message: interestMessage,
          applicantContact,
        });
        setInterestFeedback(
          'Interesse enviado em sigilo! Somente o responsável pelo anúncio poderá visualizar.'
        );
      }
    } catch (err) {
      setInterestError(
        getFriendlyErrorMessage(err, 'Não foi possível enviar sua manifestação agora.')
      );
    } finally {
      setIsSubmittingInterest(false);
    }
  };

  const handleWithdrawInterest = async () => {
    if (!currentUser || !myInterest) return;
    setIsSubmittingInterest(true);
    setInterestError(null);
    try {
      await petService.withdrawAdoptionInterest(activePost.id, currentUser.uid);
      setIsEditingInterest(false);
      setInterestFeedback('Você retirou seu interesse neste anúncio.');
    } catch (err) {
      setInterestError(getFriendlyErrorMessage(err, 'Não foi possível retirar seu interesse.'));
    } finally {
      setIsSubmittingInterest(false);
    }
  };

  const handleOpenOwnerReply = (interest: PetInterest, decision: 'accepted' | 'declined') => {
    setReplyingUid(interest.applicantUid);
    setReplyDecision(decision);
    setDonorContactInput(interest.donorContact || '');
    setDonorReplyInput(interest.donorReply || '');
    setDecisionError(null);
  };

  const handleSaveOwnerDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyingUid) return;
    setIsSavingDecision(true);
    setDecisionError(null);
    try {
      await petService.respondToAdoptionInterest(activePost.id, replyingUid, replyDecision, {
        donorContact: replyDecision === 'accepted' ? donorContactInput : undefined,
        donorReply: donorReplyInput,
      });
      setReplyingUid(null);
      setDonorContactInput('');
      setDonorReplyInput('');
    } catch (err) {
      setDecisionError(getFriendlyErrorMessage(err, 'Não foi possível salvar sua resposta.'));
    } finally {
      setIsSavingDecision(false);
    }
  };

  const handleCopyDonorContact = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedContact(true);
      window.setTimeout(() => setCopiedContact(false), 2500);
    } catch {
      // Ignore restricted clipboard
    }
  };

  const handleStartCommentReply = (comment: PetComment, rootCommentId: string) => {
    const authorName = (comment.author || '').trim() || 'Morador(a)';
    setReplyingToComment({
      rootCommentId,
      replyToCommentId: comment.id,
      replyToAuthorId: comment.authorId,
      replyToAuthorName: authorName,
      excerpt: comment.text.trim().slice(0, 70),
    });
    setCommentError(null);
    window.requestAnimationFrame(() => {
      commentInputRef.current?.focus();
      commentInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  const executeAddComment = async (text: string, userOverride?: UserProfile) => {
    const user = userOverride ?? currentUser;
    if (!user) return;
    setIsSendingComment(true);
    setCommentError(null);
    const replyToPayload: CommentReplyTarget | undefined = replyingToComment
      ? {
          parentCommentId: replyingToComment.rootCommentId,
          replyToAuthorId: replyingToComment.replyToAuthorId,
          replyToAuthorName: replyingToComment.replyToAuthorName,
        }
      : undefined;
    try {
      await petService.addPetComment(activePost, user, text, {
        isOperator,
        replyTo: replyToPayload,
      });
      setCommentText('');
      setReplyingToComment(null);
    } catch (err) {
      setCommentError(getFriendlyErrorMessage(err, 'Não foi possível enviar o comentário.'));
    } finally {
      setIsSendingComment(false);
    }
  };

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;
    if (!currentUser) {
      onRequireAuth('Para comentar dúvidas sobre o animal, entre com sua conta', (authedUser) => {
        void executeAddComment(trimmed, authedUser);
      });
      return;
    }
    void executeAddComment(trimmed);
  };

  const handleSubmitAbuse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setIsSubmittingAbuse(true);
    setAbuseError(null);
    try {
      await petService.reportPetPostAbuse(activePost, currentUser, abuseReason, abuseDetails);
      setHasFlaggedAbuse(true);
      setShowAbuseForm(false);
      setAbuseDetails('');
      setAbuseSuccess('Denúncia encaminhada para a equipe de moderação.');
    } catch (err) {
      setAbuseError(getFriendlyErrorMessage(err, 'Não foi possível enviar a denúncia agora.'));
    } finally {
      setIsSubmittingAbuse(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pet-detail-title"
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Sticky top header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs text-slate-600">
            <PawPrint size={16} className="text-teal-700 shrink-0" />
            <span className="font-semibold text-slate-800 truncate">{typeMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              {activePost.cityName} - {activePost.cityState}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do animal"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto flex-1 p-5 space-y-5">
          {/* Author + Status */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar src={activePost.authorPhotoUrl} name={authorDisplayName} size="md" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="text-sm font-semibold text-slate-900 truncate leading-tight">
                    {authorDisplayName}
                  </p>
                  {liveAuthorBadge.isOfficial ? (
                    <VerifiedBadgePill
                      badgeType={liveAuthorBadge.badgeType}
                      label={liveAuthorBadge.label}
                      size="sm"
                    />
                  ) : (
                    (() => {
                      const resolvedTier =
                        activePost.authorTier ??
                        (currentUser && activePost.authorId === currentUser.uid
                          ? currentUserTier || 1
                          : undefined);
                      return resolvedTier && resolvedTier > 0 ? (
                        <CitizenTierEmblem tier={resolvedTier} variant="inline" />
                      ) : null;
                    })()
                  )}
                </div>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  Publicado em {formatDateBR(activePost.createdAt)}
                  {activePost.editedAt ? ' · Editado' : ''}
                  {isClosed && activePost.closedAt
                    ? ` · Concluído em ${formatDateBR(activePost.closedAt)}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0 space-y-1">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${statusMeta.badgeClass}`}
              >
                {activePost.status === 'adopted' || activePost.status === 'rescued' ? (
                  <CheckCircle2 size={13} />
                ) : activePost.postType === 'adoption' ? (
                  <HeartHandshake size={13} />
                ) : (
                  <Siren size={13} />
                )}
                <span>{statusMeta.label}</span>
              </span>
              {expired && (
                <p className="text-[11px] font-medium text-amber-800 flex items-center justify-end gap-1">
                  <Clock size={12} />
                  <span>Anúncio expirado</span>
                </p>
              )}
            </div>
          </div>

          {/* Photo or Archived Placeholder */}
          {activePost.photoUrl ? (
            <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
              <img
                src={activePost.photoUrl}
                alt={activePost.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-80 object-cover"
              />
            </div>
          ) : (
            activePost.mediaArchivedAt && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 flex flex-col items-center justify-center text-center gap-1.5">
                <Archive size={24} className="text-slate-400" />
                <p className="text-xs font-semibold text-slate-700">
                  Foto arquivada após conclusão
                </p>
                <p className="text-[11px] text-slate-500 max-w-md leading-relaxed">
                  Para manter o aplicativo leve e proteger dados antigos, a foto e os contatos
                  privados foram removidos após 30 dias da conclusão.
                </p>
              </div>
            )
          )}

          {/* Core Info */}
          <div className="space-y-3">
            <h2 id="pet-detail-title" className="text-xl font-bold text-slate-900 leading-snug">
              {activePost.title}
            </h2>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-medium">
                {PET_SPECIES_LABELS[activePost.species]}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-medium">
                {PET_SIZE_LABELS[activePost.size]}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 font-medium">
                {PET_AGE_LABELS[activePost.ageGroup]}
              </span>
              {activePost.postType === 'adoption' && activePost.vaccinated && (
                <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-900 border border-teal-200 font-semibold inline-flex items-center gap-1">
                  <ShieldCheck size={13} />
                  <span>Vacinado</span>
                </span>
              )}
              {activePost.postType === 'adoption' && activePost.neutered && (
                <span className="px-2.5 py-1 rounded-lg bg-teal-50 text-teal-900 border border-teal-200 font-semibold inline-flex items-center gap-1">
                  <ShieldCheck size={13} />
                  <span>Castrado</span>
                </span>
              )}
              {situationMeta && (
                <span
                  className={`px-2.5 py-1 rounded-lg border font-semibold ${situationMeta.badgeClass}`}
                >
                  {situationMeta.label}
                </span>
              )}
            </div>

            <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
              {activePost.description}
            </p>

            {/* Location Summary — strictly Neighborhood only on adoption! */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 space-y-1.5 text-xs text-slate-700">
              <div className="flex items-center gap-1.5 font-medium">
                <MapPin size={14} className="text-teal-700 shrink-0" />
                <span>
                  Bairro {activePost.neighborhood} · {activePost.cityName} - {activePost.cityState}
                </span>
              </div>
              {activePost.postType === 'rescue' && activePost.referencePoint && (
                <p className="text-slate-600 pl-5">
                  Ponto de referência: <strong>{activePost.referencePoint}</strong>
                </p>
              )}
              {activePost.postType === 'rescue' &&
                typeof activePost.lat === 'number' &&
                typeof activePost.lng === 'number' && (
                  <div className="pl-5 pt-0.5">
                    <a
                      href={`https://www.google.com/maps?q=${activePost.lat},${activePost.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-teal-700 hover:underline font-semibold"
                    >
                      <ExternalLink size={12} />
                      <span>Abrir localização aproximada no mapa</span>
                    </a>
                  </div>
                )}
            </div>

            {/* Reach Summary + Contextual Support & Share Bar */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                <span className="font-semibold text-slate-800">
                  {activePost.postType === 'adoption'
                    ? `${supportCount} ${supportCount === 1 ? 'apoio na divulgação' : 'apoios na divulgação'}`
                    : `${supportCount} ${supportCount === 1 ? 'reforço no alerta' : 'reforços no alerta'}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {shareCount} {shareCount === 1 ? 'compartilhamento' : 'compartilhamentos'}
                </span>
                {activePost.postType === 'adoption' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {activePost.interestCount}{' '}
                      {activePost.interestCount === 1 ? 'interesse privado' : 'interesses privados'}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isClosed}
                  onClick={() => onToggleSupport?.(activePost)}
                  aria-pressed={isSupported}
                  className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 tabular-nums active:scale-[0.98] disabled:opacity-70 disabled:cursor-default ${
                    isSupported
                      ? activePost.postType === 'adoption'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-rose-700 text-white shadow-xs'
                      : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  {activePost.postType === 'adoption' ? (
                    <Heart size={15} className={isSupported ? 'fill-white/30' : ''} />
                  ) : (
                    <Megaphone size={15} />
                  )}
                  <span>
                    {isClosed
                      ? activePost.postType === 'adoption'
                        ? 'Apoios na divulgação'
                        : 'Reforços no alerta'
                      : activePost.postType === 'adoption'
                      ? isSupported
                        ? 'Divulgação apoiada'
                        : 'Apoiar divulgação'
                      : isSupported
                      ? 'Alerta reforçado'
                      : 'Reforçar alerta'}
                  </span>
                  <span className="font-mono text-[11px] opacity-90">{supportCount}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSharePetPost()}
                  className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-2 transition-colors"
                >
                  <Share2 size={15} />
                  <span>Compartilhar</span>
                </button>
              </div>

              {shareFeedback && (
                <p
                  role="status"
                  className="text-xs font-medium text-teal-900 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2"
                >
                  {shareFeedback}
                </p>
              )}
            </div>
          </div>

          {/* Author Controls */}
          {isAuthor && (
            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900">
                  Gerenciar sua publicação
                </h3>
                <div className="flex flex-wrap items-center gap-3">
                  {!isClosed && onEditPost && (
                    <button
                      type="button"
                      disabled={isDeleting || isUpdatingStatus}
                      onClick={() => onEditPost(activePost)}
                      className="text-xs font-semibold text-teal-800 hover:text-teal-900 inline-flex items-center gap-1"
                    >
                      <Pencil size={13} />
                      <span>Editar publicação</span>
                    </button>
                  )}
                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="text-xs font-semibold text-red-700 hover:text-red-800 inline-flex items-center gap-1"
                    >
                      <Trash2 size={13} />
                      <span>Excluir publicação</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDeletePost()}
                        className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold"
                      >
                        {isDeleting ? 'Excluindo...' : 'Confirmar exclusão'}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDelete(false)}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {activePost.postType === 'adoption' ? (
                <div className="flex flex-wrap gap-2">
                  {activePost.status === 'available' ? (
                    <button
                      type="button"
                      disabled={isUpdatingStatus}
                      onClick={() => void handleStatusChange('adopted')}
                      className="min-h-[40px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <CheckCircle2 size={14} />
                      <span>Marcar como Adotado</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isUpdatingStatus}
                      onClick={() => void handleStatusChange('available')}
                      className="min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-60 text-slate-800 text-xs font-semibold"
                    >
                      Reabrir anúncio para adoção
                    </button>
                  )}

                  {activePost.status === 'available' && (
                    <button
                      type="button"
                      disabled={isUpdatingStatus}
                      onClick={() => void handleRenewAdoption()}
                      className="min-h-[40px] px-3.5 rounded-xl border border-teal-700/40 bg-teal-50 hover:bg-teal-100 disabled:opacity-60 text-teal-900 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw size={13} />
                      <span>{expired ? 'Renovar anúncio (+30 dias)' : 'Estender por +30 dias'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'needs_help', label: 'Precisa de ajuda' },
                      { id: 'in_care', label: 'Em atendimento' },
                      { id: 'rescued', label: 'Resgatado' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={isUpdatingStatus || activePost.status === st.id}
                      onClick={() => void handleStatusChange(st.id)}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold border transition-colors ${
                        activePost.status === st.id
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}

              {statusError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {statusError}
                </p>
              )}
            </section>
          )}

          {/* Option B: Private Adoption Interest Area */}
          {activePost.postType === 'adoption' && (
            <section className="rounded-2xl border border-teal-200 bg-teal-50/45 p-4 space-y-3.5">
              <div className="flex items-start gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <Lock size={15} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Canal Privado de Adoção
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {isAuthor
                      ? 'Somente você vê quem manifestou interesse. Ao aceitar alguém, seu contato privado será liberado apenas para essa pessoa.'
                      : 'Manifeste interesse de forma privada. Seu contato fica oculto do feed público e só é visto pelo responsável.'}
                  </p>
                </div>
              </div>

              {isAuthor ? (
                ownerInterests.length === 0 ? (
                  <p className="text-xs text-slate-600 bg-white rounded-xl border border-teal-100 px-3.5 py-3">
                    Nenhuma pessoa manifestou interesse privado ainda.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {ownerInterests.map((item) => {
                      const stMeta = PET_INTEREST_STATUS_META[item.status];
                      const isReplying = replyingUid === item.applicantUid;
                      const applicantWa = buildWhatsAppHref(item.applicantContact);
                      return (
                        <div
                          key={item.applicantUid}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <UserAvatar
                                src={item.applicantPhotoUrl}
                                name={item.applicantName}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate">
                                  {item.applicantName}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {PET_HOUSING_LABELS[item.housingType]} ·{' '}
                                  {formatDateBR(item.createdAt)}
                                </p>
                              </div>
                            </div>
                            <span
                              className={`shrink-0 px-2 py-0.5 rounded-full border text-[10px] font-bold ${stMeta.badgeClass}`}
                            >
                              {stMeta.label}
                            </span>
                          </div>

                          <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                            {item.message}
                          </p>

                          {item.applicantContact && (
                            <p className="text-xs text-slate-700 flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold">Contato do interessado:</span>
                              <span className="font-mono text-slate-900">
                                {item.applicantContact}
                              </span>
                              {applicantWa && (
                                <a
                                  href={applicantWa}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-teal-700 hover:underline font-semibold inline-flex items-center gap-1"
                                >
                                  <ExternalLink size={12} />
                                  <span>WhatsApp</span>
                                </a>
                              )}
                            </p>
                          )}

                          {item.status === 'accepted' && item.donorContact && (
                            <p className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                              Contato liberado por você: <strong>{item.donorContact}</strong>
                              {item.donorReply ? ` — “${item.donorReply}”` : ''}
                            </p>
                          )}

                          {item.status === 'declined' && item.donorReply && (
                            <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                              Sua resposta: “{item.donorReply}”
                            </p>
                          )}

                          {item.status !== 'withdrawn' && !isReplying && (
                            <div className="flex flex-wrap gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => handleOpenOwnerReply(item, 'accepted')}
                                className="min-h-[38px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                              >
                                {item.status === 'accepted'
                                  ? 'Atualizar contato enviado'
                                  : 'Aceitar e enviar meu contato'}
                              </button>
                              {item.status !== 'declined' && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenOwnerReply(item, 'declined')}
                                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                                >
                                  Recusar
                                </button>
                              )}
                            </div>
                          )}

                          {isReplying && (
                            <form
                              onSubmit={handleSaveOwnerDecision}
                              className="pt-2 border-t border-slate-100 space-y-2.5"
                            >
                              {replyDecision === 'accepted' && (
                                <div className="space-y-1">
                                  <label className="block text-[11px] font-semibold text-slate-800">
                                    Seu WhatsApp, telefone ou outro contato privado *
                                  </label>
                                  <input
                                    type="text"
                                    required
                                    maxLength={60}
                                    value={donorContactInput}
                                    onChange={(e) => setDonorContactInput(e.target.value)}
                                    placeholder="Ex: (11) 99999-9999"
                                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-700"
                                  />
                                </div>
                              )}
                              <div className="space-y-1">
                                <label className="block text-[11px] font-semibold text-slate-800">
                                  Mensagem privada (opcional)
                                </label>
                                <input
                                  type="text"
                                  maxLength={300}
                                  value={donorReplyInput}
                                  onChange={(e) => setDonorReplyInput(e.target.value)}
                                  placeholder={
                                    replyDecision === 'accepted'
                                      ? 'Ex: Me chame no WhatsApp após 18h para combinarmos.'
                                      : 'Ex: Obrigado pelo interesse, já avançamos com outra família.'
                                  }
                                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-700"
                                />
                              </div>

                              {decisionError && (
                                <p className="text-xs font-medium text-red-700">{decisionError}</p>
                              )}

                              <div className="flex items-center gap-2">
                                <button
                                  type="submit"
                                  disabled={isSavingDecision}
                                  className={`min-h-[38px] px-3.5 rounded-xl text-white text-xs font-semibold inline-flex items-center gap-1.5 ${
                                    replyDecision === 'accepted'
                                      ? 'bg-emerald-700 hover:bg-emerald-800'
                                      : 'bg-slate-800 hover:bg-slate-900'
                                  }`}
                                >
                                  {isSavingDecision && <Loader2 size={13} className="animate-spin" />}
                                  <span>
                                    {replyDecision === 'accepted'
                                      ? 'Liberar contato agora'
                                      : 'Confirmar recusa'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingDecision}
                                  onClick={() => setReplyingUid(null)}
                                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : !currentUser ? (
                <div className="rounded-xl border border-teal-200 bg-white p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-slate-700">
                    Entre com sua conta para enviar uma solicitação privada de adoção.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onRequireAuth(
                        'Para manifestar interesse privado neste pet, entre com sua conta',
                        () => undefined
                      )
                    }
                    className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0"
                  >
                    Entrar para adotar
                  </button>
                </div>
              ) : myInterest && !isEditingInterest ? (
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Sua solicitação privada
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                        PET_INTEREST_STATUS_META[myInterest.status].badgeClass
                      }`}
                    >
                      {PET_INTEREST_STATUS_META[myInterest.status].label}
                    </span>
                  </div>

                  {myInterest.status === 'accepted' && myInterest.donorContact && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2">
                      <p className="text-xs font-bold text-emerald-950">
                        Interesse aceito! Contato privado do responsável:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-emerald-950 bg-white border border-emerald-200 px-3 py-1.5 rounded-lg">
                          {myInterest.donorContact}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyDonorContact(myInterest.donorContact!)}
                          className="min-h-[36px] px-3 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1"
                        >
                          {copiedContact ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedContact ? 'Copiado!' : 'Copiar'}</span>
                        </button>
                        {buildWhatsAppHref(myInterest.donorContact) && (
                          <a
                            href={buildWhatsAppHref(myInterest.donorContact)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[36px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <ExternalLink size={13} />
                            <span>Abrir WhatsApp</span>
                          </a>
                        )}
                      </div>
                      {myInterest.donorReply && (
                        <p className="text-xs text-emerald-900 leading-relaxed">
                          Recado: “{myInterest.donorReply}”
                        </p>
                      )}
                    </div>
                  )}

                  {myInterest.status === 'declined' && (
                    <p className="text-xs text-slate-600">
                      O responsável encerrou sua solicitação para este anúncio.
                      {myInterest.donorReply ? ` Motivo informado: “${myInterest.donorReply}”` : ''}
                    </p>
                  )}

                  {myInterest.status === 'withdrawn' && (
                    <p className="text-xs text-slate-600">
                      Você retirou sua manifestação de interesse deste anúncio.
                    </p>
                  )}

                  {myInterest.status === 'pending' && (
                    <>
                      <p className="text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">
                        {myInterest.message}
                      </p>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setIsEditingInterest(true)}
                          className="min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold"
                        >
                          Editar mensagem
                        </button>
                        <button
                          type="button"
                          disabled={isSubmittingInterest}
                          onClick={() => void handleWithdrawInterest()}
                          className="min-h-[38px] px-3 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold"
                        >
                          Retirar interesse
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : activePost.status !== 'available' ? (
                <p className="text-xs text-slate-700 bg-white rounded-xl border border-slate-200 px-3.5 py-3">
                  Este pet já foi marcado como <strong>Adotado</strong> e não recebe novas
                  solicitações.
                </p>
              ) : (
                <form
                  onSubmit={handleSubmitInterest}
                  className="rounded-xl border border-teal-200 bg-white p-4 space-y-3"
                >
                  {expired && (
                    <p className="text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Aviso: este anúncio tem mais de 30 dias e aguarda renovação do autor, mas você
                      ainda pode enviar seu interesse.
                    </p>
                  )}

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-800">
                      Onde o pet vai morar? *
                    </label>
                    <select
                      value={housingType}
                      onChange={(e) => setHousingType(e.target.value as PetHousingType)}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-900 focus:outline-none focus:border-teal-700"
                    >
                      {PET_HOUSING_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-800">
                      Conte sobre você e sua rotina *
                    </label>
                    <textarea
                      rows={3}
                      required
                      maxLength={500}
                      value={interestMessage}
                      onChange={(e) => setInterestMessage(e.target.value)}
                      placeholder="Ex: Moro em casa com muro alto, trabalho home office e já tive cachorro..."
                      className="w-full p-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 resize-none focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-800">
                      Seu WhatsApp ou telefone (opcional — visível só ao responsável)
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={applicantContact}
                      onChange={(e) => setApplicantContact(e.target.value)}
                      placeholder="Ex: (11) 99999-9999"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  {interestError && (
                    <p role="alert" className="text-xs font-medium text-red-700">
                      {interestError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={isSubmittingInterest}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {isSubmittingInterest ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <HeartHandshake size={14} />
                      )}
                      <span>
                        {isEditingInterest ? 'Salvar alterações' : 'Enviar interesse privado'}
                      </span>
                    </button>
                    {isEditingInterest && (
                      <button
                        type="button"
                        onClick={() => setIsEditingInterest(false)}
                        className="min-h-[42px] px-3 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                </form>
              )}

              {interestFeedback && (
                <p className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                  {interestFeedback}
                </p>
              )}
            </section>
          )}

          {/* Abuse / Spam Flagging */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-end gap-2">
              {hasFlaggedAbuse ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
                  <Flag size={13} className="shrink-0" />
                  <span>{abuseSuccess || 'Você já denunciou esta publicação à moderação.'}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAbuseError(null);
                    if (!currentUser) {
                      onRequireAuth('Para denunciar conteúdo impróprio ou venda de animais, entre com sua conta', () =>
                        setShowAbuseForm(true)
                      );
                      return;
                    }
                    setShowAbuseForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-red-700 transition-colors py-0.5"
                >
                  <Flag size={13} />
                  <span>Denunciar anúncio / venda</span>
                </button>
              )}
            </div>

            {showAbuseForm && !hasFlaggedAbuse && (
              <form
                onSubmit={handleSubmitAbuse}
                className="rounded-2xl border border-red-200 bg-red-50/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                    <Flag size={14} />
                    <span>Denunciar publicação da Causa Animal</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAbuseForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    Cancelar
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {PET_ABUSE_REASONS.map((reasonOption) => {
                    const selected = abuseReason === reasonOption;
                    return (
                      <button
                        key={reasonOption}
                        type="button"
                        onClick={() => setAbuseReason(reasonOption)}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                          selected
                            ? 'border-red-700 bg-red-700 text-white'
                            : 'border-red-200 bg-white text-slate-700 hover:bg-red-50'
                        }`}
                      >
                        {reasonOption}
                      </button>
                    );
                  })}
                </div>

                <textarea
                  rows={2}
                  maxLength={300}
                  value={abuseDetails}
                  onChange={(e) => setAbuseDetails(e.target.value)}
                  placeholder="Explique rapidamente o motivo (opcional)..."
                  className="w-full p-2.5 rounded-xl border border-red-200 bg-white text-xs text-slate-900 resize-none"
                />

                {abuseError && <p className="text-xs font-medium text-red-700">{abuseError}</p>}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSubmittingAbuse}
                    className="min-h-[38px] px-4 rounded-xl bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    {isSubmittingAbuse && <Loader2 size={13} className="animate-spin" />}
                    <span>Enviar denúncia</span>
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Public Comments Section */}
          <section className="space-y-3 pt-1 border-t border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2 pt-2">
              <MessageSquare size={16} className="text-slate-500" />
              <span>Dúvidas públicas ({comments.length})</span>
            </h3>

            <div className="rounded-xl bg-amber-50/80 border border-amber-200 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-950">
              <ShieldAlert size={14} className="text-amber-700 shrink-0 mt-0.5" />
              <span>
                Espaço apenas para perguntas gerais sobre o animal. <strong>Não publique telefone,
                WhatsApp ou endereço aqui</strong> — para adotar, use o canal privado acima.
              </span>
            </div>

            {comments.length === 0 ? (
              <p className="text-xs text-slate-500 py-1">
                Nenhuma pergunta ainda. Tire dúvidas sobre temperamento, vacinas ou atendimento.
              </p>
            ) : (
              <div className="space-y-3">
                {commentThreads.map(({ root, replies }) => {
                  const renderPetCommentItem = (
                    comment: PetComment,
                    rootId: string,
                    isReply: boolean
                  ) => {
                    const commentAuthor = (comment.author || '').trim() || 'Morador(a)';
                    const resolvedCommentBadge = resolveCommentBadge(
                      comment.authorId,
                      activePost.cityId,
                      {
                        isOfficial: comment.isOfficial,
                        badgeType: comment.badgeType,
                        label: comment.officialRole,
                      }
                    );
                    const isActiveReplyTarget =
                      replyingToComment?.replyToCommentId === comment.id;
                    return (
                      <div
                        key={comment.id}
                        className={
                          isReply
                            ? 'ml-6 sm:ml-8 pl-3 border-l-2 border-slate-200 flex items-start gap-2'
                            : 'flex items-start gap-2.5'
                        }
                      >
                        <UserAvatar
                          src={comment.authorPhotoUrl}
                          name={commentAuthor}
                          size="sm"
                          className="mt-0.5"
                        />
                        <div
                          className={`flex-1 min-w-0 rounded-2xl border px-3.5 py-2.5 space-y-1 transition-colors ${
                            isActiveReplyTarget
                              ? 'border-teal-400 ring-1 ring-teal-300 bg-teal-50/40'
                              : resolvedCommentBadge.isOfficial
                              ? resolvedCommentBadge.badgeType === 'municipal'
                                ? 'border-blue-300 bg-blue-50/70 shadow-xs'
                                : resolvedCommentBadge.badgeType === 'ngo'
                                ? 'border-teal-300 bg-teal-50/70 shadow-xs'
                                : resolvedCommentBadge.badgeType === 'mandate'
                                ? 'border-violet-300 bg-violet-50/70 shadow-xs'
                                : 'border-amber-300 bg-amber-50/70 shadow-xs'
                              : isReply
                              ? 'border-slate-200/80 bg-white'
                              : 'border-slate-200/80 bg-slate-50/80'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-semibold text-slate-900 truncate">
                                {commentAuthor}
                              </span>
                              {resolvedCommentBadge.isOfficial ? (
                                <span
                                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                                    resolvedCommentBadge.badgeType === 'municipal'
                                      ? 'bg-blue-100 text-blue-900 border-blue-300'
                                      : resolvedCommentBadge.badgeType === 'ngo'
                                      ? 'bg-teal-100 text-teal-900 border-teal-300'
                                      : resolvedCommentBadge.badgeType === 'mandate'
                                      ? 'bg-violet-100 text-violet-900 border-violet-300'
                                      : 'bg-amber-100 text-amber-900 border-amber-300'
                                  }`}
                                >
                                  <ShieldCheck size={11} />
                                  <span>{resolvedCommentBadge.label || 'Conta Oficial'}</span>
                                </span>
                              ) : (
                                (() => {
                                  const resolvedCommentTier =
                                    comment.authorTier ??
                                    (currentUser && comment.authorId === currentUser.uid
                                      ? currentUserTier
                                      : undefined);
                                  return resolvedCommentTier && resolvedCommentTier > 0 ? (
                                    <CitizenTierEmblem tier={resolvedCommentTier} variant="micro" />
                                  ) : null;
                                })()
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              {formatDateBR(comment.createdAt)}
                            </span>
                          </div>
                          {comment.parentCommentId && comment.replyToAuthorName && (
                            <p className="text-[11px] text-slate-500 flex items-center gap-1">
                              <CornerDownRight size={11} className="text-teal-700 shrink-0" />
                              <span className="truncate">
                                Em resposta a{' '}
                                <span className="font-semibold text-teal-800">
                                  @{comment.replyToAuthorName}
                                </span>
                              </span>
                            </p>
                          )}
                          <p className="text-xs text-slate-700 leading-relaxed break-words">
                            {comment.text}
                          </p>
                          <div className="flex items-center justify-end pt-0.5">
                            <button
                              type="button"
                              onClick={() => handleStartCommentReply(comment, rootId)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-teal-700 transition-colors py-0.5 px-1.5 -mr-1.5 rounded-lg hover:bg-slate-100"
                            >
                              <CornerDownRight size={12} />
                              <span>Responder</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div key={root.id} className="space-y-2">
                      {renderPetCommentItem(root, root.id, false)}
                      {replies.map((reply) => renderPetCommentItem(reply, root.id, true))}
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleCommentSubmit} className="space-y-1.5 pt-1">
              {replyingToComment && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-teal-50/90 border border-teal-200 px-3 py-1.5 text-xs text-teal-950">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CornerDownRight size={13} className="text-teal-700 shrink-0" />
                    <span className="truncate">
                      Respondendo a <strong>{replyingToComment.replyToAuthorName}</strong>
                      {replyingToComment.excerpt
                        ? ` · "${replyingToComment.excerpt}${replyingToComment.excerpt.length >= 70 ? '…' : ''}"`
                        : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingToComment(null)}
                    aria-label="Cancelar resposta"
                    className="p-1 rounded-lg text-teal-800 hover:bg-teal-100 shrink-0"
                  >
                    <X size={13} />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <UserAvatar
                  src={currentUser?.photoUrl}
                  name={currentUser?.displayName || 'Visitante'}
                  size="sm"
                />
                <input
                  ref={commentInputRef}
                  type="text"
                  maxLength={500}
                  value={commentText}
                  onChange={(e) => {
                    setCommentText(e.target.value);
                    if (commentError) setCommentError(null);
                  }}
                  placeholder={
                    replyingToComment
                      ? `Responder a ${replyingToComment.replyToAuthorName}...`
                      : currentUser
                      ? `Perguntar como ${currentUser.displayName}...`
                      : 'Escreva uma dúvida pública...'
                  }
                  aria-label={
                    replyingToComment
                      ? `Responder a ${replyingToComment.replyToAuthorName}`
                      : 'Comentário público'
                  }
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-teal-600"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || isSendingComment}
                  aria-label={replyingToComment ? 'Enviar resposta' : 'Enviar comentário'}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0"
                >
                  {isSendingComment ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Send size={14} />
                  )}
                  <span>Enviar</span>
                </button>
              </div>
              {commentError && (
                <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  {commentError}
                </p>
              )}
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
