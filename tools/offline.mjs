import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';

const origin = 'https://hot.test/';
const cache = new Map();
const storage = {
  keys: async () => [...cache.keys()].map(url => ({url})),
  match: async url => cache.get(url)?.clone(),
  put: async (url, res) => cache.set(url, res.clone()),
  delete: async request => cache.delete(request.url),
};
const asset = version => origin + 'assets/app.js?v=' + version;
let started, unblock;
const responses = new Map();
const blocked = new Promise(resolve => { started = resolve; });
const release = new Promise(resolve => { unblock = resolve; });
const js = body => new Response(body, {headers: {'content-type': 'application/javascript; charset=utf-8'}});
const worker = createContext({
  URL, Response, AbortController, setTimeout, clearTimeout, crypto: webcrypto, self: {registration: {scope: origin}, addEventListener() {}},
  caches: {open: async () => storage},
  fetch: async url => {
    if (url === asset(2)) {
      started();
      await release;
    }
    return responses.get(url)?.clone() || js('script');
  },
});
runInContext(await readFile(new URL('../public/sw.js', import.meta.url), 'utf8'), worker);
const page = version => new Response(`<script src="./assets/app.js?v=${version}"></script>`);
await worker.keep(page(1), 1);
const slow = worker.keep(page(2), 2);
await blocked;
const fast = worker.keep(page(3), 3);
unblock();
await Promise.all([slow, fast]);
await worker.keep(page(1), 1);
await worker.keep(page(3), 4);
assert.match(await (await storage.match(origin)).text(), /app\.js\?v=3/);
assert.ok(cache.has(asset(3)) && cache.has(asset(2)));
assert.ok(!cache.has(asset(1)));

const event = {preloadResponse: new Response('Unavailable', {status: 503}), waitUntil() {}};
assert.match(await (await worker.fromNetworkFirst(event)).text(), /app\.js\?v=3/);
// A failed promotion keeps the last offline copy intact.
const source = 'new editor body';
const hash = createHash('sha256').update(source).digest('hex');
const path = './assets/app.js?v=h' + hash.slice(0, 24);
const url = new URL(path, origin).href;
const newestPage = () => new Response('<meta name="hot-asset-integrity" content="' + path + '=' + hash +
  '"><script src="' + path + '"></script>', {headers: {'content-type': 'text/html; charset=utf-8'}});
responses.set(url, new Response('<html>Fallback</html>', {headers: {'content-type': 'text/html'}}));
await assert.rejects(worker.keep(newestPage(), 5), /Not saved/);
assert.match(await (await storage.match(origin)).text(), /app\.js\?v=3/);
assert.ok(!cache.has(url));
responses.set(url, js('stale body'));
await assert.rejects(worker.keep(newestPage(), 6), /Not saved/);
assert.match(await (await storage.match(origin)).text(), /app\.js\?v=3/);
assert.ok(!cache.has(url));
worker.pageOrder = 6; // Align synthetic navigation order with the earlier explicit keep() calls.
const navigate = () => worker.fromNetworkFirst({preloadResponse: newestPage(), waitUntil() {}});
assert.match(await (await navigate()).text(), /app\.js\?v=3/, 'incompatible online release should serve the working snapshot');
responses.set(url, js(source));
assert.match(await (await navigate()).text(), /hot-asset-integrity/, 'complete online release should open immediately');
assert.equal(await (await storage.match(url)).text(), source);
assert.match(await (await storage.match(origin)).text(), /hot-asset-integrity/);

cache.delete(origin);
assert.match(await (await worker.fromNetworkFirst(event)).text(), /app\.js\?v=3/, 'retained prior snapshot is readable');
cache.delete(origin + '?hot-cache=previous');
assert.equal((await worker.fromNetworkFirst(event)).status, 503);
cache.delete(url);
responses.set(url, js('stale body'));
assert.equal((await navigate()).status, 503, 'missing working snapshot must not serve a broken editor');
console.log('Offline update ordering, retained deployments, content verification and HTTP fallback: OK');

// The portable worker test also covers a preload implementation that never
// returns, and verifies that stalled refreshes release the serialization queue.
responses.set(url, js(source));
await navigate();
worker.NAVIGATION_TIMEOUT = 150;
const hung = new Promise(() => {});
assert.match(await (await worker.fromNetworkFirst({preloadResponse: hung})).text(), /hot-asset-integrity/,
  'hung navigation must return its verified predecessor');
const ordinaryFetch = worker.fetch;
let cancelled = false;
worker.fetch = async (request, {signal} = {}) => {
  if (request !== asset(4)) return ordinaryFetch(request);
  return new Promise((yes, no) => {
    signal.addEventListener('abort', () => {
      cancelled = true;
      no(new Error('cancelled stalled asset'));
    }, {once: true});
  });
};
const candidate = () => worker.fromNetworkFirst({preloadResponse: new Response(
  '<script src="./assets/app.js?v=4"></script>', {headers: {'content-type': 'text/html'}})});
assert.match(await (await candidate()).text(), /hot-asset-integrity/, 'stalling assets must not publish partial HTML');
await worker.saveQueue;
assert.ok(cancelled && !cache.has(asset(4)), 'staged asset must be cancelled and discarded');
worker.fetch = ordinaryFetch;
assert.match(await (await candidate()).text(), /app\.js\?v=4/, 'a healthy next navigation must not wait for the stalled one');
console.log('Bounded navigation and asset cancellation release the offline refresh queue: OK');
