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

function manifestIn(html) {
  var tag = /<meta name="hot-asset-integrity" content="([^"]*)">/.exec(html);
  if (!tag) return null; // Old page saved before release fingerprints existed.
  var entries = {};
  tag[1].split(' ').forEach(function (entry) {
    var split = entry.lastIndexOf('=');
    var digest = entry.slice(split + 1);
    if (split > 0 && /^[a-f0-9]{64}$/.test(digest)) {
      entries[new URL(entry.slice(0, split), PAGE).href] = digest;
    }
  });
  return entries;
}

function validAsset(response, url, digest) {
  if (!response || response.status !== 200 || response.redirected) return Promise.resolve(false);
  var path = new URL(url).pathname;
  var type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  var ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  var types = {
    js: /^(?:text|application)\/(?:javascript|ecmascript)$/, css: /^text\/css$/,
    svg: /^image\/svg\+xml$/, png: /^image\/png$/, jpg: /^image\/jpeg$/, jpeg: /^image\/jpeg$/,
    webp: /^image\/webp$/, woff2: /^(?:font\/woff2|application\/(?:font-woff2|octet-stream))$/
  };
  if (!types[ext] || !types[ext].test(type)) return Promise.resolve(false);
  var fingerprint = /[?&]v=h([a-f0-9]{24})(?:&|$)/.exec(url);
  if (!digest && !fingerprint) return Promise.resolve(true);
  return response.clone().arrayBuffer().then(function (bytes) { // old-ok: Response.arrayBuffer
    return crypto.subtle.digest('SHA-256', bytes);
  }).then(function (value) {
    var bytes = new Uint8Array(value);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) hex += ('0' + bytes[i].toString(16)).slice(-2);
    return digest ? digest === hex : hex.slice(0, 24) === fingerprint[1];
  }).catch(function () { return false; });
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
    if (order < savedOrder) return false;
    return savePage(response).then(function () { savedOrder = order; return true; });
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
    var manifest = manifestIn(html);
    if (manifest && Object.keys(wanted).some(function (url) { return !manifest[url]; })) {
      throw new Error('Asset manifest is incomplete');
    }
    if (!Object.keys(wanted).some(function (url) { return url.indexOf(PAGE + 'assets/app.js?') === 0; })) {
      throw new Error('Editor entry point missing from the page');
    }
    return caches.open(CACHE).then(function (cache) {
      return Promise.all([cache.keys(), cache.match(PAGE), cache.match(PREVIOUS)]).then(function (existing) {
        var keys = existing[0];
        var current = existing[1];
        var previous = existing[2];
        var retained;
        return Promise.all(Object.keys(wanted).map(function (url) {
          var digest = manifest ? manifest[url] : null;
          return cache.match(url).then(function (file) {
            return validAsset(file, url, digest);
          }).then(function (valid) {
            if (valid) return null;
            return fetch(url, {cache: 'no-cache'}).then(function (file) {
              return validAsset(file, url, digest).then(function (validFile) {
                if (!validFile) throw new Error('Not saved: ' + url);
                return {url: url, file: file};
              });
            });
          });
        })).then(function (staged) {
          // Do not modify any resource in the active snapshot until the entire
          // new batch has been verified, including shared unversioned fonts/icons.
          return Promise.all(staged.filter(Boolean).map(function (item) { return cache.put(item.url, item.file); }));
        }).then(function () {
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
      // A Pages rollout can expose new HTML before every asset is available.
      // Do not hand a client HTML whose scripts we would reject on its next fetch.
      return keep(response.clone(), order).then(function (verified) {
        return verified ? response : savedPage().then(function (saved) { return saved || response; });
      }).catch(function () {
        return savedPage().then(function (saved) {
          if (saved) return saved;
          return new Response('The editor is temporarily updating. Please refresh shortly. 编辑器正在更新，请稍后刷新。', {
            status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'}
          });
        });
      });
    }
    if (response.status >= 500) return savedPage().then(function (saved) { return saved || response; });
    return response;
  }).catch(function () {
    return savedPage().then(function (saved) { return saved || Response.error(); });
  });
}

function savedPage() {
  return caches.open(CACHE).then(function (cache) {
    return cache.match(PAGE).then(function (active) { return active || cache.match(PREVIOUS); });
  });
}

function fromSavedFirst(event, versioned) {
  return caches.open(CACHE).then(function (cache) {
    function fresh() {
      return fetch(event.request).then(function (response) {
        if (!response.ok) return response;
        return validAsset(response, event.request.url).then(function (valid) {
          if (!valid) return Response.error();
          event.waitUntil(cache.put(event.request, response.clone()).catch(function () {}));
          return response;
        });
      });
    }
    return cache.match(event.request).then(function (saved) {
      // Check older entries as well, to recover from HTML cached by a previous worker.
      return validAsset(saved, event.request.url).then(function (valid) {
        if (!valid) return fresh();
        if (!versioned) event.waitUntil(fresh().catch(function () {}));
        return saved;
      });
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
