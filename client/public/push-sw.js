// Loaded into the app's service worker (see vite.config.js, workbox.importScripts).
// Shows the "plan updated" notification and opens StrongFlow when it is tapped.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* plain text or empty */ }
  const title = data.title || 'StrongFlow';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'Your exercise plan was updated',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: data.tag || 'plan-updated',
    data: { url: data.url || '/patient' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/patient';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find(c => new URL(c.url).origin === self.location.origin);
    if (open) {
      await open.focus();
      open.postMessage({ type: 'plan-updated' }); // the open app reloads the plan
      return;
    }
    await self.clients.openWindow(url + (url.includes('?') ? '&' : '?') + 'from=push'); // counted as "opened from a notification"
  })());
});
