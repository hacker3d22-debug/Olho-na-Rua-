export function getPublicAppOrigin(): string {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');

  if (typeof window === 'undefined') {
    return configured;
  }

  const host = window.location.hostname.trim().toLowerCase();
  if (host.startsWith('ais-dev-')) {
    return configured || window.location.origin.replace('://ais-dev-', '://ais-pre-');
  }
  if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
    return configured || window.location.origin;
  }

  return window.location.origin;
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
