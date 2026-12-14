import React, { useEffect, useState } from 'react';
import { Check, LocateFixed, MapPin, Search, X, Loader2 } from 'lucide-react';
import { detectCurrentLocation, searchCitiesNominatim } from '../services/geocodingService';
import { preloadIbgeCities, searchIbgeCities } from '../services/ibgeCitiesService';
import { CityInfo } from '../types/report';

interface CitySelectorModalProps {
  isOpen: boolean;
  currentCity: CityInfo;
  savedCities: CityInfo[];
  reportCountsByCity: Record<string, number>;
  onSelectCity: (city: CityInfo, meta?: { source?: 'gps' | 'manual' }) => void;
  onUserCoordsDetected?: (coords: {
    lat: number;
    lng: number;
    accuracyMeters?: number;
  }) => void;
  onClose: () => void;
}

export const CitySelectorModal: React.FC<CitySelectorModalProps> = ({
  isOpen,
  currentCity,
  savedCities,
  reportCountsByCity,
  onSelectCity,
  onUserCoordsDetected,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [ibgeResults, setIbgeResults] = useState<CityInfo[]>([]);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);
  const [isDetectingGps, setIsDetectingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      preloadIbgeCities();
    } else {
      setQuery('');
      setIbgeResults([]);
      setGpsError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setIbgeResults([]);
      setIsSearchingRemote(false);
      return;
    }

    let cancelled = false;

    const runSearch = async () => {
      const { results, loadedFromIbge } = await searchIbgeCities(trimmed, 25);
      if (cancelled) return;

      if (loadedFromIbge) {
        setIbgeResults(results);
        setIsSearchingRemote(false);
        return;
      }

      // Fallback only if static IBGE index fails to load
      if (trimmed.length >= 3) {
        setIsSearchingRemote(true);
        try {
          const remote = await searchCitiesNominatim(trimmed);
          if (!cancelled) setIbgeResults(remote);
        } catch {
          if (!cancelled) setIbgeResults([]);
        } finally {
          if (!cancelled) setIsSearchingRemote(false);
        }
      }
    };

    void runSearch();

    return () => {
      cancelled = true;
    };
  }, [query]);

  if (!isOpen) return null;

  const normalizedQuery = query
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const localMatches = savedCities.filter((city) => {
    if (!normalizedQuery) return true;
    const text = `${city.name} ${city.state}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return text.includes(normalizedQuery);
  });

  const combinedCities: CityInfo[] = [...localMatches];
  for (const match of ibgeResults) {
    if (!combinedCities.some((c) => c.id === match.id)) {
      combinedCities.push(match);
    }
  }

  const handleUseGps = async () => {
    setIsDetectingGps(true);
    setGpsError(null);
    try {
      const detected = await detectCurrentLocation();
      onUserCoordsDetected?.({
        lat: detected.lat,
        lng: detected.lng,
        accuracyMeters: detected.accuracyMeters,
      });
      onSelectCity(detected.city, { source: 'gps' });
      onClose();
    } catch (err) {
      setGpsError(
        err instanceof Error
          ? err.message
          : 'Não foi possível detectar sua cidade. Escolha na lista abaixo.'
      );
    } finally {
      setIsDetectingGps(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="city-selector-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl max-h-[88vh] flex flex-col shadow-xl border border-slate-200">
        {/* Mobile grab bar */}
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h2 id="city-selector-title" className="text-base font-bold text-slate-900">
              Selecionar Cidade
            </h2>
            <p className="text-xs text-slate-500">
              Todos os municípios do Brasil (base IBGE)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar seleção de cidade"
            className="min-h-[44px] min-w-[44px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <button
            type="button"
            onClick={handleUseGps}
            disabled={isDetectingGps}
            className="w-full min-h-[48px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-70 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {isDetectingGps ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                <span>Localizando cidade via GPS...</span>
              </>
            ) : (
              <>
                <LocateFixed size={18} />
                <span>Usar meu GPS automaticamente</span>
              </>
            )}
          </button>

          {gpsError && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
              {gpsError}
            </div>
          )}

          <div className="relative">
            <Search
              size={17}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar qualquer cidade do Brasil (ex: Campinas, Recife...)"
              className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-teal-600"
            />
            {isSearchingRemote && (
              <Loader2
                size={16}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-teal-700 animate-spin"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-500 px-1">
              {query.trim() ? 'Municípios encontrados' : 'Cidades recentes'}
            </p>

            {combinedCities.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
                Nenhuma cidade encontrada para "{query}". Tente digitar outro trecho do nome ou incluir a UF (ex: Campinas SP).
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {combinedCities.map((city) => {
                  const isSelected = city.id === currentCity.id;
                  const count = reportCountsByCity[city.id] ?? 0;

                  return (
                    <button
                      key={city.id}
                      type="button"
                      onClick={() => {
                        onSelectCity(city, { source: 'manual' });
                        onClose();
                      }}
                      className={`w-full min-h-[56px] px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                        isSelected ? 'bg-teal-50/70' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-teal-700 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <MapPin size={16} />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {city.name} - {city.state}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            {count === 0
                              ? 'Sem ocorrências ainda'
                              : `${count} ${count === 1 ? 'ocorrência registrada' : 'ocorrências registradas'}`}
                          </p>
                        </div>
                      </div>
                      {isSelected && <Check size={18} className="text-teal-700 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
