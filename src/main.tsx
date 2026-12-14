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
  registerSW({ immediate: true });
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

