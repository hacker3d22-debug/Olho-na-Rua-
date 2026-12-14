import { slugifyCityId } from '../constants/categories';
import { CityInfo } from '../types/report';

type IbgeTuple = [name: string, state: string, lat: number, lng: number];

interface IndexedIbgeCity {
  city: CityInfo;
  normalizedName: string;
  normalizedFull: string;
}

let cachedIndex: IndexedIbgeCity[] | null = null;
let loadPromise: Promise<IndexedIbgeCity[]> | null = null;

function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-,/]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export async function loadIbgeCities(): Promise<IndexedIbgeCity[]> {
  if (cachedIndex) return cachedIndex;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const response = await fetch('/data/municipios-ibge.json');
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const tuples: IbgeTuple[] = await response.json();
      const index: IndexedIbgeCity[] = tuples.map(([name, state, lat, lng]) => {
        const city: CityInfo = {
          id: slugifyCityId(name, state),
          name,
          state,
          lat,
          lng,
        };
        const normalizedName = normalizeSearchText(name);
        return {
          city,
          normalizedName,
          normalizedFull: `${normalizedName} ${state.toLowerCase()}`,
        };
      });
      cachedIndex = index;
      return index;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

export function preloadIbgeCities(): void {
  void loadIbgeCities().catch(() => {
    // Non-blocking preload; fallback handled during search
  });
}

export async function searchIbgeCities(
  rawQuery: string,
  limit = 25
): Promise<{ results: CityInfo[]; loadedFromIbge: boolean }> {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (normalizedQuery.length < 2) {
    return { results: [], loadedFromIbge: true };
  }

  let index: IndexedIbgeCity[];
  try {
    index = await loadIbgeCities();
  } catch {
    return { results: [], loadedFromIbge: false };
  }

  const ranked: Array<{ score: number; city: CityInfo }> = [];

  for (let i = 0; i < index.length; i++) {
    const entry = index[i];
    if (!entry.normalizedFull.includes(normalizedQuery)) continue;

    let score = 4;
    if (entry.normalizedName === normalizedQuery) {
      score = 0;
    } else if (entry.normalizedName.startsWith(normalizedQuery)) {
      score = 1;
    } else if (entry.normalizedName.includes(` ${normalizedQuery}`)) {
      score = 2;
    } else if (entry.normalizedName.includes(normalizedQuery)) {
      score = 3;
    }

    ranked.push({ score, city: entry.city });
  }

  ranked.sort((a, b) => a.score - b.score);
  return {
    results: ranked.slice(0, limit).map((item) => item.city),
    loadedFromIbge: true,
  };
}

export async function findIbgeCityByNameAndState(
  name: string,
  state?: string
): Promise<CityInfo | null> {
  try {
    const index = await loadIbgeCities();
    if (state) {
      const targetId = slugifyCityId(name, state);
      const exactById = index.find((item) => item.city.id === targetId);
      if (exactById) return exactById.city;
    }

    const normalizedTarget = normalizeSearchText(name);
    const normalizedState = state?.trim().toLowerCase();
    const byName = index.find(
      (item) =>
        item.normalizedName === normalizedTarget &&
        (!normalizedState || item.city.state.toLowerCase() === normalizedState)
    );
    return byName?.city ?? null;
  } catch {
    return null;
  }
}

export async function findIbgeCityById(cityId: string): Promise<CityInfo | null> {
  const cleanId = cityId.trim().toLowerCase();
  if (!cleanId) return null;
  try {
    const index = await loadIbgeCities();
    return index.find((item) => item.city.id === cleanId)?.city ?? null;
  } catch {
    return null;
  }
}

export const BRAZIL_STATES: Array<{ uf: string; name: string }> = [
  { uf: 'AC', name: 'Acre' },
  { uf: 'AL', name: 'Alagoas' },
  { uf: 'AP', name: 'Amapá' },
  { uf: 'AM', name: 'Amazonas' },
  { uf: 'BA', name: 'Bahia' },
  { uf: 'CE', name: 'Ceará' },
  { uf: 'DF', name: 'Distrito Federal' },
  { uf: 'ES', name: 'Espírito Santo' },
  { uf: 'GO', name: 'Goiás' },
  { uf: 'MA', name: 'Maranhão' },
  { uf: 'MT', name: 'Mato Grosso' },
  { uf: 'MS', name: 'Mato Grosso do Sul' },
  { uf: 'MG', name: 'Minas Gerais' },
  { uf: 'PA', name: 'Pará' },
  { uf: 'PB', name: 'Paraíba' },
  { uf: 'PR', name: 'Paraná' },
  { uf: 'PE', name: 'Pernambuco' },
  { uf: 'PI', name: 'Piauí' },
  { uf: 'RJ', name: 'Rio de Janeiro' },
  { uf: 'RN', name: 'Rio Grande do Norte' },
  { uf: 'RS', name: 'Rio Grande do Sul' },
  { uf: 'RO', name: 'Rondônia' },
  { uf: 'RR', name: 'Roraima' },
  { uf: 'SC', name: 'Santa Catarina' },
  { uf: 'SP', name: 'São Paulo' },
  { uf: 'SE', name: 'Sergipe' },
  { uf: 'TO', name: 'Tocantins' },
];

export async function getIbgeCitiesByState(uf: string): Promise<CityInfo[]> {
  const targetUf = uf.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(targetUf)) return [];

  try {
    const index = await loadIbgeCities();
    return index
      .filter((entry) => entry.city.state.toUpperCase() === targetUf)
      .map((entry) => entry.city)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  } catch {
    return [];
  }
}
