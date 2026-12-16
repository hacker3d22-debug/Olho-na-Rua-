const DEFAULT_PUBLIC_APP_URL = 'https://olhonarua.app.br';

export function getPublicAppOrigin(): string {
  const configured = (
    import.meta.env.VITE_PUBLIC_APP_URL ||
    import.meta.env.VITE_LEGACY_REDIRECT_ORIGIN ||
    DEFAULT_PUBLIC_APP_URL
  )
    .trim()
    .replace(/\/+$/, '');

  if (typeof window === 'undefined') {
    return configured;
  }

  const host = window.location.hostname.trim().toLowerCase();
  try {
    const configuredHost = new URL(configured).hostname.trim().toLowerCase();
    if (host === configuredHost || host === `www.${configuredHost}`) {
      return window.location.origin;
    }
  } catch {
    // Fallback below if configured URL is malformed
  }

  return configured || window.location.origin;
}

export function buildAppShareUrl(cityId?: string): string {
  const origin = getPublicAppOrigin();

  try {
    const url = new URL(`${origin}/`);
    if (cityId) {
      url.searchParams.set('city', cityId);
    }
    return url.toString();
  } catch {
    return cityId ? `${origin}/?city=${encodeURIComponent(cityId)}` : `${origin}/`;
  }
}

export function buildReportShareUrl(reportId: string, cityId?: string): string {
  const origin = getPublicAppOrigin();
  const cleanId = reportId.trim();
  try {
    const url = new URL(`${origin}/r/${encodeURIComponent(cleanId)}`);
    if (cityId) {
      url.searchParams.set('city', cityId);
    }
    return url.toString();
  } catch {
    const suffix = cityId ? `?city=${encodeURIComponent(cityId)}` : '';
    return `${origin}/r/${encodeURIComponent(cleanId)}${suffix}`;
  }
}

export function buildPetShareUrl(petId: string, cityId?: string): string {
  const origin = getPublicAppOrigin();
  const cleanId = petId.trim();
  try {
    const url = new URL(`${origin}/p/${encodeURIComponent(cleanId)}`);
    if (cityId) {
      url.searchParams.set('city', cityId);
    }
    return url.toString();
  } catch {
    const suffix = cityId ? `?city=${encodeURIComponent(cityId)}` : '';
    return `${origin}/p/${encodeURIComponent(cleanId)}${suffix}`;
  }
}

export async function copyAppShareLink(cityId?: string): Promise<{ ok: boolean; url: string }> {
  const url = buildAppShareUrl(cityId);
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return { ok: true, url };
    }
  } catch {
    // Clipboard unavailable in restricted contexts
  }
  return { ok: false, url };
}

export type AppShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export async function shareAppWithNeighbors(options?: {
  cityId?: string;
  cityName?: string;
  cityState?: string;
}): Promise<{ outcome: AppShareOutcome; url: string }> {
  const url = buildAppShareUrl(options?.cityId);
  const cityLabel =
    options?.cityName && options?.cityState
      ? `${options.cityName} - ${options.cityState}`
      : options?.cityName || 'sua cidade';

  const text = `Acompanhe, registre e apoie melhorias no bairro em ${cityLabel} pelo Olho na Rua:`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: 'Olho na Rua — Zeladoria Urbana',
        text,
        url,
      });
      return { outcome: 'shared', url };
    } catch (err) {
      const name =
        typeof err === 'object' && err !== null && 'name' in err
          ? String((err as { name?: unknown }).name)
          : '';
      if (name === 'AbortError') {
        return { outcome: 'cancelled', url };
      }
      // Fall through to clipboard copy when Web Share fails for another reason
    }
  }

  const copied = await copyAppShareLink(options?.cityId);
  return {
    outcome: copied.ok ? 'copied' : 'failed',
    url: copied.url,
  };
}
