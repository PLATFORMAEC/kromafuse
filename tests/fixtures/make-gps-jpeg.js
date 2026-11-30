// A JPEG that carries camera metadata a user would not want to publish: an EXIF block with Make/Model,
// a DateTimeOriginal-style date, an artist name and a GPS position. Used to prove that exports drop it.
//   gpsJpeg() → Buffer      MARKERS: strings that must never appear in an exported file
const jpeg = require('jpeg-js');

const MARKERS = ['Exif\0\0', 'LeakyCam', 'SECRET-ARTIST', 'GPS-TEST-2026'];

function exifBlock() {
  // Little-endian TIFF structure: IFD0 (Make, Model, Artist, DateTime, GPS pointer) → GPS IFD (lat/lon N/E + datestamp).
  const ascii = (s) => Buffer.from(s + '\0', 'latin1');
  const strs = { make: ascii('LeakyCam'), model: ascii('LeakyCam Model 9'), artist: ascii('SECRET-ARTIST'), date: ascii('2026:01:02 03:04:05'), gpsDate: ascii('GPS-TEST-2026') };
  const ifd0Count = 5, gpsCount = 5;
  const ifd0 = 8, ifd0Len = 2 + ifd0Count * 12 + 4, gps = ifd0 + ifd0Len, gpsLen = 2 + gpsCount * 12 + 4;
  let data = gps + gpsLen;
  const at = {}; for (const [k, b] of Object.entries(strs)) { at[k] = data; data += b.length; }
  const lat = data; data += 24; const lon = data; data += 24;
  const t = Buffer.alloc(data);
  t.write('II', 0, 'latin1'); t.writeUInt16LE(42, 2); t.writeUInt32LE(ifd0, 4);
  let p;
  const entry = (tag, type, count, value) => { t.writeUInt16LE(tag, p); t.writeUInt16LE(type, p + 2); t.writeUInt32LE(count, p + 4); t.writeUInt32LE(value, p + 8); p += 12; };
  t.writeUInt16LE(ifd0Count, ifd0); p = ifd0 + 2;
  entry(0x010f, 2, strs.make.length, at.make);      // Make
  entry(0x0110, 2, strs.model.length, at.model);    // Model
  entry(0x0132, 2, strs.date.length, at.date);      // DateTime
  entry(0x013b, 2, strs.artist.length, at.artist);  // Artist
  entry(0x8825, 4, 1, gps);                         // GPSInfo IFD pointer
  t.writeUInt32LE(0, p);
  t.writeUInt16LE(gpsCount, gps); p = gps + 2;
  const ref = (tag, ch) => { t.writeUInt16LE(tag, p); t.writeUInt16LE(2, p + 2); t.writeUInt32LE(2, p + 4); t.write(ch + '\0', p + 8, 'latin1'); p += 12; };
  ref(0x0001, 'N'); entry(0x0002, 5, 3, lat);       // GPSLatitudeRef / GPSLatitude
  ref(0x0003, 'E'); entry(0x0004, 5, 3, lon);       // GPSLongitudeRef / GPSLongitude
  entry(0x001d, 2, strs.gpsDate.length, at.gpsDate); // GPSDateStamp (marker text)
  t.writeUInt32LE(0, p);
  for (const [k, b] of Object.entries(strs)) b.copy(t, at[k]);
  [[31, 1], [30, 1], [1234, 100]].forEach(([n, d], i) => { t.writeUInt32LE(n, lat + i * 8); t.writeUInt32LE(d, lat + i * 8 + 4); });
  [[34, 1], [27, 1], [5678, 100]].forEach(([n, d], i) => { t.writeUInt32LE(n, lon + i * 8); t.writeUInt32LE(d, lon + i * 8 + 4); });
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const seg = Buffer.alloc(4); seg.writeUInt16BE(0xffe1, 0); seg.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([seg, body]);
}

function gpsJpeg(W = 160, H = 120) {
  const d = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) { const x = i % W, y = (i / W) | 0; d[i * 4] = x * 1.5; d[i * 4 + 1] = y * 2; d[i * 4 + 2] = 128; d[i * 4 + 3] = 255; }
  const plain = jpeg.encode({ width: W, height: H, data: d }, 90).data;
  return Buffer.concat([plain.subarray(0, 2), exifBlock(), plain.subarray(2)]); // SOI, APP1 Exif, rest
}

// GPS latitude (degrees) read back from a JPEG's EXIF, or null — proves the fixture really carries GPS.
function readGpsLatitude(buf) {
  const i = buf.indexOf(Buffer.from('Exif\0\0', 'latin1'));
  if (i < 0) return null;
  const t = buf.subarray(i + 6), ifd0 = t.readUInt32LE(4);
  let gps = null;
  for (let k = 0, n = t.readUInt16LE(ifd0); k < n; k++) { const e = ifd0 + 2 + k * 12; if (t.readUInt16LE(e) === 0x8825) gps = t.readUInt32LE(e + 8); }
  if (gps === null) return null;
  for (let k = 0, n = t.readUInt16LE(gps); k < n; k++) {
    const e = gps + 2 + k * 12;
    if (t.readUInt16LE(e) === 0x0002) { const o = t.readUInt32LE(e + 8), r = (j) => t.readUInt32LE(o + j * 8) / t.readUInt32LE(o + j * 8 + 4); return r(0) + r(1) / 60 + r(2) / 3600; }
  }
  return null;
}

// Which MARKERS (if any) a file still contains.
const leaks = (buf) => MARKERS.filter((m) => Buffer.from(buf).includes(Buffer.from(m, 'latin1')));

module.exports = { gpsJpeg, readGpsLatitude, leaks, MARKERS };
