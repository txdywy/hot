// Exercise actual CacheStorage, the production MIME/digest checks, and the
// buildless release output with a loopback server and a real service worker.
import assert from 'node:assert/strict';
import {launch} from './browser.mjs';
import {serve} from './serve.mjs';
import {ready, until} from './kit.mjs';
const server = await serve();
const browser = await launch();
try {
  const context = await browser.newContext({serviceWorkers: 'allow'});
  const page = await context.newPage();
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
  await context.setOffline(true);
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('#bar-main-text').textContent(), '选一张照片');
  await context.close();
  console.log('Offline browser reload from an actual validated snapshot: OK');
} finally {
  await browser.close();
  server.close();
}
