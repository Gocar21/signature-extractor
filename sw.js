'use strict';
// Offline support. Pages, scripts and styles come from the network when it answers, so updates show at once, and from
// this cache when it doesn't. Libraries, fonts and icons have fixed names, so they always come from the cache first.
// Raise the number when a file in vendor/, fonts/ or icons/ changes.
const CACHE = 'sigx-1';
const FILES = [
  './', 'styles.css', 'ink.js', 'detect.js', 'app.js', 'favicon.svg', 'manifest.webmanifest',
  'icons/icon-192.png', 'fonts/fonts.css', 'fonts/inter-latin.woff2', 'fonts/inter-latin-ext.woff2', 'fonts/space-grotesk-latin.woff2',
  'fonts/herr-von-muellerhoff-latin.woff2', 'fonts/homemade-apple-latin.woff2', 'fonts/mrs-saint-delafield-latin.woff2',
  'vendor/pdf-3.11.174.min.js', 'vendor/pdf.worker-3.11.174.min.js', 'vendor/pdf-lib-1.17.1.min.js', 'vendor/jszip-3.10.1.min.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('sigx-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const fixed = /\/(vendor|fonts|icons)\//.test(url.pathname);
  e.respondWith(fixed ? cacheFirst(e.request) : networkFirst(e));
});

async function cacheFirst(req) {
  const hit = await caches.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200) (await caches.open(CACHE)).put(req, res.clone());
  return res;
}
async function networkFirst(e) {
  const req = e.request, path = new URL(req.url).pathname;
  const key = /\/index\.html$/.test(path) ? path.replace(/index\.html$/, '') : path;
  const live = fetch(req).then(res => {
    if (res.status === 200 && !res.redirected) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)));
    }
    return res;
  });
  live.catch(() => {}); // handled below; this only avoids a warning when the cache has already answered
  const slow = new Promise(r => setTimeout(r, 4000)).then(() => caches.match(key));
  try {
    return await Promise.race([live, slow.then(hit => hit || live)]);
  } catch (err) {
    const hit = await caches.match(key);
    if (hit) return hit;
    throw err;
  }
}
