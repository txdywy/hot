// The size limit on photos: every phone's own camera modes must open, and only
// pictures too big to decode are refused. Runs the real check from app.js.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';

const app = await readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
const limits = app.match(/^const max(?:Import|Jpeg)Pixels = \d+;$/gm);
assert.equal(limits.length, 2, 'the photo size limits moved');
const check = app.slice(app.indexOf('function checkImportDimensions('), app.indexOf('async function readPhoto('));
const context = createContext({});
runInContext(limits.join('\n') + check + 'this.check = checkImportDimensions;', context);
const opens = (width, height, file) => {
  try {
    context.check(width, height, file);
    return true;
  } catch (error) {
    assert.equal(error.name, 'TooManyPixels');
    return false;
  }
};
const jpeg = {type: 'image/jpeg', name: 'IMG.JPG'};
const png = {type: 'image/png', name: 'a.png'};
assert.ok(opens(8064, 6048, {type: 'image/heic'}), '48 MP iPhone HEIC');
assert.ok(opens(8192, 6144, jpeg), '50 MP Android photo');
assert.ok(opens(9248, 6936, jpeg), '64 MP Android photo');
assert.ok(opens(12000, 9000, jpeg), '108 MP Android photo');
assert.ok(opens(12000, 9000, {type: '', name: 'IMG_1.jpg'}), 'a JPEG without a type');
assert.ok(!opens(12000, 9000, png), 'a 108 MP PNG is decoded whole');
assert.ok(!opens(30000, 30000, jpeg), 'a decompression bomb');
console.log('Photo size limits fit 48, 50, 64 and 108-megapixel phone cameras: OK');
