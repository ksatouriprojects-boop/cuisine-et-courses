/* Service Worker — Cuisine (PWA hors-ligne + cache images) */
const CACHE_NAME = 'cuisine-courses-v5';
const IMAGE_CACHE = 'cuisine-images-v1';
const NETWORK_TIMEOUT_MS = 3000;
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './recipes.json',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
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

  // Cache-first for external recipe images (Unsplash, etc.) so dishes stay visible offline
  if (url.origin !== self.location.origin) {
    if (req.destination === 'image') {
      event.respondWith(
        caches.open(IMAGE_CACHE).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req).then((res) => {
              if (res && (res.status === 200 || res.type === 'opaque')) {
                cache.put(req, res.clone());
              }
              return res;
            }).catch(() => cached);
          })
        )
      );
    }
    return;
  }

  // Réseau d'abord pour toute l'appli : une nouvelle version en ligne est prise en
  // compte tout de suite. Hors ligne, ou si le Wi-Fi traîne, on sert la copie locale.
  event.respondWith(networkFirst(event, req.mode === 'navigate' ? './index.html' : req));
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
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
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
