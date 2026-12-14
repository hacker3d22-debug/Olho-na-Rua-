import { isUtilityOutageCategory } from '../constants/categories';
import {
  calculateHaversineMeters,
  normalizeNeighborhoodKey,
  normalizeStreetKey,
} from '../services/storageService';
import { CivicReport, ReportCategory } from '../types/report';

export interface NeighborhoodFilterOption {
  key: string;
  label: string;
  count?: number;
}

export interface SimilarReportMatch {
  report: CivicReport;
  distanceMeters: number | null;
  matchReason: 'proximity' | 'same_street';
}

export function normalizeSearchText(value?: string | null): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesSearchTokens(
  haystackParts: Array<string | undefined | null>,
  query: string
): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  const tokens = normalizedQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;

  const combined = normalizeSearchText(haystackParts.filter(Boolean).join(' '));
  if (!combined) return false;

  return tokens.every((token) => combined.includes(token));
}

export function matchesNeighborhoodFilter(
  itemNeighborhood: string | undefined,
  selectedKey: string
): boolean {
  if (!selectedKey || selectedKey === 'Todos') return true;
  return normalizeNeighborhoodKey(itemNeighborhood || 'Centro') === selectedKey;
}

function hasAccentMarks(value: string): boolean {
  return /[\u00C0-\u017F]/.test(value);
}

export function buildNeighborhoodOptions(
  itemNeighborhoods: Array<string | undefined | null>,
  statsCounts?: Record<string, number>
): NeighborhoodFilterOption[] {
  const byKey = new Map<string, NeighborhoodFilterOption>();

  const register = (rawLabel: string, explicitCount?: number) => {
    const trimmed = rawLabel.trim();
    if (!trimmed) return;
    const key = normalizeNeighborhoodKey(trimmed);
    if (!key) return;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        key,
        label: trimmed,
        count: explicitCount,
      });
      return;
    }

    const nextCount =
      typeof explicitCount === 'number'
        ? Math.max(existing.count ?? 0, explicitCount)
        : existing.count;

    const preferNewLabel =
      (hasAccentMarks(trimmed) && !hasAccentMarks(existing.label)) ||
      (hasAccentMarks(trimmed) === hasAccentMarks(existing.label) &&
        trimmed.length > existing.label.length);

    byKey.set(key, {
      key,
      label: preferNewLabel ? trimmed : existing.label,
      count: nextCount,
    });
  };

  if (statsCounts) {
    for (const [label, count] of Object.entries(statsCounts)) {
      if (count > 0) {
        register(label, count);
      }
    }
  }

  for (const neighborhood of itemNeighborhoods) {
    if (neighborhood) {
      register(neighborhood);
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' })
  );
}

function isValidCoordPair(lat?: number, lng?: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.0001 || Math.abs(lng) > 0.0001)
  );
}

function extractHouseNumber(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Pure numeric field ("120", "120A")
  const pureMatch = /^(\d{1,6})[a-z]?$/i.exec(trimmed);
  if (pureMatch) {
    const val = Number(pureMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  // Trailing street number after comma or nº/n° ("Rua das Flores, 120" or "Rua X nº 45")
  const trailingMatch = /(?:,\s*(?:n[o°.]?\s*)?|\s+n[o°.]\s*)(\d{1,6})[a-z]?\s*$/i.exec(trimmed);
  if (trailingMatch) {
    const val = Number(trailingMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  return null;
}

function getLocalizedMatchThresholdMeters(category: ReportCategory): number {
  if (category === 'Alagamento') return 90;
  // Buraco no Asfalto, Lixo/Entulho, Árvore Caída, Iluminação Pública, Alerta de Segurança
  return 45;
}

export function findSimilarNearbyReports(params: {
  cityId: string;
  category: ReportCategory;
  streetName: string;
  houseNumber?: string;
  neighborhood: string;
  coords?: { lat: number; lng: number } | null;
  allReports: CivicReport[];
  maxResults?: number;
}): SimilarReportMatch[] {
  const {
    cityId,
    category,
    streetName,
    houseNumber,
    neighborhood,
    coords,
    allReports,
    maxResults = 2,
  } = params;

  // Power and water outages use the dedicated multi-street neighborhood grouping workflow
  if (isUtilityOutageCategory(category)) return [];

  const maxProximityMeters = getLocalizedMatchThresholdMeters(category);

  const hasCoords = Boolean(coords && isValidCoordPair(coords.lat, coords.lng));
  const cleanStreet = streetName.trim();
  const hasStreet = cleanStreet.length >= 3;
  if (!hasCoords && !hasStreet) return [];

  const targetStreetKey = hasStreet ? normalizeStreetKey(cleanStreet) : '';
  const hasMeaningfulStreetKey =
    Boolean(targetStreetKey) && targetStreetKey !== 'rua-principal';
  const targetNeighborhoodKey = neighborhood.trim()
    ? normalizeNeighborhoodKey(neighborhood)
    : '';
  const targetHouseNum =
    extractHouseNumber(houseNumber) ?? extractHouseNumber(cleanStreet);

  const candidates: Array<SimilarReportMatch & { score: number }> = [];

  for (const report of allReports) {
    if (report.cityId !== cityId) continue;
    if (report.category !== category) continue;
    if (report.status === 'Resolvido') continue;

    let distanceMeters: number | null = null;
    if (hasCoords && coords && isValidCoordPair(report.lat, report.lng)) {
      distanceMeters = Math.round(
        calculateHaversineMeters(coords.lat, coords.lng, report.lat, report.lng)
      );
    }

    const candidateStreetKey = report.address.trim()
      ? normalizeStreetKey(report.address)
      : '';
    const hasCandidateStreetKey =
      Boolean(candidateStreetKey) && candidateStreetKey !== 'rua-principal';

    const candidateNeighborhoodKey = normalizeNeighborhoodKey(
      report.neighborhood || 'Centro'
    );
    const neighborhoodCompatible =
      !targetNeighborhoodKey ||
      !candidateNeighborhoodKey ||
      targetNeighborhoodKey === candidateNeighborhoodKey;

    const bothHaveStreet = hasMeaningfulStreetKey && hasCandidateStreetKey;
    const isSameStreet = bothHaveStreet && candidateStreetKey === targetStreetKey;

    // For point/localized issues (potholes, trash, fallen tree, street light, flooding, safety),
    // never match a report located on a different street (e.g. parallel "next street over").
    if (bothHaveStreet && !isSameStreet) {
      continue;
    }

    const proximityMatch =
      distanceMeters !== null && distanceMeters <= maxProximityMeters;

    let sameStreetMatch = false;
    if (isSameStreet && neighborhoodCompatible) {
      if (distanceMeters !== null) {
        // When both coordinates are known on localized issues, require exact proximity radius
        sameStreetMatch = distanceMeters <= maxProximityMeters;
      } else {
        // Without GPS coordinates, verify house number stretch if both numbers exist
        const candidateHouseNum = extractHouseNumber(report.address);
        if (targetHouseNum !== null && candidateHouseNum !== null) {
          sameStreetMatch =
            Math.abs(targetHouseNum - candidateHouseNum) <= maxProximityMeters;
        } else {
          sameStreetMatch = true;
        }
      }
    }

    if (!proximityMatch && !sameStreetMatch) {
      continue;
    }

    const matchReason: SimilarReportMatch['matchReason'] = proximityMatch
      ? 'proximity'
      : 'same_street';

    const score =
      (proximityMatch ? 1000 : 0) +
      (sameStreetMatch ? 400 : 0) +
      (distanceMeters !== null ? Math.max(0, 300 - distanceMeters) : 50) +
      Math.min(report.confirmations, 50) * 4;

    candidates.push({
      report,
      distanceMeters,
      matchReason,
      score,
    });
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.report.createdAt).getTime() - new Date(a.report.createdAt).getTime();
  });

  return candidates.slice(0, maxResults).map(({ score: _score, ...match }) => match);
}

export function formatApproximateDistance(distanceMeters: number | null): string | null {
  if (distanceMeters === null || !Number.isFinite(distanceMeters)) return null;
  if (distanceMeters < 20) return 'a menos de 20 m';
  if (distanceMeters < 1000) return `a ~${distanceMeters} m`;
  return `a ${(distanceMeters / 1000).toFixed(1).replace('.', ',')} km`;
}
