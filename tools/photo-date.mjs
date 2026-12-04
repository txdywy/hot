import assert from 'node:assert/strict';
import {photoDate, photoTurn, photoDimensions} from '../public/assets/photo-date.js';

// Minimal JPEG framing. EXIF has a nested DateTimeOriginal and an orientation.
function segment(tag, contents) {
  const header = Buffer.from([0xff, tag, (contents.length + 2) >>> 8, (contents.length + 2) & 0xff]);
  return Buffer.concat([header, contents]);
}
function exif(date, turn = 6, tag = 0x9003) {
  const block = Buffer.alloc(70);
  block.write('Exif');
  const i = 6;
  block.write('MM', i);
  block.writeUInt16BE(42, i + 2);
  block.writeUInt32BE(8, i + 4);
  block.writeUInt16BE(2, i + 8);
  block.writeUInt16BE(0x0112, i + 10);
  block.writeUInt16BE(3, i + 12);
  block.writeUInt32BE(1, i + 14);
  block.writeUInt16BE(turn, i + 18);
  block.writeUInt16BE(0x8769, i + 22);
  block.writeUInt16BE(4, i + 24);
  block.writeUInt32BE(1, i + 26);
  block.writeUInt32BE(38, i + 30);
  block.writeUInt16BE(1, i + 38);
  block.writeUInt16BE(tag, i + 40);
  block.writeUInt16BE(2, i + 42);
  block.writeUInt32BE(20, i + 44);
  block.writeUInt32BE(52, i + 48);
  block.write(date, i + 52);
  return segment(0xe1, block);
}
const start = Buffer.from([0xff, 0xd8]);
const end = Buffer.from([0xff, 0xd9]);
const padding = segment(0xed, Buffer.alloc(65533));
const photo = date => new Blob([start, padding, padding, padding, padding, padding, exif(date), end]);
assert.deepEqual(await photoDate(photo('2010:04:09')), {year: 2010, month: 4, day: 9});
assert.equal(await photoTurn(photo('2010:04:09')), 6);
assert.equal(await photoDate(photo('2010:02:31')), null);
assert.equal(await photoDate(new Blob([start, padding, end])), null);
console.log('JPEG EXIF beyond 256 KiB, orientation and invalid date: OK');

for (const tag of [0x0132, 0x9004]) {
  const edited = new Blob([start, exif('2010:04:09', 6, tag), end]);
  assert.equal(await photoDate(edited), null);
  assert.equal(await photoTurn(edited), 6);
}
const sof = Buffer.from([8, 0x17, 0x70, 0x1f, 0x40, 1, 1, 0x11, 0]);
assert.deepEqual(await photoDimensions(new Blob([start, padding, padding, segment(0xc2, sof), end])), {width: 8000, height: 6000});
const png = Buffer.from('89504e470d0a1a0a0000000d494844520000400000004000', 'hex');
assert.deepEqual(await photoDimensions(new Blob([png])), {width: 16384, height: 16384});
assert.deepEqual(await photoDimensions(new Blob([Buffer.from('47494638396140003000', 'hex')])), {width: 64, height: 48});
const webp = Buffer.alloc(30);
webp.write('RIFF'); webp.write('WEBPVP8X', 8);
webp[24] = 99; webp[27] = 79;
assert.deepEqual(await photoDimensions(new Blob([webp])), {width: 100, height: 80});
assert.equal(await photoDimensions(new Blob([start, end])), null);
console.log('Capture-date provenance and bounded pre-decode dimension probes: OK');
