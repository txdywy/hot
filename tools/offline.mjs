import assert from 'node:assert/strict';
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
const blocked = new Promise(resolve => { started = resolve; });
const release = new Promise(resolve => { unblock = resolve; });
const worker = createContext({
  URL, Response, self: {registration: {scope: origin}, addEventListener() {}},
  caches: {open: async () => storage},
  fetch: async url => {
    if (url === asset(2)) {
      started();
      await release;
    }
    return new Response('script');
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
cache.delete(origin);
assert.equal((await worker.fromNetworkFirst(event)).status, 503);
console.log('Offline update ordering, retained deployments and HTTP fallback: OK');
