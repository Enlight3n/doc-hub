/* Doc Hub · sw.js — 轻量静态外壳缓存（GitHub API 请求永不拦截，交由 IndexedDB 按 Blob SHA 精确管理） */
var CACHE_NAME = 'dochub-shell-v18';
var SHELL_ASSETS = [
  './',
  './index.html',
  './book.html',
  './favicon.svg',
  './styles/base.css',
  './styles/home.css',
  './styles/reader.css',
  './styles/tts.css',
  './js/core/github.js',
  './js/core/parser.js',
  './js/core/store.js',
  './js/tts/cleaner.js',
  './js/tts/dom-mapper.js',
  './js/tts/timeline.js',
  './js/tts/pip-window.js',
  './js/tts/player-controller.js',
  './js/reader/builtin-components.js',
  './js/reader/sfc-loader.js',
  './js/reader/reader.js',
  './js/home.js',
  './manifest.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(SHELL_ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_NAME) return caches.delete(k);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var url = event.request.url;
  if (event.request.method !== 'GET' || url.indexOf('api.github.com') !== -1) {
    return;
  }
  event.respondWith(
    fetch(event.request).then(function (res) {
      if (res && res.status === 200 && url.indexOf(self.location.origin) === 0) {
        var clone = res.clone();
        caches.open(CACHE_NAME).then(function (c) { c.put(event.request, clone); });
      }
      return res;
    }).catch(function () {
      return caches.match(event.request, { ignoreSearch: true });
    })
  );
});
