// Exercise actual CacheStorage, the production MIME/digest checks, and the
// buildless release output with a loopback server and a real service worker.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {engine, launch} from './browser.mjs';
import {serve} from './serve.mjs';
import {ready, until} from './kit.mjs';
const snapshotOnly = process.argv.includes('--snapshot-only');
const original = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const appPath = /assets\/app\.js\?v=h[a-f0-9]{24}/.exec(original)[0];
const candidatePath = appPath + '&release=next';
const newPage = original.replaceAll(appPath, candidatePath);
let stage = 'normal';
let intercepted = 0;
let released = 0;
const server = await serve((request, response) => {
  const isHome = new URL(request.url, 'http://local.test').pathname === '/';
  if (stage === 'offline') {
    request.socket.destroy();
    return true;
  }
  if (stage === 'headers' && isHome) {
    intercepted++;
    return true; // The browser's navigation preload never receives headers.
  }
  if (stage === 'asset' && request.url === '/' + candidatePath) {
    intercepted++;
    response.once('close', () => { released++; });
    return true; // The new HTML is ready; only its updated module stalls.
  }
  if (isHome) {
    response.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'});
    response.end(stage === 'asset' || stage === 'recovered' ? newPage : original);
    return true;
  }
  return false;
});
const browser = await launch();
try {
  const context = await browser.newContext({serviceWorkers: 'allow'});
  const page = await context.newPage();
  // WebKit's automation-level offline mode rejects reload before its worker
  // can recover. Cut the loopback connection instead, leaving the worker real.
  async function setOffline(offline, onlineStage = 'normal') {
    stage = offline ? 'offline' : onlineStage;
    if (engine === 'chromium') await context.setOffline(offline);
  }
  // WebKit automation's reload may reuse a browser-level navigation after a
  // synthetic disconnect. Navigate to a fresh same-scope URL instead.
  function navigate(probe) {
    const options = {waitUntil: 'domcontentloaded', timeout: 10000};
    return engine === 'webkit' && !snapshotOnly
      ? page.goto(server.url + '?probe=' + probe, options) : page.reload(options);
  }
  await page.goto(server.url);
  await ready(page);
  await until(page, async () => {
    const cache = await caches.open('hot-offline-v2');
    return Boolean(navigator.serviceWorker.controller && await cache.match(location.origin + '/'));
  }, null, 12000, 'validated offline snapshot');
  const cached = await page.evaluate(async () => {
    const cache = await caches.open('hot-offline-v2');
    const app = document.querySelector('script[type="module"]');
    const response = await cache.match(app.src);
    return Boolean(response && /javascript/.test(response.headers.get('content-type')));
  });
  assert.ok(cached, 'entry script not in validated snapshot');
  await setOffline(true);
  await navigate('offline');
  await ready(page);
  assert.equal(await page.locator('#bar-main-text').textContent(), '选一张照片');
  console.log('Offline browser reload from an actual validated snapshot: OK');

  if (!snapshotOnly) {
    await setOffline(false);
    for (const scenario of ['headers', 'asset']) {
      stage = scenario;
      const before = intercepted;
      const start = Date.now();
      console.log('Testing stalled ' + scenario + ' navigation');
      const response = await navigate(scenario);
      await ready(page);
      assert.equal(response.status(), 200);
      assert.ok(Date.now() - start < 8000, scenario + ': verified snapshot did not appear promptly');
      assert.ok(intercepted > before, scenario + ': did not exercise the stalled request');
      assert.equal(await page.locator('script[type="module"]').getAttribute('src'), './' + appPath);
    }
    await until(page, async path => {
      const cache = await caches.open('hot-offline-v2');
      return !(await cache.match(location.origin + '/' + path));
    }, candidatePath, 2000, 'staged release must not enter CacheStorage on timeout');
    // The worker must cancel the directly-owned stalled asset fetch, not merely
    // give the caller its old page while leaving the refresh queue blocked.
    // Transport shutdown is asynchronous and WebKit can retain the socket.
    // Both engines must still leave the cache intact and allow the next release.
    if (engine === 'chromium') {
      for (let i = 0; !released && i < 20; i++) await new Promise(resolve => setTimeout(resolve, 50));
      assert.ok(released, 'stalled asset request was not cancelled');
    }
    stage = 'recovered';
    await navigate('recovered');
    await ready(page);
    assert.equal(await page.locator('script[type="module"]').getAttribute('src'), './' + candidatePath);
    await setOffline(true);
    await navigate('offline-after-promotion');
    await ready(page);
    assert.equal(await page.locator('script[type="module"]').getAttribute('src'), './' + candidatePath);
    console.log('Stalled headers and new assets fall back; cancelled requests do not block a verified release: OK');
  }
  await context.close();
} finally {
  await browser.close();
  server.close();
}
