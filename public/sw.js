/* Bump this version when deploying changed non-hashed world/model assets.
 * Never delete localStorage or IndexedDB saves. No background city prefetch. */
const VERSION = 'rajkot-mobile-v3';
const SHELL = VERSION + '-shell';
const RUNTIME = VERSION + '-runtime';
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ENTRY = 12 * 1024 * 1024;
let writes = Promise.resolve();

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const response = await fetch('/', { cache: 'reload' });
    if (!response.ok) throw new Error('Shell unavailable');
    const html = await response.clone().text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]);
    await cache.addAll(['/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', ...assets]);
    await cache.put('/', response);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('rajkot-mobile-') && key !== SHELL && key !== RUNTIME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function store(request, response) {
  if (!response.ok || response.type === 'opaque') return;
  const bytes = await response.clone().arrayBuffer();
  if (bytes.byteLength > MAX_ENTRY) return;
  const cache = await caches.open(RUNTIME);
  const headers = new Headers(response.headers);
  headers.set('x-rajkot-cache-bytes', String(bytes.byteLength));
  await cache.delete(request);
  await cache.put(request, new Response(bytes, { status: response.status, headers }));
  const keys = await cache.keys();
  let total = 0;
  for (let i = keys.length - 1; i >= 0; i--) {
    const r = await cache.match(keys[i]);
    total += Number(r?.headers.get('x-rajkot-cache-bytes') || 0);
    if (total > MAX_BYTES || keys.length - i > 160) await cache.delete(keys[i]);
  }
}
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || req.headers.has('range')) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(async () => (await caches.open(SHELL)).match('/') ));
    return;
  }
  if (!/^\/(assets|data|models|textures|icons)\//.test(url.pathname) && url.pathname !== '/manifest.webmanifest') return;
  const isMutableFeed =
    url.pathname === '/data/rajkot-grid/manifest.json' ||
    url.pathname === '/data/geography/manual-corrections.json' ||
    ((url.pathname === '/data/rajkot-grid/city-map-overview.json' ||
      url.pathname === '/data/rajkot-grid/pois.json' ||
      url.pathname.startsWith('/data/rajkot-grid/chunks/')) &&
      !url.searchParams.has('rev'));
  if (isMutableFeed) {
    event.respondWith((async () => {
      try {
        const response = await fetch(req);
        if (response.ok) {
          const copy = response.clone();
          const job = writes.then(() => store(req, copy)).catch(() => {});
          writes = job;
          event.waitUntil(job);
        }
        return response;
      } catch {
        const cached = await caches.match(req);
        return cached || Response.error();
      }
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    const response = await fetch(req);
    const copy = response.clone();
    const job = writes.then(() => store(req, copy)).catch(() => {});
    writes = job;
    event.waitUntil(job);
    return response;
  })());
});
