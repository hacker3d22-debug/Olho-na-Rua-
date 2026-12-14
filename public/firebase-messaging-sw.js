/* eslint-disable no-restricted-globals */
/**
 * Service Worker dedicado para Web Push (Firebase Cloud Messaging) em segundo plano.
 * Registrado sob o escopo isolado `/firebase-cloud-messaging-push-scope` para não
 * conflitar com o Service Worker principal do PWA (`/sw.js`).
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = {
      notification: {
        title: 'Olho na Rua',
        body: event.data.text(),
      },
    };
  }

  const notif = payload.notification || {};
  const data = payload.data || {};
  const title = notif.title || data.title || 'Olho na Rua';
  const body = notif.body || data.body || 'Nova atualização na sua região.';
  const targetUrl =
    (payload.fcmOptions && payload.fcmOptions.link) ||
    data.url ||
    '/';

  const options = {
    body,
    icon: notif.icon || '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag:
      data.notificationId ||
      data.tag ||
      data.reportId ||
      data.feedbackId ||
      'olhonarua-alert',
    renotify: true,
    data: {
      url: targetUrl,
      cityId: data.cityId || '',
      reportId: data.reportId || '',
      feedbackId: data.feedbackId || '',
      targetArea: data.targetArea || '',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawData = (event.notification && event.notification.data) || {};
  const targetUrl = typeof rawData.url === 'string' && rawData.url ? rawData.url : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const resolvedUrl = new URL(targetUrl, self.location.origin).href;

      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client && typeof client.navigate === 'function') {
            return client.navigate(resolvedUrl).then(() => client.focus());
          }
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(resolvedUrl);
      }
      return undefined;
    })
  );
});
