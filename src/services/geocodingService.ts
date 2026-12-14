import { httpsCallable } from 'firebase/functions';
import { slugifyCityId } from '../constants/categories';
import { CityInfo } from '../types/report';
import { functions, IS_CLOUD_FUNCTIONS_ENABLED } from './firebase';
import { findIbgeCityByNameAndState } from './ibgeCitiesService';

export interface DetectedLocationResult {
  city: CityInfo;
  address: string;
  street?: string;
  houseNumber?: string;
  neighborhood: string;
  lat: number;
  lng: number;
  accuracyMeters?: number;
}

export interface CityLocationSuggestion {
  lat: number;
  lng: number;
  displayName: string;
  label: string;
  cityName?: string;
  stateUF?: string;
  neighborhood?: string;
  road?: string;
  houseNumber?: string;
  addressType?: string;
}

interface ReverseProxyResponse {
  cityName: string;
  stateUF: string;
  neighborhood: string;
  address: string;
  road?: string;
  houseNumber?: string;
  displayName?: string;
}

interface SearchProxyResponse {
  results?: Array<{
    lat: number;
    lng: number;
    displayName?: string;
    cityName?: string;
    stateUF?: string;
    neighborhood?: string;
    road?: string;
    houseNumber?: string;
    addressType?: string;
  }>;
}

interface ClientCacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CLIENT_CACHE_TTL_MS = 15 * 60 * 1000;
const CLIENT_CACHE_MAX = 120;
const clientGeocodeCache = new Map<string, ClientCacheEntry<unknown>>();

const BR_STATE_TO_UF: Record<string, string> = {
  acre: 'AC',
  alagoas: 'AL',
  amapa: 'AP',
  amazonas: 'AM',
  bahia: 'BA',
  ceara: 'CE',
  'distrito federal': 'DF',
  'espirito santo': 'ES',
  goias: 'GO',
  maranhao: 'MA',
  'mato grosso': 'MT',
  'mato grosso do sul': 'MS',
  'minas gerais': 'MG',
  para: 'PA',
  paraiba: 'PB',
  parana: 'PR',
  pernambuco: 'PE',
  piaui: 'PI',
  'rio de janeiro': 'RJ',
  'rio grande do norte': 'RN',
  'rio grande do sul': 'RS',
  rondonia: 'RO',
  roraima: 'RR',
  'santa catarina': 'SC',
  'sao paulo': 'SP',
  sergipe: 'SE',
  tocantins: 'TO',
};

function normalizeUfFallback(rawState?: string, isoCode?: string): string {
  if (isoCode && isoCode.startsWith('BR-')) {
    return isoCode.replace('BR-', '').toUpperCase();
  }
  if (!rawState) return 'BR';
  const trimmed = rawState.trim();
  if (trimmed.length === 2) return trimmed.toUpperCase();
  const norm = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return BR_STATE_TO_UF[norm] ?? trimmed.slice(0, 2).toUpperCase();
}

async function fetchProxyJsonOrNull<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('application/json')) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

interface NominatimAddressFallback {
  city?: string;
  town?: string;
  municipality?: string;
  village?: string;
  county?: string;
  state?: string;
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  city_district?: string;
  road?: string;
  pedestrian?: string;
  avenue?: string;
  house_number?: string;
  'ISO3166-2-lvl4'?: string;
}

async function fallbackReverseNominatim(lat: number, lng: number): Promise<ReverseProxyResponse | null> {
  try {
    const params = new URLSearchParams({
      format: 'jsonv2',
      lat: lat.toFixed(6),
      lon: lng.toFixed(6),
      zoom: '18',
      'accept-language': 'pt-BR',
      addressdetails: '1',
    });
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const raw = (await res.json()) as { display_name?: string; address?: NominatimAddressFallback };
    const addr = raw.address ?? {};
    const cityName =
      addr.city || addr.town || addr.municipality || addr.village || addr.county || 'Cidade Atual';
    const stateUF = normalizeUfFallback(addr.state, addr['ISO3166-2-lvl4']);
    const neighborhood =
      (addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || '').trim() ||
      'Centro';
    const road = (addr.road || addr.pedestrian || addr.avenue || '').trim();
    const houseNumber = (addr.house_number || '').trim();
    const address = road
      ? `${road}${houseNumber ? `, ${houseNumber}` : ''}`
      : raw.display_name?.split(',')[0]?.trim() || 'Localização no mapa';
    return {
      cityName,
      stateUF,
      neighborhood,
      address,
      road: road || address,
      houseNumber: houseNumber || undefined,
      displayName: raw.display_name || address,
    };
  } catch {
    return null;
  }
}

async function fallbackSearchNominatim(
  params: URLSearchParams
): Promise<SearchProxyResponse | null> {
  try {
    const q = params.get('q') || '';
    const city = params.get('city') || '';
    const state = params.get('state') || '';
    const mode = params.get('mode') === 'city' ? 'city' : 'address';
    const limit = params.get('limit') || '5';
    const fullQuery = mode === 'address' && city ? `${q}, ${city}${state ? `, ${state}` : ''}, Brasil` : q;
    const upstream = new URLSearchParams({
      format: 'jsonv2',
      q: fullQuery,
      countrycodes: 'br',
      addressdetails: '1',
      limit,
      'accept-language': 'pt-BR',
    });
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${upstream.toString()}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const items = (await res.json()) as Array<{
      lat: string;
      lon: string;
      display_name?: string;
      addresstype?: string;
      address?: NominatimAddressFallback;
    }>;
    if (!Array.isArray(items)) return null;
    return {
      results: items
        .map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const addr = item.address ?? {};
          return {
            lat,
            lng,
            displayName: item.display_name || fullQuery,
            cityName:
              addr.city ||
              addr.town ||
              addr.municipality ||
              addr.village ||
              item.display_name?.split(',')[0]?.trim() ||
              city,
            stateUF: normalizeUfFallback(addr.state ?? state, addr['ISO3166-2-lvl4']),
            neighborhood:
              (addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || '').trim() ||
              undefined,
            road: (addr.road || addr.pedestrian || addr.avenue || '').trim() || undefined,
            houseNumber: (addr.house_number || '').trim() || undefined,
            addressType: item.addresstype,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    };
  } catch {
    return null;
  }
}

function getClientCached<T>(key: string): T | undefined {
  const hit = clientGeocodeCache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    clientGeocodeCache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function setClientCached<T>(key: string, value: T, ttlMs = CLIENT_CACHE_TTL_MS): void {
  if (clientGeocodeCache.size >= CLIENT_CACHE_MAX) {
    const oldest = clientGeocodeCache.keys().next().value;
    if (oldest !== undefined) {
      clientGeocodeCache.delete(oldest);
    }
  }
  clientGeocodeCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

export const COARSE_LOCATION_ACCURACY_METERS = 120;

export function isCoarseCoordinates(accuracyMeters?: number): boolean {
  return typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters)
    ? accuracyMeters > COARSE_LOCATION_ACCURACY_METERS
    : false;
}

export async function getGeolocationPermissionState(): Promise<PermissionState | 'unknown'> {
  if (typeof navigator === 'undefined' || typeof navigator.permissions?.query !== 'function') {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'geolocation' as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

function requestPositionOnce(
  options: PositionOptions,
  guardTimeoutMs?: number
): Promise<{ lat: number; lng: number; accuracyMeters?: number }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const hardTimeoutMs = guardTimeoutMs ?? (options.timeout ?? 6000) + 2500;
    const guardTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('GPS_TIMEOUT'));
    }, hardTimeoutMs);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(guardTimer);
        const rawAcc = position.coords.accuracy;
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyMeters:
            typeof rawAcc === 'number' && Number.isFinite(rawAcc)
              ? Math.round(rawAcc)
              : undefined,
        });
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(guardTimer);
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('GPS_PERMISSION_DENIED'));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error('GPS_TIMEOUT'));
        } else {
          reject(new Error('GPS_UNAVAILABLE'));
        }
      },
      options
    );
  });
}

export async function getBrowserCoordinates(): Promise<{
  lat: number;
  lng: number;
  accuracyMeters?: number;
}> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    throw new Error('Seu navegador não suporta geolocalização. Use "Apontar no mapa".');
  }

  const permState = await getGeolocationPermissionState();
  // Allow extra time when the browser may still be waiting for the user to respond to the permission prompt
  const stage1GuardMs = permState === 'granted' ? 12_500 : 28_000;

  try {
    // Stage 1: High-accuracy GPS / recent fix (up to 10s cached)
    return await requestPositionOnce(
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 10_000,
      },
      stage1GuardMs
    );
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'GPS_PERMISSION_DENIED') {
      throw new Error(
        'Permissão de GPS bloqueada no navegador. Libere o acesso à localização ou use "Apontar no mapa".'
      );
    }

    // Stage 2: Automatic fallback to network/Wi-Fi geolocation for desktops, indoors or iframes
    try {
      return await requestPositionOnce(
        {
          enableHighAccuracy: false,
          timeout: 6500,
          maximumAge: 60_000,
        },
        9000
      );
    } catch (fallbackErr) {
      const fbCode = fallbackErr instanceof Error ? fallbackErr.message : '';
      if (fbCode === 'GPS_PERMISSION_DENIED') {
        throw new Error(
          'Permissão de GPS bloqueada no navegador. Libere o acesso à localização ou use "Apontar no mapa".'
        );
      }
      if (fbCode === 'GPS_TIMEOUT') {
        throw new Error(
          'O GPS demorou para responder. Verifique se a localização do aparelho está ativa ou use "Apontar no mapa".'
        );
      }
      throw new Error(
        'Não foi possível capturar sua localização automaticamente. Toque em "Apontar no mapa".'
      );
    }
  }
}

export function startHighAccuracyPositionRefinement(
  onFix: (coords: { lat: number; lng: number; accuracyMeters?: number }) => void,
  options?: {
    currentAccuracyMeters?: number;
    targetAccuracyMeters?: number;
    maxDurationMs?: number;
  }
): () => void {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return () => {};
  }

  const targetAcc = options?.targetAccuracyMeters ?? 65;
  const maxDurationMs = options?.maxDurationMs ?? 15_000;
  let bestAcc =
    typeof options?.currentAccuracyMeters === 'number' &&
    Number.isFinite(options.currentAccuracyMeters)
      ? options.currentAccuracyMeters
      : Number.POSITIVE_INFINITY;
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timerId);
    navigator.geolocation.clearWatch(watchId);
  };

  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      if (stopped) return;
      const rawAcc = position.coords.accuracy;
      const acc =
        typeof rawAcc === 'number' && Number.isFinite(rawAcc)
          ? Math.round(rawAcc)
          : undefined;
      const effectiveAcc = acc ?? 50;

      if (effectiveAcc < bestAcc || (bestAcc === Number.POSITIVE_INFINITY && acc === undefined)) {
        bestAcc = effectiveAcc;
        onFix({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          ...(acc !== undefined ? { accuracyMeters: acc } : {}),
        });
      }

      if (effectiveAcc <= targetAcc) {
        stop();
      }
    },
    () => {
      stop();
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: maxDurationMs,
    }
  );

  const timerId = window.setTimeout(stop, maxDurationMs);
  return stop;
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number,
  accuracyMeters?: number
): Promise<DetectedLocationResult> {
  const cacheKey = `rev:${lat.toFixed(5)},${lng.toFixed(5)}`;

  let data = getClientCached<ReverseProxyResponse>(cacheKey);
  if (!data) {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
    });

    data =
      (await fetchProxyJsonOrNull<ReverseProxyResponse>(`/api/geocode/reverse?${params.toString()}`)) ??
      (await fallbackReverseNominatim(lat, lng)) ??
      undefined;

    if (!data) {
      throw new Error('Serviço de endereço indisponível no momento. Ajuste no mapa ou digite manualmente.');
    }

    setClientCached(cacheKey, data);
  }

  const cityName = data.cityName || 'Cidade Atual';
  const stateUF = data.stateUF || 'BR';
  const neighborhood = data.neighborhood || 'Centro';
  const formattedAddress = data.address || 'Localização no mapa';
  const street = data.road || formattedAddress;
  const houseNumber = data.houseNumber || '';

  const canonicalIbge = await findIbgeCityByNameAndState(cityName, stateUF);

  const city: CityInfo = canonicalIbge
    ? {
        ...canonicalIbge,
        lat,
        lng,
      }
    : {
        id: slugifyCityId(cityName, stateUF),
        name: cityName,
        state: stateUF,
        lat,
        lng,
      };

  return {
    city,
    address: formattedAddress,
    street,
    houseNumber,
    neighborhood,
    lat,
    lng,
    accuracyMeters,
  };
}

export async function detectCurrentLocation(): Promise<DetectedLocationResult> {
  const { lat, lng, accuracyMeters } = await getBrowserCoordinates();
  return reverseGeocodeCoordinates(lat, lng, accuracyMeters);
}

export async function searchCitiesNominatim(query: string): Promise<CityInfo[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const cacheKey = `city:${cleanQuery.toLowerCase()}`;
  const cached = getClientCached<CityInfo[]>(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    q: cleanQuery,
    mode: 'city',
    limit: '8',
  });

  try {
    const payload =
      (await fetchProxyJsonOrNull<SearchProxyResponse>(`/api/geocode/search?${params.toString()}`)) ??
      (await fallbackSearchNominatim(params));

    if (!payload) {
      return [];
    }

    const items = payload.results ?? [];
    const seen = new Set<string>();
    const results: CityInfo[] = [];

    for (const item of items) {
      const name = item.cityName?.trim();
      if (!name) continue;
      const state = item.stateUF || 'BR';
      const id = slugifyCityId(name, state);
      if (seen.has(id)) continue;
      seen.add(id);

      results.push({
        id,
        name,
        state,
        lat: item.lat,
        lng: item.lng,
      });
    }

    setClientCached(cacheKey, results);
    return results;
  } catch {
    return [];
  }
}

function normalizeForCompare(value?: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function formatCleanSuggestionLabel(
  item: NonNullable<SearchProxyResponse['results']>[number],
  fallbackQuery: string
): string {
  const displayName = (item.displayName || fallbackQuery).trim();
  const firstDisplayPart = displayName.split(',')[0]?.trim() || fallbackQuery;
  const road = item.road?.trim();
  const houseNumber = item.houseNumber?.trim();
  const primary = road
    ? houseNumber
      ? `${road}, ${houseNumber}`
      : road
    : firstDisplayPart;

  const neighborhood = item.neighborhood?.trim();
  const cityName = item.cityName?.trim();

  const primaryNorm = normalizeForCompare(primary);
  const neighborhoodNorm = normalizeForCompare(neighborhood);
  const cityNorm = normalizeForCompare(cityName);

  const includeNeighborhood =
    Boolean(neighborhood) && neighborhoodNorm !== primaryNorm;
  const includeCity =
    Boolean(cityName) &&
    cityNorm !== primaryNorm &&
    cityNorm !== neighborhoodNorm;

  if (includeNeighborhood && includeCity) {
    return `${primary} — ${neighborhood}, ${cityName}`;
  }
  if (includeNeighborhood) {
    return `${primary} — ${neighborhood}`;
  }
  if (includeCity) {
    return `${primary}, ${cityName}`;
  }
  return primary || displayName;
}

export async function searchLocationsInCity(
  query: string,
  city: CityInfo,
  biasCoords?: { lat: number; lng: number }
): Promise<CityLocationSuggestion[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const refLat = biasCoords?.lat ?? city.lat;
  const refLng = biasCoords?.lng ?? city.lng;
  const hasBias = Number.isFinite(refLat) && Number.isFinite(refLng);
  const biasKey = hasBias ? `:${refLat.toFixed(2)},${refLng.toFixed(2)}` : '';

  const cacheKey = `places:${city.id}:${cleanQuery.toLowerCase()}${biasKey}`;
  const cached = getClientCached<CityLocationSuggestion[]>(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    q: cleanQuery,
    city: city.name,
    state: city.state,
    mode: 'address',
    limit: '5',
  });
  if (hasBias) {
    params.set('lat', String(refLat));
    params.set('lng', String(refLng));
  }

  try {
    const payload =
      (await fetchProxyJsonOrNull<SearchProxyResponse>(`/api/geocode/search?${params.toString()}`)) ??
      (await fallbackSearchNominatim(params));
    if (!payload) return [];

    const suggestions: CityLocationSuggestion[] = [];
    const seenLabels = new Set<string>();
    for (const item of payload.results ?? []) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
      const displayName = (item.displayName || cleanQuery).trim();
      const label = formatCleanSuggestionLabel(item, cleanQuery);
      const labelKey = normalizeForCompare(label);
      if (seenLabels.has(labelKey)) continue;
      seenLabels.add(labelKey);

      suggestions.push({
        lat: item.lat,
        lng: item.lng,
        displayName,
        label,
        cityName: item.cityName,
        stateUF: item.stateUF,
        neighborhood: item.neighborhood,
        road: item.road,
        houseNumber: item.houseNumber,
        addressType: item.addressType,
      });
    }

    setClientCached(cacheKey, suggestions);
    return suggestions;
  } catch {
    return [];
  }
}

const STREET_PREFIX_REGEX =
  /^(rua|r\.?|avenida|av\.?|travessa|tv\.?|estrada|estr\.?|alameda|al\.?|rodovia|rod\.?|praca|p[cç]a\.?|largo|via|beco|viela|servidao)\s+/i;

const GENERIC_STREET_TOKENS = new Set([
  'rua',
  'r',
  'avenida',
  'av',
  'travessa',
  'tv',
  'estrada',
  'estr',
  'alameda',
  'al',
  'rodovia',
  'rod',
  'praca',
  'pca',
  'largo',
  'via',
  'beco',
  'viela',
  'servidao',
  'dos',
  'das',
  'do',
  'da',
  'de',
  'del',
  'num',
  'numero',
]);

const MACRO_AREA_ADDRESS_TYPES = new Set([
  'suburb',
  'neighbourhood',
  'quarter',
  'city_district',
  'city',
  'town',
  'municipality',
  'village',
  'state',
  'administrative',
]);

function extractStreetTokens(value: string): string[] {
  return normalizeForCompare(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !GENERIC_STREET_TOKENS.has(token));
}

export function cleanStreetForGeocoding(rawStreet: string): string {
  let clean = rawStreet
    .trim()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:esquina(?:\s+com)?|pr[oó]x(?:imo)?\.?(?:\s+(?:a|ao|à|da|do|de))?|perto(?:\s+(?:da|do|de))?|em\s+frente(?:\s+(?:a|ao|à|da|do|de))?|ao\s+lado(?:\s+(?:da|do|de))?|altura(?:\s+(?:do|da|de))?|refer[eê]ncia)\b.*$/i, '')
    .replace(/\b(?:n[o°º.]\s*\d+[a-z]?|casa\s*\d+[a-z]?|lote\s*\d+[a-z]?|lt\s*\d+[a-z]?|quadra\s*\d+[a-z]?|qd\s*\d+[a-z]?|bloco\s*[a-z0-9]+|apto\.?\s*[a-z0-9]+)\b.*$/i, '')
    .replace(/,\s*\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[-,/]+$/g, '')
    .trim();

  // Strip trailing house number without comma when preceded by a non-prefix word (e.g. "Rua Guarulhos 54")
  const trailingNumMatch = clean.match(/^(.+?)\s+(\d{1,5}[a-z]?)$/i);
  if (trailingNumMatch) {
    const prefixPart = trailingNumMatch[1].trim();
    const lastWord = normalizeForCompare(prefixPart.split(/\s+/).pop() || '');
    if (
      prefixPart.split(/\s+/).length >= 2 &&
      !GENERIC_STREET_TOKENS.has(lastWord) &&
      lastWord !== 'km'
    ) {
      clean = prefixPart;
    }
  }

  return clean.trim();
}

function isCandidateStreetMatch(
  item: NonNullable<SearchProxyResponse['results']>[number],
  expectedStreet: string,
  targetCity: CityInfo
): boolean {
  const targetCityNorm = normalizeForCompare(targetCity.name);
  const candidateCityNorm = normalizeForCompare(item.cityName);
  if (targetCityNorm && candidateCityNorm && candidateCityNorm !== targetCityNorm) {
    return false;
  }

  const normalizedType = normalizeForCompare(item.addressType);
  if (!item.road && MACRO_AREA_ADDRESS_TYPES.has(normalizedType)) {
    return false;
  }

  const expectedNorm = normalizeForCompare(expectedStreet);
  const looksLikeNamedStreet = STREET_PREFIX_REGEX.test(expectedNorm);
  if (looksLikeNamedStreet && !item.road) {
    return false;
  }

  if (item.road && expectedNorm) {
    const roadNorm = normalizeForCompare(item.road);
    const expectedTokens = extractStreetTokens(expectedStreet);
    if (expectedTokens.length > 0) {
      const roadTokens = extractStreetTokens(item.road);
      const hasTokenMatch = expectedTokens.some(
        (token) => roadTokens.includes(token) || roadNorm.includes(token)
      );
      if (!hasTokenMatch && looksLikeNamedStreet) {
        return false;
      }
    }
  }

  return Boolean(item.road || !MACRO_AREA_ADDRESS_TYPES.has(normalizedType));
}

export interface GeocodeAddressOptions {
  requireStreetMatch?: boolean;
  expectedStreet?: string;
}

export async function geocodeAddressInCity(
  address: string,
  city: CityInfo,
  options?: GeocodeAddressOptions
): Promise<{ lat: number; lng: number } | null> {
  const cleanAddress = address.trim();
  if (cleanAddress.length < 2) return null;

  const requireStreetMatch = options?.requireStreetMatch !== false;
  const expectedStreet = (options?.expectedStreet ?? cleanAddress.split(',')[0] ?? cleanAddress).trim();
  const cacheKey = `addr:${city.id}:${requireStreetMatch ? 'strict' : 'any'}:${normalizeForCompare(expectedStreet)}:${cleanAddress.toLowerCase()}`;
  const cached = getClientCached<{ lat: number; lng: number } | null>(cacheKey);
  if (cached !== undefined) return cached;

  const params = new URLSearchParams({
    q: cleanAddress,
    city: city.name,
    state: city.state,
    mode: 'address',
    limit: '5',
  });
  if (Number.isFinite(city.lat) && Number.isFinite(city.lng)) {
    params.set('lat', String(city.lat));
    params.set('lng', String(city.lng));
  }

  try {
    const payload =
      (await fetchProxyJsonOrNull<SearchProxyResponse>(`/api/geocode/search?${params.toString()}`)) ??
      (await fallbackSearchNominatim(params));
    if (!payload) return null;
    const results = (payload.results ?? []).filter(
      (item) => Number.isFinite(item.lat) && Number.isFinite(item.lng)
    );
    if (results.length === 0) return null;

    const matched = requireStreetMatch
      ? results.find((item) => isCandidateStreetMatch(item, expectedStreet, city))
      : results[0];

    if (matched) {
      const coords = { lat: matched.lat, lng: matched.lng };
      setClientCached(cacheKey, coords);
      return coords;
    }
    return null;
  } catch {
    return null;
  }
}

export async function geocodeNeighborhoodCenter(
  neighborhood: string,
  city: CityInfo
): Promise<{ lat: number; lng: number } | null> {
  const cleanNeighborhood = neighborhood.trim();
  if (cleanNeighborhood.length < 2) return null;
  return geocodeAddressInCity(`${cleanNeighborhood}, ${city.name}`, city, {
    requireStreetMatch: false,
  });
}

const inFlightGeometryRequests = new Map<string, Promise<Array<Array<[number, number]>>>>();

function sanitizeGeometrySegments(raw: unknown): Array<Array<[number, number]>> {
  if (!Array.isArray(raw)) return [];
  const cleanSegments: Array<Array<[number, number]>> = [];
  for (const segment of raw) {
    if (!Array.isArray(segment)) continue;
    const cleanPoints: Array<[number, number]> = [];
    for (const pt of segment) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lat = Number(pt[0]);
      const lng = Number(pt[1]);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180
      ) {
        cleanPoints.push([lat, lng]);
      }
    }
    if (cleanPoints.length >= 2) {
      cleanSegments.push(cleanPoints);
    }
  }
  return cleanSegments;
}

function isLocalExpressProxyHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host.startsWith('ais-dev-');
}

function extractStreetQueryNameClient(raw: string): string {
  return raw
    .split(/,| - | nº | no\.? /i)[0]
    .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
    .replace(/\b\d+[a-z]?\b$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStreetMatchClient(raw: string): string {
  let clean = extractStreetQueryNameClient(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const expansions: Array<[RegExp, string]> = [
    [/^r\.?\s+/i, 'rua '],
    [/^av\.?\s+/i, 'avenida '],
    [/^al\.?\s+/i, 'alameda '],
    [/^tv\.?\s+/i, 'travessa '],
    [/^pca\.?\s+|^praca\s+/i, 'praca '],
    [/^estr\.?\s+/i, 'estrada '],
    [/^rod\.?\s+/i, 'rodovia '],
  ];
  for (const [pattern, replacement] of expansions) {
    clean = clean.replace(pattern, replacement);
  }
  return clean.replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

function stripStreetPrefixClient(normalized: string): string {
  return normalized
    .replace(/^(rua|avenida|alameda|travessa|praca|estrada|rodovia|via|largo)\s+/, '')
    .trim();
}

function extractGeoJsonSegmentsClient(geojson: {
  type?: string;
  coordinates?: unknown;
} | undefined): Array<Array<[number, number]>> {
  if (!geojson || !geojson.type || !Array.isArray(geojson.coordinates)) return [];
  const toLatLng = (ring: unknown[]): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        out.push([lat, lng]);
      }
    }
    return out;
  };
  if (geojson.type === 'LineString') {
    const line = toLatLng(geojson.coordinates);
    return line.length >= 2 ? [line] : [];
  }
  if (geojson.type === 'MultiLineString') {
    const out: Array<Array<[number, number]>> = [];
    for (const part of geojson.coordinates) {
      if (!Array.isArray(part)) continue;
      const line = toLatLng(part);
      if (line.length >= 2) out.push(line);
    }
    return out;
  }
  return [];
}

function haversineMetersClient(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fallbackStreetGeometryNominatim(
  lat: number,
  lng: number,
  cleanAddr: string
): Promise<Array<Array<[number, number]>>> {
  const streetQuery = extractStreetQueryNameClient(cleanAddr);
  const targetFull = normalizeStreetMatchClient(cleanAddr);
  const targetCore = stripStreetPrefixClient(targetFull);
  if (streetQuery.length < 2 || targetCore.length < 2) return [];

  const dLat = 0.008;
  const dLng = 0.008;
  const viewbox = `${(lng - dLng).toFixed(5)},${(lat + dLat).toFixed(5)},${(lng + dLng).toFixed(5)},${(lat - dLat).toFixed(5)}`;

  try {
    const params = new URLSearchParams({
      format: 'jsonv2',
      q: streetQuery,
      viewbox,
      bounded: '1',
      limit: '15',
      polygon_geojson: '1',
      addressdetails: '1',
      countrycodes: 'br',
      'accept-language': 'pt-BR',
    });
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const items = (await res.json()) as Array<{
      name?: string;
      display_name?: string;
      address?: NominatimAddressFallback;
      geojson?: { type?: string; coordinates?: unknown };
    }>;
    if (!Array.isArray(items) || items.length === 0) return [];

    const matched: Array<Array<[number, number]>> = [];
    const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
    let tokenFallback: { dist: number; lines: Array<Array<[number, number]>> } | null = null;

    for (const item of items) {
      const lines = extractGeoJsonSegmentsClient(item.geojson);
      if (lines.length === 0) continue;

      let minDist = Infinity;
      for (const line of lines) {
        for (const [ptLat, ptLng] of line) {
          const d = haversineMetersClient(lat, lng, ptLat, ptLng);
          if (d < minDist) minDist = d;
        }
      }
      if (minDist > 1600) continue;

      const candidateName =
        item.address?.road ||
        item.address?.pedestrian ||
        item.address?.avenue ||
        item.name ||
        (item.display_name ? item.display_name.split(',')[0] : '');

      if (candidateName) {
        const candFull = normalizeStreetMatchClient(candidateName);
        const candCore = stripStreetPrefixClient(candFull);
        const exactOrCore =
          candFull === targetFull ||
          (targetCore.length >= 3 && candCore === targetCore) ||
          (targetCore.length >= 5 &&
            (candCore.includes(targetCore) || targetCore.includes(candCore)));
        if (exactOrCore) {
          matched.push(...lines);
          continue;
        }

        if (minDist <= 85 && targetTokens.length > 0) {
          const candTokens = candCore.split(' ').filter((t) => t.length >= 4);
          if (targetTokens.some((t) => candTokens.includes(t))) {
            if (!tokenFallback || minDist < tokenFallback.dist) {
              tokenFallback = { dist: minDist, lines };
            }
          }
        }
      }
    }

    if (matched.length > 0) return matched.slice(0, 24);
    if (tokenFallback) return tokenFallback.lines.slice(0, 12);
    return [];
  } catch {
    return [];
  }
}

async function fetchStreetGeometryFromLocalProxy(
  lat: number,
  lng: number,
  cleanAddr: string
): Promise<Array<Array<[number, number]>> | null> {
  const params = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    address: cleanAddr,
  });
  const payload = await fetchProxyJsonOrNull<{
    segments?: Array<Array<[number, number]>>;
  }>(`/api/geocode/street-geometry?${params.toString()}`);
  if (!payload) return null;
  return sanitizeGeometrySegments(payload.segments);
}

async function fetchStreetGeometryFromCloudFunction(
  lat: number,
  lng: number,
  cleanAddr: string
): Promise<Array<Array<[number, number]>> | null> {
  if (!IS_CLOUD_FUNCTIONS_ENABLED) return null;
  try {
    const callGetStreetGeometry = httpsCallable<
      { lat: number; lng: number; address: string },
      { segments?: Array<Array<[number, number]>>; osmWayIds?: number[]; cached?: boolean }
    >(functions, 'getStreetGeometry');
    const response = await callGetStreetGeometry({
      lat,
      lng,
      address: cleanAddr,
    });
    return sanitizeGeometrySegments(response.data?.segments);
  } catch {
    return null;
  }
}

export async function fetchStreetGeometry(
  lat: number,
  lng: number,
  address: string
): Promise<Array<Array<[number, number]>>> {
  const cleanAddr = address.trim();
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    cleanAddr.length < 2
  ) {
    return [];
  }

  const cacheKey = `geom2:${lat.toFixed(3)},${lng.toFixed(3)}:${normalizeStreetMatchClient(cleanAddr).slice(0, 60)}`;
  const cached = getClientCached<Array<Array<[number, number]>>>(cacheKey);
  if (cached !== undefined && cached.length > 0) return cached;

  const existingInFlight = inFlightGeometryRequests.get(cacheKey);
  if (existingInFlight) return existingInFlight;

  const requestPromise = (async (): Promise<Array<Array<[number, number]>>> => {
    try {
      let resolved: Array<Array<[number, number]>> | null = null;

      if (isLocalExpressProxyHost()) {
        resolved = await fetchStreetGeometryFromLocalProxy(lat, lng, cleanAddr);
        if ((!resolved || resolved.length === 0) && IS_CLOUD_FUNCTIONS_ENABLED) {
          const cfResolved = await fetchStreetGeometryFromCloudFunction(lat, lng, cleanAddr);
          if (cfResolved && cfResolved.length > 0) resolved = cfResolved;
        }
      } else if (IS_CLOUD_FUNCTIONS_ENABLED) {
        resolved = await fetchStreetGeometryFromCloudFunction(lat, lng, cleanAddr);
      } else {
        resolved = await fetchStreetGeometryFromLocalProxy(lat, lng, cleanAddr);
      }

      if (!resolved || resolved.length === 0) {
        const nomFallback = await fallbackStreetGeometryNominatim(lat, lng, cleanAddr);
        if (nomFallback.length > 0) {
          resolved = nomFallback;
        }
      }

      if (!resolved || resolved.length === 0) {
        return [];
      }

      setClientCached(cacheKey, resolved, CLIENT_CACHE_TTL_MS);
      return resolved;
    } catch {
      return [];
    } finally {
      inFlightGeometryRequests.delete(cacheKey);
    }
  })();

  inFlightGeometryRequests.set(cacheKey, requestPromise);
  return requestPromise;
}

function readExifRational3(
  view: DataView,
  offset: number,
  littleEndian: boolean
): number | null {
  if (offset + 24 > view.byteLength) return null;
  const degNum = view.getUint32(offset, littleEndian);
  const degDen = view.getUint32(offset + 4, littleEndian);
  const minNum = view.getUint32(offset + 8, littleEndian);
  const minDen = view.getUint32(offset + 12, littleEndian);
  const secNum = view.getUint32(offset + 16, littleEndian);
  const secDen = view.getUint32(offset + 20, littleEndian);
  if (!degDen || !minDen || !secDen) return null;
  const val = degNum / degDen + minNum / minDen / 60 + secNum / secDen / 3600;
  return Number.isFinite(val) ? val : null;
}

export async function extractPhotoGpsCoords(
  file: File
): Promise<{ lat: number; lng: number } | null> {
  try {
    if (!file || !file.type.toLowerCase().includes('jpeg') && !file.type.toLowerCase().includes('jpg')) {
      // Also allow unknown MIME with .jpg/.jpeg extension
      if (!/\.jpe?g$/i.test(file?.name || '')) {
        return null;
      }
    }

    const headerBuf = await file.slice(0, 131072).arrayBuffer();
    const view = new DataView(headerBuf);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return null;
    }

    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1 segment
        const length = view.getUint16(offset, false);
        if (offset + 8 > view.byteLength) return null;
        // Check "Exif\0\0"
        if (
          view.getUint32(offset + 2, false) === 0x45786966 &&
          view.getUint16(offset + 6, false) === 0x0000
        ) {
          const tiffStart = offset + 8;
          if (tiffStart + 8 > view.byteLength) return null;
          const byteOrder = view.getUint16(tiffStart, false);
          const littleEndian = byteOrder === 0x4949;
          if (!littleEndian && byteOrder !== 0x4d4d) return null;

          const firstIfdOffset = view.getUint32(tiffStart + 4, littleEndian);
          const ifd0Start = tiffStart + firstIfdOffset;
          if (ifd0Start + 2 > view.byteLength) return null;

          const entries = view.getUint16(ifd0Start, littleEndian);
          let gpsIfdOffset: number | null = null;

          for (let i = 0; i < entries; i++) {
            const entryOffset = ifd0Start + 2 + i * 12;
            if (entryOffset + 12 > view.byteLength) break;
            const tag = view.getUint16(entryOffset, littleEndian);
            if (tag === 0x8825) {
              gpsIfdOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
              break;
            }
          }

          if (!gpsIfdOffset || gpsIfdOffset + 2 > view.byteLength) return null;

          const gpsEntries = view.getUint16(gpsIfdOffset, littleEndian);
          let latRef = 'N';
          let lngRef = 'E';
          let rawLat: number | null = null;
          let rawLng: number | null = null;

          for (let i = 0; i < gpsEntries; i++) {
            const entryOffset = gpsIfdOffset + 2 + i * 12;
            if (entryOffset + 12 > view.byteLength) break;
            const tag = view.getUint16(entryOffset, littleEndian);
            const valueOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);

            if (tag === 1) {
              latRef = String.fromCharCode(view.getUint8(entryOffset + 8));
            } else if (tag === 2) {
              rawLat = readExifRational3(view, valueOffset, littleEndian);
            } else if (tag === 3) {
              lngRef = String.fromCharCode(view.getUint8(entryOffset + 8));
            } else if (tag === 4) {
              rawLng = readExifRational3(view, valueOffset, littleEndian);
            }
          }

          if (rawLat !== null && rawLng !== null) {
            const lat = latRef.toUpperCase() === 'S' ? -rawLat : rawLat;
            const lng = lngRef.toUpperCase() === 'W' ? -rawLng : rawLng;
            if (
              Number.isFinite(lat) &&
              Number.isFinite(lng) &&
              Math.abs(lat) <= 90 &&
              Math.abs(lng) <= 180 &&
              (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
            ) {
              return { lat, lng };
            }
          }
        }
        offset += length;
      } else if ((marker & 0xff00) !== 0xff00) {
        break;
      } else if (marker === 0xffda || marker === 0xffd9) {
        break;
      } else {
        if (offset + 2 > view.byteLength) break;
        offset += view.getUint16(offset, false);
      }
    }
    return null;
  } catch {
    return null;
  }
}


