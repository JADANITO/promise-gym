// Loaded into the app's service worker: shows an alert sent by the server (server/), and opens Promise when it's tapped.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { /* still show something: iPhones withdraw permission from silent pushes */ }
  e.waitUntil(self.registration.showNotification(m.title || 'Promise', { body: m.body || '', tag: m.tag || 'promise', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => (l.length ? l[0].focus() : self.clients.openWindow(self.registration.scope))));
});
