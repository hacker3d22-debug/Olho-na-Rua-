import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEOCODER_USER_AGENT =
  (process.env.GEOCODER_USER_AGENT || '').trim() || 'OlhoNaRua-CivicApp/1.0';
const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';

const STATE_NAME_TO_UF: Record<string, string> = {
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

function normalizeUF(rawState?: string, isoCode?: string): string {
  if (isoCode && isoCode.startsWith('BR-')) {
    return isoCode.replace('BR-', '').toUpperCase();
  }
  if (!rawState) return 'BR';
  const trimmed = rawState.trim();
  if (trimmed.length === 2) return trimmed.toUpperCase();
  const normalized = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return STATE_NAME_TO_UF[normalized] ?? trimmed.slice(0, 2).toUpperCase();
}

function normalizeCacheText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  constructor(maxEntries = 2000) {
    this.maxEntries = maxEntries;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }
}

interface ReverseGeocodePayload {
  cityName: string;
  stateUF: string;
  neighborhood: string;
  address: string;
  road?: string;
  houseNumber?: string;
  displayName: string;
}

interface SearchGeocodeItem {
  lat: number;
  lng: number;
  displayName: string;
  cityName: string;
  stateUF: string;
  neighborhood?: string;
  road?: string;
  houseNumber?: string;
  addressType?: string;
}

const REVERSE_TTL_MS = 6 * 60 * 60 * 1000;
const SEARCH_TTL_MS = 24 * 60 * 60 * 1000;
const EMPTY_SEARCH_TTL_MS = 60 * 1000;
const GEOMETRY_TTL_MS = 24 * 60 * 60 * 1000;
const EMPTY_GEOMETRY_TTL_MS = 3 * 60 * 1000;

const reverseCache = new BoundedTtlCache<ReverseGeocodePayload>(2000);
const searchCache = new BoundedTtlCache<SearchGeocodeItem[]>(2000);
const streetGeometryCache = new BoundedTtlCache<Array<Array<[number, number]>>>(1500);
const inFlightRequests = new Map<string, Promise<unknown>>();

// Per-IP sliding window rate limiter (max 70 geocode requests per minute)
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 70;
const ipBuckets = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const timestamps = (ipBuckets.get(ip) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= RATE_MAX_REQUESTS) {
    ipBuckets.set(ip, timestamps);
    return true;
  }

  timestamps.push(now);
  ipBuckets.set(ip, timestamps);

  if (ipBuckets.size > 5000) {
    for (const [bucketIp, list] of ipBuckets.entries()) {
      const active = list.filter((t) => t > cutoff);
      if (active.length === 0) {
        ipBuckets.delete(bucketIp);
      } else {
        ipBuckets.set(bucketIp, active);
      }
    }
  }

  return false;
}

// Polite Nominatim upstream queue (~1 req/sec ceiling to avoid upstream 429)
const MIN_UPSTREAM_GAP_MS = 1050;
const MAX_PENDING_UPSTREAM = 18;
let lastUpstreamAt = 0;
let pendingUpstreamCount = 0;
let upstreamChain: Promise<void> = Promise.resolve();

async function fetchNominatimJson<T>(endpoint: '/reverse' | '/search', params: URLSearchParams): Promise<T> {
  if (pendingUpstreamCount >= MAX_PENDING_UPSTREAM) {
    throw new Error('UPSTREAM_BUSY');
  }

  pendingUpstreamCount += 1;

  const task = upstreamChain.then(async () => {
    const elapsed = Date.now() - lastUpstreamAt;
    if (elapsed < MIN_UPSTREAM_GAP_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_UPSTREAM_GAP_MS - elapsed));
    }
    lastUpstreamAt = Date.now();
  });

  upstreamChain = task.catch(() => {});

  try {
    await task;
    const url = new URL(endpoint, NOMINATIM_BASE);
    url.search = params.toString();

    const response = await fetch(url.toString(), {
      headers: {
        Accept: 'application/json',
        'User-Agent': GEOCODER_USER_AGENT,
      },
      signal: AbortSignal.timeout(7500),
    });

    if (!response.ok) {
      throw new Error(`UPSTREAM_HTTP_${response.status}`);
    }

    return (await response.json()) as T;
  } finally {
    pendingUpstreamCount = Math.max(0, pendingUpstreamCount - 1);
  }
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function singleQueryString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

interface RawNominatimAddress {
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

interface RawNominatimReverse {
  display_name?: string;
  address?: RawNominatimAddress;
}

interface RawNominatimSearchItem {
  lat: string;
  lon: string;
  display_name?: string;
  addresstype?: string;
  address?: RawNominatimAddress;
}

function extractOfficialNeighborhood(addr: RawNominatimAddress): string | undefined {
  const raw = addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || '';
  const cleaned = raw.trim();
  return cleaned || undefined;
}

const STREET_TYPE_EXPANSIONS: Array<[RegExp, string]> = [
  [/^r\.?\s+/i, 'rua '],
  [/^av\.?\s+/i, 'avenida '],
  [/^al\.?\s+/i, 'alameda '],
  [/^tv\.?\s+/i, 'travessa '],
  [/^pca\.?\s+|^praca\s+/i, 'praca '],
  [/^estr\.?\s+/i, 'estrada '],
  [/^rod\.?\s+/i, 'rodovia '],
];

function normalizeStreetForMatch(raw: string): string {
  let clean = raw
    .split(/,| - | nº | no\.? /i)[0]
    .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
    .replace(/\b\d+[a-z]?\b$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [pattern, replacement] of STREET_TYPE_EXPANSIONS) {
    clean = clean.replace(pattern, replacement);
  }
  return clean.replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

function stripStreetPrefix(normalized: string): string {
  return normalized
    .replace(/^(rua|avenida|alameda|travessa|praca|estrada|rodovia|via|largo)\s+/, '')
    .trim();
}

function haversineMetersServer(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function decimatePolyline(coords: Array<[number, number]>, maxPoints = 48): Array<[number, number]> {
  if (coords.length <= maxPoints) return coords;
  const step = (coords.length - 1) / (maxPoints - 1);
  const sampled: Array<[number, number]> = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    sampled.push(coords[Math.round(i * step)]);
  }
  sampled.push(coords[coords.length - 1]);
  return sampled;
}

function extractStreetQueryText(raw: string): string {
  return raw
    .split(/,| - | nº | no\.? /i)[0]
    .replace(/\b(nº|n°|numero|km)\s*\d+\b/gi, '')
    .replace(/\b\d+[a-z]?\b$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWayNameMatch(
  candidateName: string,
  targetFull: string,
  targetCore: string
): boolean {
  const wayFull = normalizeStreetForMatch(candidateName);
  const wayCore = stripStreetPrefix(wayFull);
  if (!wayCore || wayCore.length < 2) return false;
  return (
    wayFull === targetFull ||
    (targetCore.length >= 3 && wayCore === targetCore) ||
    (targetCore.length >= 5 && (wayCore.includes(targetCore) || targetCore.includes(wayCore)))
  );
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

interface OverpassResponse {
  elements?: Array<{
    type?: string;
    tags?: { name?: string };
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

interface NominatimGeojsonFeature {
  name?: string;
  display_name?: string;
  addresstype?: string;
  address?: RawNominatimAddress;
  geojson?: {
    type?: string;
    coordinates?: unknown;
  };
}

interface OsmMapJsonResponse {
  elements?: Array<{
    type?: string;
    id?: number;
    lat?: number;
    lon?: number;
    nodes?: number[];
    tags?: { highway?: string; name?: string };
  }>;
}

interface ServerGeometryResolution {
  segments: Array<Array<[number, number]>>;
  hadUpstreamSuccess: boolean;
}

function extractGeoJsonLineSegments(geojson?: {
  type?: string;
  coordinates?: unknown;
}): Array<Array<[number, number]>> {
  if (!geojson || !geojson.type || !Array.isArray(geojson.coordinates)) return [];
  const toLatLngCoords = (ring: unknown[]): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        out.push([Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
      }
    }
    return out;
  };

  if (geojson.type === 'LineString') {
    const line = toLatLngCoords(geojson.coordinates);
    return line.length >= 2 ? [decimatePolyline(line)] : [];
  }
  if (geojson.type === 'MultiLineString') {
    const lines: Array<Array<[number, number]>> = [];
    for (const part of geojson.coordinates) {
      if (!Array.isArray(part)) continue;
      const line = toLatLngCoords(part);
      if (line.length >= 2) lines.push(decimatePolyline(line));
    }
    return lines;
  }
  return [];
}

function minDistanceToSegmentCoords(
  lat: number,
  lng: number,
  coords: Array<[number, number]>
): number {
  let minD = Infinity;
  for (const [ptLat, ptLng] of coords) {
    const d = haversineMetersServer(lat, lng, ptLat, ptLng);
    if (d < minD) minD = d;
  }
  return minD;
}

async function fetchStreetGeometryOverpass(
  lat: number,
  lng: number,
  targetFull: string,
  targetCore: string
): Promise<ServerGeometryResolution> {
  const query = `[out:json][timeout:4];way(around:450,${lat.toFixed(6)},${lng.toFixed(6)})["highway"]["name"];out geom;`;

  let rawData: OverpassResponse | null = null;
  let hadSuccess = false;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': GEOCODER_USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(4200),
      });
      if (!response.ok) continue;
      const rawText = await response.text();
      if (!rawText.trim().startsWith('{')) continue;
      rawData = JSON.parse(rawText) as OverpassResponse;
      hadSuccess = true;
      break;
    } catch {
      // Try next Overpass mirror
    }
  }

  if (!rawData || !Array.isArray(rawData.elements)) {
    return { segments: [], hadUpstreamSuccess: hadSuccess };
  }

  const matchedSegments: Array<Array<[number, number]>> = [];
  let closestFallback: { dist: number; geom: Array<[number, number]> } | null = null;

  for (const el of rawData.elements) {
    if (el.type !== 'way' || !el.tags?.name || !Array.isArray(el.geometry) || el.geometry.length < 2) {
      continue;
    }
    const wayCoords: Array<[number, number]> = el.geometry
      .filter((pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lon))
      .map((pt) => [Number(pt.lat.toFixed(6)), Number(pt.lon.toFixed(6))]);
    if (wayCoords.length < 2) continue;

    if (isWayNameMatch(el.tags.name, targetFull, targetCore)) {
      matchedSegments.push(decimatePolyline(wayCoords));
      continue;
    }

    const wayCore = stripStreetPrefix(normalizeStreetForMatch(el.tags.name));
    const minWayDist = minDistanceToSegmentCoords(lat, lng, wayCoords);
    if (minWayDist <= 45) {
      const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);
      const wayTokens = wayCore.split(' ').filter((t) => t.length >= 4);
      const sharesToken = targetTokens.some((t) => wayTokens.includes(t));
      if (sharesToken && (!closestFallback || minWayDist < closestFallback.dist)) {
        closestFallback = { dist: minWayDist, geom: decimatePolyline(wayCoords) };
      }
    }
  }

  if (matchedSegments.length > 0) {
    return { segments: matchedSegments.slice(0, 24), hadUpstreamSuccess: true };
  }
  if (closestFallback) {
    return { segments: [closestFallback.geom], hadUpstreamSuccess: true };
  }
  return { segments: [], hadUpstreamSuccess: true };
}

async function fetchStreetGeometryNominatim(
  lat: number,
  lng: number,
  targetAddress: string,
  targetFull: string,
  targetCore: string
): Promise<ServerGeometryResolution> {
  const streetQuery = extractStreetQueryText(targetAddress);
  if (streetQuery.length < 2) return { segments: [], hadUpstreamSuccess: false };

  const dLat = 0.008;
  const dLng = 0.008;
  const viewbox = `${(lng - dLng).toFixed(5)},${(lat + dLat).toFixed(5)},${(lng + dLng).toFixed(5)},${(lat - dLat).toFixed(5)}`;

  const queryPasses = [
    new URLSearchParams({
      format: 'jsonv2',
      q: streetQuery,
      viewbox,
      bounded: '1',
      limit: '15',
      polygon_geojson: '1',
      addressdetails: '1',
      countrycodes: 'br',
      'accept-language': 'pt-BR',
    }),
  ];

  let anyUpstreamSuccess = false;

  for (const params of queryPasses) {
    try {
      const items = await fetchNominatimJson<NominatimGeojsonFeature[]>('/search', params);
      anyUpstreamSuccess = true;
      if (!Array.isArray(items) || items.length === 0) continue;

      const matched: Array<Array<[number, number]>> = [];
      let closestTokenFallback: { dist: number; lines: Array<Array<[number, number]>> } | null = null;
      const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);

      for (const item of items) {
        const lines = extractGeoJsonLineSegments(item.geojson);
        if (lines.length === 0) continue;

        const minItemDist = Math.min(...lines.map((line) => minDistanceToSegmentCoords(lat, lng, line)));
        if (minItemDist > 1600) continue;

        const candidateName =
          item.address?.road ||
          item.address?.pedestrian ||
          item.address?.avenue ||
          item.name ||
          (item.display_name ? item.display_name.split(',')[0] : '');

        if (candidateName && isWayNameMatch(candidateName, targetFull, targetCore)) {
          matched.push(...lines);
          continue;
        }

        if (candidateName && minItemDist <= 85 && targetTokens.length > 0) {
          const candCore = stripStreetPrefix(normalizeStreetForMatch(candidateName));
          const candTokens = candCore.split(' ').filter((t) => t.length >= 4);
          if (targetTokens.some((t) => candTokens.includes(t))) {
            if (!closestTokenFallback || minItemDist < closestTokenFallback.dist) {
              closestTokenFallback = { dist: minItemDist, lines };
            }
          }
        }
      }

      if (matched.length > 0) {
        return { segments: matched.slice(0, 24), hadUpstreamSuccess: true };
      }
      if (closestTokenFallback) {
        return { segments: closestTokenFallback.lines.slice(0, 12), hadUpstreamSuccess: true };
      }
    } catch {
      // Fallback to OSM API if Nominatim is busy/unavailable
    }
  }

  return { segments: [], hadUpstreamSuccess: anyUpstreamSuccess };
}

async function fetchStreetGeometryOsmApi(
  lat: number,
  lng: number,
  targetFull: string,
  targetCore: string
): Promise<ServerGeometryResolution> {
  const delta = 0.0024;
  const bbox = `${(lng - delta).toFixed(5)},${(lat - delta).toFixed(5)},${(lng + delta).toFixed(5)},${(lat + delta).toFixed(5)}`;
  try {
    const response = await fetch(
      `https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`,
      {
        headers: {
          Accept: 'application/json',
          'User-Agent': GEOCODER_USER_AGENT,
        },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!response.ok) return { segments: [], hadUpstreamSuccess: false };
    const data = (await response.json()) as OsmMapJsonResponse;
    if (!data || !Array.isArray(data.elements)) {
      return { segments: [], hadUpstreamSuccess: false };
    }

    const nodeMap = new Map<number, [number, number]>();
    for (const el of data.elements) {
      if (
        el.type === 'node' &&
        typeof el.id === 'number' &&
        typeof el.lat === 'number' &&
        typeof el.lon === 'number'
      ) {
        nodeMap.set(el.id, [Number(el.lat.toFixed(6)), Number(el.lon.toFixed(6))]);
      }
    }

    const matchedSegments: Array<Array<[number, number]>> = [];
    let closestFallback: { dist: number; geom: Array<[number, number]> } | null = null;
    const targetTokens = targetCore.split(' ').filter((t) => t.length >= 4);

    for (const el of data.elements) {
      if (el.type !== 'way' || !el.tags?.highway || !el.tags?.name || !Array.isArray(el.nodes)) {
        continue;
      }
      const wayCoords: Array<[number, number]> = [];
      for (const nid of el.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) wayCoords.push(pt);
      }
      if (wayCoords.length < 2) continue;

      if (isWayNameMatch(el.tags.name, targetFull, targetCore)) {
        matchedSegments.push(decimatePolyline(wayCoords));
        continue;
      }

      const wayCore = stripStreetPrefix(normalizeStreetForMatch(el.tags.name));
      const minWayDist = minDistanceToSegmentCoords(lat, lng, wayCoords);
      if (minWayDist <= 45 && targetTokens.length > 0) {
        const wayTokens = wayCore.split(' ').filter((t) => t.length >= 4);
        if (targetTokens.some((t) => wayTokens.includes(t))) {
          if (!closestFallback || minWayDist < closestFallback.dist) {
            closestFallback = { dist: minWayDist, geom: decimatePolyline(wayCoords) };
          }
        }
      }
    }

    if (matchedSegments.length > 0) {
      return { segments: matchedSegments.slice(0, 24), hadUpstreamSuccess: true };
    }
    if (closestFallback) {
      return { segments: [closestFallback.geom], hadUpstreamSuccess: true };
    }
    return { segments: [], hadUpstreamSuccess: true };
  } catch {
    return { segments: [], hadUpstreamSuccess: false };
  }
}

async function resolveStreetGeometryServer(
  lat: number,
  lng: number,
  targetAddress: string
): Promise<ServerGeometryResolution> {
  const targetFull = normalizeStreetForMatch(targetAddress);
  const targetCore = stripStreetPrefix(targetFull);
  if (targetCore.length < 2) {
    return { segments: [], hadUpstreamSuccess: true };
  }

  // Tier 1: Nominatim polygon_geojson=1 bounded search (fast & resilient even when public Overpass is overloaded)
  const nomRes = await fetchStreetGeometryNominatim(lat, lng, targetAddress, targetFull, targetCore);
  if (nomRes.segments.length > 0) {
    return nomRes;
  }

  // Tier 2: Overpass mirrors with strict JSON validation
  const ovRes = await fetchStreetGeometryOverpass(lat, lng, targetFull, targetCore);
  if (ovRes.segments.length > 0) {
    return ovRes;
  }

  // Tier 3: OSM 0.6 tiny bbox fallback when both Nominatim & Overpass yielded nothing
  const osmRes = await fetchStreetGeometryOsmApi(lat, lng, targetFull, targetCore);
  if (osmRes.segments.length > 0) {
    return osmRes;
  }

  return {
    segments: [],
    hadUpstreamSuccess: nomRes.hadUpstreamSuccess || ovRes.hadUpstreamSuccess || osmRes.hadUpstreamSuccess,
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/geocode/reverse', async (req: Request, res: Response) => {
    if (isRateLimited(getClientIp(req))) {
      res.status(429).json({ error: 'Muitas consultas de localização. Aguarde alguns segundos.' });
      return;
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      res.status(400).json({ error: 'Coordenadas inválidas para geocodificação.' });
      return;
    }

    // Round to 4 decimals (~11m) so adjacent GPS readings share cache hits
    const cacheKey = `rev:${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = reverseCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.json({ ...cached, cached: true });
      return;
    }

    try {
      let pending = inFlightRequests.get(cacheKey) as Promise<ReverseGeocodePayload> | undefined;
      if (!pending) {
        const params = new URLSearchParams({
          format: 'jsonv2',
          lat: lat.toFixed(6),
          lon: lng.toFixed(6),
          zoom: '18',
          'accept-language': 'pt-BR',
          addressdetails: '1',
        });

        pending = fetchNominatimJson<RawNominatimReverse>('/reverse', params).then((data) => {
          const addr = data.address ?? {};
          const cityName =
            addr.city || addr.town || addr.municipality || addr.village || addr.county || 'Cidade Atual';
          const stateUF = normalizeUF(addr.state, addr['ISO3166-2-lvl4']);
          const neighborhood = extractOfficialNeighborhood(addr) || 'Centro';
          const road = (addr.road || addr.pedestrian || addr.avenue || '').trim();
          const houseNumber = (addr.house_number || '').trim();
          const houseSuffix = houseNumber ? `, ${houseNumber}` : '';
          const formattedAddress = road
            ? `${road}${houseSuffix}`
            : data.display_name?.split(',')[0]?.trim() ||
              (neighborhood !== 'Centro' ? `Próximo ao bairro ${neighborhood}` : 'Localização via GPS');

          const payload: ReverseGeocodePayload = {
            cityName,
            stateUF,
            neighborhood,
            address: formattedAddress,
            road: road || formattedAddress,
            houseNumber: houseNumber || undefined,
            displayName: data.display_name || formattedAddress,
          };

          reverseCache.set(cacheKey, payload, REVERSE_TTL_MS);
          return payload;
        });

        inFlightRequests.set(cacheKey, pending);
        void pending
          .finally(() => {
            inFlightRequests.delete(cacheKey);
          })
          .catch(() => {});
      }

      const payload = await pending;
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.json({ ...payload, cached: false });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      const status = code === 'UPSTREAM_BUSY' ? 503 : 502;
      res.status(status).json({
        error: 'Serviço de endereço temporariamente indisponível. Selecione ou digite manualmente.',
      });
    }
  });

  app.get('/api/geocode/search', async (req: Request, res: Response) => {
    if (isRateLimited(getClientIp(req))) {
      res.status(429).json({ error: 'Muitas buscas de endereço. Aguarde alguns segundos.' });
      return;
    }

    const q = singleQueryString(req.query.q, 160);
    const city = singleQueryString(req.query.city, 80);
    const state = singleQueryString(req.query.state, 40);
    const mode = req.query.mode === 'city' ? 'city' : 'address';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(8, Math.trunc(rawLimit)))
      : mode === 'city'
        ? 8
        : 1;

    if (q.length < 2) {
      res.status(400).json({ error: 'Informe pelo menos 2 caracteres para buscar.' });
      return;
    }

    const rawBiasLat = Number(req.query.lat);
    const rawBiasLng = Number(req.query.lng);
    const hasBiasCoords =
      mode === 'address' &&
      req.query.lat !== undefined &&
      req.query.lng !== undefined &&
      Number.isFinite(rawBiasLat) &&
      Number.isFinite(rawBiasLng) &&
      Math.abs(rawBiasLat) <= 90 &&
      Math.abs(rawBiasLng) <= 180;

    const fullQuery =
      mode === 'address' && city
        ? `${q}, ${city}${state ? `, ${state}` : ''}, Brasil`
        : q;

    const biasCacheSuffix = hasBiasCoords
      ? `:bias=${rawBiasLat.toFixed(2)},${rawBiasLng.toFixed(2)}`
      : '';
    const cacheKey = `search:${mode}:${limit}:${normalizeCacheText(fullQuery)}${biasCacheSuffix}`;
    const cached = searchCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json({ results: cached, cached: true });
      return;
    }

    try {
      let pending = inFlightRequests.get(cacheKey) as Promise<SearchGeocodeItem[]> | undefined;
      if (!pending) {
        const upstreamLimit =
          mode === 'address' ? Math.min(15, Math.max(limit * 3, 12)) : limit;
        const params = new URLSearchParams({
          format: 'jsonv2',
          q: fullQuery,
          countrycodes: 'br',
          addressdetails: '1',
          limit: String(upstreamLimit),
          'accept-language': 'pt-BR',
        });
        if (hasBiasCoords) {
          const delta = 0.08;
          const minLng = Math.max(-180, rawBiasLng - delta).toFixed(4);
          const maxLng = Math.min(180, rawBiasLng + delta).toFixed(4);
          const minLat = Math.max(-90, rawBiasLat - delta).toFixed(4);
          const maxLat = Math.min(90, rawBiasLat + delta).toFixed(4);
          params.set('viewbox', `${minLng},${maxLat},${maxLng},${minLat}`);
        }

        pending = fetchNominatimJson<RawNominatimSearchItem[]>('/search', params).then((items) => {
          const normalized: SearchGeocodeItem[] = [];
          const dedupeIndexByKey = new Map<string, number>();

          if (Array.isArray(items)) {
            for (const item of items) {
              const parsedLat = Number(item.lat);
              const parsedLng = Number(item.lon);
              if (!Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) continue;
              const addr = item.address ?? {};
              const cityName =
                addr.city ||
                addr.town ||
                addr.municipality ||
                addr.village ||
                item.display_name?.split(',')[0]?.trim() ||
                city ||
                '';
              const stateUF = normalizeUF(addr.state ?? state, addr['ISO3166-2-lvl4']);
              const neighborhood = extractOfficialNeighborhood(addr);
              const road = (addr.road || addr.pedestrian || addr.avenue || '').trim() || undefined;
              const houseNumber = (addr.house_number || '').trim() || undefined;

              const entry: SearchGeocodeItem = {
                lat: parsedLat,
                lng: parsedLng,
                displayName: item.display_name || fullQuery,
                cityName,
                stateUF,
                neighborhood,
                road,
                houseNumber,
                addressType: item.addresstype,
              };

              if (mode === 'address') {
                const primaryLabel =
                  road || (item.display_name?.split(',')[0]?.trim() || fullQuery);
                const dedupeKey = [
                  normalizeCacheText(primaryLabel),
                  normalizeCacheText(houseNumber || ''),
                  normalizeCacheText(neighborhood || ''),
                  normalizeCacheText(cityName),
                ].join('|');

                const existingIdx = dedupeIndexByKey.get(dedupeKey);
                if (existingIdx !== undefined) {
                  if (hasBiasCoords) {
                    const existing = normalized[existingIdx];
                    const existingDist = haversineMetersServer(
                      rawBiasLat,
                      rawBiasLng,
                      existing.lat,
                      existing.lng
                    );
                    const candidateDist = haversineMetersServer(
                      rawBiasLat,
                      rawBiasLng,
                      entry.lat,
                      entry.lng
                    );
                    if (candidateDist < existingDist) {
                      normalized[existingIdx] = entry;
                    }
                  }
                  continue;
                }
                dedupeIndexByKey.set(dedupeKey, normalized.length);
              }

              normalized.push(entry);
            }
          }

          if (mode === 'address' && normalized.length > 1) {
            const targetCityNorm = city ? normalizeCacheText(city) : '';
            const targetStreetNorm = normalizeStreetForMatch(q);
            const targetStreetCore = stripStreetPrefix(targetStreetNorm);
            const targetTokens = targetStreetCore
              .split(' ')
              .filter((t) => t.length >= 3);
            const isMacroAreaType = (t?: string) =>
              t === 'suburb' ||
              t === 'neighbourhood' ||
              t === 'quarter' ||
              t === 'city_district' ||
              t === 'city' ||
              t === 'town' ||
              t === 'municipality';

            const scoreAddressEntry = (entry: SearchGeocodeItem): number => {
              let score = 0;
              if (targetCityNorm && normalizeCacheText(entry.cityName) === targetCityNorm) {
                score += 1000;
              }
              if (entry.road) {
                score += 400;
                const roadNorm = normalizeStreetForMatch(entry.road);
                const roadCore = stripStreetPrefix(roadNorm);
                if (
                  targetStreetCore.length >= 2 &&
                  (roadCore === targetStreetCore || roadNorm === targetStreetNorm)
                ) {
                  score += 650;
                } else if (targetTokens.length > 0) {
                  const roadTokens = roadCore.split(' ').filter((t) => t.length >= 3);
                  const overlap = targetTokens.filter((t) => roadTokens.includes(t)).length;
                  score += overlap * 180;
                }
              } else if (isMacroAreaType(entry.addressType)) {
                score -= 500;
              }
              if (hasBiasCoords) {
                const distKm =
                  haversineMetersServer(rawBiasLat, rawBiasLng, entry.lat, entry.lng) / 1000;
                score -= Math.min(200, distKm);
              }
              return score;
            };

            normalized.sort((a, b) => scoreAddressEntry(b) - scoreAddressEntry(a));
          }

          const finalResults = normalized.slice(0, limit);

          searchCache.set(
            cacheKey,
            finalResults,
            finalResults.length > 0 ? SEARCH_TTL_MS : EMPTY_SEARCH_TTL_MS
          );
          return finalResults;
        });

        inFlightRequests.set(cacheKey, pending);
        void pending
          .finally(() => {
            inFlightRequests.delete(cacheKey);
          })
          .catch(() => {});
      }

      const results = await pending;
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json({ results, cached: false });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      const status = code === 'UPSTREAM_BUSY' ? 503 : 502;
      res.status(status).json({
        error: 'Não foi possível consultar o endereço no momento.',
        results: [],
      });
    }
  });

  app.get('/api/geocode/street-geometry', async (req: Request, res: Response) => {
    if (isRateLimited(getClientIp(req))) {
      res.json({ segments: [], rateLimited: true });
      return;
    }

    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const address = singleQueryString(req.query.address, 160);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180 ||
      address.trim().length < 2
    ) {
      res.status(400).json({ error: 'Parâmetros inválidos para geometria da via.', segments: [] });
      return;
    }

    const streetNorm = normalizeStreetForMatch(address);
    const cacheKey = `geom:${lat.toFixed(3)},${lng.toFixed(3)}:${streetNorm}`;
    const cached = streetGeometryCache.get(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.json({ segments: cached, cached: true });
      return;
    }

    try {
      let pending = inFlightRequests.get(cacheKey) as
        | Promise<ServerGeometryResolution>
        | undefined;
      if (!pending) {
        pending = resolveStreetGeometryServer(lat, lng, address).then((result) => {
          if (result.segments.length > 0) {
            streetGeometryCache.set(cacheKey, result.segments, GEOMETRY_TTL_MS);
          } else if (result.hadUpstreamSuccess) {
            streetGeometryCache.set(cacheKey, [], 20 * 1000);
          }
          return result;
        });
        inFlightRequests.set(cacheKey, pending);
        void pending
          .finally(() => {
            inFlightRequests.delete(cacheKey);
          })
          .catch(() => {});
      }

      const result = await pending;
      res.setHeader(
        'Cache-Control',
        result.segments.length > 0 ? 'private, max-age=3600' : 'no-store'
      );
      res.json({ segments: result.segments, cached: false });
    } catch {
      res.json({ segments: [], cached: false });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.ENABLE_HMR === 'true',
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    let cachedIndexHtml: string | null = null;
    try {
      cachedIndexHtml = fs.readFileSync(distIndexPath, 'utf-8');
    } catch {
      cachedIndexHtml = null;
    }

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'sw.js' ||
            base === 'firebase-messaging-sw.js' ||
            base === 'manifest.webmanifest' ||
            base === 'index.html'
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      if (!cachedIndexHtml) {
        res.sendFile(distIndexPath);
        return;
      }

      const configuredOrigin = (process.env.APP_URL || process.env.VITE_PUBLIC_APP_URL || '')
        .trim()
        .replace(/\/+$/, '');
      const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
        .split(',')[0]
        .trim();
      const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim();
      const resolvedOrigin =
        configuredOrigin ||
        (forwardedHost ? `${forwardedProto === 'http' ? 'http' : 'https'}://${forwardedHost}` : '');

      if (!resolvedOrigin) {
        res.type('html').send(cachedIndexHtml);
        return;
      }

      const htmlWithAbsoluteMeta = cachedIndexHtml
        .replaceAll('content="/pwa-512x512.png"', `content="${resolvedOrigin}/og-share.jpg"`)
        .replaceAll('content="/og-share.jpg"', `content="${resolvedOrigin}/og-share.jpg"`)
        .replaceAll(
          '"image": "/og-share.jpg"',
          `"url": "${resolvedOrigin}/",\n        "image": "${resolvedOrigin}/og-share.jpg"`
        );
      res.type('html').send(htmlWithAbsoluteMeta);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Olho na Rua server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
