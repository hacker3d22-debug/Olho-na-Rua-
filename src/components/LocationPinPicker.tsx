import React, { useEffect, useRef, useState } from 'react';
import { Loader2, LocateFixed, MapPin, Search } from 'lucide-react';
import L from '../utils/leafletSetup';
import {
  CityLocationSuggestion,
  DetectedLocationResult,
  getBrowserCoordinates,
  reverseGeocodeCoordinates,
  searchLocationsInCity,
} from '../services/geocodingService';
import { CityInfo } from '../types/report';

interface LocationPinPickerProps {
  city: CityInfo;
  selectedCoords: { lat: number; lng: number } | null;
  fallbackCenter?: { lat: number; lng: number; zoom?: number } | null;
  onUserCoordsDetected?: (coords: { lat: number; lng: number; accuracyMeters?: number }) => void;
  onLocationResolved: (result: DetectedLocationResult) => void;
  onError?: (message: string) => void;
}

export const LocationPinPicker: React.FC<LocationPinPickerProps> = ({
  city,
  selectedCoords,
  fallbackCenter = null,
  onUserCoordsDetected,
  onLocationResolved,
  onError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const resolveSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const lastResolvedKeyRef = useRef<string | null>(null);
  const hasUserInteractedPinRef = useRef(false);

  const onLocationResolvedRef = useRef(onLocationResolved);
  onLocationResolvedRef.current = onLocationResolved;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onUserCoordsDetectedRef = useRef(onUserCoordsDetected);
  onUserCoordsDetectedRef.current = onUserCoordsDetected;

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<CityLocationSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isResolvingPin, setIsResolvingPin] = useState(false);
  const [isLocatingUser, setIsLocatingUser] = useState(false);

  const triggerReverseLookup = (lat: number, lng: number, delayMs = 550) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    lastResolvedKeyRef.current = coordKey;
    const reqId = ++resolveSeqRef.current;
    setIsResolvingPin(true);

    debounceTimerRef.current = window.setTimeout(async () => {
      try {
        const result = await reverseGeocodeCoordinates(lat, lng);
        if (resolveSeqRef.current !== reqId) return;
        onLocationResolvedRef.current(result);
      } catch (err) {
        if (resolveSeqRef.current !== reqId) return;
        onErrorRef.current?.(
          err instanceof Error
            ? err.message
            : 'Não foi possível identificar o endereço deste ponto.'
        );
      } finally {
        if (resolveSeqRef.current === reqId) {
          setIsResolvingPin(false);
        }
      }
    }, delayMs);
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialLat = selectedCoords?.lat ?? fallbackCenter?.lat ?? city.lat;
    const initialLng = selectedCoords?.lng ?? fallbackCenter?.lng ?? city.lng;
    const initialZoom = selectedCoords ? 17 : (fallbackCenter?.zoom ?? 14);

    const map = L.map(containerRef.current, {
      center: [initialLat, initialLng],
      zoom: initialZoom,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const pinIcon = L.divIcon({
      html: `<div style="
        width: 30px;
        height: 30px;
        border-radius: 9999px;
        background: #0f766e;
        border: 3px solid #ffffff;
        box-shadow: 0 4px 14px rgba(15,23,42,0.4);
        display: flex;
        align-items: center;
        justify-content: center;
        color: #ffffff;
        font-size: 14px;
        font-weight: 700;
      ">●</div>`,
      className: 'olho-picker-pin',
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });

    const marker = L.marker([initialLat, initialLng], {
      draggable: true,
      icon: pinIcon,
    }).addTo(map);

    marker.on('dragstart', () => {
      hasUserInteractedPinRef.current = true;
    });

    marker.on('dragend', () => {
      hasUserInteractedPinRef.current = true;
      const pos = marker.getLatLng();
      triggerReverseLookup(pos.lat, pos.lng, 500);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      hasUserInteractedPinRef.current = true;
      marker.setLatLng(e.latlng);
      triggerReverseLookup(e.latlng.lat, e.latlng.lng, 350);
    });

    mapRef.current = map;
    markerRef.current = marker;

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 140);

    return () => {
      window.clearTimeout(resizeTimer);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      resolveSeqRef.current += 1;
      searchSeqRef.current += 1;
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // Initialize map once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external coordinate updates (e.g. GPS button or EXIF photo coords)
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;

    if (!selectedCoords) return;
    const key = `${selectedCoords.lat.toFixed(5)},${selectedCoords.lng.toFixed(5)}`;
    if (lastResolvedKeyRef.current === key) return;

    lastResolvedKeyRef.current = key;
    marker.setLatLng([selectedCoords.lat, selectedCoords.lng]);
    map.setView([selectedCoords.lat, selectedCoords.lng], 17, { animate: true });
  }, [selectedCoords?.lat, selectedCoords?.lng]);

  // Recenter when city or fallback center changes and user has not manually placed/moved the pin yet
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || selectedCoords || hasUserInteractedPinRef.current) return;
    const targetLat = fallbackCenter?.lat ?? city.lat;
    const targetLng = fallbackCenter?.lng ?? city.lng;
    const targetZoom = fallbackCenter?.zoom ?? 14;
    marker.setLatLng([targetLat, targetLng]);
    map.setView([targetLat, targetLng], targetZoom, { animate: true });
  }, [
    city.id,
    city.lat,
    city.lng,
    fallbackCenter?.lat,
    fallbackCenter?.lng,
    fallbackCenter?.zoom,
    selectedCoords,
  ]);

  const handleSearchPlaces = async () => {
    const clean = searchQuery.trim();
    if (clean.length < 2) {
      searchSeqRef.current += 1;
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    const reqId = ++searchSeqRef.current;
    const mapCenter = mapRef.current?.getCenter();
    const biasCoords = mapCenter
      ? { lat: mapCenter.lat, lng: mapCenter.lng }
      : selectedCoords ?? { lat: city.lat, lng: city.lng };

    setIsSearching(true);
    try {
      const results = await searchLocationsInCity(clean, city, biasCoords);
      if (searchSeqRef.current !== reqId) return;
      setSuggestions(results);
    } finally {
      if (searchSeqRef.current === reqId) {
        setIsSearching(false);
      }
    }
  };

  const handleSelectSuggestion = (item: CityLocationSuggestion) => {
    hasUserInteractedPinRef.current = true;
    searchSeqRef.current += 1;
    setIsSearching(false);
    setSuggestions([]);
    setSearchQuery(item.label);
    const map = mapRef.current;
    const marker = markerRef.current;
    const coordKey = `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;
    lastResolvedKeyRef.current = coordKey;
    if (map && marker) {
      marker.setLatLng([item.lat, item.lng]);
      map.setView([item.lat, item.lng], 17, { animate: true });
    }
    if (item.road && item.neighborhood) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      resolveSeqRef.current += 1;
      setIsResolvingPin(false);
      const formattedAddr = item.houseNumber ? `${item.road}, ${item.houseNumber}` : item.road;
      onLocationResolvedRef.current({
        city,
        address: formattedAddr,
        street: item.road,
        houseNumber: item.houseNumber || '',
        neighborhood: item.neighborhood,
        lat: item.lat,
        lng: item.lng,
      });
      return;
    }
    triggerReverseLookup(item.lat, item.lng, 120);
  };

  const handleCenterOnUserLocation = async () => {
    if (isLocatingUser) return;
    hasUserInteractedPinRef.current = true;
    setIsLocatingUser(true);
    try {
      const coords = await getBrowserCoordinates();
      onUserCoordsDetectedRef.current?.(coords);
      const map = mapRef.current;
      const marker = markerRef.current;
      if (map && marker) {
        marker.setLatLng([coords.lat, coords.lng]);
        map.setView([coords.lat, coords.lng], 17, { animate: true });
      }
      triggerReverseLookup(coords.lat, coords.lng, 80);
    } catch (err) {
      onErrorRef.current?.(
        err instanceof Error
          ? err.message
          : 'Não foi possível localizar sua posição pelo GPS.'
      );
    } finally {
      setIsLocatingUser(false);
    }
  };

  return (
    <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-3 space-y-2.5">
      <div className="flex gap-1.5">
        <div className="relative flex-1">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSearchPlaces();
              }
            }}
            placeholder="Buscar rua, avenida, bairro ou referência..."
            className="w-full h-10 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleSearchPlaces()}
          disabled={isSearching || searchQuery.trim().length < 2}
          className="h-10 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold shrink-0 flex items-center gap-1.5"
        >
          {isSearching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
          <span>Ir</span>
        </button>
      </div>

      {suggestions.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-36 overflow-y-auto shadow-xs">
          {suggestions.map((item, idx) => (
            <button
              key={`${item.lat}-${item.lng}-${idx}`}
              type="button"
              onClick={() => handleSelectSuggestion(item)}
              className="w-full px-3 py-2 text-left hover:bg-teal-50 flex items-start gap-2 text-xs"
            >
              <MapPin size={13} className="text-teal-700 shrink-0 mt-0.5" />
              <span className="text-slate-700 leading-snug line-clamp-2">{item.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 h-52 sm:h-60">
        <div ref={containerRef} className="w-full h-full" />
        <button
          type="button"
          onClick={() => void handleCenterOnUserLocation()}
          disabled={isLocatingUser}
          aria-label="Ir para minha localização no mapa"
          className="absolute top-2.5 right-2.5 z-[400] min-h-[36px] px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-white border border-slate-200 shadow-sm text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1.5 backdrop-blur-xs transition-colors disabled:opacity-70 cursor-pointer"
        >
          {isLocatingUser ? (
            <Loader2 size={13} className="animate-spin text-teal-700 shrink-0" />
          ) : (
            <LocateFixed size={13} className="text-teal-700 shrink-0" />
          )}
          <span>{isLocatingUser ? 'Buscando...' : 'Minha localização'}</span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
        {isResolvingPin ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-teal-800">
            <Loader2 size={12} className="animate-spin" />
            <span>Identificando rua e bairro exatos deste ponto...</span>
          </span>
        ) : (
          <span>
            Toque no mapa ou arraste o pino verde exatamente até o ponto do problema.
          </span>
        )}
      </div>
    </div>
  );
};
