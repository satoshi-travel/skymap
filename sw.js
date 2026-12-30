// 一度開いた画面とデータを端末に残し、電波がないときも開けるようにする
const CACHE = 'skymap-v15';
const FILES = [
  './',
  './app.js',
  './airports.js',
  './photos.js',
  './airports.json',
  './direct.json',
  './world.json',
  './world50.json',
  './japan.json',
  './vendor/d3.min.js',
  './vendor/topojson.min.js',
  './hero.jpg',
  './earth.jpg',
  './night.jpg',
  './icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.allSettled(FILES.map((file) => cache.add(file)))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE && key !== 'skymap-photos').map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// まず通信し、つながらなければ保存した分を使う
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const font = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  // 写真は変わらないので、一度読んだら保存した分を使う
  const own = url.origin === location.origin && url.pathname.includes('/photos/');
  if (own || (url.hostname === 'upload.wikimedia.org' && request.mode === 'cors')) {
    event.respondWith(
      caches.open('skymap-photos').then(async (cache) => {
        const saved = await cache.match(request);
        if (saved) return saved;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }
  if (request.method !== 'GET' || (url.origin !== location.origin && !font)) return;
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const saved = await caches.match(request, { ignoreSearch: true });
        return saved || (request.mode === 'navigate' ? caches.match('./') : Response.error());
      }),
  );
});
