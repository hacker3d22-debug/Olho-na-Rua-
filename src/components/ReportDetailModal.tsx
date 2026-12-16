import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  CornerDownRight,
  Flag,
  Loader2,
  MapPin,
  MessageSquare,
  Pencil,
  Send,
  Share2,
  ShieldCheck,
  ThumbsUp,
  Trash2,
  Waves,
  X,
  ZapOff,
} from 'lucide-react';
import {
  CATEGORY_MAP,
  formatDateBR,
  formatDaysOpenLabel,
  getDaysOpen,
  getOutageCoverageOptionsForCategory,
  isUtilityOutageCategory,
  OUTAGE_COVERAGE_MAP,
  STATUS_META,
  URGENCY_META,
} from '../constants/categories';
import { uploadImageAsset, validateImageFile } from '../services/imageService';
import { getFriendlyErrorMessage } from '../services/firebase';
import { geocodeAddressInCity } from '../services/geocodingService';
import {
  buildOutageStreetKey,
  getReportAffectedStreetsCount,
  normalizeStreetKey,
  storageService,
} from '../services/storageService';
import {
  ABUSE_REASONS,
  AbuseReason,
  AffectedStreetEntry,
  CitizenTierNumber,
  CivicReport,
  CommentReplyTarget,
  JoinOutageOutcome,
  OutageCoverageScope,
  ReportComment,
  StreetParticipantEntry,
  UserProfile,
} from '../types/report';
import { ActiveReplyState, buildCommentThreads } from '../utils/commentThreads';
import { buildReportShareUrl } from '../utils/shareApp';
import { CategoryIcon, ReportPhoto } from './CategoryIcon';
import { CitizenTierEmblem } from './CitizenTierEmblem';
import { ResilientImage } from './ResilientImage';
import { UserAvatar } from './UserAvatar';
import { VerifiedBadgePill } from './VerifiedBadgePill';
import {
  useLiveVerifiedBadge,
  useLiveVerifiedBadges,
} from '../hooks/useLiveVerifiedBadge';

const normalizeComparableText = (value?: string): string =>
  (value || '').trim().replace(/\s+/g, ' ').toLowerCase();

interface ReportDetailModalProps {
  report: CivicReport | null;
  currentUser: UserProfile | null;
  currentUserTier?: CitizenTierNumber;
  canModerateReport?: boolean;
  isConfirmed: boolean;
  isConfirming?: boolean;
  isResolutionConfirmed: boolean;
  onClose: () => void;
  onRequireAuth: (reason: string, onAuthenticated: (user: UserProfile) => void) => void;
  onToggleConfirm: (report: CivicReport) => void;
  onAddComment: (
    report: CivicReport,
    text: string,
    userOverride?: UserProfile,
    replyTo?: CommentReplyTarget
  ) => Promise<void> | void;
  onSubmitResolution: (
    report: CivicReport,
    payload: {
      note: string;
      photoUrl?: string;
      markDirectlyAsResolved?: boolean;
    },
    userOverride?: UserProfile
  ) => Promise<void> | void;
  onConfirmResolution: (report: CivicReport, userOverride?: UserProfile) => Promise<void> | void;
  onJoinPowerOutage?: (
    report: CivicReport,
    payload: {
      address: string;
      neighborhood?: string;
      lat?: number;
      lng?: number;
      coverageScope?: OutageCoverageScope;
    },
    userOverride?: UserProfile
  ) => Promise<JoinOutageOutcome | void> | JoinOutageOutcome | void;
  onEditReport?: (report: CivicReport) => void;
  onDeleteReport?: (report: CivicReport) => Promise<void> | void;
}

export const ReportDetailModal: React.FC<ReportDetailModalProps> = ({
  report,
  currentUser,
  currentUserTier,
  canModerateReport = false,
  isConfirmed,
  isConfirming = false,
  isResolutionConfirmed,
  onClose,
  onRequireAuth,
  onToggleConfirm,
  onAddComment,
  onSubmitResolution,
  onConfirmResolution,
  onJoinPowerOutage,
  onEditReport,
  onDeleteReport,
}) => {
  const [cloudComments, setCloudComments] = useState<ReportComment[]>([]);
  const [cloudAffectedStreets, setCloudAffectedStreets] = useState<AffectedStreetEntry[]>([]);
  const [commentText, setCommentText] = useState('');
  const [isSendingComment, setIsSendingComment] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ActiveReplyState | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  const [showResolveForm, setShowResolveForm] = useState(false);
  const [resolutionNote, setResolutionNote] = useState('');
  const [resolutionPhotoFile, setResolutionPhotoFile] = useState<File | null>(null);
  const [resolutionPhotoPreview, setResolutionPhotoPreview] = useState<string | undefined>(undefined);
  const [isSubmittingResolution, setIsSubmittingResolution] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [confirmDeleteReport, setConfirmDeleteReport] = useState(false);
  const [isDeletingReport, setIsDeletingReport] = useState(false);
  const [deleteReportError, setDeleteReportError] = useState<string | null>(null);

  const [showAbuseForm, setShowAbuseForm] = useState(false);
  const [abuseReason, setAbuseReason] = useState<AbuseReason>('Spam ou propaganda');
  const [abuseDetails, setAbuseDetails] = useState('');
  const [isSubmittingAbuse, setIsSubmittingAbuse] = useState(false);
  const [abuseError, setAbuseError] = useState<string | null>(null);
  const [hasFlaggedAbuse, setHasFlaggedAbuse] = useState(false);
  const [abuseSuccessFeedback, setAbuseSuccessFeedback] = useState<string | null>(null);
  const [cloudConfirmedResolution, setCloudConfirmedResolution] = useState(false);
  const [isConfirmingResolution, setIsConfirmingResolution] = useState(false);

  const [showJoinOutageForm, setShowJoinOutageForm] = useState(false);
  const [joinStreetAddress, setJoinStreetAddress] = useState('');
  const [joinCoverageScope, setJoinCoverageScope] =
    useState<OutageCoverageScope>('partial_street');
  const [isJoiningOutage, setIsJoiningOutage] = useState(false);
  const [joinOutageError, setJoinOutageError] = useState<string | null>(null);
  const [joinOutageNotice, setJoinOutageNotice] = useState<string | null>(null);
  const [joinOutageSuccess, setJoinOutageSuccess] = useState<string | null>(null);
  const [existingStreetParticipant, setExistingStreetParticipant] =
    useState<StreetParticipantEntry | null>(null);
  const [confirmedStreetKeys, setConfirmedStreetKeys] = useState<string[]>([]);

  useEffect(() => {
    setReplyingTo(null);
    setCommentError(null);
    if (!report || report.isSeed) {
      setCloudComments([]);
      return;
    }

    const unsubscribe = storageService.subscribeToReportComments(report.id, (list) => {
      setCloudComments(list);
    });
    return () => unsubscribe();
  }, [report?.id, report?.isSeed]);

  useEffect(() => {
    if (!report || report.isSeed || !isUtilityOutageCategory(report.category)) {
      setCloudAffectedStreets([]);
      return;
    }

    const unsubscribe = storageService.subscribeToAffectedStreets(report.id, (list) => {
      setCloudAffectedStreets(list);
    });
    return () => unsubscribe();
  }, [report?.id, report?.isSeed, report?.category]);

  useEffect(() => {
    if (!report || !currentUser) {
      setHasFlaggedAbuse(false);
      return;
    }
    let cancelled = false;
    void storageService
      .hasUserFlaggedReport(report.id, currentUser.uid, Boolean(report.isSeed))
      .then((flagged) => {
        if (!cancelled) setHasFlaggedAbuse(flagged);
      })
      .catch(() => {
        // Non-blocking check
      });
    return () => {
      cancelled = true;
    };
  }, [report?.id, report?.isSeed, currentUser?.uid]);

  useEffect(() => {
    if (!report || !currentUser || report.status !== 'Aguardando confirmação') {
      setCloudConfirmedResolution(false);
      return;
    }
    let cancelled = false;
    void storageService
      .hasUserConfirmedResolution(report.id, currentUser.uid, Boolean(report.isSeed))
      .then((confirmed) => {
        if (!cancelled) setCloudConfirmedResolution(confirmed);
      })
      .catch(() => {
        // Non-blocking check
      });
    return () => {
      cancelled = true;
    };
  }, [report?.id, report?.isSeed, report?.status, currentUser?.uid]);

  useEffect(() => {
    if (
      !showJoinOutageForm ||
      !report ||
      !currentUser ||
      !isUtilityOutageCategory(report.category) ||
      joinStreetAddress.trim().length < 3
    ) {
      setExistingStreetParticipant(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void storageService
        .hasUserJoinedOutageStreet(
          report.id,
          currentUser.uid,
          joinStreetAddress,
          report.neighborhood,
          Boolean(report.isSeed)
        )
        .then((match) => {
          if (!cancelled) setExistingStreetParticipant(match);
        })
        .catch(() => {
          if (!cancelled) setExistingStreetParticipant(null);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    showJoinOutageForm,
    report?.id,
    report?.isSeed,
    report?.category,
    report?.neighborhood,
    currentUser?.uid,
    joinStreetAddress,
  ]);

  const liveComments = report ? (report.isSeed ? report.comments : cloudComments) : [];

  const liveAuthorBadge = useLiveVerifiedBadge({
    uid: report?.authorId,
    cityId: report?.cityId,
    isOfficial: report?.authorIsOfficial,
    badgeType: report?.authorBadgeType,
    label: report?.authorOfficialRole,
    isSeed: report?.isSeed,
  });

  const commentBadgeTargets = useMemo(
    () =>
      liveComments.map((comment) => ({
        uid: comment.authorId,
        isOfficial: comment.isOfficial,
        isSeed: report?.isSeed,
      })),
    [liveComments, report?.isSeed]
  );

  const resolveCommentBadge = useLiveVerifiedBadges(commentBadgeTargets);
  const commentThreads = useMemo(() => buildCommentThreads(liveComments), [liveComments]);

  if (!report) return null;

  const isWaterOutage = report.category === 'Sem Água';
  const isFloodOutage = report.category === 'Alagamento';
  const isOutageCategory = isUtilityOutageCategory(report.category);
  const categoryCoverageOptions = getOutageCoverageOptionsForCategory(report.category);

  const comments = liveComments;
  const mergedAffectedStreets = (() => {
    if (!isOutageCategory) return [];
    const byKey = new Map<
      string,
      {
        streetKey: string;
        address: string;
        coverageScope?: OutageCoverageScope;
        reportsCount: number;
        authorId?: string;
      }
    >();

    const seenBaseStreetKeys = new Set<string>();

    // Prefer detailed subcollection records first so coverageScope & reportsCount are preserved
    cloudAffectedStreets.forEach((s) => {
      if (!s.address || !s.address.trim()) return;
      const key =
        s.streetKey || buildOutageStreetKey(s.address, s.neighborhoodKey || report.neighborhood);
      seenBaseStreetKeys.add(normalizeStreetKey(s.address));
      if (!byKey.has(key)) {
        byKey.set(key, {
          streetKey: key,
          address: s.address.trim(),
          coverageScope: s.coverageScope,
          reportsCount: s.reportsCount ?? 1,
          authorId: s.authorId,
        });
      }
    });

    const pushFallback = (
      addr?: string,
      fallbackScope?: OutageCoverageScope,
      fallbackAuthorId?: string
    ) => {
      if (!addr || !addr.trim()) return;
      const baseKey = normalizeStreetKey(addr);
      const compoundKey = buildOutageStreetKey(addr, report.neighborhood);
      if (byKey.has(compoundKey) || byKey.has(baseKey) || seenBaseStreetKeys.has(baseKey)) {
        return;
      }
      byKey.set(compoundKey, {
        streetKey: compoundKey,
        address: addr.trim(),
        coverageScope: fallbackScope,
        reportsCount: 1,
        authorId: fallbackAuthorId,
      });
    };

    pushFallback(report.address, report.outageCoverage, report.authorId);
    report.affectedStreets?.forEach((addr) => pushFallback(addr));

    return Array.from(byKey.values());
  })();
  const displayedStreetsCount = Math.max(
    mergedAffectedStreets.length,
    getReportAffectedStreetsCount(report)
  );
  const categoryMeta = CATEGORY_MAP[report.category];
  const urgencyMeta = URGENCY_META[report.urgency];
  const statusMeta = STATUS_META[report.status];
  const daysOpen = getDaysOpen(report.createdAt, report.resolution?.resolvedAt);
  const authorDisplayName = (report.authorName || '').trim() || 'Morador(a)';
  const showDescription =
    Boolean(report.description?.trim()) &&
    normalizeComparableText(report.description) !== normalizeComparableText(report.title);
  const effectiveResolutionConfirmed = isResolutionConfirmed || cloudConfirmedResolution;
  const isAuthor = Boolean(
    currentUser && report.authorId && currentUser.uid === report.authorId
  );
  const isResolutionSubmitter = Boolean(
    currentUser &&
      report.resolution?.submittedById &&
      currentUser.uid === report.resolution.submittedById
  );
  const canConfirmAsOwnerOrMod = isAuthor || canModerateReport;
  const canResolveDirectly = Boolean(
    report.isSeed || canModerateReport || isAuthor
  );

  const handleShareDemand = async () => {
    const shareUrl = buildReportShareUrl(report.id, report.cityId);

    const shareText = [
      `📍 *Olho na Rua — Cobrança de Zeladoria*`,
      `🏙️ Cidade: ${report.cityName} - ${report.cityState}`,
      `⚠️ Problema: ${report.title} (${report.category})`,
      `📌 Endereço: ${report.address} · Bairro ${report.neighborhood}`,
      `⏱️ Tempo em aberto: ${formatDaysOpenLabel(daysOpen)}`,
      `🚨 Urgência: ${report.urgency} | Status: ${report.status}`,
      `👥 Moradores afetados confirmados: ${report.confirmations}`,
      `🔗 Acompanhar e apoiar: ${shareUrl}`,
    ].join('\n');

    try {
      if (navigator.share) {
        await navigator.share({
          title: `Olho na Rua: ${report.title}`,
          text: shareText,
          url: shareUrl,
        });
        setShareFeedback('Resumo e link compartilhados!');
      } else {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('Cobrança e link copiados para colar no WhatsApp!');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('Cobrança e link copiados para colar no WhatsApp!');
      } catch {
        setShareFeedback('Não foi possível copiar automaticamente.');
      }
    }

    window.setTimeout(() => setShareFeedback(null), 3500);
  };

  const handleConfirmDeleteReport = async () => {
    if (!onDeleteReport || isDeletingReport) return;
    setIsDeletingReport(true);
    setDeleteReportError(null);
    try {
      await onDeleteReport(report);
      onClose();
    } catch (err) {
      setDeleteReportError(
        getFriendlyErrorMessage(err, 'Não foi possível excluir a ocorrência agora.')
      );
    } finally {
      setIsDeletingReport(false);
    }
  };

  const handleStartReply = (comment: ReportComment, rootCommentId: string) => {
    const authorName = (comment.author || '').trim() || 'Morador(a)';
    setReplyingTo({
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
    setIsSendingComment(true);
    setCommentError(null);
    const replyToPayload: CommentReplyTarget | undefined = replyingTo
      ? {
          parentCommentId: replyingTo.rootCommentId,
          replyToAuthorId: replyingTo.replyToAuthorId,
          replyToAuthorName: replyingTo.replyToAuthorName,
        }
      : undefined;
    try {
      await onAddComment(report, text, userOverride, replyToPayload);
      setCommentText('');
      setReplyingTo(null);
    } catch (err) {
      setCommentError(
        getFriendlyErrorMessage(err, 'Não foi possível enviar o comentário agora.')
      );
    } finally {
      setIsSendingComment(false);
    }
  };

  const handleOpenAbuseForm = () => {
    setAbuseError(null);
    if (!currentUser) {
      onRequireAuth('Para reportar abuso ou spam, entre com sua conta Google', () => {
        setShowAbuseForm(true);
      });
      return;
    }
    setShowAbuseForm((prev) => !prev);
  };

  const handleSubmitAbuse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setIsSubmittingAbuse(true);
    setAbuseError(null);
    try {
      await storageService.reportAbuseOrSpam(report, currentUser, abuseReason, abuseDetails);
      setHasFlaggedAbuse(true);
      setShowAbuseForm(false);
      setAbuseDetails('');
      setAbuseSuccessFeedback('Denúncia enviada para análise prioritária da moderação.');
    } catch (err) {
      setAbuseError(
        getFriendlyErrorMessage(err, 'Não foi possível registrar sua denúncia agora.')
      );
    } finally {
      setIsSubmittingAbuse(false);
    }
  };

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed) return;

    if (!currentUser) {
      onRequireAuth('Para publicar um comentário, escolha sua conta Google', (authedUser) => {
        void executeAddComment(trimmed, authedUser);
      });
      return;
    }

    void executeAddComment(trimmed);
  };

  const clearResolutionPhoto = () => {
    if (resolutionPhotoPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(resolutionPhotoPreview);
    }
    setResolutionPhotoFile(null);
    setResolutionPhotoPreview(undefined);
  };

  const handleResolutionPhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResolveError(null);
    try {
      validateImageFile(file);
      if (resolutionPhotoPreview?.startsWith('blob:')) {
        URL.revokeObjectURL(resolutionPhotoPreview);
      }
      setResolutionPhotoFile(file);
      setResolutionPhotoPreview(URL.createObjectURL(file));
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Erro ao processar foto.');
    } finally {
      e.target.value = '';
    }
  };

  const executeSubmitResolution = async (
    markDirectlyAsResolved: boolean,
    userOverride?: UserProfile
  ) => {
    setIsSubmittingResolution(true);
    try {
      let uploadedPhotoUrl: string | undefined;
      if (resolutionPhotoFile) {
        const uploaded = await uploadImageAsset(resolutionPhotoFile, {
          folder: 'resolutions',
          userId: userOverride?.uid || currentUser?.uid,
        });
        uploadedPhotoUrl = uploaded.url;
      }

      await onSubmitResolution(
        report,
        {
          note:
            resolutionNote.trim() || 'Foto comprobatória da solução enviada pela comunidade.',
          photoUrl: uploadedPhotoUrl,
          markDirectlyAsResolved,
        },
        userOverride
      );
      setShowResolveForm(false);
      setResolutionNote('');
      clearResolutionPhoto();
      setResolveError(null);
    } catch (err) {
      setResolveError(
        getFriendlyErrorMessage(err, 'Não foi possível registrar a solução agora.')
      );
    } finally {
      setIsSubmittingResolution(false);
    }
  };

  const handleSubmitResolution = (markDirectlyAsResolved: boolean) => {
    if (!resolutionNote.trim() && !resolutionPhotoFile) {
      setResolveError(
        'Envie uma foto comprobatória ou escreva uma nota explicando como o problema foi resolvido.'
      );
      return;
    }

    if (!currentUser) {
      onRequireAuth('Para registrar a solução do problema, entre com sua conta', (authedUser) => {
        void executeSubmitResolution(markDirectlyAsResolved, authedUser);
      });
      return;
    }

    void executeSubmitResolution(markDirectlyAsResolved);
  };

  const handleOpenResolveForm = () => {
    if (!currentUser) {
      onRequireAuth('Para marcar um problema como resolvido, entre com sua conta', () => {
        setShowResolveForm(true);
      });
      return;
    }
    setShowResolveForm(true);
  };

  const executeConfirmResolution = async (userOverride?: UserProfile) => {
    setIsConfirmingResolution(true);
    setResolveError(null);
    try {
      await onConfirmResolution(report, userOverride);
      setCloudConfirmedResolution(true);
    } catch (err) {
      setResolveError(
        getFriendlyErrorMessage(err, 'Não foi possível confirmar a solução agora.')
      );
    } finally {
      setIsConfirmingResolution(false);
    }
  };

  const handleConfirmResolutionClick = () => {
    if (isConfirmingResolution || effectiveResolutionConfirmed) return;
    if (!currentUser) {
      onRequireAuth('Para confirmar que o problema foi resolvido, entre com sua conta', (authedUser) => {
        void executeConfirmResolution(authedUser);
      });
      return;
    }
    void executeConfirmResolution();
  };

  const executeJoinOutage = async (cleanAddr: string, userOverride?: UserProfile) => {
    if (!onJoinPowerOutage) return;
    setIsJoiningOutage(true);
    setJoinOutageError(null);
    setJoinOutageNotice(null);
    setJoinOutageSuccess(null);
    try {
      let resolvedLat: number | undefined;
      let resolvedLng: number | undefined;
      try {
        const queryAddr = report.neighborhood
          ? `${cleanAddr}, ${report.neighborhood}`
          : cleanAddr;
        const geo = await geocodeAddressInCity(queryAddr, {
          id: report.cityId,
          name: report.cityName,
          state: report.cityState,
          lat: report.lat,
          lng: report.lng,
        });
        if (geo) {
          resolvedLat = geo.lat;
          resolvedLng = geo.lng;
        }
      } catch {
        // Optional geocoding enrichment
      }

      const outcome = await onJoinPowerOutage(
        report,
        {
          address: cleanAddr,
          neighborhood: report.neighborhood,
          lat: resolvedLat,
          lng: resolvedLng,
          coverageScope: joinCoverageScope,
        },
        userOverride
      );

      if (outcome?.status === 'requires_auth') {
        setJoinOutageNotice('Entre com sua conta Google para concluir a confirmação da sua rua.');
        return;
      }

      const confirmedKey =
        outcome?.streetKey || buildOutageStreetKey(cleanAddr, report.neighborhood);

      if (outcome?.status === 'already_joined') {
        setConfirmedStreetKeys((prev) =>
          prev.includes(confirmedKey) ? prev : [...prev, confirmedKey]
        );
        setJoinOutageNotice(
          outcome.coverageScope === 'full_street'
            ? 'Você já confirmou esta rua como toda a rua neste alerta.'
            : 'Você já confirmou esta rua. Se o problema piorou, mude a abrangência para "Toda a rua" sem duplicar.'
        );
        return;
      }

      if (outcome?.status === 'unavailable') {
        setJoinOutageError('Este alerta não está mais disponível para receber novas ruas.');
        return;
      }

      setConfirmedStreetKeys((prev) =>
        prev.includes(confirmedKey) ? prev : [...prev, confirmedKey]
      );
      setJoinStreetAddress('');
      setExistingStreetParticipant(null);
      setShowJoinOutageForm(false);
      setJoinOutageSuccess(
        outcome?.status === 'updated_scope'
          ? 'Abrangência da sua rua atualizada sem duplicar sua confirmação!'
          : 'Sua rua e abrangência foram somadas a este alerta!'
      );
    } catch (err) {
      setJoinOutageError(
        getFriendlyErrorMessage(err, 'Não foi possível adicionar sua rua agora.')
      );
    } finally {
      setIsJoiningOutage(false);
    }
  };

  const handleSubmitJoinOutage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onJoinPowerOutage) return;
    const cleanAddr = joinStreetAddress.trim();
    if (cleanAddr.length < 3) {
      setJoinOutageError('Informe o nome da sua rua ou avenida.');
      return;
    }

    if (!currentUser) {
      const alertNoun = isWaterOutage
        ? 'alerta de falta de água'
        : isFloodOutage
          ? 'alerta de alagamento'
          : 'alerta de falta de energia';
      onRequireAuth(`Para juntar sua rua ao ${alertNoun}, entre com sua conta Google`, (authedUser) => {
        void executeJoinOutage(cleanAddr, authedUser);
      });
      return;
    }

    await executeJoinOutage(cleanAddr);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-report-title"
    >
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Sticky top header */}
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-xs text-slate-600">
            <CategoryIcon
              category={report.category}
              size={16}
              className={`${categoryMeta.iconTextClass} shrink-0`}
            />
            <span className="font-semibold text-slate-800 truncate">{report.category}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">
              {report.cityName} - {report.cityState}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-5 space-y-4">
          {/* Social-style author header above the photo */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar src={report.authorPhotoUrl} name={authorDisplayName} size="md" />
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
                        report.authorTier ??
                        (currentUser && report.authorId === currentUser.uid
                          ? currentUserTier || 1
                          : undefined);
                      return resolvedTier && resolvedTier > 0 ? (
                        <CitizenTierEmblem tier={resolvedTier} variant="inline" />
                      ) : null;
                    })()
                  )}
                </div>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  Publicado em {formatDateBR(report.createdAt)}
                  {report.editedAt ? ' · Editado' : ''}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="flex items-center justify-end gap-1.5 text-xs font-semibold">
                {report.status === 'Resolvido' ? (
                  <CheckCircle2 size={14} className="text-emerald-600" />
                ) : report.status === 'Aguardando confirmação' ? (
                  <Clock size={14} className="text-sky-600" />
                ) : (
                  <AlertTriangle size={14} className="text-amber-600" />
                )}
                <span className={statusMeta.textClass}>{statusMeta.label}</span>
              </div>
              <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                <span className={`font-medium ${urgencyMeta.textClass}`}>
                  Urgência {report.urgency}
                </span>
                <span aria-hidden="true"> · </span>
                <span>
                  {report.status === 'Resolvido'
                    ? `Resolvido em ${daysOpen} ${daysOpen === 1 ? 'dia' : 'dias'}`
                    : formatDaysOpenLabel(daysOpen)}
                </span>
              </p>
            </div>
          </div>

          {/* Enlarged photo */}
          <div className="rounded-2xl overflow-hidden border border-slate-200">
            <ReportPhoto
              src={report.photoUrl}
              alt={report.title}
              category={report.category}
              className="w-full max-h-72"
              archivedLabel={
                !report.photoUrl && report.mediaArchivedAt
                  ? 'Foto arquivada após período de resolução'
                  : undefined
              }
            />
          </div>

          {/* Core details */}
          <div className="space-y-2.5">
            <h2 id="detail-report-title" className="text-xl font-bold text-slate-900 leading-snug">
              {report.title}
            </h2>

            {showDescription && (
              <p className="text-sm text-slate-700 leading-relaxed">{report.description}</p>
            )}

            <div className="flex items-center gap-1.5 text-xs text-slate-600 pt-0.5">
              <MapPin size={14} className="text-slate-400 shrink-0" />
              <span>
                {report.address} · Bairro {report.neighborhood}
              </span>
            </div>

            {isOutageCategory && mergedAffectedStreets.length > 0 && (
              <div
                className={`rounded-2xl border p-4 space-y-2.5 mt-3 ${
                  isWaterOutage
                    ? 'border-sky-200 bg-sky-50/70'
                    : isFloodOutage
                      ? 'border-teal-200 bg-teal-50/70'
                      : 'border-amber-200 bg-amber-50/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    className={`text-xs font-bold ${
                      isWaterOutage
                        ? 'text-sky-900'
                        : isFloodOutage
                          ? 'text-teal-900'
                          : 'text-amber-900'
                    }`}
                  >
                    {isWaterOutage
                      ? `💧 Ruas sem água afetadas no bairro ${report.neighborhood} (${displayedStreetsCount})`
                      : isFloodOutage
                        ? `🌊 Ruas com alagamento no bairro ${report.neighborhood} (${displayedStreetsCount})`
                        : `⚡ Ruas sem energia afetadas no bairro ${report.neighborhood} (${displayedStreetsCount})`}
                  </h3>
                  {report.status !== 'Resolvido' && onJoinPowerOutage && (
                    <button
                      type="button"
                      onClick={() => {
                        setJoinOutageError(null);
                        setJoinOutageNotice(null);
                        setShowJoinOutageForm((prev) => !prev);
                      }}
                      className={`text-[11px] font-bold underline underline-offset-2 ${
                        isWaterOutage
                          ? 'text-sky-900 hover:text-sky-950'
                          : isFloodOutage
                            ? 'text-teal-900 hover:text-teal-950'
                            : 'text-amber-900 hover:text-amber-950'
                      }`}
                    >
                      {showJoinOutageForm ? 'Fechar' : '+ Adicionar minha rua'}
                    </button>
                  )}
                </div>

                <ul
                  className={`space-y-1.5 text-xs max-h-48 overflow-y-auto pr-1 ${
                    isWaterOutage
                      ? 'text-sky-950'
                      : isFloodOutage
                        ? 'text-teal-950'
                        : 'text-amber-950'
                  }`}
                >
                  {mergedAffectedStreets.map((street, idx) => {
                    const scopeMeta = street.coverageScope
                      ? OUTAGE_COVERAGE_MAP[street.coverageScope]
                      : undefined;
                    const isConfirmedByUser = Boolean(
                      currentUser &&
                        (street.authorId === currentUser.uid ||
                          confirmedStreetKeys.includes(street.streetKey))
                    );
                    return (
                      <li
                        key={`${idx}-${street.streetKey || street.address}`}
                        className={`flex items-center justify-between gap-2 bg-white/70 border rounded-lg px-2.5 py-1.5 ${
                          isWaterOutage
                            ? 'border-sky-200/70'
                            : isFloodOutage
                              ? 'border-teal-200/70'
                              : 'border-amber-200/70'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="font-medium truncate">{street.address}</span>
                          {isConfirmedByUser && (
                            <span
                              className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                isWaterOutage
                                  ? 'bg-sky-100 text-sky-900'
                                  : isFloodOutage
                                    ? 'bg-teal-100 text-teal-900'
                                    : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              Você confirmou
                            </span>
                          )}
                        </div>
                        <span
                          className={`shrink-0 text-[11px] font-semibold whitespace-nowrap ${
                            isWaterOutage
                              ? 'text-sky-800'
                              : isFloodOutage
                                ? 'text-teal-800'
                                : 'text-amber-800'
                          }`}
                        >
                          {scopeMeta
                            ? scopeMeta.shortLabel
                            : isWaterOutage
                              ? 'Sem água'
                              : isFloodOutage
                                ? 'Alagamento'
                                : 'Sem luz'}
                          {street.reportsCount > 1 ? ` · ${street.reportsCount} relatos` : ''}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                {joinOutageSuccess && (
                  <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                    {joinOutageSuccess}
                  </p>
                )}

                {showJoinOutageForm && report.status !== 'Resolvido' && onJoinPowerOutage && (
                  <form
                    onSubmit={handleSubmitJoinOutage}
                    className={`pt-2 border-t space-y-2.5 ${
                      isWaterOutage
                        ? 'border-sky-200/80'
                        : isFloodOutage
                          ? 'border-teal-200/80'
                          : 'border-amber-200/80'
                    }`}
                  >
                    <input
                      type="text"
                      value={joinStreetAddress}
                      onChange={(e) => {
                        setJoinStreetAddress(e.target.value);
                        if (joinOutageError) setJoinOutageError(null);
                        if (joinOutageNotice) setJoinOutageNotice(null);
                      }}
                      placeholder="Nome da sua rua ou trecho (ex: Rua das Flores, altura 300)"
                      className={`w-full h-10 px-3 rounded-xl border bg-white text-xs text-slate-900 focus:outline-none ${
                        isWaterOutage
                          ? 'border-sky-300 focus:border-sky-600'
                          : isFloodOutage
                            ? 'border-teal-300 focus:border-teal-600'
                            : 'border-amber-300 focus:border-amber-600'
                      }`}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                      {categoryCoverageOptions.map((opt) => {
                        const active = joinCoverageScope === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setJoinCoverageScope(opt.id)}
                            className={`px-2.5 py-2 rounded-lg border text-left transition-colors ${
                              active
                                ? isWaterOutage
                                  ? 'border-sky-700 bg-sky-700 text-white'
                                  : isFloodOutage
                                    ? 'border-teal-700 bg-teal-700 text-white'
                                    : 'border-amber-700 bg-amber-700 text-white'
                                : isWaterOutage
                                  ? 'border-sky-200 bg-white text-sky-950 hover:bg-sky-100/60'
                                  : isFloodOutage
                                    ? 'border-teal-200 bg-white text-teal-950 hover:bg-teal-100/60'
                                    : 'border-amber-200 bg-white text-amber-950 hover:bg-amber-100/60'
                            }`}
                          >
                            <div className="text-[11px] font-bold leading-tight">
                              {opt.shortLabel}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {(joinOutageNotice || existingStreetParticipant) && !joinOutageError && (
                      <p
                        className={`text-[11px] font-medium rounded-lg px-2.5 py-1.5 border ${
                          isWaterOutage
                            ? 'text-sky-900 bg-sky-100/80 border-sky-300'
                            : isFloodOutage
                              ? 'text-teal-900 bg-teal-100/80 border-teal-300'
                              : 'text-amber-900 bg-amber-100/80 border-amber-300'
                        }`}
                      >
                        {joinOutageNotice ??
                          (existingStreetParticipant?.coverageScope === 'full_street'
                            ? 'Você já confirmou esta rua como toda a rua neste alerta.'
                            : 'Você já confirmou esta rua. Caso o problema piorou, selecione "Toda a rua" para ampliar sem duplicar a contagem.')}
                      </p>
                    )}
                    {joinOutageError && (
                      <p className="text-[11px] font-medium text-red-700">{joinOutageError}</p>
                    )}
                    <button
                      type="submit"
                      disabled={isJoiningOutage}
                      className={`w-full min-h-[38px] px-3 rounded-xl disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 ${
                        isWaterOutage
                          ? 'bg-sky-700 hover:bg-sky-800'
                          : isFloodOutage
                            ? 'bg-teal-700 hover:bg-teal-800'
                            : 'bg-amber-700 hover:bg-amber-800'
                      }`}
                    >
                      {isJoiningOutage ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : isWaterOutage || isFloodOutage ? (
                        <Waves size={13} />
                      ) : (
                        <ZapOff size={13} />
                      )}
                      <span>
                        {isJoiningOutage ? 'Registrando...' : 'Somar minha rua ao alerta'}
                      </span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Primary Action Row: Confirm + Share Demand */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={(report.status === 'Resolvido' && !report.isSeed) || isConfirming}
              onClick={() => onToggleConfirm(report)}
              aria-pressed={isConfirmed}
              aria-busy={isConfirming}
              className={`min-h-[48px] px-4 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors tabular-nums active:scale-[0.98] ${
                report.status === 'Resolvido' && !report.isSeed
                  ? 'disabled:opacity-75 disabled:cursor-default'
                  : 'disabled:cursor-wait'
              } ${
                isConfirmed
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-900 hover:bg-slate-200'
              }`}
            >
              <ThumbsUp size={16} />
              <span>
                {report.status === 'Resolvido' && !report.isSeed
                  ? `Apoios registrados (${report.confirmations})`
                  : isConfirmed
                  ? `Confirmado por você (${report.confirmations})`
                  : `Confirmar · Também me afeta (${report.confirmations})`}
              </span>
            </button>

            <button
              type="button"
              onClick={handleShareDemand}
              className="min-h-[48px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <Share2 size={16} className="text-teal-700" />
              <span>Compartilhar Cobrança</span>
            </button>
          </div>

          {shareFeedback && (
            <div className="rounded-xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 text-xs font-medium text-teal-900 flex items-center gap-2">
              <Check size={15} className="text-teal-700 shrink-0" />
              <span>{shareFeedback}</span>
            </div>
          )}

          {/* Abuse / Spam Flagging Row */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-end gap-2">
              {hasFlaggedAbuse ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
                  <Flag size={13} className="shrink-0" />
                  <span>{abuseSuccessFeedback || 'Você já denunciou este relato à moderação.'}</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleOpenAbuseForm}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-red-700 transition-colors py-0.5"
                >
                  <Flag size={13} />
                  <span>Reportar abuso/spam</span>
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
                    <span>Reportar conteúdo impróprio ou spam</span>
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
                  {ABUSE_REASONS.map((reasonOption) => {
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
                  placeholder="Explique rapidamente o motivo (opcional, máx. 300 caracteres)..."
                  className="w-full p-2.5 rounded-xl border border-red-200 bg-white text-xs text-slate-900 resize-none"
                />

                {abuseError && (
                  <p className="text-xs font-medium text-red-700">{abuseError}</p>
                )}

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

          {/* Author management actions: Edit (open) + Delete */}
          {isAuthor && (onEditReport || onDeleteReport) && (
            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900">
                  Gerenciar sua ocorrência
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  {report.status === 'Em aberto' && onEditReport && (
                    <button
                      type="button"
                      disabled={isDeletingReport}
                      onClick={() => onEditReport(report)}
                      className="min-h-[36px] px-3 rounded-xl border border-teal-700/30 bg-white hover:bg-teal-50 text-teal-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Pencil size={13} />
                      <span>Editar</span>
                    </button>
                  )}

                  {onDeleteReport &&
                    (!confirmDeleteReport ? (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteReportError(null);
                          setConfirmDeleteReport(true);
                        }}
                        className="min-h-[36px] px-3 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 size={13} />
                        <span>Excluir</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeletingReport}
                          onClick={() => void handleConfirmDeleteReport()}
                          className="min-h-[36px] px-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1"
                        >
                          {isDeletingReport && <Loader2 size={12} className="animate-spin" />}
                          <span>{isDeletingReport ? 'Excluindo...' : 'Confirmar exclusão'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isDeletingReport}
                          onClick={() => {
                            setConfirmDeleteReport(false);
                            setDeleteReportError(null);
                          }}
                          className="min-h-[36px] px-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold"
                        >
                          Cancelar
                        </button>
                      </div>
                    ))}
                </div>
              </div>
              {deleteReportError && (
                <p role="alert" className="text-xs font-medium text-red-700">
                  {deleteReportError}
                </p>
              )}
            </section>
          )}

          {/* Resolution Section / Workflow */}
          <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            {report.status === 'Em aberto' && !showResolveForm && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAuthor
                      ? 'Você publicou esta ocorrência'
                      : 'O problema já foi solucionado?'}
                  </h3>
                  <p className="text-xs text-slate-600">
                    {isAuthor
                      ? 'Se o problema já foi resolvido, anexe uma foto ou nota e conclua direto em Resolvidos.'
                      : 'Envie uma nota ou foto comprobatória para que outros moradores confirmem.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenResolveForm}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white hover:border-emerald-600 hover:bg-emerald-50 hover:text-emerald-900 text-slate-800 text-xs font-semibold shrink-0 flex items-center justify-center gap-1.5 transition-colors shadow-2xs whitespace-nowrap"
                >
                  <CheckCircle2 size={15} className="text-emerald-700" />
                  <span>Marcar como Resolvido</span>
                </button>
              </div>
            )}

            {report.status === 'Em aberto' && showResolveForm && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Comprovar solução do problema
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowResolveForm(false)}
                    className="text-xs text-slate-500 hover:text-slate-800"
                  >
                    Cancelar
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  placeholder="Explique o que foi feito (ex: Prefeitura tapou o buraco hoje cedo)..."
                  className="w-full p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 resize-none"
                />

                {resolutionPhotoPreview ? (
                  <div className="relative rounded-xl overflow-hidden border border-slate-200">
                    <img
                      src={resolutionPhotoPreview}
                      alt="Foto comprobatória"
                      className="w-full max-h-40 object-cover"
                    />
                    <button
                      type="button"
                      onClick={clearResolutionPhoto}
                      className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-slate-900/80 text-white text-[11px] font-semibold"
                    >
                      Remover foto
                    </button>
                  </div>
                ) : (
                  <label className="flex items-center justify-center gap-2 h-11 rounded-xl border border-dashed border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
                    <Camera size={15} className="text-teal-700" />
                    <span>Anexar foto comprobatória (opcional se houver nota)</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleResolutionPhotoChange}
                      className="sr-only"
                    />
                  </label>
                )}

                {resolveError && (
                  <p className="text-xs text-red-700 font-medium">{resolveError}</p>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  {canResolveDirectly ? (
                    <>
                      <button
                        type="button"
                        disabled={isSubmittingResolution}
                        onClick={() => handleSubmitResolution(true)}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        Concluir e marcar como Resolvido
                      </button>
                      <button
                        type="button"
                        disabled={isSubmittingResolution}
                        onClick={() => handleSubmitResolution(false)}
                        className="min-h-[44px] px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-semibold sm:whitespace-nowrap"
                      >
                        Enviar para confirmação da vizinhança
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isSubmittingResolution}
                      onClick={() => handleSubmitResolution(false)}
                      className="flex-1 min-h-[44px] px-3 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      Enviar para confirmação da vizinhança
                    </button>
                  )}
                </div>
              </div>
            )}

            {report.status === 'Aguardando confirmação' && (
              <div className="space-y-3">
                <div>
                  <p
                    className={`text-xs font-semibold ${
                      isAuthor && !isResolutionSubmitter ? 'text-emerald-900' : 'text-sky-900'
                    }`}
                  >
                    {isAuthor && !isResolutionSubmitter
                      ? 'Solução informada — confirme se o problema foi resolvido'
                      : 'Aguardando confirmação dos moradores'}
                  </p>
                  {isAuthor && (
                    <p className="text-xs text-slate-600 mt-1">
                      {isResolutionSubmitter
                        ? 'Você enviou para confirmação da vizinhança, mas como autor pode concluir direto abaixo.'
                        : 'Outro usuário enviou o registro abaixo. Como dono desta publicação, confirme para encerrar em Resolvidos.'}
                    </p>
                  )}
                  {report.resolution?.note && (
                    <p className="text-xs text-slate-700 mt-1.5">{report.resolution.note}</p>
                  )}
                  {report.resolution && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Informado por {report.resolution.submittedBy} em{' '}
                      {formatDateBR(report.resolution.submittedAt)} ·{' '}
                      {report.resolution.confirmationsCount} confirmação(ões)
                    </p>
                  )}
                </div>

                {report.resolution?.photoUrl && (
                  <ResilientImage
                    src={report.resolution.photoUrl}
                    alt="Foto da solução enviada"
                    containerClassName="relative w-full aspect-[16/9] max-h-48 rounded-xl border border-slate-200"
                    className="w-full h-full object-cover"
                    loading="eager"
                  />
                )}

                {resolveError && (
                  <p role="alert" className="text-xs text-red-700 font-medium">{resolveError}</p>
                )}

                <button
                  type="button"
                  disabled={effectiveResolutionConfirmed || isConfirmingResolution}
                  onClick={handleConfirmResolutionClick}
                  className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {isConfirmingResolution ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={15} />
                  )}
                  <span>
                    {effectiveResolutionConfirmed
                      ? 'Você confirmou a solução'
                      : isConfirmingResolution
                      ? 'Confirmando...'
                      : canConfirmAsOwnerOrMod
                      ? 'Confirmar e marcar como Resolvido'
                      : 'Sim, foi resolvido!'}
                  </span>
                </button>
              </div>
            )}

            {report.status === 'Resolvido' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 size={15} />
                    Problema resolvido pela comunidade/poder público
                  </span>
                  <span className="text-xs font-mono font-semibold text-emerald-800 tabular-nums">
                    {daysOpen} {daysOpen === 1 ? 'dia' : 'dias'} até solução
                  </span>
                </div>
                {report.resolution?.note && (
                  <p className="text-xs text-slate-700">{report.resolution.note}</p>
                )}
                {report.resolution?.photoUrl ? (
                  <ResilientImage
                    src={report.resolution.photoUrl}
                    alt="Comprovante da solução"
                    containerClassName="relative w-full aspect-[16/9] max-h-48 rounded-xl border border-slate-200"
                    className="w-full h-full object-cover"
                    loading="eager"
                  />
                ) : (
                  report.mediaArchivedAt && (
                    <p className="text-[11px] text-slate-500 italic">
                      Fotos originais arquivadas após 90 dias de conclusão para otimização do armazenamento.
                    </p>
                  )
                )}
                <p className="text-[11px] text-slate-500">
                  Aberto em {formatDateBR(report.createdAt)} · Concluído em{' '}
                  {formatDateBR(
                    report.resolution?.resolvedAt ||
                      report.resolution?.submittedAt ||
                      report.createdAt
                  )}
                </p>
              </div>
            )}
          </section>

          {/* Community Comments */}
          <section className="space-y-3 pt-1">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <MessageSquare size={16} className="text-slate-500" />
              <span>Comentários ({comments.length})</span>
            </h3>

            {comments.length === 0 ? (
              <p className="text-xs text-slate-500 py-1">
                Nenhum comentário ainda. Compartilhe se a situação mudou ou se você tem um número de protocolo.
              </p>
            ) : (
              <div className="space-y-3">
                {commentThreads.map(({ root, replies }) => {
                  const renderCommentItem = (
                    comment: ReportComment,
                    rootId: string,
                    isReply: boolean
                  ) => {
                    const commentAuthor = (comment.author || '').trim() || 'Morador(a)';
                    const resolvedCommentBadge = resolveCommentBadge(
                      comment.authorId,
                      report.cityId,
                      {
                        isOfficial: comment.isOfficial,
                        badgeType: comment.badgeType,
                        label: comment.officialRole,
                      },
                      report.isSeed
                    );
                    const isActiveReplyTarget = replyingTo?.replyToCommentId === comment.id;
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
                              onClick={() => handleStartReply(comment, rootId)}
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
                      {renderCommentItem(root, root.id, false)}
                      {replies.map((reply) => renderCommentItem(reply, root.id, true))}
                    </div>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleCommentSubmit} className="space-y-1.5 pt-1">
              {replyingTo && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-teal-50/90 border border-teal-200 px-3 py-1.5 text-xs text-teal-950">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CornerDownRight size={13} className="text-teal-700 shrink-0" />
                    <span className="truncate">
                      Respondendo a <strong>{replyingTo.replyToAuthorName}</strong>
                      {replyingTo.excerpt
                        ? ` · "${replyingTo.excerpt}${replyingTo.excerpt.length >= 70 ? '…' : ''}"`
                        : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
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
                  value={commentText}
                  onChange={(e) => {
                    setCommentText(e.target.value);
                    if (commentError) setCommentError(null);
                  }}
                  placeholder={
                    replyingTo
                      ? `Responder a ${replyingTo.replyToAuthorName}...`
                      : currentUser
                      ? `Comentar como ${currentUser.displayName}...`
                      : 'Escreva um comentário (será pedido seu e-mail Google ao enviar)...'
                  }
                  aria-label={replyingTo ? `Responder a ${replyingTo.replyToAuthorName}` : 'Comentário'}
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:bg-white focus:border-teal-600"
                />
                <button
                  type="submit"
                  disabled={!commentText.trim() || isSendingComment}
                  aria-label={replyingTo ? 'Enviar resposta' : 'Enviar comentário'}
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
