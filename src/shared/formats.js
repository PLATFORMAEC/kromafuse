/*
 * File writers that browsers can't produce natively, plus print-resolution (DPI) tagging.
 * Works in the app (window.ImageFormats) and in Node (require). Input: { width, height, data: RGBA }.
 *   tiff(img, {gray, dpi})  baseline uncompressed TIFF, RGB or 8-bit grayscale, with resolution tags
 *   psd(img,  {gray, dpi})  flattened Photoshop document (opens in Photoshop/Affinity/GIMP)
 *   encodePsdLayers(doc, agPsd, {ppi})  layered Photoshop document (names, offsets, opacity, blend, visibility)
 *   decodePsdLayers(bytes, agPsd)       the layers of a PSD (falls back to its flattened composite)
 *   bmp(img,  {dpi})        24-bit Windows bitmap
 *   setJpegDpi(bytes, dpi)  patch the JFIF density of a JPEG
 *   setPngDpi(bytes, dpi)   insert a pHYs chunk into a PNG
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./product.js'));
  else root.ImageFormats = factory(root.ImageProduct);
})(typeof self !== 'undefined' ? self : this, function (product) {
  'use strict';

  // ---------------- TIFF ----------------
  function tiff(img, opts = {}) {
    const { width: w, height: h, data } = img, spp = opts.gray ? 1 : 3, dpi = Math.round(opts.dpi || 300);
    const n = 13, ifdOff = 8, ifdLen = 2 + n * 12 + 4;
    let extra = ifdOff + ifdLen;
    const bpsOff = extra; if (spp === 3) extra += 6;
    const xresOff = extra; extra += 8;
    const yresOff = extra; extra += 8;
    const dataOff = extra, dataLen = w * h * spp;
    const buf = new ArrayBuffer(dataOff + dataLen), v = new DataView(buf), u8 = new Uint8Array(buf);
    v.setUint16(0, 0x4949, true); v.setUint16(2, 42, true); v.setUint32(4, ifdOff, true);
    v.setUint16(ifdOff, n, true);
    let p = ifdOff + 2;
    const entry = (tag, type, count, value) => {
      v.setUint16(p, tag, true); v.setUint16(p + 2, type, true); v.setUint32(p + 4, count, true);
      if (type === 3 && count === 1) v.setUint16(p + 8, value, true); else v.setUint32(p + 8, value, true);
      p += 12;
    };
    entry(256, 4, 1, w);                                   // ImageWidth
    entry(257, 4, 1, h);                                   // ImageLength
    entry(258, 3, spp, spp === 3 ? bpsOff : 8);            // BitsPerSample
    entry(259, 3, 1, 1);                                   // Compression: none
    entry(262, 3, 1, spp === 3 ? 2 : 1);                   // Photometric: RGB / BlackIsZero
    entry(273, 4, 1, dataOff);                             // StripOffsets
    entry(277, 3, 1, spp);                                 // SamplesPerPixel
    entry(278, 4, 1, h);                                   // RowsPerStrip
    entry(279, 4, 1, dataLen);                             // StripByteCounts
    entry(282, 5, 1, xresOff);                             // XResolution
    entry(283, 5, 1, yresOff);                             // YResolution
    entry(284, 3, 1, 1);                                   // PlanarConfiguration: chunky
    entry(296, 3, 1, 2);                                   // ResolutionUnit: inch
    v.setUint32(p, 0, true);                               // no next IFD
    if (spp === 3) for (let i = 0; i < 3; i++) v.setUint16(bpsOff + i * 2, 8, true);
    v.setUint32(xresOff, dpi, true); v.setUint32(xresOff + 4, 1, true);
    v.setUint32(yresOff, dpi, true); v.setUint32(yresOff + 4, 1, true);
    let o = dataOff;
    if (spp === 1) for (let i = 0; i < data.length; i += 4) u8[o++] = data[i];
    else for (let i = 0; i < data.length; i += 4) { u8[o++] = data[i]; u8[o++] = data[i + 1]; u8[o++] = data[i + 2]; }
    return u8;
  }

  // ---------------- PSD (flattened, raw) ----------------
  function psd(img, opts = {}) {
    const { width: w, height: h, data } = img, ch = opts.gray ? 1 : 3, dpi = opts.dpi || 300;
    if (w > 30000 || h > 30000) throw new Error('PSD is limited to 30,000 px per side');
    const resLen = 4 + 2 + 2 + 4 + 16; // ResolutionInfo (0x03ED)
    const size = 26 + 4 + 4 + resLen + 4 + 2 + w * h * ch;
    const buf = new ArrayBuffer(size), v = new DataView(buf), u8 = new Uint8Array(buf);
    let p = 0;
    const str = (s) => { for (const c of s) u8[p++] = c.charCodeAt(0); };
    str('8BPS'); v.setUint16(p, 1); p += 2; p += 6;                // signature, version, reserved
    v.setUint16(p, ch); p += 2; v.setUint32(p, h); p += 4; v.setUint32(p, w); p += 4;
    v.setUint16(p, 8); p += 2; v.setUint16(p, ch === 1 ? 1 : 3); p += 2; // depth, mode (1 gray, 3 RGB)
    v.setUint32(p, 0); p += 4;                                     // color mode data
    v.setUint32(p, resLen); p += 4;                                // image resources
    str('8BIM'); v.setUint16(p, 0x03ed); p += 2; p += 2;           // id + empty padded name
    v.setUint32(p, 16); p += 4;
    const fixed = Math.round(dpi * 65536);
    v.setUint32(p, fixed); v.setUint16(p + 4, 1); v.setUint16(p + 6, 1);
    v.setUint32(p + 8, fixed); v.setUint16(p + 12, 1); v.setUint16(p + 14, 1); p += 16;
    v.setUint32(p, 0); p += 4;                                     // layer & mask info: none
    v.setUint16(p, 0); p += 2;                                     // image data: raw
    const plane = w * h;
    for (let c = 0; c < ch; c++) {
      let o = p + c * plane;
      for (let i = c; i < data.length; i += 4) u8[o++] = data[i];
    }
    return u8;
  }

  // ---------------- BMP (24-bit) ----------------
  function bmp(img, opts = {}) {
    const { width: w, height: h, data } = img, row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h;
    const ppm = Math.round((opts.dpi || 300) / 0.0254);
    const buf = new ArrayBuffer(size), v = new DataView(buf), u8 = new Uint8Array(buf);
    u8[0] = 0x42; u8[1] = 0x4d; v.setUint32(2, size, true); v.setUint32(10, 54, true);
    v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true);
    v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, row * h, true);
    v.setInt32(38, ppm, true); v.setInt32(42, ppm, true);
    for (let y = 0; y < h; y++) {
      let o = 54 + (h - 1 - y) * row, s = y * w * 4;
      for (let x = 0; x < w; x++, s += 4) { u8[o++] = data[s + 2]; u8[o++] = data[s + 1]; u8[o++] = data[s]; }
    }
    return u8;
  }

  // ---------------- DPI tagging ----------------
  function setJpegDpi(bytes, dpi) {
    const b = new Uint8Array(bytes);
    // FFD8 FFE0 len 'JFIF\0' ver(2) units(1) Xdensity(2) Ydensity(2)
    if (b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46 && b[8] === 0x49 && b[9] === 0x46) {
      const d = Math.round(dpi);
      b[13] = 1; b[14] = d >> 8; b[15] = d & 255; b[16] = d >> 8; b[17] = d & 255;
    }
    return b;
  }
  let crcTable = null;
  function crc32(u8, start, end) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
    }
    let c = 0xffffffff;
    for (let i = start; i < end; i++) c = crcTable[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function setPngDpi(bytes, dpi) {
    const b = new Uint8Array(bytes), ihdrEnd = 8 + 4 + 4 + 13 + 4;
    const chunk = new Uint8Array(21), v = new DataView(chunk.buffer), ppm = Math.round(dpi / 0.0254);
    v.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); // 'pHYs'
    v.setUint32(8, ppm); v.setUint32(12, ppm); chunk[16] = 1;
    v.setUint32(17, crc32(chunk, 4, 17));
    const out = new Uint8Array(b.length + 21);
    out.set(b.subarray(0, ihdrEnd)); out.set(chunk, ihdrEnd); out.set(b.subarray(ihdrEnd), ihdrEnd + 21);
    return out;
  }

  // ---------------- format registry (the single list of formats for app, menus, CLI and tests) ----------------
  // read: the app can open it · write: Save As offers it · magic: leading bytes used by sniff()
  const FORMATS = {
    jpeg: { ext: 'jpg', aliases: ['jpeg'], label: 'JPEG', mime: 'image/jpeg', read: true, write: true, lossy: true, magic: [0xff, 0xd8] },
    png: { ext: 'png', label: 'PNG', mime: 'image/png', read: true, write: true, alpha: true, magic: [0x89, 0x50, 0x4e, 0x47] },
    tiff: { ext: 'tif', aliases: ['tiff'], label: 'TIFF', mime: 'image/tiff', read: true, write: true },               // II*\0 or MM\0* (see sniff)
    psd: { ext: 'psd', label: 'Photoshop PSD', mime: 'image/vnd.adobe.photoshop', read: true, write: true, magic: [0x38, 0x42, 0x50, 0x53] },
    pdf: { ext: 'pdf', label: 'PDF', mime: 'application/pdf', write: true, magic: [0x25, 0x50, 0x44, 0x46] },
    webp: { ext: 'webp', label: 'WebP', mime: 'image/webp', read: true, write: true, lossy: true, alpha: true, magic: [0x52, 0x49, 0x46, 0x46] }, // RIFF…WEBP
    bmp: { ext: 'bmp', label: 'BMP', mime: 'image/bmp', read: true, write: true, magic: [0x42, 0x4d] },
    gif: { ext: 'gif', label: 'GIF', mime: 'image/gif', read: true, magic: [0x47, 0x49, 0x46] },
    avif: { ext: 'avif', label: 'AVIF', mime: 'image/avif', read: true },
    // Kromafuse project (.kfproj; .isproj from Image Studio): JSON layer document with embedded PNG pixels (see layers.js toProject/readProject)
    isproj: { ext: 'kfproj', aliases: ['isproj'], label: `${product.name} Project`, mime: 'application/json', read: true, write: true, project: true, alpha: true, magic: [0x7b] },
  };
  const extsOf = (id) => [FORMATS[id].ext, ...(FORMATS[id].aliases || [])];
  const readableExts = () => Object.keys(FORMATS).filter((k) => FORMATS[k].read).flatMap(extsOf);
  const writableFormats = () => Object.keys(FORMATS).filter((k) => FORMATS[k].write);
  function formatOfPath(p) {
    const e = ((String(p).match(/\.([^.\\/]+)$/) || [])[1] || '').toLowerCase();
    return Object.keys(FORMATS).find((k) => extsOf(k).includes(e)) || null;
  }
  // Identify a file by its leading bytes; null if unknown.
  function sniff(bytes) {
    const b = bytes;
    if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42 && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 42)) return 'tiff';
    for (const [k, f] of Object.entries(FORMATS)) {
      if (f.magic && f.magic.every((m, i) => b[i] === m)) {
        if (k === 'webp' && String.fromCharCode(b[8], b[9], b[10], b[11]) !== 'WEBP') continue;
        return k;
      }
    }
    return null;
  }

  // ---------------- size guard ----------------
  // A tiny file can declare enormous dimensions (a "decompression bomb"): a 200-byte TIFF claiming 20000 × 20000 px
  // makes the decoder allocate 1.6 GB and crashes the tab, losing whatever else was open. So every decoder reads the
  // dimensions from the header first and refuses anything over these limits before a single pixel is allocated.
  // 120 MP covers 100 MP medium-format cameras; 30,000 px per side is also the PSD writer's limit.
  // fileBytes: 1 GB. The largest image allowed (120 MP) as an uncompressed 16-bit TIFF is about 720 MB; past ~1 GB a
  // browser tab struggles to hold the file and its decoded pixels at once. The app passes a lower cap on phones.
  const LIMITS = { pixels: 120e6, side: 30000, layers: 300, fileBytes: 1024 * 1024 * 1024 };
  const MB = (n) => Math.ceil(n / 1048576).toLocaleString('en-US');
  function checkFileSize(size, max = LIMITS.fileBytes) {
    if (size > max) {
      throw new Error(`the file is ${MB(size)} MB. ${product.name} opens files up to ${MB(max)} MB${max < LIMITS.fileBytes ? ' on this device' : ''}, ` +
        'because a larger file would run the browser out of memory. Make it smaller (fewer layers, 8-bit, or compressed) in another app first.');
    }
  }
  function checkSize(w, h) {
    if (!(w > 0 && h > 0) || !Number.isFinite(w * h)) throw new Error('the file has no valid image size');
    if (w > LIMITS.side || h > LIMITS.side || w * h > LIMITS.pixels) {
      const mp = (w * h / 1e6).toFixed(w * h < 1e7 ? 1 : 0);
      throw new Error(`the image is ${w.toLocaleString('en-US')} × ${h.toLocaleString('en-US')} px (${mp} MP). ${product.name} opens images up to ` +
        `${LIMITS.pixels / 1e6} MP and ${LIMITS.side.toLocaleString('en-US')} px per side. Make it smaller in another app first.`);
    }
  }
  const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (b, i) => b[i] | (b[i + 1] << 8);
  const le32s = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); // signed
  // Width and height from the file header, without decoding; null when the header can't be read here (TIFF is
  // checked by decodeTiff after its directory is parsed; anything else unknown is checked after decoding).
  function headerSize(bytes) {
    const b = bytes, n = b.length, kind = sniff(b);
    if (kind === 'png' && n >= 24) return { width: be32(b, 16), height: be32(b, 20) };
    if (kind === 'gif' && n >= 10) return { width: le16(b, 6), height: le16(b, 8) };
    if (kind === 'psd' && n >= 22) return { width: be32(b, 18), height: be32(b, 14) };
    if (kind === 'bmp' && n >= 26) {
      if (le32s(b, 14) === 12) return { width: le16(b, 18), height: le16(b, 20) }; // OS/2 core header
      return { width: Math.abs(le32s(b, 18)), height: Math.abs(le32s(b, 22)) };    // height < 0 = top-down
    }
    if (kind === 'webp' && n >= 30) {
      const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (chunk === 'VP8 ') return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
      if (chunk === 'VP8L') return { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
      if (chunk === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      return null;
    }
    if (kind === 'jpeg') {
      for (let i = 2; i + 9 < n;) {
        if (b[i] !== 0xff) return null;
        const m = b[i + 1];
        if (m === 0xff) { i++; continue; } // fill byte
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: (b[i + 7] << 8) | b[i + 8], height: (b[i + 5] << 8) | b[i + 6] };
        if (m === 0xda || m === 0xd9) return null; // image data before any frame header
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
      return null;
    }
    // AVIF/HEIF (ISO-BMFF): the largest 'ispe' (image spatial extents) box in the header.
    if (n >= 12 && String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp') {
      let best = null;
      for (let i = 4, end = Math.min(n - 16, 1 << 20); i < end; i++) {
        if (b[i] === 0x69 && b[i + 1] === 0x73 && b[i + 2] === 0x70 && b[i + 3] === 0x65) { // 'ispe'
          const s = { width: be32(b, i + 8), height: be32(b, i + 12) };
          if (!best || s.width * s.height > best.width * best.height) best = s;
        }
      }
      return best;
    }
    return null;
  }
  // Throws a readable error if the header declares an image too large to open; returns the size it found (or null).
  function checkHeader(bytes) {
    const s = headerSize(bytes);
    if (s) checkSize(s.width, s.height);
    return s;
  }

  // ---------------- decoding helpers (libraries are passed in: the app lazy-loads them, Node requires them) ----------------
  const toArrayBuffer = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  function to8bit(d) {
    if (d instanceof Uint8ClampedArray) return d;
    if (d instanceof Uint8Array) return new Uint8ClampedArray(d.buffer, d.byteOffset, d.length);
    const out = new Uint8ClampedArray(d.length), k = d instanceof Uint16Array ? 1 / 257 : 255;
    for (let i = 0; i < d.length; i++) out[i] = d[i] * k;
    return out;
  }
  function decodeTiff(bytes, UTIF) {
    const buf = toArrayBuffer(bytes), ifds = UTIF.decode(buf);
    // multi-page / thumbnail TIFFs: take the largest image
    const ifd = ifds.filter((i) => i.t256).sort((x, y) => y.t256[0] * y.t257[0] - x.t256[0] * x.t257[0])[0];
    if (!ifd) throw new Error('no image found in TIFF');
    checkSize(ifd.t256[0], ifd.t257[0]); // before decodeImage allocates the pixels
    // UTIF sizes its buffer from BitsPerSample × its count, so a tiny file declaring 8 samples of 32 bits each
    // allocated gigabytes. Allow only sane layouts (≤ 5 samples, ≤ 32 bits each) and bound the decoded size.
    const bps = ifd.t258 || [ifd.t277 ? 8 : 1], spp = ifd.t277 ? ifd.t277[0] : bps.length;
    if (bps.length > 5 || spp > 5 || bps.some((b) => !(b >= 1 && b <= 32))) throw new Error('this TIFF has an unsupported sample layout');
    const bipp = Math.min(32, bps[0]) * bps.length, raw = ifd.t257[0] * Math.ceil((ifd.t256[0] * bipp) / 8);
    if (raw > LIMITS.pixels * 8) throw new Error('this TIFF is too large to decode in a browser');
    // Deflate strips could inflate without limit (a 2 MB file → 2 GB). Cap every strip at the image's raw size.
    const P = UTIF.decode && UTIF.decode._decompress, pakoLib = (typeof self !== 'undefined' && self.pako) || (typeof require === 'function' ? require('pako') : null);
    if (P && pakoLib && ((ifd.t259 && ifd.t259[0]) === 8 || (ifd.t259 && ifd.t259[0]) === 32946)) {
      UTIF.decode._decompress = function (img, ifds, data, off, len, cmpr, tgt, toff, fo) {
        if (cmpr !== 8 && cmpr !== 32946) return P.apply(this, arguments);
        const inf = new pakoLib.Inflate(), cap = tgt.length - toff;
        let n = 0;
        inf.onData = (chunk) => { n += chunk.length; if (n > cap) throw new Error('this TIFF has compressed data larger than its image'); tgt.set(chunk, toff + n - chunk.length); };
        inf.push(new Uint8Array(data.buffer, off, len), true);
        if (inf.err) throw new Error('this TIFF has damaged compressed data');
      };
    }
    try { UTIF.decodeImage(buf, ifd); } finally { if (P) UTIF.decode._decompress = P; }
    const rgba = UTIF.toRGBA8(ifd);
    return { width: ifd.width, height: ifd.height, data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length) };
  }
  const PSD_READ = { useImageData: true, skipLayerImageData: true, skipThumbnail: true };
  function decodePsd(bytes, agPsd) {
    checkHeader(bytes);
    const psd = agPsd.readPsd(toArrayBuffer(bytes), PSD_READ);
    if (!psd.imageData) throw new Error('this PSD has no flattened composite — re-save it in Photoshop with "Maximize Compatibility" on');
    return { width: psd.width, height: psd.height, data: to8bit(psd.imageData.data) };
  }
  // ---------------- layered PSD ----------------
  const PSD_BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten']; // ag-psd uses the same names
  // doc = layers.exportLayers() output: { width, height, composite, layers: [{ name, x, y, img|null, opacity, blend, visible }] }
  function encodePsdLayers(doc, agPsd, { ppi = 300 } = {}) {
    if (doc.width > 30000 || doc.height > 30000) throw new Error('PSD is limited to 30,000 px per side');
    const children = doc.layers.map((l) => {
      const o = { name: l.name, opacity: l.opacity / 100, blendMode: PSD_BLENDS.includes(l.blend) ? l.blend : 'normal', hidden: !l.visible };
      if (l.img) Object.assign(o, { left: l.x, top: l.y, right: l.x + l.img.width, bottom: l.y + l.img.height, imageData: l.img });
      return o;
    });
    const res = { horizontalResolution: ppi, horizontalResolutionUnit: 'PPI', widthUnit: 'Inches', verticalResolution: ppi, verticalResolutionUnit: 'PPI', heightUnit: 'Inches' };
    return agPsd.writePsdUint8Array({ width: doc.width, height: doc.height, imageData: doc.composite, children, imageResources: { resolutionInfo: res } },
      { generateThumbnail: false, noBackground: true });
  }
  // → { width, height, composite, layers: [{ name, x, y, img, opacity 0..100, blend, visible }], notes: [] }
  // Groups are flattened into their children; layers without pixels (empty, adjustment, unrendered text) are skipped.
  function decodePsdLayers(bytes, agPsd) {
    checkHeader(bytes);
    // A first pass without pixel data: refuse absurd layer counts or totals before any layer is decoded.
    const meta = agPsd.readPsd(toArrayBuffer(bytes), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    let count = 0, area = 0;
    (function walk(list) {
      for (const l of list || []) {
        if (l.children) { walk(l.children); continue; }
        count++; area += Math.max(0, (l.right || 0) - (l.left || 0)) * Math.max(0, (l.bottom || 0) - (l.top || 0));
      }
    })(meta.children);
    if (count > LIMITS.layers) throw new Error(`the PSD has ${count} layers; ${product.name} opens up to ${LIMITS.layers}. Merge some layers in another app first.`);
    // 240 MP of layers ≈ 1 GB of RGBA, plus the app's previews.
    if (area > 2 * LIMITS.pixels) throw new Error(`the PSD's layers hold ${Math.round(area / 1e6)} MP in total, more than a browser can keep in memory. Merge or crop layers in another app first.`);
    const psd = agPsd.readPsd(toArrayBuffer(bytes), { useImageData: true, skipThumbnail: true });
    const layers = [], notes = [], unsupported = new Set();
    const walk = (list, hidden) => {
      for (const l of list || []) {
        if (l.children) {
          // Groups are flattened into plain layers: their own opacity and blend mode can't be kept.
          if (l.opacity !== undefined && l.opacity < 1) { unsupported.add('group opacity'); notes.push(`group "${l.name}": ${Math.round(l.opacity * 100)}% opacity not applied`); }
          if (l.blendMode && l.blendMode !== 'pass through' && l.blendMode !== 'normal') { unsupported.add('group blend modes'); notes.push(`group "${l.name}": blend "${l.blendMode}" not applied`); }
          walk(l.children, hidden || l.hidden); continue;
        }
        if (l.mask && (l.mask.imageData || l.mask.canvas || l.mask.defaultColor !== undefined)) { unsupported.add('layer masks'); notes.push(`"${l.name}": layer mask not applied`); }
        if (l.clipping) { unsupported.add('clipping masks'); notes.push(`"${l.name}": clipping mask not applied`); }
        if (l.effects && Object.keys(l.effects).some((k) => k !== 'scale' && l.effects[k] && (l.effects[k].enabled !== false))) { unsupported.add('layer effects'); notes.push(`"${l.name}": layer effects not shown`); }
        const d = l.imageData;
        if (!d || !d.width || !d.height) { notes.push(`skipped "${l.name}" (no pixels)`); continue; }
        const blend = PSD_BLENDS.includes(l.blendMode) ? l.blendMode : 'normal';
        if (l.blendMode && blend !== l.blendMode) notes.push(`"${l.name}": blend "${l.blendMode}" shown as Normal`);
        layers.push({ name: l.name || 'Layer', x: l.left || 0, y: l.top || 0, img: { width: d.width, height: d.height, data: to8bit(d.data) },
          opacity: Math.round((l.opacity === undefined ? 1 : l.opacity) * 100), blend, visible: !(l.hidden || hidden) });
      }
    };
    walk(psd.children, false);
    const composite = psd.imageData ? { width: psd.width, height: psd.height, data: to8bit(psd.imageData.data) } : null;
    if (!layers.length && !composite) throw new Error('this PSD has neither layers nor a flattened composite');
    // Lead with a plain summary: the file may look different, and saving over it would drop these features.
    if (unsupported.size) notes.unshift(`it uses ${[...unsupported].join(', ')}, which ${product.name} can't show yet, so it may look different from Photoshop; saving over the original would remove them`);
    return { width: psd.width, height: psd.height, composite, layers, notes };
  }

  // ag-psd needs a canvas factory; in Node (CLI, tests) plain pixel buffers are enough.
  function initAgPsdForNode(agPsd) {
    agPsd.initializeCanvas(() => { throw new Error('no canvas in Node'); },
      (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }));
    return agPsd;
  }

  // ---------------- encoding dispatch ----------------
  // Formats written here; returns null for formats the host encodes natively (JPEG/PNG/WebP).
  function encode(img, fmt, { gray = false, ppi = 300 } = {}) {
    if (fmt === 'tiff') return tiff(img, { gray, dpi: ppi });
    if (fmt === 'psd') return psd(img, { gray, dpi: ppi });
    if (fmt === 'bmp') return bmp(img, { dpi: ppi });
    return null;
  }
  // Embed print resolution into natively encoded JPEG/PNG bytes.
  const withDpi = (bytes, fmt, ppi) => (fmt === 'jpeg' ? setJpegDpi(bytes, ppi) : fmt === 'png' ? setPngDpi(bytes, ppi) : bytes);

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ---------------- print page ----------------
  // The HTML page that is printed (or saved as PDF), laid out in inches. platform-web.js prints it from an iframe,
  // so the browser's print dialog gets the exact paper size and placement.
  // job: { page{w,h}, frame{x,y,w,h}, img{x,y,w,h}, caption{x,y,w,text}|null }; imgSrc: URL of the image file.
  function printPageHtml(job, imgSrc, title = '') {
    const { page: pg, frame: f, img: im, caption: c } = job;
    const n = (v) => (+v).toFixed(4);
    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    @page { size: ${n(pg.w)}in ${n(pg.h)}in; margin: 0; }
    html, body { margin: 0; padding: 0; width: ${n(pg.w)}in; height: ${n(pg.h)}in; overflow: hidden; background: #fff; }
    .f { position: absolute; left: ${n(f.x)}in; top: ${n(f.y)}in; width: ${n(f.w)}in; height: ${n(f.h)}in; overflow: hidden; }
    .f img { position: absolute; left: ${n(im.x - f.x)}in; top: ${n(im.y - f.y)}in; width: ${n(im.w)}in; height: ${n(im.h)}in; }
    .c { position: absolute; left: ${c ? n(c.x) : 0}in; top: ${c ? n(c.y) : 0}in; width: ${c ? n(c.w) : 0}in; text-align: center;
         font: 300 9pt 'Segoe UI', Arial, sans-serif; letter-spacing: .4px; color: #222; }
    </style></head><body><div class="f"><img src="${escapeHtml(imgSrc)}"></div>${c ? `<div class="c">${escapeHtml(c.text)}</div>` : ''}</body></html>`;
  }

  return {
    tiff, psd, bmp, setJpegDpi, setPngDpi,
    FORMATS, readableExts, writableFormats, formatOfPath, sniff, LIMITS, checkSize, checkFileSize, headerSize, checkHeader,
    toArrayBuffer, decodeTiff, decodePsd, encodePsdLayers, decodePsdLayers, initAgPsdForNode, encode, withDpi, escapeHtml, printPageHtml,
  };
});
