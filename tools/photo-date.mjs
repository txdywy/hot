import assert from 'node:assert/strict';
import {photoDate, photoTurn} from '../public/assets/photo-date.js';

// Minimal JPEG framing. EXIF has a nested DateTimeOriginal and an orientation.
function segment(tag, contents) {
  const header = Buffer.from([0xff, tag, (contents.length + 2) >>> 8, (contents.length + 2) & 0xff]);
  return Buffer.concat([header, contents]);
}
function exif(date, turn = 6) {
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
  block.writeUInt16BE(0x9003, i + 40);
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
