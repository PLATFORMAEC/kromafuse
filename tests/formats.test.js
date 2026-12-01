// File-format writers round-tripped through independent decoders. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/shared/formats.js');
const UTIF = require('utif');
const A = require('ag-psd');
const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');

F.initAgPsdForNode(A);

const img = { width: 13, height: 7, data: new Uint8ClampedArray(13 * 7 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 29) % 256)) };
const expect = (gray, i, c) => (gray ? img.data[i] : img.data[i + c]);

for (const gray of [false, true]) {
  test(`TIFF ${gray ? 'gray' : 'RGB'} round-trips pixel-exact with 300 ppi`, () => {
    const t = F.tiff(img, { gray, dpi: 300 }), buf = t.buffer.slice(t.byteOffset, t.byteOffset + t.byteLength);
    const [ifd] = UTIF.decode(buf); UTIF.decodeImage(buf, ifd);
    const rgba = UTIF.toRGBA8(ifd);
    assert.equal(ifd.width, 13); assert.equal(ifd.height, 7);
    assert.equal(ifd.t277[0], gray ? 1 : 3, 'samples per pixel');
    assert.equal(ifd.t282[0], 300);
    for (let i = 0; i < img.data.length; i += 4) for (let c = 0; c < 3; c++) assert.equal(rgba[i + c], expect(gray, i, c));
  });

  test(`PSD ${gray ? 'gray' : 'RGB'} round-trips pixel-exact with 300 ppi`, () => {
    const p = A.readPsd(Buffer.from(F.psd(img, { gray, dpi: 300 })), { useImageData: true, skipLayerImageData: true });
    assert.equal(p.width, 13); assert.equal(p.height, 7);
    assert.equal(p.colorMode, gray ? 1 : 3);
    assert.equal(p.imageResources.resolutionInfo.horizontalResolution, 300);
    for (let i = 0; i < img.data.length; i += 4) for (let c = 0; c < 3; c++) assert.equal(p.imageData.data[i + c], expect(gray, i, c));
  });
}

test('PSD rejects images over 30,000 px', () => {
  assert.throws(() => F.psd({ width: 30001, height: 1, data: new Uint8ClampedArray(30001 * 4) }), /30,000/);
});

test('BMP: header, size, bottom-up BGR pixels, ppi', () => {
  const b = Buffer.from(F.bmp(img, { dpi: 300 }));
  assert.equal(b.toString('latin1', 0, 2), 'BM');
  assert.equal(b.readInt32LE(18), 13); assert.equal(b.readInt32LE(22), 7);
  assert.equal(b.readUInt32LE(2), b.length);
  assert.equal(Math.round(b.readInt32LE(38) * 0.0254), 300);
  const row = Math.ceil((13 * 3) / 4) * 4, o = 54 + 6 * row; // first source row is stored last
  assert.deepEqual([b[o], b[o + 1], b[o + 2]], [img.data[2], img.data[1], img.data[0]]);
});

test('JPEG DPI patch sets JFIF density and stays decodable', () => {
  const raw = { width: 13, height: 7, data: Buffer.from(img.data) };
  const j = Buffer.from(F.setJpegDpi(jpeg.encode(raw, 90).data, 240));
  assert.equal(j[13], 1); assert.equal((j[14] << 8) | j[15], 240); assert.equal((j[16] << 8) | j[17], 240);
  assert.equal(jpeg.decode(j).width, 13);
});

test('PNG DPI chunk has a valid CRC and correct density', () => {
  const p = new PNG({ width: 13, height: 7 }); Buffer.from(img.data).copy(p.data);
  const out = Buffer.from(F.setPngDpi(PNG.sync.write(p), 300));
  assert.equal(out.toString('latin1', 37, 41), 'pHYs');
  const back = PNG.sync.read(out); // pngjs verifies every chunk CRC
  assert.equal(back.width, 13);
  assert.equal(Math.round(out.readUInt32BE(41) * 0.0254), 300);
});

test('format registry: sniff identifies every writable format from real bytes', () => {
  const raw = { width: 13, height: 7, data: Buffer.from(img.data) };
  const p = new PNG({ width: 13, height: 7 }); raw.data.copy(p.data);
  const samples = {
    jpeg: jpeg.encode(raw, 90).data, png: PNG.sync.write(p), tiff: F.tiff(img), psd: F.psd(img), bmp: F.bmp(img),
    pdf: Buffer.from('%PDF-1.4\n'), webp: Buffer.from('RIFF\0\0\0\0WEBPVP8 '),
    isproj: Buffer.from('{"format":"kromafuse-project"}'),
  };
  for (const k of F.writableFormats()) assert.equal(F.sniff(samples[k]), k, k);
  assert.equal(F.sniff(Buffer.from('RIFF\0\0\0\0WAVEfmt ')), null, 'RIFF that is not WebP');
  assert.equal(F.sniff(Buffer.from('hello')), null);
});

test('format registry: extensions map both ways', () => {
  for (const k of F.writableFormats()) assert.equal(F.formatOfPath(`C:\\a.b\\photo.${F.FORMATS[k].ext.toUpperCase()}`), k);
  assert.equal(F.formatOfPath('x.jpeg'), 'jpeg');
  assert.equal(F.formatOfPath('x.tiff'), 'tiff');
  assert.equal(F.formatOfPath('x.kfproj'), 'isproj'); // Kromafuse project
  assert.equal(F.formatOfPath('old.isproj'), 'isproj'); // projects saved by Image Studio still open
  assert.equal(F.formatOfPath('noext'), null);
  assert.ok(F.readableExts().includes('psd') && !F.readableExts().includes('pdf'));
});

test('decodeTiff / decodePsd (shared by app and CLI) return exact pixels', () => {
  const t = F.decodeTiff(F.tiff(img), UTIF), p = F.decodePsd(F.psd(img), A);
  for (const d of [t, p]) {
    assert.equal(d.width, 13); assert.equal(d.height, 7);
    for (let i = 0; i < img.data.length; i += 4) for (let c = 0; c < 3; c++) assert.equal(d.data[i + c], img.data[i + c]);
  }
});

// ---------------- size guard (decompression bombs) ----------------
test('headerSize reads the real dimensions of every readable format without decoding', () => {
  const png = new PNG({ width: 13, height: 7 }); png.data = Buffer.from(img.data);
  const u8 = (a) => new Uint8Array(a);
  const gif = u8([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 13, 0, 7, 0, 0, 0, 0]);
  const webpX = u8(30); webpX.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]); webpX.set([12, 0, 0, 6, 0, 0], 24); // VP8X: 13 × 7
  const avif = u8(40); avif.set([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70]); avif.set([0x69, 0x73, 0x70, 0x65, 0, 0, 0, 0, 0, 0, 0, 13, 0, 0, 0, 7], 20);
  const cases = {
    png: PNG.sync.write(png), jpeg: jpeg.encode(img, 90).data, bmp: F.bmp(img), psd: F.psd(img), gif, webp: webpX, avif,
  };
  for (const [k, bytes] of Object.entries(cases)) assert.deepEqual(F.headerSize(u8(bytes)), { width: 13, height: 7 }, k);
  assert.equal(F.headerSize(F.tiff(img)), null, 'TIFF is checked after its directory is parsed');
});

test('oversized images are refused before any pixels are allocated (TIFF, PSD, PNG, JPEG)', () => {
  const W = 20000, tiny = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(200) };
  const t = F.tiff(tiny), tv = new DataView(t.buffer); tv.setUint32(8 + 2 + 8, W, true); tv.setUint32(8 + 2 + 12 + 8, W, true);
  const p = F.psd(tiny), pv = new DataView(p.buffer); pv.setUint32(14, W); pv.setUint32(18, W);
  const png = PNG.sync.write(Object.assign(new PNG({ width: 4, height: 4 }), { data: Buffer.alloc(64) }));
  png.writeUInt32BE(W, 16); png.writeUInt32BE(W, 20);
  const j = Buffer.from(jpeg.encode(tiny, 90).data), sof = j.indexOf(Buffer.from([0xff, 0xc0]));
  j.writeUInt16BE(W, sof + 5); j.writeUInt16BE(W, sof + 7);
  const msg = /20,000 × 20,000 px \(400 MP\)/;
  const t0 = Date.now();
  assert.throws(() => F.decodeTiff(t, UTIF), msg);
  assert.throws(() => F.decodePsd(p, A), msg);
  assert.throws(() => F.decodePsdLayers(p, A), msg);
  assert.throws(() => F.checkHeader(new Uint8Array(png)), msg);
  assert.throws(() => F.checkHeader(new Uint8Array(j)), msg);
  assert.ok(Date.now() - t0 < 1000, 'refused at once, not after decoding');
});

test('checkFileSize: files over 1 GB (or a lower device cap) are refused with their size in MB', () => {
  assert.equal(F.LIMITS.fileBytes, 1024 * 1024 * 1024);
  assert.doesNotThrow(() => F.checkFileSize(600 * 1024 * 1024)); // a 600 MB layered PSD opens
  assert.doesNotThrow(() => F.checkFileSize(F.LIMITS.fileBytes));
  assert.throws(() => F.checkFileSize(5 * 1024 * 1024 * 1024), /the file is 5,120 MB\. .* opens files up to 1,024 MB, because/);
  assert.throws(() => F.checkFileSize(300 * 1024 * 1024, 256 * 1024 * 1024), /up to 256 MB on this device/);
});

test('checkHeader works on just the first bytes of a file (what the app reads before loading the rest)', () => {
  const big = PNG.sync.write(Object.assign(new PNG({ width: 4, height: 4 }), { data: Buffer.alloc(64) }));
  big.writeUInt32BE(20000, 16); big.writeUInt32BE(20000, 20);
  assert.throws(() => F.checkHeader(new Uint8Array(big.subarray(0, 64))), /400 MP/);
  const j = jpeg.encode(img, 90).data;
  assert.deepEqual(F.headerSize(new Uint8Array(j.subarray(0, Math.min(j.length, 2 * 1024 * 1024)))), { width: 13, height: 7 });
});

test('checkSize: limits are 120 MP and 30,000 px per side; nonsense sizes are refused', () => {
  assert.doesNotThrow(() => F.checkSize(11648, 8736)); // 100 MP medium format
  assert.doesNotThrow(() => F.checkSize(30000, 4000)); // long panorama
  assert.throws(() => F.checkSize(30001, 100), /30,000 px per side/);
  assert.throws(() => F.checkSize(12000, 10001), /120 MP/);
  for (const bad of [[0, 5], [-1, 5], [NaN, 5], [Infinity, 5]]) assert.throws(() => F.checkSize(...bad), /no valid image size/);
});

test('escapeHtml escapes markup', () => {
  assert.equal(F.escapeHtml('<b>"A&B"</b>'), '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;');
});

// ---------------- crafted TIFFs (from the 2026-12-01 red-team probes) ----------------
// A minimal little-endian TIFF: one strip, the given tags, then the strip bytes.
function tinyTiff(W, H, tags, strip) {
  const n = tags.length + 4, ifd = 8, dataOff = ifd + 2 + n * 12 + 4, buf = Buffer.alloc(dataOff + strip.length);
  buf.write('II', 0); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(ifd, 4); buf.writeUInt16LE(n, ifd);
  let p = ifd + 2; const e = (t, ty, c, v) => { buf.writeUInt16LE(t, p); buf.writeUInt16LE(ty, p + 2); buf.writeUInt32LE(c, p + 4); ty === 3 ? buf.writeUInt16LE(v, p + 8) : buf.writeUInt32LE(v, p + 8); p += 12; };
  const all = [[256, 4, 1, W], [257, 4, 1, H], ...tags, [273, 4, 1, dataOff], [279, 4, 1, strip.length]].sort((a, b) => a[0] - b[0]);
  all.slice(0, n).forEach((t) => e(...t)); buf.writeUInt32LE(0, p); strip.copy(buf, dataOff);
  return new Uint8Array(buf);
}
test('TIFF: a deflate strip that inflates far beyond the image size is refused, not decoded into gigabytes', () => {
  const zlib = require('zlib');
  const bomb = tinyTiff(100, 100, [[258, 3, 1, 8], [259, 3, 1, 8], [262, 3, 1, 1], [277, 3, 1, 1], [278, 4, 1, 100]], zlib.deflateSync(Buffer.alloc(64 * 1048576)));
  const before = process.memoryUsage().arrayBuffers;
  assert.throws(() => F.decodeTiff(bomb, UTIF), /compressed data larger than its image/);
  assert.ok(process.memoryUsage().arrayBuffers - before < 32 * 1048576, 'did not inflate the whole bomb');
  // An honest deflate TIFF still decodes exactly.
  const px = Buffer.from(Array.from({ length: 16 }, (_, i) => i * 15));
  const ok = F.decodeTiff(tinyTiff(4, 4, [[258, 3, 1, 8], [259, 3, 1, 8], [262, 3, 1, 1], [277, 3, 1, 1], [278, 4, 1, 4]], zlib.deflateSync(px)), UTIF);
  assert.equal(ok.width, 4); assert.equal(ok.data[4 * 5], px[5]);
});
test('TIFF: an absurd BitsPerSample layout (8 samples × 32 bits) is refused before allocating', () => {
  const t = tinyTiff(10000, 10000, [[258, 3, 8, 32], [259, 3, 1, 1], [262, 3, 1, 2], [277, 3, 1, 8], [278, 4, 1, 10000]], Buffer.alloc(4));
  assert.throws(() => F.decodeTiff(t, UTIF), /unsupported sample layout/);
});
