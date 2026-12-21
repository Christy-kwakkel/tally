// Network first, cache as fallback: the app always updates when online and still opens offline.
// 'no-cache' makes the browser check for a newer version instead of trusting its 10-minute copy.
const CACHE = 'tally-v1';
const HOSTS = [self.location.host, 'esm.sh', 'fonts.googleapis.com', 'fonts.gstatic.com'];
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !HOSTS.includes(url.host)) return;
  e.respondWith(
    fetch(e.request, url.host === self.location.host ? { cache: 'no-cache' } : {}).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: url.host === self.location.host }).then((r) => r || Response.error()))
  );
});
