/* Service worker for Bhookzy Delivery Partner continuous call-style alerts. */
'use strict';

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url && c.url.includes('/partner') && 'focus' in c) {
        return c.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow('/partner');
  })());
});
