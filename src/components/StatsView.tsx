import React from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CheckCircle2,
  Clock,
  HeartHandshake,
  MapPin,
  PawPrint,
  Siren,
} from 'lucide-react';
import { CATEGORY_MAP } from '../constants/categories';
import { CityInfo, CityStats, LocalSponsor, PetCityStats } from '../types/report';
import { CategoryIcon } from './CategoryIcon';
import { OfficialSponsorShowcase } from './OfficialSponsorShowcase';

interface StatsViewProps {
  city: CityInfo;
  stats: CityStats;
  isAggregatedFromCloud?: boolean;
  petStats?: PetCityStats;
  isPetStatsAggregated?: boolean;
  officialSponsors?: LocalSponsor[];
  onTrackSponsorClick?: (sponsor: LocalSponsor) => void;
  onTrackSponsorImpression?: (sponsor: LocalSponsor) => void;
}

export const StatsView: React.FC<StatsViewProps> = ({
  city,
  stats,
  isAggregatedFromCloud = false,
  petStats,
  isPetStatsAggregated = false,
  officialSponsors = [],
  onTrackSponsorClick,
  onTrackSponsorImpression,
}) => {
  return (
    <div className="space-y-6">
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Painel de Zeladoria · {city.name} - {city.state}
            </h2>
            <p className="text-xs text-slate-500">
              {isAggregatedFromCloud
                ? 'Indicadores totais consolidados diretamente dos registros da cidade'
                : 'Indicadores consolidados a partir dos registros colaborativos carregados'}
            </p>
          </div>
        </div>

        {/* KPI 4-card grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Total de ocorrências</span>
              <BarChart3 size={15} className="text-slate-400" />
            </div>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">{stats.total}</p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {stats.openCount + stats.awaitingCount} em andamento
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Taxa de Resolução</span>
              <CheckCircle2 size={15} className="text-emerald-600" />
            </div>
            <p className="text-2xl font-bold text-emerald-700 tabular-nums">
              {stats.resolutionRate}%
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {stats.resolvedCount} {stats.resolvedCount === 1 ? 'resolvido' : 'resolvidos'}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Tempo médio de solução</span>
              <Clock size={15} className="text-teal-700" />
            </div>
            <p className="text-2xl font-bold text-slate-900 tabular-nums">
              {stats.avgResolutionDays !== null ? `${stats.avgResolutionDays}d` : '—'}
            </p>
            <p className="text-[11px] text-slate-500">
              {stats.avgResolutionDays !== null
                ? 'Média entre abertura e conclusão'
                : 'Sem histórico concluído ainda'}
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Bairro com mais alertas</span>
              <MapPin size={15} className="text-orange-600" />
            </div>
            <p className="text-lg font-bold text-slate-900 truncate">
              {stats.topNeighborhood ? stats.topNeighborhood.name : '—'}
            </p>
            <p className="text-[11px] text-slate-500 tabular-nums">
              {stats.topNeighborhood
                ? `${stats.topNeighborhood.count} ${
                    stats.topNeighborhood.count === 1 ? 'registro' : 'registros'
                  }`
                : 'Sem ocorrências'}
            </p>
          </div>
        </div>

        {/* Category Breakdown with progress bars */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Categorias mais críticas</h3>
              <p className="text-xs text-slate-500">
                Volume de ocorrências por tipo de problema urbano
              </p>
            </div>
            <AlertTriangle size={16} className="text-amber-600 shrink-0" />
          </div>

          {stats.categoryBreakdown.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Ainda não há ocorrências cadastradas em {city.name} para gerar o ranking.
            </p>
          ) : (
            <div className="space-y-3.5">
              {stats.categoryBreakdown.map((item) => {
                const meta = CATEGORY_MAP[item.category];
                return (
                  <div key={item.category} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <CategoryIcon
                          category={item.category}
                          size={15}
                          className={`${meta.iconTextClass} shrink-0`}
                        />
                        <span className="font-semibold text-slate-800 truncate">
                          {item.category}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 tabular-nums">
                        <span className="text-slate-500">
                          {item.openCount} em aberto
                        </span>
                        <span className="font-mono font-semibold text-slate-900">
                          {item.count} ({item.percentage}%)
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${meta.barColorClass} transition-all duration-300`}
                        style={{ width: `${Math.max(item.percentage, 6)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {officialSponsors.length > 0 && (
          <OfficialSponsorShowcase
            sponsors={officialSponsors}
            cityName={city.name}
            variant="compact"
            onTrackClick={onTrackSponsorClick}
            onTrackImpression={onTrackSponsorImpression}
          />
        )}
      </div>

      {/* Causa Animal Section */}
      {petStats && (
        <section className="space-y-4 pt-2 border-t border-slate-200/80">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div className="flex items-center gap-2">
              <PawPrint size={18} className="text-teal-700 shrink-0" />
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Indicadores da Causa Animal
                </h3>
                <p className="text-xs text-slate-500">
                  {isPetStatsAggregated
                    ? 'Adoções e resgates consolidados com histórico preservado no município'
                    : 'Métricas calculadas a partir dos anúncios e alertas da comunidade'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Adoção Responsável Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl bg-teal-50 text-teal-800 flex items-center justify-center shrink-0">
                    <HeartHandshake size={16} />
                  </span>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Adoção Responsável</h4>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {petStats.adoptionTotal}{' '}
                      {petStats.adoptionTotal === 1 ? 'anúncio registrado' : 'anúncios registrados'}
                    </p>
                  </div>
                </div>
                <span className="text-xl font-bold text-emerald-700 tabular-nums">
                  {petStats.adoptionRate}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-100 text-xs">
                <div>
                  <p className="text-[11px] text-slate-500">Disponíveis</p>
                  <p className="font-bold text-slate-900 tabular-nums">
                    {petStats.adoptionAvailable}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Adotados</p>
                  <p className="font-bold text-emerald-700 tabular-nums">
                    {petStats.adoptionCompleted}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Tempo médio</p>
                  <p className="font-bold text-slate-900 tabular-nums">
                    {petStats.avgAdoptionDays !== null ? `${petStats.avgAdoptionDays}d` : '—'}
                  </p>
                </div>
              </div>
            </div>

            {/* Resgate e Abandono Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center shrink-0">
                    <Siren size={16} />
                  </span>
                  <div>
                    <h4 className="text-sm font-bold text-slate-900">Resgate e Abandono</h4>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {petStats.rescueTotal}{' '}
                      {petStats.rescueTotal === 1 ? 'alerta registrado' : 'alertas registrados'}
                    </p>
                  </div>
                </div>
                <span className="text-xl font-bold text-emerald-700 tabular-nums">
                  {petStats.rescueRate}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-100 text-xs">
                <div>
                  <p className="text-[11px] text-slate-500">Em aberto</p>
                  <p className="font-bold text-slate-900 tabular-nums">
                    {petStats.rescueActive}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Resgatados</p>
                  <p className="font-bold text-emerald-700 tabular-nums">
                    {petStats.rescueCompleted}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Tempo médio</p>
                  <p className="font-bold text-slate-900 tabular-nums">
                    {petStats.avgRescueDays !== null ? `${petStats.avgRescueDays}d` : '—'}
                  </p>
                </div>
              </div>

              {petStats.topRescueNeighborhood && (
                <p className="text-[11px] text-slate-600 pt-1.5 border-t border-slate-100 flex items-center gap-1.5 truncate">
                  <MapPin size={12} className="text-amber-600 shrink-0" />
                  <span className="truncate">
                    Bairro com mais sinalizações:{' '}
                    <strong className="text-slate-900">
                      {petStats.topRescueNeighborhood.name}
                    </strong>{' '}
                    ({petStats.topRescueNeighborhood.count})
                  </span>
                </p>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-500 flex items-start gap-1.5 leading-relaxed">
            <Archive size={13} className="text-slate-400 shrink-0 mt-0.5" />
            <span>
              Retenção em 2 estágios: 30 dias após adoção ou resgate, fotos e contatos privados de
              interesse são removidos; após 180 dias, os registros são arquivados preservando apenas
              estas estatísticas municipais.
            </span>
          </p>
        </section>
      )}
    </div>
  );
};
