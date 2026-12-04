// The day a photo was taken, from its EXIF data. Walk JPEG markers by length and
// read only EXIF segments, even beyond 256 KiB. For other formats the fallback
// scan stays bounded, so 'not found' does not prove metadata is absent.
// The date is the camera's local day, kept as plain numbers: turning it into a Date
// would shift it by the time zone and could move it to the day before.
const scanBytes = 256 * 1024;

function readDate(view, start, little, entry) {
  const count = view.getUint32(entry + 4, little);
  if (view.getUint16(entry + 2, little) !== 2 || count < 10) return null;
  const at = start + view.getUint32(entry + 8, little);
  let text = '';
  for (let i = 0; i < 10; i++) text += String.fromCharCode(view.getUint8(at + i));
  const match = /^(\d{4})[:\-](\d{2})[:\-](\d{2})$/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Cameras without a set clock write 0000:00:00 or the 1970s.
  if (year < 1980 || year > new Date().getFullYear() + 1 || month < 1 || month > 12 || day < 1 || day > new Date(year, month, 0).getDate()) return null;
  return {year, month, day};
}

// Only DateTimeOriginal describes capture. Digitizing/editing can happen years later.
function readTiff(view, start) {
  const order = view.getUint16(start);
  const little = order === 0x4949;
  if ((!little && order !== 0x4d4d) || view.getUint16(start + 2, little) !== 42) return null;
  const found = {};
  const walk = offset => {
    const at = start + offset;
    const count = view.getUint16(at, little);
    if (count > 500) return 0;
    let exif = 0;
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12;
      const tag = view.getUint16(entry, little);
      if (tag === 0x8769) exif = view.getUint32(entry + 8, little);
      else if (tag === 0x0112 && view.getUint16(entry + 2, little) === 3) found.turn = view.getUint16(entry + 8, little);
      else if (tag === 0x9003) found.date = readDate(view, start, little, entry);
    }
    return exif;
  };
  const exif = walk(view.getUint32(start + 4, little));
  if (exif) walk(exif);
  return {date: found.date || null, turn: found.turn || 1};
}

// iOS 12 and 13 have no Blob arrayBuffer; FileReader works everywhere.
function readSlice(file, start, end) {
  const part = file.slice(start, end);
  if (part.arrayBuffer) return part.arrayBuffer(); // old-ok: checked on the line itself
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(part);
  });
}

export function readStart(file, size = scanBytes) {
  return readSlice(file, 0, size);
}

// Scan just the marker headers and APP1 EXIF data. A segment length includes the
// two length bytes; all other segment bodies can be skipped without reading.
async function jpegFacts(file, buffer, facts) {
  let window = new Uint8Array(buffer);
  let start = 0;
  const at = i => window[i - start];
  let i = 2;
  for (let count = 0; count < 4096 && i + 1 < file.size; count++) {
    if (i < start || i + 12 > start + window.length) {
      window = new Uint8Array(await readSlice(file, i, Math.min(file.size, i + 65536)));
      start = i;
    }
    if (at(i++) !== 0xff) break;
    const marker = at(i);
    if (marker === 0xff) continue; // Padding: stay on the next prefix byte.
    i++;
    if (marker === 0xda || marker === 0xd9 || marker === 0x00 || marker === undefined) break;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    const length = (at(i) << 8) + at(i + 1);
    if (length < 2 || i + length > file.size) break;
    if (marker === 0xe1 && length >= 16 && at(i + 2) === 0x45 && at(i + 3) === 0x78
        && at(i + 4) === 0x69 && at(i + 5) === 0x66 && at(i + 6) === 0 && at(i + 7) === 0) {
      try {
        const data = i + length <= start + window.length
          ? new DataView(window.buffer, i + 8 - start, length - 8)
          : new DataView(await readSlice(file, i + 8, i + length));
        const found = readTiff(data, 0);
        if (found) {
          if (found.turn > 1 && facts.turn === 1) facts.turn = found.turn;
          if (found.date) {
            facts.date = found.date;
            break;
          }
        }
      } catch {
        // A malformed EXIF segment must not prevent inspecting a later one.
      }
    }
    i += length;
  }
  return facts;
}

// Finds the TIFF metadata and reads date and EXIF orientation (1 to 8).
async function photoFacts(file) {
  const facts = {date: null, turn: 1};
  try {
    const buffer = await readStart(file);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await jpegFacts(file, buffer, facts);
    for (let i = 0; i + 8 < bytes.length; i++) {
      // "II*\0" or "MM\0*": the start of a TIFF block.
      const tiff = (bytes[i] === 0x49 && bytes[i + 1] === 0x49 && bytes[i + 2] === 42 && bytes[i + 3] === 0)
        || (bytes[i] === 0x4d && bytes[i + 1] === 0x4d && bytes[i + 2] === 0 && bytes[i + 3] === 42);
      if (!tiff) continue;
      try {
        const found = readTiff(view, i);
        if (!found) continue;
        if (found.turn > 1 && facts.turn === 1) facts.turn = found.turn;
        if (found.date) {
          facts.date = found.date;
          break;
        }
      } catch {
        // A stray match, or a block cut off at the end of what was read: look further.
      }
    }
  } catch {
    // Reading the file failed; the caller falls back to today and upright.
  }
  return facts;
}

export async function photoDate(file) {
  return (await photoFacts(file)).date;
}

// How the camera says the photo should be turned: 1 upright, 3 upside down,
// 6 and 8 a quarter turn, 2/4/5/7 the same mirrored.
export async function photoTurn(file) {
  const turn = (await photoFacts(file)).turn;
  return turn >= 1 && turn <= 8 ? turn : 1;
}

// Probe common formats without asking the browser to decode their pixels first.
// Unknown formats (including HEIC on native Safari) still use the post-load cap.
export async function photoDimensions(file) {
  try {
    let bytes = new Uint8Array(await readStart(file, 65536));
    const v = new DataView(bytes.buffer);
    const four = i => String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    const dims = (width, height) => width > 0 && height > 0 ? {width, height} : null;
    if (bytes.length >= 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a && four(12) === 'IHDR') {
      return dims(v.getUint32(16), v.getUint32(20));
    }
    if (bytes.length >= 10 && (four(0) === 'GIF8') && (bytes[4] === 55 || bytes[4] === 57) && bytes[5] === 97) {
      return dims(v.getUint16(6, true), v.getUint16(8, true));
    }
    if (bytes.length >= 30 && four(0) === 'RIFF' && four(8) === 'WEBP') {
      const type = four(12);
      if (type === 'VP8X') {
        const n = i => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16);
        return dims(n(24) + 1, n(27) + 1);
      }
      if (type === 'VP8L' && bytes[20] === 0x2f) {
        const bits = v.getUint32(21, true);
        return dims((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      if (type === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
        return dims(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
      }
    }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let start = 0;
    const at = i => bytes[i - start];
    let i = 2;
    for (let count = 0; count < 4096 && i + 1 < file.size; count++) {
      if (i + 12 > start + bytes.length) {
        bytes = new Uint8Array(await readSlice(file, i, Math.min(file.size, i + 65536)));
        start = i;
      }
      if (at(i++) !== 0xff) return null;
      const marker = at(i);
      if (marker === 0xff) continue;
      i++;
      if (marker === 0xda || marker === 0xd9 || marker === 0 || marker === undefined) return null;
      if (marker === 0xd8 || marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = (at(i) << 8) + at(i + 1);
      if (length < 2 || i + length > file.size) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && length >= 8) {
        return dims((at(i + 5) << 8) + at(i + 6), (at(i + 3) << 8) + at(i + 4));
      }
      i += length;
    }
  } catch {
    // A failed/truncated header probe does not prevent the usual decode error.
  }
  return null;
}
