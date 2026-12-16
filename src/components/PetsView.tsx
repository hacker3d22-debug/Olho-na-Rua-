import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  HeartHandshake,
  Loader2,
  MapPin,
  PawPrint,
  Plus,
  Search,
  ShieldCheck,
  Siren,
  X,
} from 'lucide-react';
import { PET_SPECIES_OPTIONS, isClosedPetStatus } from '../constants/pets';
import { CityInfo, PetPost, PetPostType, PetSpecies } from '../types/report';
import {
  buildNeighborhoodOptions,
  matchesNeighborhoodFilter,
  matchesSearchTokens,
} from '../utils/searchFilter';
import { NewPostsPill } from './NewPostsPill';
import { PetPostCard } from './PetPostCard';

interface PetsViewProps {
  city: CityInfo;
  posts: PetPost[];
  supportedPetIds: string[];
  isLoadingInitial: boolean;
  hasMorePosts: boolean;
  isLoadingMore: boolean;
  loadMoreError: string | null;
  discoveryPosts?: PetPost[];
  discoveryHasSameState?: boolean;
  isLoadingDiscovery?: boolean;
  onOpenCitySelector?: () => void;
  typeFilter: PetPostType | 'all';
  onChangeTypeFilter: (next: PetPostType | 'all') => void;
  onLoadMore: () => void;
  onToggleSupport: (post: PetPost) => void;
  onOpenDetail: (post: PetPost) => void;
  onOpenCreate: (initialMode?: PetPostType) => void;
  pendingNewPosts?: PetPost[];
  onRevealNewPosts?: () => void;
}

type StatusScope = 'active' | 'closed' | 'all';

export const PetsView: React.FC<PetsViewProps> = ({
  city,
  posts,
  supportedPetIds,
  isLoadingInitial,
  hasMorePosts,
  isLoadingMore,
  loadMoreError,
  discoveryPosts = [],
  discoveryHasSameState = false,
  isLoadingDiscovery = false,
  onOpenCitySelector,
  typeFilter,
  onChangeTypeFilter,
  onLoadMore,
  onToggleSupport,
  onOpenDetail,
  onOpenCreate,
  pendingNewPosts = [],
  onRevealNewPosts,
}) => {
  const [statusScope, setStatusScope] = useState<StatusScope>('active');
  const [speciesFilter, setSpeciesFilter] = useState<PetSpecies | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNeighborhood, setSelectedNeighborhood] = useState<string>('Todos');
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchQuery('');
    setSelectedNeighborhood('Todos');
  }, [city.id]);

  const neighborhoodOptions = useMemo(
    () => buildNeighborhoodOptions(posts.map((post) => post.neighborhood)),
    [posts]
  );

  const selectedNeighborhoodLabel = useMemo(
    () =>
      neighborhoodOptions.find((opt) => opt.key === selectedNeighborhood)?.label ??
      selectedNeighborhood,
    [neighborhoodOptions, selectedNeighborhood]
  );

  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      if (typeFilter !== 'all' && post.postType !== typeFilter) {
        return false;
      }
      if (speciesFilter !== 'all' && post.species !== speciesFilter) {
        return false;
      }
      if (statusScope === 'active' && isClosedPetStatus(post.status)) {
        return false;
      }
      if (statusScope === 'closed' && !isClosedPetStatus(post.status)) {
        return false;
      }
      if (!matchesNeighborhoodFilter(post.neighborhood, selectedNeighborhood)) {
        return false;
      }
      const speciesMeta = PET_SPECIES_OPTIONS.find((item) => item.id === post.species);
      return matchesSearchTokens(
        [
          post.title,
          post.description,
          post.neighborhood,
          post.referencePoint,
          post.authorName,
          speciesMeta?.label,
          speciesMeta?.pluralLabel,
        ],
        searchQuery
      );
    });
  }, [posts, typeFilter, speciesFilter, statusScope, selectedNeighborhood, searchQuery]);

  const hasTextOrNeighborhoodFilter =
    searchQuery.trim().length > 0 || selectedNeighborhood !== 'Todos';
  const hasAnyActiveFilter =
    speciesFilter !== 'all' ||
    statusScope !== 'active' ||
    typeFilter !== 'all' ||
    hasTextOrNeighborhoodFilter;
  const hasNarrowPetFilter =
    speciesFilter !== 'all' ||
    statusScope !== 'active' ||
    hasTextOrNeighborhoodFilter;

  const visibleDiscoveryPosts = useMemo(() => {
    if (typeFilter === 'all') return discoveryPosts;
    const matched = discoveryPosts.filter((p) => p.postType === typeFilter);
    return matched.length > 0 ? matched : discoveryPosts;
  }, [discoveryPosts, typeFilter]);

  const showDiscoverySection =
    !isLoadingInitial &&
    !hasNarrowPetFilter &&
    filteredPosts.length < 3 &&
    (isLoadingDiscovery || visibleDiscoveryPosts.length > 0);

  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (
      !sentinel ||
      !hasMorePosts ||
      isLoadingInitial ||
      isLoadingMore ||
      loadMoreError ||
      hasAnyActiveFilter
    ) {
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreRef.current();
        }
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [
    hasMorePosts,
    isLoadingInitial,
    isLoadingMore,
    loadMoreError,
    hasAnyActiveFilter,
    posts.length,
  ]);

  return (
    <div className="space-y-4">
      {/* Causa Animal Header Banner */}
      <section className="rounded-2xl border border-teal-200/80 bg-gradient-to-br from-teal-50/90 via-white to-emerald-50/70 p-4 sm:p-5 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                <PawPrint size={17} />
              </span>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                Causa Animal · {city.name} - {city.state}
              </h1>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              Anuncie animais para adoção responsável ou sinalize resgates e abandonos na sua
              região. Proibida venda ou maus-tratos.
            </p>
            <p className="text-[11px] font-medium text-teal-900 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-teal-700 shrink-0" />
              <span>
                Privacidade protegida: seu telefone e endereço nunca aparecem nos anúncios de
                adoção. O contato ocorre apenas por interesse privado aprovado por você.
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenCreate(typeFilter === 'rescue' ? 'rescue' : 'adoption')}
              className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus size={16} />
              <span>Publicar na Causa Animal</span>
            </button>
          </div>
        </div>
      </section>

      {/* Primary Type Segmented Tabs + Status Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div
          role="tablist"
          aria-label="Tipo de publicação pet"
          className="grid grid-cols-3 sm:inline-flex p-1 bg-white/95 border border-slate-200/90 shadow-2xs rounded-xl gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={typeFilter === 'all'}
            onClick={() => onChangeTypeFilter('all')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              typeFilter === 'all'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <PawPrint size={14} className={typeFilter === 'all' ? 'text-emerald-300' : ''} />
            <span>Todos</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={typeFilter === 'adoption'}
            onClick={() => onChangeTypeFilter('adoption')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              typeFilter === 'adoption'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <HeartHandshake
              size={14}
              className={typeFilter === 'adoption' ? 'text-emerald-300' : ''}
            />
            <span>Adoção</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={typeFilter === 'rescue'}
            onClick={() => onChangeTypeFilter('rescue')}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              typeFilter === 'rescue'
                ? 'bg-teal-800 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
            }`}
          >
            <Siren size={14} className={typeFilter === 'rescue' ? 'text-rose-300' : ''} />
            <span>Resgate / Abandono</span>
          </button>
        </div>

        {/* Status Filter */}
        <div
          role="group"
          aria-label="Filtrar por situação"
          className="inline-flex items-center gap-1.5 self-start lg:self-auto"
        >
          {(
            [
              { id: 'active', label: 'Em aberto' },
              { id: 'closed', label: 'Adotados / Resgatados' },
              { id: 'all', label: 'Todos os status' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStatusScope(opt.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
                statusScope === opt.id
                  ? 'bg-teal-950 text-white border-teal-950 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Species Filter Row */}
      <div
        role="group"
        aria-label="Filtrar por espécie"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 sm:mx-0 sm:px-0"
      >
        <button
          type="button"
          onClick={() => setSpeciesFilter('all')}
          className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            speciesFilter === 'all'
              ? 'bg-teal-800 text-white border-teal-800 shadow-2xs'
              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
          }`}
        >
          Todas as espécies
        </button>

        {PET_SPECIES_OPTIONS.map((sp) => (
          <button
            key={sp.id}
            type="button"
            onClick={() => setSpeciesFilter(sp.id)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              speciesFilter === sp.id
                ? 'bg-teal-800 text-white border-teal-800 shadow-2xs'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
            }`}
          >
            {sp.pluralLabel}
          </button>
        ))}
      </div>

      {/* Search and neighborhood filter bar */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar bairro, nome, porte ou característica..."
            aria-label="Buscar publicações da Causa Animal"
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpar busca"
              className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-400 hover:text-slate-700"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="relative sm:w-56 shrink-0">
          <MapPin
            size={15}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <select
            value={selectedNeighborhood}
            onChange={(e) => setSelectedNeighborhood(e.target.value)}
            aria-label="Filtrar publicações pet por bairro"
            className="w-full min-h-[44px] pl-9 pr-8 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 font-medium focus:outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15 appearance-none cursor-pointer"
          >
            <option value="Todos">Todos os bairros</option>
            {neighborhoodOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={15}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
        </div>
      </div>

      {hasTextOrNeighborhoodFilter && filteredPosts.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-0.5">
          <p className="tabular-nums">
            <span className="font-semibold text-slate-900">{filteredPosts.length}</span>{' '}
            {filteredPosts.length === 1 ? 'publicação encontrada' : 'publicações encontradas'}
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

      {pendingNewPosts.length > 0 && onRevealNewPosts && (
        <NewPostsPill
          count={pendingNewPosts.length}
          authors={pendingNewPosts.map((p) => ({
            id: p.id,
            authorId: p.authorId,
            name: p.authorName,
            photoUrl: p.authorPhotoUrl,
          }))}
          onClick={onRevealNewPosts}
          ariaLabel="Ver novas publicações na Causa Animal"
        />
      )}

      {/* Content Grid / Loading / Empty State */}
      {isLoadingInitial && posts.length === 0 ? (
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
              <div className="aspect-[4/3] w-full rounded-xl bg-slate-100" />
              <div className="h-4 w-4/5 rounded bg-slate-200" />
              <div className="h-3 w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : filteredPosts.length === 0 ? (
        <div
          className={`bg-white rounded-2xl border border-slate-200 text-center max-w-lg mx-auto space-y-3 ${
            showDiscoverySection ? 'p-6 mt-2 mb-4' : 'p-8 my-6'
          }`}
        >
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
            <PawPrint size={24} />
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            Nenhuma publicação encontrada em {city.name}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {hasAnyActiveFilter
              ? 'Tente ajustar a busca ou os filtros acima ou publique um novo anúncio.'
              : `Ajude a conectar protetores e lares responsáveis em ${city.name} - ${city.state}.`}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  onChangeTypeFilter('all');
                  setStatusScope('active');
                  setSpeciesFilter('all');
                  setSelectedNeighborhood('Todos');
                  setSearchQuery('');
                }}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Limpar filtros
              </button>
            )}
            {hasTextOrNeighborhoodFilter && hasMorePosts && (
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={onLoadMore}
                className="min-h-[44px] px-4 rounded-xl border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-900 hover:bg-teal-100 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {isLoadingMore && <Loader2 size={14} className="animate-spin" />}
                <span>Buscar em mais publicações</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenCreate(typeFilter === 'rescue' ? 'rescue' : 'adoption')}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus size={16} />
              <span>
                {!hasNarrowPetFilter
                  ? `Seja o 1º a publicar em ${city.name}`
                  : 'Publicar agora'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
          {filteredPosts.map((post) => (
            <PetPostCard
              key={post.id}
              post={post}
              isSupported={supportedPetIds.includes(post.id)}
              onToggleSupport={onToggleSupport}
              onOpenDetail={onOpenDetail}
            />
          ))}
        </div>
      )}

      {loadMoreError && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900 text-center max-w-md mx-auto">
          {loadMoreError}
        </div>
      )}

      {hasMorePosts && (
        <div ref={loadMoreSentinelRef} className="pt-2 flex flex-col items-center gap-1.5">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="min-h-[46px] px-6 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 disabled:opacity-65 text-slate-800 text-xs font-semibold inline-flex items-center gap-2 shadow-xs transition-colors"
          >
            {isLoadingMore ? (
              <>
                <Loader2 size={15} className="animate-spin text-teal-700" />
                <span>Carregando publicações...</span>
              </>
            ) : (
              <span>Carregar mais publicações</span>
            )}
          </button>
        </div>
      )}

      {showDiscoverySection && (
        <section
          aria-label="Publicações recentes da Causa Animal em outras cidades"
          className="pt-5 mt-2 border-t border-slate-200/80 space-y-3.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
            <div className="space-y-0.5 min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                {discoveryHasSameState
                  ? `Causa Animal em ${city.state} e no Brasil`
                  : 'Publicações recentes na Causa Animal'}
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                {filteredPosts.length === 0
                  ? `Enquanto ${city.name} recebe os primeiros anúncios, veja adoções e resgates ativos em outras cidades.`
                  : 'Confira também animais para adoção e resgate publicados recentemente em outras cidades.'}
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

          {isLoadingDiscovery && visibleDiscoveryPosts.length === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 animate-pulse"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-5 w-28 rounded bg-slate-200" />
                    <div className="h-5 w-16 rounded bg-slate-100" />
                  </div>
                  <div className="aspect-[4/3] w-full rounded-xl bg-slate-100" />
                  <div className="h-4 w-4/5 rounded bg-slate-200" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {visibleDiscoveryPosts.map((post) => (
                <PetPostCard
                  key={`discovery-pet-${post.id}`}
                  post={post}
                  isSupported={supportedPetIds.includes(post.id)}
                  showCityState
                  onToggleSupport={onToggleSupport}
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
