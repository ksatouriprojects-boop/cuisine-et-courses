/* Service Worker — Cuisine (PWA hors-ligne + cache images) */
const CACHE_NAME = 'cuisine-courses-v12';
const IMAGE_CACHE = 'cuisine-images-v3';
const NETWORK_TIMEOUT_MS = 3000;
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './recipes.json',
  './manifest.json',
  './fonts/mochiy.woff2',
  './fonts/mplus-500.woff2',
  './fonts/mplus-700.woff2',
  './fonts/mplus-800.woff2',
  './fonts/manga-jp.woff2',
  './icons/onigiri.svg',
  './icons/onigiri-192.png',
  './icons/onigiri-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== IMAGE_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Photos des plats (celles de l'appli et les liens externes) : copie locale d'abord,
  // elles ne changent pas et restent visibles hors ligne.
  const isPhoto = url.origin === self.location.origin
    ? url.pathname.includes('/photos/')
    : req.destination === 'image';
  if (isPhoto) {
    event.respondWith(photoFirstFromCache(req));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Réseau d'abord pour toute l'appli : une nouvelle version en ligne est prise en
  // compte tout de suite. Hors ligne, ou si le Wi-Fi traîne, on sert la copie locale.
  event.respondWith(networkFirst(event, req.mode === 'navigate' ? './index.html' : req));
});

async function photoFirstFromCache(req) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

// L'appli demande de garder ses photos pour le hors-ligne ; une par une pour ne
// pas gêner ce qui est affiché à l'écran.
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'cache-photos') return;
  event.waitUntil((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    for (const url of event.data.urls) {
      if (await cache.match(url)) continue;
      try { await cache.add(url); } catch (e) { return; }
    }
  })());
});

async function networkFirst(event, cacheKey) {
  const cache = await caches.open(CACHE_NAME);
  const network = fetch(event.request.mode === 'navigate' ? event.request : new Request(event.request, { cache: 'no-cache' }))
    .then(async (res) => {
      if (res.ok) await cache.put(cacheKey, res.clone());
      return res;
    });
  event.waitUntil(network.catch(() => {}));

  const cached = await cache.match(cacheKey);
  if (!cached) return network;
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, cached));
  return Promise.race([network.then((res) => (res.ok ? res : cached)).catch(() => cached), timeout]);
}

/* Web Push notification reception */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Cuisine',
    body: 'Voir le dîner de ce soir.',
    url: './index.html?tab=tonight&day=today'
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch (e) {
      payload.body = event.data.text() || payload.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icons/onigiri-192.png',
      badge: './icons/onigiri-192.png',
      vibrate: [150, 80, 150],
      tag: 'morning-brief',
      renotify: true,
      data: { url: payload.url || './index.html?tab=tonight&day=today' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './index.html?tab=tonight&day=today';
  const absoluteTarget = new URL(targetUrl, self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(absoluteTarget).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(absoluteTarget);
    })
  );
});
