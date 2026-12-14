import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LegacyDomainRedirectScreen } from './components/LegacyDomainRedirectScreen.tsx';
import { evaluateLegacyDomainRedirect } from './utils/legacyDomainRedirect.ts';
import './index.css';

const legacyRedirect = evaluateLegacyDomainRedirect();

if (
  (import.meta.env.DEV || legacyRedirect.shouldRedirect) &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator
) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister())))
    .catch(() => undefined);
} else if (!legacyRedirect.shouldRedirect) {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let hasReloadedForSwUpdate = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || hasReloadedForSwUpdate) return;
      try {
        const lastReload = Number(sessionStorage.getItem('olhonarua_sw_reload_at') || '0');
        if (Date.now() - lastReload < 15_000) return;
        sessionStorage.setItem('olhonarua_sw_reload_at', String(Date.now()));
      } catch {
        // Ignore restricted sessionStorage
      }
      hasReloadedForSwUpdate = true;
      window.location.reload();
    });
  }

  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true);
    },
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      const checkUpdate = () => {
        if (document.visibilityState === 'visible') {
          void registration.update().catch(() => undefined);
        }
      };
      document.addEventListener('visibilitychange', checkUpdate);
      window.setInterval(() => {
        void registration.update().catch(() => undefined);
      }, 5 * 60 * 1000);
    },
  });
}

createRoot(document.getElementById('root')!).render(
  legacyRedirect.shouldRedirect ? (
    <LegacyDomainRedirectScreen
      targetUrl={legacyRedirect.targetUrl}
      canAutoRedirectTop={legacyRedirect.canAutoRedirectTop}
    />
  ) : (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
);

