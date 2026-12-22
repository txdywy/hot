// The less common paths: files that are not photos, an iPhone HEIC in a browser that
// cannot read it, moving the photo inside a cropped frame, iPhone's share sheet getting
// stuck, the big view and help windows, and the Back button.
// Run: node tools/edges.mjs (SHOT_DIR=dir for pictures).
import {serve} from './serve.mjs';
import {launch, engine} from './browser.mjs';
import {phones, report, shots, open, ready, until, photo, choosePhoto, previewPixels} from './kit.mjs';

const r = report(`edges (${engine})`);
const shot = await shots();
const server = await serve();
const browser = await launch();
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

async function problemShown(page) {
  await until(page, () => !document.querySelector('#problem').hidden, null, 8000, 'the problem note').catch(() => {});
  return page.evaluate(() => ({
    shown: !document.querySelector('#problem').hidden,
    text: document.querySelector('#problem-text').textContent,
    bar: document.querySelector('#bar-main-text').textContent,
  }));
}

// 1. Files that are not photos, and HEIC, on Android.
{
  const label = 'bad files';
  const {context, page} = await open(browser, server.url, phones.android, r.problems, label);
  await page.setInputFiles('#file', {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello')});
  let seen = await problemShown(page);
  r.check(seen.shown && /不是照片/.test(seen.text), `${label}: a text file gave "${seen.text}"`);
  r.check(seen.bar === '选一张照片', `${label}: bar says ${seen.bar} after a bad file`);
  await shot(page, 'edges-1-not-photo');

  // HEIC header: ftyp heic. Chromium cannot open it, so the note must name HEIC.
  const heic = Buffer.alloc(64);
  heic.write('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 0, 'binary');
  await page.setInputFiles('#file', {name: 'IMG_0420.HEIC', mimeType: 'image/heic', buffer: heic});
  await page.waitForTimeout(200);
  seen = await problemShown(page);
  r.check(seen.shown && /打不开/.test(seen.text), `${label}: HEIC gave "${seen.text}"`);
  r.check(/HEIC/.test(await page.textContent('#problem-help-text')), `${label}: HEIC help does not mention HEIC`);

  // A broken JPEG.
  await page.setInputFiles('#file', {name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])});
  await page.waitForTimeout(200);
  seen = await problemShown(page);
  r.check(seen.shown && /打不开/.test(seen.text), `${label}: broken JPEG gave "${seen.text}"`);

  // A good photo clears the note, and a bad one after it keeps the good photo.
  await choosePhoto(page, await photo(page));
  r.check(await page.evaluate(() => document.querySelector('#problem').hidden), `${label}: problem note stays after a good photo`);
  const good = await previewPixels(page);
  await page.setInputFiles('#file', {name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello')});
  seen = await problemShown(page);
  r.check(/上一张照片还在/.test(await page.textContent('#problem-help-text')), `${label}: does not say the last photo is kept`);
  r.check(await previewPixels(page) === good, `${label}: a bad file replaced the good photo`);
  r.check(seen.bar !== '选一张照片', `${label}: bar forgot the good photo`);

  // A PNG with transparency opens too.
  await choosePhoto(page, await photo(page, 900, 900, 'image/png'));
  r.check(await page.evaluate(() => document.querySelector('#problem').hidden), `${label}: PNG gave a problem`);
  await context.close();
}

// 2. Cropping to 1:1 and 9:16, and dragging the photo inside the frame.
{
  const label = 'drag';
  const {context, page} = await open(browser, server.url, phones.iphone, r.problems, label);
  await choosePhoto(page, await photo(page, 2000, 1000));
  r.check(!(await page.isVisible('#crop-controls')), `${label}: crop controls show for the whole photo`);
  await page.click('[data-ratio="1:1"]');
  await page.evaluate(frame);
  const moves = await page.evaluate(() => !document.querySelector('#crop-controls').hidden && document.querySelector('#stage').classList.contains('drag-x'));
  r.check(moves, `${label}: a wide photo in 1:1 does not offer sideways movement`);
  const centred = await previewPixels(page);
  await page.getByRole('button', {name:'向左移动照片'}).press('Enter');
  await page.evaluate(frame);
  r.check(await previewPixels(page) !== centred, `${label}: keyboard activation did not move the photo`);
  const before = await previewPixels(page);
  const box = await page.locator('#preview').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, {steps: 6});
  await page.mouse.up();
  await page.evaluate(frame);
  r.check(await previewPixels(page) !== before, `${label}: dragging did not move the photo`);
  await shot(page, 'edges-2-drag');

  // A tall frame on a wide photo, then back to the whole photo.
  await page.click('[data-ratio="9:16"]');
  await page.evaluate(frame);
  const tall = await page.evaluate(() => {
    const c = document.querySelector('#preview');
    return c.height / c.width;
  });
  r.check(tall > 1.5, `${label}: 9:16 preview is ${tall.toFixed(2)} tall`);
  await page.click('[data-ratio="original"]');
  await page.evaluate(frame);
  r.check(!(await page.isVisible('#crop-controls')), `${label}: crop controls stay for the whole photo`);
  await context.close();
}

// Zooming: the slider and two fingers enlarge the photo, it then moves both ways,
// the saved picture is cut the same, and a new photo starts whole again.
{
  const label = 'zoom';
  const {context, page} = await open(browser, server.url, phones.iphone, r.problems, label);
  r.check(!(await page.isVisible('#zoom-row')), `${label}: the slider shows before there is a photo`);
  await choosePhoto(page, await photo(page, 1200, 1600));
  const whole = await previewPixels(page);
  await page.locator('#zoom').fill('2');
  await page.evaluate(frame);
  r.check(await previewPixels(page) !== whole, `${label}: the slider did not enlarge the photo`);
  r.check((await page.textContent('#zoom-value')) === '2.0×', `${label}: slider says ${await page.textContent('#zoom-value')}`);
  r.check(await page.locator('#crop-controls button:visible').count() === 4, `${label}: a larger photo should move all four ways`);
  const centred = await previewPixels(page);
  const box = await page.locator('#preview').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 60, {steps: 4});
  await page.mouse.up();
  await page.evaluate(frame);
  r.check(await previewPixels(page) !== centred, `${label}: a larger photo did not move down`);
  if (engine === 'chromium') {
    const pinched = await page.evaluate(() => {
      const stage = document.querySelector('#preview');
      const box = stage.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const fingers = gap => [-1, 1].map((side, identifier) => new Touch({identifier, target: stage, clientX: x + side * gap, clientY: y}));
      const send = (type, gap) => {
        const event = new TouchEvent(type, {touches: gap ? fingers(gap) : [], changedTouches: fingers(gap || 40), bubbles: true, cancelable: true});
        stage.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const held = [send('touchstart', 60), send('touchmove', 30)];
      send('touchend', 0);
      return {held, value: document.querySelector('#zoom').value};
    });
    r.check(pinched.held.every(Boolean), `${label}: two fingers would zoom the whole page`);
    r.check(Math.abs(Number(pinched.value) - 1) < .02, `${label}: closing two fingers left the photo at ${pinched.value}`);
    await page.locator('#zoom').fill('2');
  }
  await shot(page, 'edges-2-zoom');
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').open, null, 15000, 'the result window');
  await page.goBack();
  await until(page, () => !document.querySelector('#result').open, null, 3000).catch(() => {});
  await choosePhoto(page, await photo(page, 1200, 1600));
  r.check(await page.inputValue('#zoom') === '1', `${label}: a new photo keeps the last one's zoom`);
  await context.close();
}

// Search: any name finds the team, the results change the preview, a group or ✕ goes
// back, and the team of a finished photo is one tap away afterwards.
{
  const label = 'search';
  const {context, page} = await open(browser, server.url, phones.android, r.problems, label);
  await page.fill('#search', '国米');
  await until(page, () => document.querySelectorAll('#teams .team').length === 1, null, 3000, 'one result').catch(() => {});
  r.check(await page.locator('#teams .team[data-team="inter"]').count() === 1, `${label}: 国米 did not find Inter`);
  await page.click('#teams [data-team="inter"]');
  r.check(await page.getAttribute('[data-group="football"]', 'aria-pressed') === 'true', `${label}: the group did not follow the result`);
  r.check(/Internazionale/.test(await page.textContent('#dossier')), `${label}: picking a result did not change the team`);
  await until(page, () => getComputedStyle(document.querySelector('#bar-main')).visibility === 'visible', null, 3000, 'the save bar').catch(() => {});
  r.check(await page.isVisible('#bar-main'), `${label}: the save bar stays away after picking a result`);
  await shot(page, 'edges-2-search');
  await page.fill('#search', '没有这个队');
  await until(page, () => /没找到/.test(document.querySelector('#search-note').textContent), null, 3000, 'the empty note').catch(() => {});
  r.check(/没找到「没有这个队」/.test(await page.textContent('#search-note')), `${label}: nothing says the search is empty`);
  await page.click('#search-clear');
  r.check(await page.locator('#teams .team').count() > 5 && !(await page.isVisible('#search-note')), `${label}: ✕ did not bring the group back`);
  await until(page, () => getComputedStyle(document.querySelector('#bar-main')).visibility === 'visible', null, 3000, 'the save bar').catch(() => {});
  r.check(await page.isVisible('#bar-main'), `${label}: the save bar stays away after ✕`);
  r.check(!(await page.isVisible('#recent')), `${label}: recent teams show before any photo is made`);
  await choosePhoto(page, await photo(page));
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').open, null, 15000, 'the result window');
  await page.goBack();
  await until(page, () => !document.querySelector('#result').open, null, 3000).catch(() => {});
  await page.click('[data-group="hoops"]');
  await page.click('#recent [data-recent="inter"]');
  r.check(await page.getAttribute('#teams [data-team="inter"]', 'aria-pressed') === 'true', `${label}: the recent team did not come back`);
  // The team's story opens by hand on a phone, and stays open for the next team.
  r.check(!(await page.isVisible('.d-moments')), `${label}: the story is not folded on a phone`);
  await page.click('.d-more summary');
  r.check(await page.isVisible('.d-moments'), `${label}: the story did not open`);
  await page.click('#teams [data-team="milan"]');
  r.check(await page.isVisible('.d-moments'), `${label}: the story folded again on the next team`);
  await context.close();
}

// 3. iPhone: the share sheet never answers the second time (WebKit bug 231995).
{
  const label = 'stuck share';
  const {context, page} = await open(browser, server.url, phones.iphone, r.problems, label);
  await context.addInitScript(() => {
    navigator.canShare = () => true;
    // The first share never settles, as on a stuck iPhone.
    navigator.share = () => new Promise(() => {});
  });
  await page.reload();
  await ready(page);
  await choosePhoto(page, await photo(page));
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').open && !document.querySelector('#share').hidden, null, 15000, 'the result window');
  await page.click('#share');
  // A second tap within 1.5 s is a double tap; a later one means the sheet is stuck.
  await page.waitForTimeout(1700);
  await page.click('#share');
  await until(page, () => document.querySelector('#share').hidden, null, 3000).catch(() => {});
  const after = await page.evaluate(() => ({
    share: document.querySelector('#share').hidden,
    title: document.querySelector('#result-title').textContent,
  }));
  r.check(after.share && /按住/.test(after.title), `${label}: no fallback to a long press (${after.title})`);
  await until(page, () => document.querySelector('#result-image').src.startsWith('data:'), null, 5000).catch(() => {});
  r.check(await page.evaluate(() => document.querySelector('#result-image').src.startsWith('data:')), `${label}: picture is not ready for a long press`);
  await shot(page, 'edges-3-stuck-share');
  await context.close();
}

// 4. Big view, help, and the Back button on each.
{
  const label = 'windows';
  const {context, page} = await open(browser, server.url, phones.harmony, r.problems, label);
  await page.click('#help-open');
  r.check(await page.evaluate(() => document.querySelector('#help').open), `${label}: help did not open`);
  r.check(/下载/.test(await page.textContent('#help-save')), `${label}: help on Android does not say where the photo goes`);
  await page.goBack();
  await page.waitForTimeout(200);
  r.check(!(await page.evaluate(() => document.querySelector('#help').open)), `${label}: Back did not close help`);

  await choosePhoto(page, await photo(page));
  r.check(await page.isVisible('#view-open'), `${label}: 看大图 is missing`);
  await page.click('#view-open');
  await page.evaluate(frame);
  const view = await page.evaluate(() => ({open: document.querySelector('#view').open, w: document.querySelector('#view-canvas').width}));
  r.check(view.open && view.w >= 1000, `${label}: big view opened ${view.open} at ${view.w}px`);
  await page.click('#view-zoom');
  await page.evaluate(frame);
  r.check(await page.evaluate(() => document.querySelector('#view-scroll').scrollWidth > document.querySelector('#view-scroll').clientWidth), `${label}: zoom did not enlarge`);
  await shot(page, 'edges-4-view');
  await page.goBack();
  await page.waitForTimeout(200);
  r.check(!(await page.evaluate(() => document.querySelector('#view').open)), `${label}: Back did not close the big view`);
  r.check(await page.evaluate(() => document.querySelector('#view-canvas').width) <= 1, `${label}: big view kept its memory after closing`);

  // Escape also closes, and focus goes back to the button.
  await page.click('#help-open');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  r.check(!(await page.evaluate(() => document.querySelector('#help').open)), `${label}: Escape did not close help`);
  await context.close();
}

// 5. A photo dropped on the page on a computer, and leaving with an unsaved photo.
{
  const label = 'drop';
  const {context, page} = await open(browser, server.url, phones.desktop, r.problems, label);
  const file = await photo(page, 1200, 900);
  await page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'drop.jpg', {type: 'image/jpeg'}));
    document.body.dispatchEvent(new DragEvent('dragover', {dataTransfer: data, bubbles: true, cancelable: true}));
    document.body.dispatchEvent(new DragEvent('drop', {dataTransfer: data, bubbles: true, cancelable: true}));
  }, file.buffer.toString('base64'));
  await until(page, () => !document.querySelector('#bar-pick').hidden, null, 8000).catch(() => {});
  r.check(await page.isVisible('#bar-pick'), `${label}: a dropped photo was not opened`);
  r.check(!(await page.evaluate(() => document.body.classList.contains('dragging-file'))), `${label}: drop overlay stays up`);
  await context.close();
}

// 6. Team logos: when a file is listed in teams.js, it shows on the card and in all four styles.
{
  const label = 'logos';
  const context = await browser.newContext(Object.assign({}, phones.iphone, engine === 'webkit' ? {isMobile: undefined} : {}));
  const page = await context.newPage();
  page.on('pageerror', error => r.problems.push(`${label}: script error: ${error.message}`));
  await page.route('**/assets/teams.js*', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/(export const logos = \{)[^]*?(\n\};|\};)/, "$1lakers: 'lakers.svg'};");
    await route.fulfill({response, body});
  });
  await page.route('**/assets/logos/lakers.svg*', route => route.fulfill({contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="200" height="200"><circle cx="5" cy="5" r="5" fill="#00ff00"/></svg>'}));
  await page.goto(server.url);
  await ready(page);
  await until(page, () => {
    const img = document.querySelector('[data-team="lakers"] .swatch img');
    return img && img.complete && img.naturalWidth > 0;
  }, null, 5000).catch(() => {});
  r.check(await page.evaluate(() => {
    const img = document.querySelector('[data-team="lakers"] .swatch img');
    return Boolean(img && img.naturalWidth);
  }), `${label}: logo does not show on the Lakers card`);
  for (const style of ['jersey', 'ticket', 'patch', 'card']) {
    await page.click(`[data-style="${style}"]`);
    await page.waitForTimeout(250);
    await page.evaluate(frame);
    // The test logo is pure green, a colour no frame uses.
    const green = await page.evaluate(() => {
      const c = document.querySelector('#preview');
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 40 && data[i + 1] > 215 && data[i + 2] < 40) n++;
      return n;
    });
    r.check(green > 50, `${label}: logo is missing from the ${style} style`);
    await shot(page, `edges-6-logo-${style}`);
  }
  await context.close();
}

// 7. Offline: after one visit the page opens with no connection, every module included.
if (engine === 'chromium') {
  const label = 'offline';
  const {context, page} = await open(browser, server.url, phones.android, r.problems, label);
  await until(page, () => navigator.serviceWorker && navigator.serviceWorker.controller, null, 10000, 'the service worker').catch(() => {});
  // A second visit lets the worker keep everything the fresh page names.
  await page.reload();
  await ready(page);
  await page.waitForTimeout(1000);
  const cached = await page.evaluate(async () => (await (await caches.open('hot-offline-v2')).keys()).map(request => request.url.replace(location.origin, '')));
  for (const name of ['app.js', 'teams.js', 'render.js', 'art.js', 'photo-date.js', 'dialog.js', 'foil.js', 'search.js', 'style.css', 'anton.woff2', 'graduate.woff2']) {
    r.check(cached.some(url => url.includes(name)), `${label}: ${name} is not kept for offline use`);
  }
  await context.setOffline(true);
  await page.reload();
  await until(page, () => window.hotAppReady === true, null, 10000).catch(() => {});
  r.check(await page.evaluate(() => window.hotAppReady === true), `${label}: the page does not start without a connection`);
  await context.close();
}

// 8. A phone photo the camera marked "turn a quarter" (EXIF orientation 6) comes out
// upright: left half red becomes the top, right half blue the bottom.
{
  const label = 'turned photo';
  const {context, page} = await open(browser, server.url, phones.iphone, r.problems, label);
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 200;
    c.height = 100;
    const x = c.getContext('2d');
    x.fillStyle = '#f00';
    x.fillRect(0, 0, 100, 100);
    x.fillStyle = '#00f';
    x.fillRect(100, 0, 100, 100);
    const jpeg = atob(c.toDataURL('image/jpeg', .95).split(',')[1]);
    const exif = '\xff\xe1\x00\x22Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01'
      + '\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00';
    return btoa(jpeg.slice(0, 2) + exif + jpeg.slice(2));
  });
  await choosePhoto(page, {name: 'IMG_0002.JPG', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64')});
  await page.click('[data-ratio="original"]');
  await page.evaluate(frame);
  const seen = await page.evaluate(() => {
    const c = document.querySelector('#preview');
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const g = copy.getContext('2d');
    g.drawImage(c, 0, 0);
    const at = (fx, fy) => Array.from(g.getImageData(Math.round(c.width * fx), Math.round(c.height * fy), 1, 1).data.slice(0, 3));
    return {tall: c.height > c.width, upper: at(.5, .35), lower: at(.5, .6)};
  });
  const red = rgb => rgb[0] > 200 && rgb[2] < 60;
  const blue = rgb => rgb[2] > 200 && rgb[0] < 60;
  r.check(seen.tall && red(seen.upper) && blue(seen.lower), `${label}: photo is not upright (${JSON.stringify(seen)})`);
  await context.close();
}

// 9. An older iPhone (iOS 13/14, or WeChat on one): no <dialog>, no file sharing, no
// pointer events, no replaceChildren or Blob arrayBuffer. The page still starts, the
// photo opens, and the result window offers a long press straight into Photos.
{
  const label = 'old iPhone';
  const device = Object.assign({}, phones.iphone, {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.2 Mobile/15E148 Safari/604.1',
  });
  const {context, page} = await open(browser, server.url, device, r.problems, label);
  await context.addInitScript(() => {
    if (window.HTMLDialogElement) {
      delete HTMLDialogElement.prototype.showModal;
      delete HTMLDialogElement.prototype.close;
      Object.defineProperty(HTMLDialogElement.prototype, 'open', {get() { return undefined; }, configurable: true});
    }
    delete Element.prototype.replaceChildren;
    delete Blob.prototype.arrayBuffer;
    delete Navigator.prototype.share;
    delete Navigator.prototype.canShare;
    delete window.PointerEvent;
  });
  await page.reload();
  await ready(page);
  await choosePhoto(page, await photo(page));
  await page.click('[data-ratio="1:1"]');
  await page.evaluate(frame);
  r.check(await page.isVisible('#crop-controls'), `${label}: crop buttons should work without pointer events`);
  r.check(!(await page.locator('#stage').getAttribute('class')).includes('can-drag'), `${label}: drag offered without pointer events`);
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').hasAttribute('open'), null, 15000, 'the result window');
  await until(page, () => document.querySelector('#result-image').src.startsWith('data:'), null, 5000, 'the picture').catch(() => {});
  const seen = await page.evaluate(() => ({
    title: document.querySelector('#result-title').textContent,
    data: document.querySelector('#result-image').src.startsWith('data:'),
    fixed: getComputedStyle(document.querySelector('#result')).position,
  }));
  r.check(/按住/.test(seen.title) && seen.data, `${label}: no long press into Photos (${seen.title})`);
  r.check(seen.fixed === 'fixed', `${label}: result window is not pinned to the screen (${seen.fixed})`);
  await shot(page, 'edges-9-old-iphone');
  await page.goBack();
  await until(page, () => !document.querySelector('#result').hasAttribute('open'), null, 3000).catch(() => {});
  r.check(!(await page.evaluate(() => document.querySelector('#result').hasAttribute('open'))), `${label}: Back did not close the result window`);
  await context.close();
}

// Editing during encoding must discard the stale result rather than hand it off.
{
  const label = 'edit during export';
  const {context, page} = await open(browser, server.url, phones.desktop, r.problems, label);
  await choosePhoto(page, await photo(page, 480, 640));
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...options) {
      encode.call(this, blob => { window.finishExport = () => callback(blob); }, ...options);
    };
  });
  await page.click('#bar-main');
  await until(page, () => Boolean(window.finishExport));
  await page.click('[data-style="ticket"]');
  await page.evaluate(() => { window.finishExport(); window.finishExport = null; });
  await until(page, () => document.querySelector('#bar-hint').textContent.includes('照片设置已修改'));
  r.check(!(await page.locator('#result').isVisible()), `${label}: stale JPEG opened a result window`);
  const warns = await page.evaluate(() => {
    const event = new Event('beforeunload', {cancelable: true});
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  r.check(warns, `${label}: discarding the stale JPEG cleared the current edit warning`);
  await page.click('#bar-main');
  await until(page, () => Boolean(window.finishExport));
  await page.evaluate(() => window.finishExport());
  await until(page, () => document.querySelector('#result').hasAttribute('open'));
  r.check((await page.locator('#download').getAttribute('download')).includes('-TICKET-'), `${label}: retry used the old style`);
  await context.close();
}

// Same-tab deep links update the selected character and both sides of the exported card.
{
  const label = 'versioned card';
  const url = server.url + '#card=16&team=luffy';
  const {context, page} = await open(browser, url, phones.desktop, r.problems, label);
  await page.evaluate(() => { location.hash = 'card=12&team=harry-potter'; });
  await until(page, () => document.querySelector('#teams button[aria-pressed=true]').dataset.team === 'harry-potter');
  await page.evaluate(() => { location.hash = 'card=42&team=pikachu&v=2'; });
  await until(page, () => document.querySelector('#draw-details').textContent.includes('对战版式'));
  r.check((await page.locator('#draw-link').getAttribute('href')) === '#card=42&team=pikachu&v=2', `${label}: share link does not include the selected ruleset`);
  await choosePhoto(page, await photo(page, 480, 640));
  await page.evaluate(() => {
    window.exportPrint = [];
    const fill = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (line, ...args) {
      if (this.canvas.width > 1600) window.exportPrint.push(String(line));
      return fill.call(this, line, ...args);
    };
  });
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').open);
  const print = await page.evaluate(() => window.exportPrint);
  r.check(print.filter(line => line === '183/300').length >= 2, `${label}: catalogue number missing on front or certificate back`);
  r.check(print.includes('08/75'), `${label}: edition serial missing`);
  r.check(print.some(line => line.includes('FAN-MADE')), `${label}: certificate missing its fan-made label`);
  await context.close();
}

// A card link stops steering the page once the choices move away from it, so a
// reload keeps the style picked since instead of going back to the linked card.
{
  const label = 'card link after a change';
  const {context, page} = await open(browser, server.url + '#card=16&team=luffy', phones.desktop, r.problems, label);
  await page.locator('#styles [data-style="jersey"]').click();
  await until(page, () => location.hash === '', null, 3000, 'the card link to leave the address');
  await page.waitForTimeout(500);
  await page.reload();
  await ready(page);
  r.check(await page.evaluate(() => document.querySelector('#styles [data-style="jersey"]').getAttribute('aria-pressed') === 'true'),
    `${label}: a reload went back to the linked card`);
  await context.close();
}

// A temporary error on the full artwork must not poison the current page.
{
  const label = 'artwork retry';
  const context = await browser.newContext();
  const page = await context.newPage();
  let requests = 0;
  await page.route('**/assets/logos/characters/onepiece/luffy.png?*', route => {
    requests++;
    return requests === 1 ? route.abort() : route.continue();
  });
  await page.goto(server.url + '#card=16&team=luffy');
  await ready(page);
  r.check(requests === 1, `${label}: expected one failed image request, got ${requests}`);
  await page.locator('#teams button[data-team="luffy-gear5"]').click();
  const loaded = page.waitForResponse(response => response.url().includes('/logos/characters/onepiece/luffy.png?'));
  await page.locator('#teams button[data-team="luffy"]').click();
  r.check((await loaded).ok(), `${label}: the full image failed again after reselecting Luffy`);
  await context.close();
}

// Verify older browsers' modal behavior with native dialog methods removed.
{
  const label = 'fallback dialog keyboard and background isolation';
  const context = await browser.newContext(phones.desktop);
  await context.addInitScript(() => {
    if (window.HTMLDialogElement) {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {value: undefined});
      Object.defineProperty(HTMLDialogElement.prototype, 'close', {value: undefined});
    }
  });
  const page = await context.newPage();
  await page.goto(server.url);
  await ready(page);
  await page.click('#help-open');
  r.check(await page.getAttribute('#help', 'aria-modal') === 'true', label + ': missing modal semantics');
  r.check(await page.evaluate(() => document.querySelector('main').hasAttribute('inert')), label + ': background not isolated');
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    r.check(await page.evaluate(() => document.querySelector('#help').contains(document.activeElement)), label + ': escaped focus');
  }
  await page.keyboard.press('Escape');
  r.check(await page.getAttribute('#help', 'open') === null, label + ': Escape did not close');
  r.check(await page.evaluate(() => document.activeElement.id === 'help-open' &&
    !document.querySelector('main').hasAttribute('inert')), label + ': focus and background not restored');
  await context.close();
}

// No browser download is guaranteed, even when the app's link was clicked.
{
  const label = 'cancelled download stays unconfirmed';
  const {context, page} = await open(browser, server.url, phones.desktop, r.problems, label);
  await choosePhoto(page, await photo(page));
  await page.click('#bar-main');
  await until(page, () => document.querySelector('#result').open, null, 15000, 'the result window');
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.evaluate(() => document.getElementById('download').addEventListener('click', event => event.preventDefault(), true));
  await page.click('#download');
  await page.waitForTimeout(200);
  r.check(!downloaded && !/已保存/.test(await page.textContent('#result-title')), label + ': falsely reported success');
  await page.click('#result-close');
  await until(page, () => /还没存好/.test(document.querySelector('#bar-hint').textContent),
    null, 3000, 'unsaved reminder after closing the dialog');
  r.check(/还没存好/.test(await page.textContent('#bar-hint')), label + ': lost unsaved state');
  await context.close();
}

await browser.close();
server.close();
r.finish();

if (engine === 'chromium') await import('./offline-browser.mjs');
