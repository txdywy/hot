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
var NAVIGATION_TIMEOUT = 3000;
var INSTALL_TIMEOUT = 10000;
// On a slow line three seconds are not enough for a new version's files. The saved
// page opens on time, and the download goes on behind it for this long, so the next
// visit gets the new version instead of timing out the same way every time.
var UPDATE_TIMEOUT = 45000;
var background = null;

// A stalled response is not the same as an offline error. Limit both the initial
// response and the assets needed to verify it; abort fetches where supported.
function beforeDeadline(deadline, work, stop) {
  var remaining = deadline - Date.now();
  if (remaining <= 0 || (stop && stop.aborted)) return Promise.reject(new Error('Editor update timed out'));
  var controller = typeof AbortController === 'function' ? new AbortController() : null;
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      reject(new Error('Editor update timed out'));
      if (controller) controller.abort();
    }, remaining);
    if (stop) stop.addEventListener('abort', function () {
      clearTimeout(timer);
      reject(new Error('Editor update superseded'));
      if (controller) controller.abort();
    });
    Promise.resolve().then(function () {
      return work(controller ? controller.signal : undefined);
    }).then(function (value) {
      clearTimeout(timer);
      resolve(value);
    }, function (error) {
      clearTimeout(timer);
      if (controller) controller.abort();
      reject(error);
    });
  });
}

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
function keep(response, order, deadline, stop) {
  var job = saveQueue.then(function () {
    if (order < savedOrder) return false;
    return savePage(response, deadline || Date.now() + INSTALL_TIMEOUT, stop).then(function () { savedOrder = order; return true; });
  });
  saveQueue = job.catch(function () {});
  return job;
}

function pageAssets(response) {
  return response ? response.clone().text().then(assetsIn) : Promise.resolve({}); // old-ok: Response.text
}

function savePage(response, deadline, stop) {
  // Only read and stage inside the deadline. A timed-out task cannot replace the
  // saved page. Files named by their own content are kept as they arrive: they
  // change nothing until a page names them, and the next try starts from there.
  return beforeDeadline(deadline, function (signal) {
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
          return Promise.all(Object.keys(wanted).map(function (url) {
            var digest = manifest ? manifest[url] : null;
            return cache.match(url).then(function (file) {
              return validAsset(file, url, digest);
            }).then(function (valid) {
              if (valid) return null;
              return fetch(url, {cache: 'no-cache', signal: signal}).then(function (file) {
                return validAsset(file, url, digest).then(function (validFile) {
                  if (!validFile) throw new Error('Not saved: ' + url);
                  if (!/[?&]v=h[a-f0-9]{24}(?:&|$)/.test(url)) return {url: url, file: file};
                  return cache.put(url, file).then(function () { return null; });
                });
              });
            });
          })).then(function (staged) {
            return {cache: cache, wanted: wanted, existing: existing, staged: staged};
          });
        });
      });
    });
  }, stop).then(function (verified) {
    // If this navigation used its entire budget, leave the active snapshot alone.
    if (Date.now() >= deadline) throw new Error('Editor update timed out');
    var cache = verified.cache;
    var wanted = verified.wanted;
    var keys = verified.existing[0];
    var current = verified.existing[1];
    var previous = verified.existing[2];
    var retained;
    return Promise.all(verified.staged.filter(Boolean).map(function (item) {
      return cache.put(item.url, item.file);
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
      // Keep on-demand artwork until a newer logo version is present.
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
}

self.addEventListener('install', function (event) {
  // The first visit has just downloaded these files; the browser's own cache
  // usually hands them over without another trip.
  var deadline = Date.now() + INSTALL_TIMEOUT;
  event.waitUntil(beforeDeadline(deadline, function (signal) {
    return fetch(PAGE, {signal: signal});
  }).then(function (response) {
    if (!response.ok) throw new Error('Editor page unavailable');
    return keep(response, ++pageOrder, deadline);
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

// Goes on downloading a version that did not make it in time. Only one such download
// runs at once, and opening the page again stops it, so nothing waits behind it.
function finishLater(event, response, order) {
  if (typeof AbortController !== 'function' || !event.waitUntil) return;
  var controller = new AbortController();
  background = controller;
  event.waitUntil(keep(response, order, Date.now() + UPDATE_TIMEOUT, controller.signal).catch(function () {}).then(function () {
    if (background === controller) background = null;
  }));
}

function fromNetworkFirst(event) {
  if (background) background.abort();
  var order = ++pageOrder;
  var deadline = Date.now() + NAVIGATION_TIMEOUT;
  var network = beforeDeadline(deadline, function (signal) {
    return Promise.resolve(event.preloadResponse).then(function (preloaded) {
      if (Date.now() >= deadline) throw new Error('Editor update timed out');
      return preloaded || fetch(event.request, {signal: signal});
    });
  });
  return network.then(function (response) {
    if (response.ok && /text\/html/.test(response.headers.get('content-type') || '')) {
      // A Pages rollout can expose new HTML before every asset is available.
      // Do not hand a client HTML whose scripts we would reject on its next fetch.
      var later = response.clone();
      return beforeDeadline(deadline, function () {
        return keep(response.clone(), order, deadline);
      }).then(function (verified) {
        return verified ? response : savedPage().then(function (saved) { return saved || response; });
      }).catch(function () {
        if (Date.now() >= deadline) finishLater(event, later, order);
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
