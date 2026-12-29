/* Doc Hub · sw.js — 轻量静态外壳缓存（仅管理同源静态外壳，第三方 CDN 与 GitHub API 永不拦截） */
var CACHE_NAME = 'dochub-shell-v29';
var SHELL_ASSETS = [
  './',
  './index.html',
  './book.html',
  './feed.html',
  './favicon.svg',
  './styles/base.css?v=28',
  './styles/home.css?v=29',
  './styles/reader.css?v=28',
  './styles/tts.css?v=28',
  './styles/feed.css?v=29',
  './js/core/github.js?v=28',
  './js/core/parser.js?v=29',
  './js/core/store.js?v=28',
  './js/tts/cleaner.js?v=28',
  './js/tts/dom-mapper.js?v=28',
  './js/tts/timeline.js?v=28',
  './js/tts/pip-window.js?v=28',
  './js/tts/player-controller.js?v=28',
  './js/reader/builtin-components.js?v=28',
  './js/reader/sfc-loader.js?v=28',
  './js/reader/reader.js?v=28',
  './js/feed/feed-window.js?v=29',
  './js/feed/feed-store.js?v=29',
  './js/feed/feed-app.js?v=29',
  './js/home.js?v=29',
  './manifest.json',
  './manifest-feed.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      var requests = SHELL_ASSETS.map(function (u) {
        return new Request(u, { cache: 'reload' });
      });
      return cache.addAll(requests);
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
  var req = event.request;
  var url = req.url;
  if (req.method !== 'GET' || url.indexOf(self.location.origin) !== 0) {
    return;
  }
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') {
    return;
  }
  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.status === 200) {
        var clone = res.clone();
        caches.open(CACHE_NAME).then(function (c) { c.put(req, clone); });
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || Response.error();
      });
    })
  );
});
