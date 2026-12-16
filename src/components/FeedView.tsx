import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Sparkles,
  CheckCircle2,
  Flame,
  Clock,
  Loader2,
  Search,
  X,
  MapPin,
  ChevronDown,
  LocateFixed,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import {
  calculatePriorityScore,
  CATEGORY_MAP,
  REPORT_CATEGORIES,
} from '../constants/categories';
import {
  calculateHaversineMeters,
  normalizeNeighborhoodKey,
  normalizeStreetKey,
} from '../services/storageService';
import {
  CityInfo,
  CivicReport,
  FeedSortTab,
  LocalSponsor,
  ReportCategory,
} from '../types/report';
import {
  buildNeighborhoodOptions,
  matchesNeighborhoodFilter,
  matchesSearchTokens,
} from '../utils/searchFilter';
import { CategoryIcon } from './CategoryIcon';
import { NewPostsPill } from './NewPostsPill';
import { OfficialSponsorShowcase } from './OfficialSponsorShowcase';
import { ReportCard } from './ReportCard';
import { SponsorCarousel } from './SponsorCarousel';

const FEED_PAGE_SIZE = 20;
const SAME_CITY_RADIUS_METERS = 85_000;
const IMMEDIATE_RADIUS_METERS = 120;
const SAME_STREET_MAX_DISTANCE_METERS = 1_500;

function isValidCoordPair(lat?: number, lng?: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
  );
}

interface FeedViewProps {
  city: CityInfo;
  reports: CivicReport[];
  sponsors: LocalSponsor[];
  confirmedIds: string[];
  confirmingReportIds?: string[];
  currentUserId?: string;
  activeSortTab: FeedSortTab;
  selectedCategory: ReportCategory | 'Todos';
  selectedNeighborhood?: string;
  userCoords?: { lat: number; lng: number; accuracyMeters?: number } | null;
  userNeighborhood?: string;
  userStreet?: string;
  isDetectingLocation?: boolean;
  onRequestLocation?: () => void;
  isLoadingInitial?: boolean;
  hasMoreReports?: boolean;
  isLoadingMore?: boolean;
  loadMoreError?: string | null;
  totalOpenCount?: number;
  totalResolvedCount?: number;
  neighborhoodCounts?: Record<string, number>;
  discoveryReports?: CivicReport[];
  discoveryHasSameState?: boolean;
  isLoadingDiscovery?: boolean;
  onOpenCitySelector?: () => void;
  onLoadMoreReports?: () => void;
  onChangeSortTab: (tab: FeedSortTab) => void;
  onChangeCategory: (category: ReportCategory | 'Todos') => void;
  onChangeNeighborhood?: (neighborhood: string) => void;
  onToggleConfirm: (reportId: string) => void;
  onOpenDetail: (report: CivicReport) => void;
  onOpenCreate: () => void;
  onTrackSponsorClick?: (sponsor: LocalSponsor) => void;
  onTrackSponsorImpression?: (sponsor: LocalSponsor) => void;
  isCachedFallback?: boolean;
  onRetryFirestore?: () => void;
  pendingNewReports?: CivicReport[];
  pinnedNewReportIds?: string[];
  onRevealNewReports?: () => void;
}

export const FeedView: React.FC<FeedViewProps> = ({
  city,
  reports,
  sponsors,
  confirmedIds,
  confirmingReportIds = [],
  currentUserId,
  activeSortTab,
  selectedCategory,
  selectedNeighborhood: selectedNeighborhoodProp,
  userCoords = null,
  userNeighborhood,
  userStreet,
  isDetectingLocation = false,
  onRequestLocation,
  isLoadingInitial = false,
  hasMoreReports = false,
  isLoadingMore = false,
  loadMoreError = null,
  totalOpenCount,
  totalResolvedCount,
  neighborhoodCounts,
  discoveryReports = [],
  discoveryHasSameState = false,
  isLoadingDiscovery = false,
  onOpenCitySelector,
  onLoadMoreReports,
  onChangeSortTab,
  onChangeCategory,
  onChangeNeighborhood,
  onToggleConfirm,
  onOpenDetail,
  onOpenCreate,
  onTrackSponsorClick,
  onTrackSponsorImpression,
  isCachedFallback = false,
  onRetryFirestore,
  pendingNewReports = [],
  pinnedNewReportIds = [],
  onRevealNewReports,
}) => {
  const [visibleLimit, setVisibleLimit] = useState(FEED_PAGE_SIZE);
  const [searchQuery, setSearchQuery] = useState('');
  const [internalNeighborhood, setInternalNeighborhood] = useState<string>('Todos');
  const selectedNeighborhood =
    selectedNeighborhoodProp !== undefined ? selectedNeighborhoodProp : internalNeighborhood;
  const setSelectedNeighborhood = (next: string) => {
    if (onChangeNeighborhood) {
      onChangeNeighborhood(next);
    } else {
      setInternalNeighborhood(next);
    }
  };
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchQuery('');
    if (!onChangeNeighborhood) {
      setInternalNeighborhood('Todos');
    }
  }, [city.id, onChangeNeighborhood]);

  useEffect(() => {
    setVisibleLimit(FEED_PAGE_SIZE);
  }, [city.id, activeSortTab, selectedCategory, searchQuery, selectedNeighborhood]);

  const neighborhoodOptions = useMemo(
    () =>
      buildNeighborhoodOptions(
        reports.map((report) => report.neighborhood),
        neighborhoodCounts
      ),
    [reports, neighborhoodCounts]
  );

  const hasValidCityUserCoords = useMemo(() => {
    if (!userCoords || !isValidCoordPair(userCoords.lat, userCoords.lng)) {
      return false;
    }
    return (
      calculateHaversineMeters(
        userCoords.lat,
        userCoords.lng,
        city.lat,
        city.lng
      ) <= SAME_CITY_RADIUS_METERS
    );
  }, [userCoords?.lat, userCoords?.lng, city.lat, city.lng]);

  const distanceByReportId = useMemo(() => {
    const map = new Map<string, number>();
    if (!hasValidCityUserCoords || !userCoords) return map;
    for (const report of reports) {
      if (isValidCoordPair(report.lat, report.lng)) {
        map.set(
          report.id,
          Math.round(
            calculateHaversineMeters(
              userCoords.lat,
              userCoords.lng,
              report.lat,
              report.lng
            )
          )
        );
      }
    }
    return map;
  }, [hasValidCityUserCoords, userCoords?.lat, userCoords?.lng, reports]);

  const filteredReports = useMemo(() => {
    const byStatus = reports.filter((report) => {
      if (activeSortTab === 'resolved') {
        return report.status === 'Resolvido';
      }
      return report.status !== 'Resolvido';
    });

    const byCategory =
      selectedCategory === 'Todos'
        ? byStatus
        : byStatus.filter((report) => report.category === selectedCategory);

    const byNeighborhoodAndQuery = byCategory.filter((report) => {
      if (!matchesNeighborhoodFilter(report.neighborhood, selectedNeighborhood)) {
        return false;
      }
      return matchesSearchTokens(
        [
          report.title,
          report.description,
          report.address,
          report.neighborhood,
          report.category,
          ...(report.affectedStreets ?? []),
        ],
        searchQuery
      );
    });

    const userNeighKey = userNeighborhood
      ? normalizeNeighborhoodKey(userNeighborhood)
      : '';
    const userStreetKey = userStreet ? normalizeStreetKey(userStreet) : '';
    const hasUserStreetKey = Boolean(
      userStreetKey && userStreetKey !== 'rua-principal'
    );

    const getProximityTier = (report: CivicReport): number => {
      const dist = distanceByReportId.get(report.id) ?? null;
      const reportNeighKey = normalizeNeighborhoodKey(
        report.neighborhood || 'Centro'
      );
      const sameNeighborhood = Boolean(userNeighKey && reportNeighKey === userNeighKey);

      const reportStreetKey = report.address ? normalizeStreetKey(report.address) : '';
      const matchesAffectedStreet = Boolean(
        hasUserStreetKey &&
          report.affectedStreets?.some(
            (street) => normalizeStreetKey(street) === userStreetKey
          )
      );
      const sameStreetName = Boolean(
        hasUserStreetKey &&
          ((reportStreetKey && reportStreetKey === userStreetKey) ||
            matchesAffectedStreet)
      );
      const isImmediateStreet =
        (sameStreetName && (dist === null || dist <= SAME_STREET_MAX_DISTANCE_METERS)) ||
        (dist !== null && dist <= IMMEDIATE_RADIUS_METERS);

      if (isImmediateStreet) return 0; // Minha rua / entorno imediato
      if (sameNeighborhood) return 1; // Ruas do meu bairro
      if (dist !== null) return 2; // Bairros próximos e demais pontos ordenados por distância
      return 3; // Sem coordenadas válidas
    };

    const pinnedSet =
      activeSortTab !== 'resolved' && pinnedNewReportIds.length > 0
        ? new Set(pinnedNewReportIds)
        : null;

    return [...byNeighborhoodAndQuery].sort((a, b) => {
      if (pinnedSet) {
        const aPinned = pinnedSet.has(a.id);
        const bPinned = pinnedSet.has(b.id);
        if (aPinned !== bPinned) return aPinned ? -1 : 1;
        if (aPinned && bPinned) {
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        }
      }
      if (activeSortTab === 'nearby') {
        const tierDiff = getProximityTier(a) - getProximityTier(b);
        if (tierDiff !== 0) return tierDiff;

        const distA = distanceByReportId.get(a.id) ?? null;
        const distB = distanceByReportId.get(b.id) ?? null;
        if (distA !== null && distB !== null && distA !== distB) {
          return distA - distB;
        }
        if (distA !== null && distB === null) return -1;
        if (distA === null && distB !== null) return 1;

        const prioDiff = calculatePriorityScore(b) - calculatePriorityScore(a);
        if (prioDiff !== 0) return prioDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (activeSortTab === 'priorities') {
        const diff = calculatePriorityScore(b) - calculatePriorityScore(a);
        if (diff !== 0) return diff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (activeSortTab === 'resolved') {
        const aTime = new Date(a.resolution?.resolvedAt || a.createdAt).getTime();
        const bTime = new Date(b.resolution?.resolvedAt || b.createdAt).getTime();
        return bTime - aTime;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    reports,
    activeSortTab,
    pinnedNewReportIds,
    selectedCategory,
    selectedNeighborhood,
    searchQuery,
    userNeighborhood,
    userStreet,
    distanceByReportId,
  ]);

  const hasTextOrNeighborhoodFilter =
    searchQuery.trim().length > 0 || selectedNeighborhood !== 'Todos';
  const hasAnyActiveFilter =
    selectedCategory !== 'Todos' || hasTextOrNeighborhoodFilter;

  const selectedNeighborhoodLabel = useMemo(
    () =>
      neighborhoodOptions.find((opt) => opt.key === selectedNeighborhood)?.label ??
      selectedNeighborhood,
    [neighborhoodOptions, selectedNeighborhood]
  );

  const visibleReports = useMemo(
    () => filteredReports.slice(0, visibleLimit),
    [filteredReports, visibleLimit]
  );

  const hasMoreLocal = visibleReports.length < filteredReports.length;
  const canLoadMore = hasMoreLocal || hasMoreReports;

  const handleLoadMore = () => {
    if (hasMoreLocal) {
      setVisibleLimit((prev) => prev + FEED_PAGE_SIZE);
      return;
    }
    if (hasMoreReports && onLoadMoreReports && !isLoadingMore) {
      setVisibleLimit((prev) => prev + FEED_PAGE_SIZE);
      onLoadMoreReports();
    }
  };

  const handleLoadMoreRef = useRef(handleLoadMore);
  handleLoadMoreRef.current = handleLoadMore;

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || !canLoadMore || isLoadingInitial || isLoadingMore || loadMoreError) {
      return;
    }
    // Avoid infinite cloud paging loops when an active filter yields zero matches in a batch
    if (!hasMoreLocal && hasAnyActiveFilter) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          handleLoadMoreRef.current();
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    canLoadMore,
    hasMoreLocal,
    hasAnyActiveFilter,
    isLoadingInitial,
    isLoadingMore,
    loadMoreError,
    visibleReports.length,
  ]);

  const openCount =
    typeof totalOpenCount === 'number'
      ? totalOpenCount
      : reports.filter((r) => r.status !== 'Resolvido').length;
  const resolvedCount =
    typeof totalResolvedCount === 'number'
      ? totalResolvedCount
      : reports.filter((r) => r.status === 'Resolvido').length;

  const officialSponsors = useMemo(
    () => sponsors.filter((s) => s.isOfficialSponsor === true),
    [sponsors]
  );

  const standardSponsors = useMemo(
    () => sponsors.filter((s) => s.isOfficialSponsor !== true),
    [sponsors]
  );

  const feedItems = useMemo(() => {
    const items: Array<
      | { type: 'report'; report: CivicReport }
      | { type: 'sponsor'; initialIndex: number; key: string }
    > = [];

    let sponsorSlotCount = 0;

    visibleReports.forEach((report, idx) => {
      items.push({ type: 'report', report });
      // Interleave a rotating supporter carousel every 4 posts (standard sponsors only)
      if ((idx + 1) % 4 === 0 && standardSponsors.length > 0 && activeSortTab !== 'resolved') {
        items.push({
          type: 'sponsor',
          initialIndex: sponsorSlotCount % standardSponsors.length,
          key: `sponsor-slot-${sponsorSlotCount}`,
        });
        sponsorSlotCount += 1;
      }
    });

    // When a city has 1-3 reports, still show the rotating standard sponsor carousel at the end of the feed
    if (
      visibleReports.length > 0 &&
      visibleReports.length < 4 &&
      standardSponsors.length > 0 &&
      activeSortTab !== 'resolved'
    ) {
      items.push({
        type: 'sponsor',
        initialIndex: 0,
        key: 'sponsor-slot-tail',
      });
    }

    return items;
  }, [visibleReports, standardSponsors.length, activeSortTab]);

  const showDiscoverySection =
    !isLoadingInitial &&
    !hasAnyActiveFilter &&
    filteredReports.length < 3 &&
    (isLoadingDiscovery || discoveryReports.length > 0);

  const discoveryHeading =
    activeSortTab === 'resolved'
      ? 'Melhorias solucionadas na rede'
      : discoveryHasSameState
      ? `Atividades recentes em ${city.state} e no Brasil`
      : 'Atividades recentes no Olho na Rua';

  const discoverySubheading =
    filteredReports.length === 0
      ? `Enquanto ${city.name} recebe os primeiros registros, acompanhe envios reais de outras cidades.`
      : 'Veja também ocorrências registradas recentemente em outras cidades.';

  return (
    <div className="space-y-4">
      {/* Segmented quick sort tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div
          role="tablist"
          aria-label="Ordenação do feed"
          className="flex items-center overflow-x-auto no-scrollbar sm:inline-flex p-1 bg-white/95 border border-slate-200/90 shadow-2xs rounded-xl gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSortTab === 'nearby'}
            onClick={() => onChangeSortTab('nearby')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeSortTab === 'nearby'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <MapPin size={14} className={activeSortTab === 'nearby' ? 'text-emerald-300' : ''} />
            <span>Próximos</span>
            <span className={`font-mono text-[11px] tabular-nums ${activeSortTab === 'nearby' ? 'text-teal-100' : 'opacity-70'}`}>{openCount}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSortTab === 'priorities'}
            onClick={() => onChangeSortTab('priorities')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeSortTab === 'priorities'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <Flame size={14} className={activeSortTab === 'priorities' ? 'text-amber-300' : ''} />
            <span>Prioridades</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSortTab === 'recent'}
            onClick={() => onChangeSortTab('recent')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeSortTab === 'recent'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <Clock size={14} className={activeSortTab === 'recent' ? 'text-emerald-300' : ''} />
            <span>Mais Recentes</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeSortTab === 'resolved'}
            onClick={() => onChangeSortTab('resolved')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeSortTab === 'resolved'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <CheckCircle2
              size={14}
              className={activeSortTab === 'resolved' ? 'text-emerald-300' : ''}
            />
            <span>Resolvidos</span>
            <span className={`font-mono text-[11px] tabular-nums ${activeSortTab === 'resolved' ? 'text-teal-100' : 'opacity-70'}`}>{resolvedCount}</span>
          </button>
        </div>

        <p className="text-xs text-slate-600 hidden sm:block">
          {activeSortTab === 'nearby'
            ? hasValidCityUserCoords
              ? userNeighborhood
                ? `Sua rua e bairro (${userNeighborhood}) primeiro, depois os mais próximos`
                : 'Sua rua e bairros próximos ordenados por distância'
              : userNeighborhood
                ? `Priorizando seu bairro (${userNeighborhood}) primeiro`
                : 'Ative sua localização para ordenar dos mais próximos'
            : activeSortTab === 'priorities'
              ? 'Ordenado por confirmações da vizinhança + tempo em aberto'
              : activeSortTab === 'recent'
                ? 'Ocorrências registradas mais recentemente na cidade'
                : 'Histórico de melhorias já solucionadas e confirmadas'}
        </p>
      </div>

      {activeSortTab === 'nearby' && !hasValidCityUserCoords && onRequestLocation && (
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-teal-200/80 bg-teal-50/75 px-3 py-2 text-xs text-teal-950">
          <span className="leading-snug">
            {userCoords
              ? `Exibindo ${city.name}. Use sua localização para ver os mais próximos da sua rua.`
              : 'Ative sua localização para ordenar da sua rua e bairro em diante.'}
          </span>
          <button
            type="button"
            disabled={isDetectingLocation}
            onClick={onRequestLocation}
            className="shrink-0 min-h-[34px] px-2.5 rounded-lg bg-teal-800 hover:bg-teal-900 disabled:opacity-60 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            {isDetectingLocation ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <LocateFixed size={12} />
            )}
            <span>{isDetectingLocation ? 'Localizando...' : 'Usar localização'}</span>
          </button>
        </div>
      )}

      {/* Horizontal scrollable category filter chips */}
      <div
        role="group"
        aria-label="Filtrar por categoria"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0"
      >
        <button
          type="button"
          onClick={() => onChangeCategory('Todos')}
          className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            selectedCategory === 'Todos'
              ? 'bg-teal-950 text-white border-teal-950 shadow-2xs'
              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
          }`}
        >
          Todos
        </button>

        {REPORT_CATEGORIES.map((category) => {
          const isActive = selectedCategory === category.id;
          const meta = CATEGORY_MAP[category.id];
          return (
            <button
              key={category.id}
              type="button"
              onClick={() => onChangeCategory(category.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                isActive
                  ? 'bg-teal-800 text-white border-teal-800 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
              }`}
            >
              <CategoryIcon
                category={category.id}
                size={14}
                className={isActive ? 'text-white' : meta.iconTextClass}
              />
              <span>{category.label}</span>
            </button>
          );
        })}
      </div>

      {/* Search and neighborhood filter bar (single compact row on mobile & desktop) */}
      <div className="flex flex-row gap-2 items-center">
        <div className="relative flex-1 min-w-0">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar rua, bairro..."
            aria-label="Buscar ocorrências por rua, bairro ou descrição"
            className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpar busca"
              className="absolute right-0 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-slate-400 hover:text-slate-700"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <div className="relative w-[138px] sm:w-52 shrink-0">
          <MapPin
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-teal-700/80 pointer-events-none"
          />
          <select
            value={selectedNeighborhood}
            onChange={(e) => setSelectedNeighborhood(e.target.value)}
            aria-label="Filtrar ocorrências por bairro"
            className="w-full min-h-[42px] pl-8 pr-7 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-800 font-medium focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 appearance-none cursor-pointer truncate"
          >
            <option value="Todos">Todos os bairros</option>
            {neighborhoodOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={14}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
        </div>
      </div>

      {hasTextOrNeighborhoodFilter && filteredReports.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
          <p className="tabular-nums">
            <span className="font-semibold text-slate-900">{filteredReports.length}</span>{' '}
            {filteredReports.length === 1 ? 'ocorrência encontrada' : 'ocorrências encontradas'}
            {selectedNeighborhood !== 'Todos' ? ` · ${selectedNeighborhoodLabel}` : ''}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedNeighborhood('Todos');
            }}
            className="text-xs font-semibold text-teal-800 hover:text-teal-900 hover:underline whitespace-nowrap"
          >
            Limpar busca
          </button>
        </div>
      )}

      {isCachedFallback && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={14} className="text-amber-700 shrink-0" />
            <span className="leading-snug">
              Exibindo dados salvos no dispositivo devido ao limite temporário do servidor.
            </span>
          </div>
          {onRetryFirestore && (
            <button
              type="button"
              onClick={onRetryFirestore}
              className="shrink-0 min-h-[32px] px-2.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw size={11} />
              <span>Tentar novamente</span>
            </button>
          )}
        </div>
      )}

      {officialSponsors.length > 0 && activeSortTab !== 'resolved' && (
        <OfficialSponsorShowcase
          sponsors={officialSponsors}
          cityName={city.name}
          variant="hero"
          onTrackClick={onTrackSponsorClick}
          onTrackImpression={onTrackSponsorImpression}
        />
      )}

      {activeSortTab !== 'resolved' && pendingNewReports.length > 0 && onRevealNewReports && (
        <NewPostsPill
          count={pendingNewReports.length}
          authors={pendingNewReports.map((r) => ({
            id: r.id,
            authorId: r.authorId,
            name: r.authorName,
            photoUrl: r.authorPhotoUrl,
          }))}
          onClick={onRevealNewReports}
          ariaLabel="Ver novas publicações no feed"
        />
      )}

      {/* Empty state, loading skeleton, or responsive card grid */}
      {isLoadingInitial && filteredReports.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center justify-between">
                <div className="h-5 w-28 rounded-full bg-slate-200" />
                <div className="h-5 w-16 rounded-full bg-slate-100" />
              </div>
              <div className="h-4 w-4/5 rounded bg-slate-200" />
              <div className="h-3 w-full rounded bg-slate-100" />
              <div className="h-3 w-2/3 rounded bg-slate-100" />
              <div className="pt-2 flex items-center justify-between">
                <div className="h-8 w-24 rounded-xl bg-slate-200" />
                <div className="h-8 w-20 rounded-xl bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredReports.length === 0 ? (
        <div
          className={`bg-white rounded-2xl border border-slate-200 text-center max-w-lg mx-auto space-y-3 ${
            showDiscoverySection ? 'p-6 mt-2 mb-4' : 'p-8 my-6'
          }`}
        >
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <Sparkles size={22} />
          </div>
          <h3 className="text-base font-semibold text-slate-900">
            {hasAnyActiveFilter
              ? 'Nenhuma ocorrência encontrada com esses filtros'
              : activeSortTab === 'resolved'
              ? `Nenhum chamado resolvido encontrado em ${city.name}`
              : `Nenhuma ocorrência registrada em ${city.name}`}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            {hasAnyActiveFilter
              ? 'Tente outro termo de busca, troque o bairro ou limpe os filtros para ver mais registros.'
              : `Seja a primeira pessoa a registrar um problema urbano em ${city.name} - ${city.state}.`}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  onChangeCategory('Todos');
                  setSelectedNeighborhood('Todos');
                  setSearchQuery('');
                }}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Limpar filtros
              </button>
            )}
            {hasTextOrNeighborhoodFilter && hasMoreReports && onLoadMoreReports && (
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={onLoadMoreReports}
                className="min-h-[44px] px-4 rounded-xl border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {isLoadingMore && <Loader2 size={14} className="animate-spin" />}
                <span>Buscar em mais registros</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCreate}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus size={16} />
              <span>
                {!hasAnyActiveFilter && activeSortTab !== 'resolved'
                  ? `Seja o 1º a registrar em ${city.name}`
                  : 'Reportar problema'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {feedItems.map((item) => {
            if (item.type === 'sponsor') {
              return (
                <SponsorCarousel
                  key={item.key}
                  sponsors={standardSponsors}
                  initialIndex={item.initialIndex}
                  onTrackClick={onTrackSponsorClick}
                  onTrackImpression={onTrackSponsorImpression}
                />
              );
            }
            return (
              <ReportCard
                key={item.report.id}
                report={item.report}
                currentUserId={currentUserId}
                isConfirmed={confirmedIds.includes(item.report.id)}
                isConfirming={confirmingReportIds.includes(item.report.id)}
                distanceMeters={distanceByReportId.get(item.report.id) ?? null}
                onToggleConfirm={onToggleConfirm}
                onOpenDetail={onOpenDetail}
              />
            );
          })}
        </div>
      )}

      {loadMoreError && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900 text-center max-w-md mx-auto">
          {loadMoreError}
        </div>
      )}

      {canLoadMore && (
        <div ref={loadMoreSentinelRef} className="pt-2 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={handleLoadMore}
            disabled={isLoadingMore}
            className="min-h-[46px] px-6 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 disabled:opacity-65 text-slate-800 text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-colors"
          >
            {isLoadingMore ? (
              <>
                <Loader2 size={15} className="animate-spin text-teal-700" />
                <span>Carregando ocorrências...</span>
              </>
            ) : (
              <span>Carregar mais ocorrências</span>
            )}
          </button>
          <p className="text-[11px] text-slate-400 tabular-nums">
            Exibindo {visibleReports.length}
            {hasMoreReports ? '+' : ` de ${filteredReports.length}`} neste filtro
          </p>
        </div>
      )}

      {showDiscoverySection && (
        <section
          aria-label="Atividades recentes em outras cidades"
          className="pt-5 mt-2 border-t border-slate-200/80 space-y-3.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
            <div className="space-y-0.5 min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                {discoveryHeading}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {discoverySubheading}
              </p>
            </div>
            {onOpenCitySelector && (
              <button
                type="button"
                onClick={onOpenCitySelector}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 self-start sm:self-auto whitespace-nowrap shrink-0 transition-colors"
              >
                Trocar cidade
              </button>
            )}
          </div>

          {isLoadingDiscovery && discoveryReports.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 animate-pulse"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-4 w-32 rounded bg-slate-200" />
                    <div className="h-4 w-16 rounded bg-slate-100" />
                  </div>
                  <div className="aspect-[4/3] w-full rounded-xl bg-slate-100" />
                  <div className="h-4 w-4/5 rounded bg-slate-200" />
                  <div className="h-3 w-2/3 rounded bg-slate-100" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {discoveryReports.map((report) => (
                <ReportCard
                  key={`discovery-${report.id}`}
                  report={report}
                  currentUserId={currentUserId}
                  isConfirmed={confirmedIds.includes(report.id)}
                  isConfirming={confirmingReportIds.includes(report.id)}
                  showCityName
                  onToggleConfirm={onToggleConfirm}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
