// Keeps the app usable offline and lets notifications open it. Never touches your data.
const CACHE = 'focus-hub-1';
const FILES = ['./', 'style.css', 'app.js', 'core.js', 'sync.js', 'charts.js', 'config.js', 'ticker.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('focus-hub-') && x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// Network first, so an update shows up right away; the saved copy is for offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(e.request, c))) } return r })
    .catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || (e.request.mode === 'navigate' ? caches.match('./') : Response.error())));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(c => c.length ? c[0].focus() : self.clients.openWindow('./')));
});
