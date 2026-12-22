import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';

// Run the real export control flow with deterministic delays, without painting.
const app = await readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
const exportCode = app.slice(app.indexOf('async function exportPhoto()'), app.indexOf("download.addEventListener('click'"));
for (const change of ['logos', 'encode', 'stable']) {
  let ready, encoding, paints = 0, downloads = 0, problems = 0;
  const ctx = createContext({
    own: true, reading: false, exporting: false, image: {}, updateBar() {},
    importVersion: 1, editRevision: 1, state: {team: {id: 'a'}, style: 'jersey'},
    words: () => ({name: 'original'}), exportName: () => 'test.jpg',
    document: {createElement: () => ({})},
    fontsForSaving: () => new Promise(resolve => { ready = resolve; }), logoReady: async () => null,
    nextPaint: async () => {}, windowShape: () => [1, 1], paint: () => paints++,
    layout() {}, exportLayout() {}, exportEdge: 1, exportPixels: 1, logos: {}, logoFor() {},
    encode: () => new Promise(resolve => { encoding = resolve; }),
    sharePending: false, holdToSave: () => false, clearResult() {},
    URL, File, Blob, $: () => ({}),
    download: {click: () => downloads++}, problem: null, showResult() {}, rememberTeam() {},
    showProblem: () => problems++, savesDirectly: () => true,
  });
  runInContext(exportCode, ctx);
  const work = ctx.exportPhoto();
  if (change === 'logos') ctx.editRevision++;
  ready();
  if (change !== 'logos') {
    while (!encoding) await new Promise(resolve => setImmediate(resolve));
    if (change === 'encode') ctx.editRevision++;
    encoding(new Blob(['test'], {type: 'image/jpeg'}));
  }
  await work;
  assert.equal(paints, change === 'logos' ? 0 : 1);
  assert.equal(downloads, change === 'stable' ? 1 : 0);
  assert.equal(problems, change === 'stable' ? 0 : 1);
  assert.equal(ctx.exporting, false);
}
console.log('Export cancellation before and after encoding; stable save still works: OK');
