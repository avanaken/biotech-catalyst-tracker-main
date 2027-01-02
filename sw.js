/*
 * Keeps a copy of the tracker's files on the device, so the app opened from a phone's home screen still opens with no connection.
 *
 * The network always comes first: with a connection every file is fetched as it would be without this worker, so the daily data
 * update shows at once, and the copy is used only when a fetch fails. Nothing but the page's own files, its fonts and its chart
 * library is kept. A request that is not a plain GET never passes through here, which includes every call to the Claude API.
 */
const CACHE = 'bt-app-v1';
const OTHER_HOSTS = ['cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('bt-app-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

function kept(href) {
  let url; try { url = new URL(href, self.location.href); } catch (err) { return false; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const own = url.origin === self.location.origin;
  if (!own && !OTHER_HOSTS.includes(url.hostname)) return false;
  if (own && (url.pathname.includes('/api/') || !url.pathname.startsWith(new URL('./', self.location.href).pathname))) return false;   // live quotes are never kept
  return true;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !kept(req.url)) return;
  event.respondWith(networkFirst(req));
});

// The first visit loads its files before this worker is in charge. The page then sends the list of what it loaded
// (index.html), and they are fetched into the copy here, so the app opens offline after one visit, not two.
self.addEventListener('message', (event) => {
  const d = event.data;
  if (!d || d.type !== 'keep' || !Array.isArray(d.urls)) return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const href of d.urls.slice(0, 200)) {
      if (!kept(href) || await cache.match(href)) continue;
      try { const res = await fetch(href); if (res.status === 200 && (res.type === 'basic' || res.type === 'cors')) await cache.put(href, res); } catch (err) { /* offline, or a file that has gone */ }
    }
  })());
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res && res.status === 200 && (res.type === 'basic' || res.type === 'cors')) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    // no connection: the copy from the last visit, also when the address differs only after the "?"
    const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    throw err;
  }
}
