// Keeps the page and its files on the phone, so the next visit opens without
// downloading them again. From mainland China every download crosses the border
// and costs about a quarter of a second, so this matters most there.
//
// - The page itself is always fetched fresh when there is a connection, so a new
//   version shows up on the next visit. Without a connection the saved copy opens.
// - Files with ?v= never change under the same version, so they come straight
//   from the saved copy. After each fresh page, only the files that page names are
//   kept, so old versions do not pile up.
// - Files without ?v= (the example photo, the icon) show the saved copy and are
//   refreshed in the background.
//
// WeChat on iPhone has no service workers; there the page simply loads as usual.
// To switch this off for everyone, replace this file with one that calls
// self.registration.unregister() and deletes the cache.

var CACHE = 'hot-offline-v2';
var PAGE = new URL('./', self.registration.scope).href;
var PREVIOUS = new URL('?hot-cache=previous', PAGE).href;
var pageOrder = 0;
var savedOrder = 0;
var saveQueue = Promise.resolve();

function assetsIn(html) {
  var found = {}, pattern = /(?:href|src)="(\.\/assets\/[^"]+)"/g, match;
  while ((match = pattern.exec(html))) found[new URL(match[1], PAGE).href] = true;
  return found;
}

function isLogo(url) {
  return url.indexOf(PAGE + 'assets/logos/') === 0;
}

function logoVersion(url) {
  var match = /[?&]v=(\d+)/.exec(url);
  return match ? Number(match[1]) : 0;
}

// Saves every file the page names, and only once all of them are saved replaces
// the saved page and drops the files it no longer names. If the connection drops
// halfway, the previous saved copy stays whole and still opens offline.
function keep(response, order) {
  var job = saveQueue.then(function () {
    if (order < savedOrder) return;
    return savePage(response).then(function () { savedOrder = order; });
  });
  saveQueue = job.catch(function () {});
  return job;
}

function pageAssets(response) {
  return response ? response.clone().text().then(assetsIn) : Promise.resolve({}); // old-ok: Response.text
}

function savePage(response) {
  return response.clone().text().then(function (html) { // old-ok: Response.text, not Blob
    var wanted = assetsIn(html);
    if (!Object.keys(wanted).some(function (url) { return url.indexOf(PAGE + 'assets/app.js?') === 0; })) {
      throw new Error('Editor entry point missing from the page');
    }
    return caches.open(CACHE).then(function (cache) {
      return Promise.all([cache.keys(), cache.match(PAGE), cache.match(PREVIOUS)]).then(function (existing) {
        var keys = existing[0];
        var current = existing[1];
        var previous = existing[2];
        var have = {};
        keys.forEach(function (request) { have[request.url] = true; });
        var retained;
        return Promise.all(Object.keys(wanted).filter(function (url) { return !have[url]; }).map(function (url) {
          return fetch(url).then(function (file) {
            if (!file.ok) throw new Error('Not saved: ' + url);
            return cache.put(url, file);
          });
        })).then(function () {
          return pageAssets(current).then(function (currentAssets) {
            var unchanged = Object.keys(currentAssets).length === Object.keys(wanted).length
              && Object.keys(currentAssets).every(function (url) { return wanted[url]; });
            if (current && !unchanged) {
              retained = currentAssets;
              return cache.put(PREVIOUS, current);
            }
            return pageAssets(previous).then(function (previousAssets) { retained = previousAssets; });
          });
        }).then(function () {
          return cache.put(PAGE, response);
        }).then(function () {
          // Logos are not named by the page, so once fetched they are kept, until a
          // newer logo version (logoVersion in teams.js) shows the pictures changed.
          var newest = 0;
          keys.forEach(function (request) {
            if (isLogo(request.url)) newest = Math.max(newest, logoVersion(request.url));
          });
          return Promise.all(keys.filter(function (request) {
            if (isLogo(request.url)) return logoVersion(request.url) < newest;
            return request.url !== PAGE && request.url !== PREVIOUS
              && /[?&]v=/.test(request.url) && !wanted[request.url] && !retained[request.url];
          }).map(function (request) { return cache.delete(request); }));
        });
      });
    });
  });
}

self.addEventListener('install', function (event) {
  // The first visit has just downloaded these files; the browser's own cache
  // usually hands them over without another trip.
  event.waitUntil(fetch(PAGE).then(function (response) {
    if (!response.ok) throw new Error('Editor page unavailable');
    return keep(response, ++pageOrder);
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(Promise.all([
    self.registration.navigationPreload ? self.registration.navigationPreload.enable() : null,
    caches.delete('hot').catch(function () {}),
  ]).then(function () { return self.clients.claim(); }));
});

function isPage(url) {
  return url.href.split(/[?#]/)[0] === PAGE || url.href.split(/[?#]/)[0] === PAGE + 'index.html';
}

function fromNetworkFirst(event) {
  var order = ++pageOrder;
  var network = Promise.resolve(event.preloadResponse).then(function (preloaded) {
    return preloaded || fetch(event.request);
  });
  return network.then(function (response) {
    if (response.ok && /text\/html/.test(response.headers.get('content-type') || '')) {
      event.waitUntil(keep(response.clone(), order).catch(function () {}));
    }
    if (response.status >= 500) return savedPage().then(function (saved) { return saved || response; });
    return response;
  }).catch(function () {
    return savedPage().then(function (saved) { return saved || Response.error(); });
  });
}

function savedPage() {
  return caches.open(CACHE).then(function (cache) { return cache.match(PAGE); });
}

function fromSavedFirst(event, versioned) {
  return caches.open(CACHE).then(function (cache) {
    function fresh() {
      return fetch(event.request).then(function (response) {
        if (response.ok) event.waitUntil(cache.put(event.request, response.clone()).catch(function () {}));
        return response;
      });
    }
    return cache.match(event.request).then(function (saved) {
      if (!saved) return fresh();
      if (!versioned) event.waitUntil(fresh().catch(function () {}));
      return saved;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    if (isPage(url)) event.respondWith(fromNetworkFirst(event));
    return;
  }
  if (url.href.indexOf(PAGE + 'assets/') === 0) {
    event.respondWith(fromSavedFirst(event, /[?&]v=/.test(url.search)));
  }
});
