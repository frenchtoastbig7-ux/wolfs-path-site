// Keeps the guide readable offline once it has been opened. Same-origin files only: answered from the cache at once,
// then refreshed from the network in the background for next time.
const CACHE = "wolfs-path-v2";
const SHELL = [
  "./",
  "index.html",
  "icon.svg",
  "css/style.css",
  "js/app.js",
  "js/store.js",
  "js/markdown.js",
  "js/maps.js",
  "data/pack.json",
  "data/choices.json",
  "data/achievements.json",
  "data/maps.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached);
      if (cached) {
        event.waitUntil(network);
        return cached;
      }
      return network;
    }),
  );
});
