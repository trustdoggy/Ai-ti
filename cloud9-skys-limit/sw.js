/* CLOSE CALL service worker: cache-first app shell so the booth build runs
   with no network at all after the first load. Bump SHELL_VERSION to ship
   a new build. */

const SHELL_VERSION = 'closecall-v1.0.0';
const SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/main.js',
  './js/config.js',
  './js/rng.js',
  './js/hazards.js',
  './js/fx.js',
  './js/audio.js',
  './js/game.js',
  './js/render.js',
  './js/leaderboard.js',
  './manifest.webmanifest',
  './assets/fonts/ChakraPetch-500.woff2',
  './assets/fonts/ChakraPetch-600.woff2',
  './assets/fonts/ChakraPetch-700.woff2',
  './assets/fonts/JetBrainsMono-500.woff2',
  './assets/icons/favicon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_VERSION);
    await Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== SHELL_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_VERSION);
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) await cache.put(req, fresh.clone());
      return fresh;
    } catch (err) {
      if (req.mode === 'navigate') {
        const shell = await cache.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
  })());
});
