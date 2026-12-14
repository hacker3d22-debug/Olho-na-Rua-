const DEFAULT_OFFICIAL_APP_ORIGIN = 'https://olhonarua.app.br';

export const OFFICIAL_APP_ORIGIN = (
  import.meta.env.VITE_LEGACY_REDIRECT_ORIGIN || DEFAULT_OFFICIAL_APP_ORIGIN
)
  .trim()
  .replace(/\/+$/, '');

function getConfiguredRedirectHost(): string {
  if (!OFFICIAL_APP_ORIGIN) return '';
  try {
    return new URL(OFFICIAL_APP_ORIGIN).hostname.trim().toLowerCase();
  } catch {
    return '';
  }
}

function isLegacyRedirectHost(hostname: string, targetHost: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host || !targetHost) return false;

  // Never redirect the target domain itself, local dev, or AI Studio Build editor preview
  if (
    host === targetHost ||
    host === `www.${targetHost}` ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.local') ||
    host.startsWith('ais-dev-')
  ) {
    return false;
  }

  return (
    host.endsWith('.ai.studio') ||
    host.endsWith('.aistudio-app.com') ||
    host.endsWith('.web.app') ||
    host.endsWith('.firebaseapp.com')
  );
}

export interface LegacyRedirectResult {
  shouldRedirect: boolean;
  targetUrl: string;
  canAutoRedirectTop: boolean;
}

export function evaluateLegacyDomainRedirect(): LegacyRedirectResult {
  if (typeof window === 'undefined' || !OFFICIAL_APP_ORIGIN) {
    return {
      shouldRedirect: false,
      targetUrl: '',
      canAutoRedirectTop: false,
    };
  }

  const targetHost = getConfiguredRedirectHost();
  if (!isLegacyRedirectHost(window.location.hostname, targetHost)) {
    return {
      shouldRedirect: false,
      targetUrl: OFFICIAL_APP_ORIGIN,
      canAutoRedirectTop: false,
    };
  }

  const targetUrl = `${OFFICIAL_APP_ORIGIN}${window.location.pathname}${window.location.search}${window.location.hash}`;

  // Remove old service workers cached on the legacy origin so future visits do not serve stale HTML
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister())))
      .catch(() => undefined);
  }

  let canAutoRedirectTop = false;
  try {
    if (window.self === window.top) {
      canAutoRedirectTop = true;
      window.location.replace(targetUrl);
    } else if (window.top) {
      window.top.location.replace(targetUrl);
      canAutoRedirectTop = true;
    }
  } catch {
    // Cross-origin iframe wrapper: render top-target link screen to break out cleanly
    canAutoRedirectTop = false;
  }

  return {
    shouldRedirect: true,
    targetUrl,
    canAutoRedirectTop,
  };
}
