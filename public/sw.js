/* Retire earlier offline workers without changing retained device records. */
self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

// Every application request needs the live server. Earlier cached shells and
// assets remain untouched, but this worker never serves them as a fallback.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request, { cache: 'no-store' }));
});
