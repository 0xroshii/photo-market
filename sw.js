const CACHE = 'photo-market-v18';
const languages = ['mandarin', 'thai', 'greek', 'spanish', 'french', 'russian', 'japanese', 'german', 'arabic', 'hawaiian', 'vietnamese', 'portuguese', 'english'];
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icon.png',
  './ui/base.css', './ui/hub.css', './ui/game.css', './ui/game.js', './ui/camera.svg',
  './ui/fonts/dm-sans-latin-wght-normal.woff2', './ui/fonts/dm-sans-latin-ext-wght-normal.woff2',
  './ui/fonts/fraunces-latin-wght-normal.woff2',
  './ui/fonts/noto-sans-latin-wght-normal.woff2', './ui/fonts/noto-sans-vietnamese-wght-normal.woff2',
  ...languages.map(lang => './ui/prints/' + lang + '.webp')
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Only Mandarin sessions need these. A missing illustration should never
// prevent the shared shell from installing for any language.
const MANDARIN_ART = [
  './mandarin/assets/mandarin-cover.webp',
  './mandarin/assets/stall-bg.webp',
  './mandarin/assets/customers.webp'
];
self.addEventListener('message', event => {
  if (event.data !== 'cache-mandarin-art') return;
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(MANDARIN_ART.map(async path => {
    if (!await cache.match(path)) await cache.add(path);
  }))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async keys => {
      // Keep previously visited language packs available across shell upgrades.
      const current = await caches.open(CACHE);
      for (const key of keys.filter(k => /^photo-market-v\d+$/.test(k) && k !== CACHE)) {
        const old = await caches.open(key);
        for (const request of await old.keys()) {
          if (request.url.startsWith(self.registration.scope) && !await current.match(request, {ignoreSearch: true})) {
            await current.put(request, await old.match(request));
          }
        }
        await caches.delete(key);
      }
      await self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (!req.url.startsWith(self.registration.scope)) return;
  const network = fetch(req);
  event.waitUntil(network.then(res => {
    if (!res.ok) return;
    const copy = res.clone();
    return caches.open(CACHE).then(cache => cache.put(req, copy));
  }).catch(() => {}));
  event.respondWith(network.catch(async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, {ignoreSearch: true});
    if (hit) return hit;
    // Resolve the hub's relative links from its own directory when offline.
    if (req.mode === 'navigate' && req.url !== self.registration.scope) {
      return Response.redirect(self.registration.scope);
    }
    return Response.error();
  }));
});
