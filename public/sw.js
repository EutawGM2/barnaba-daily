// Barnaba Daily service worker: keeps the app shell and the latest headlines for offline use.
const SHELL = 'bd-shell-v7';
const API = 'bd-api';
const FONTS = 'bd-fonts';
const SHELL_FILES = ['/', '/app.css', '/app.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL)
    .then((c) => c.addAll(SHELL_FILES.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bd-shell-') && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Fonts: cache first.
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(cacheFirst(FONTS, req));
    return;
  }
  if (url.origin !== location.origin) return;
  if (url.pathname === '/version.json') return; // always straight from the network

  // Headlines: network first, fall back to the last copy.
  if (url.pathname.startsWith('/api/feed') || url.pathname === '/api/saved' || url.pathname === '/api/briefing') {
    e.respondWith(networkFirst(API, req));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;

  // Pages: network first, fall back to the cached app shell.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req, { cache: 'no-cache' }).catch(() => caches.match('/', { cacheName: SHELL })));
    return;
  }

  // App files: always the latest when online; the saved copy only when offline.
  e.respondWith(networkFirst(SHELL, req));
});

async function cacheFirst(name, req) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

async function networkFirst(name, req) {
  const cache = await caches.open(name);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (hit) return hit;
    throw err;
  }
}

