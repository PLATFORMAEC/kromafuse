/*
 * Minimal ZIP writer (stored entries, no compression — the images inside are already compressed).
 * Used by the web build's batch processing, which can't write into a folder in every browser, so it
 * downloads one .zip instead. Shared UMD: window.ImageZip in the page, require() in Node (tests).
 *   zip([{ name: 'a.jpg', data: Uint8Array }, …], { date }) → Uint8Array
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageZip = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  let table = null;
  function crc32(b) {
    if (!table) {
      table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
    }
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  // Names are made unique ("a.jpg", "a (2).jpg") so no entry hides another.
  function uniqueNames(names) {
    const seen = new Set();
    return names.map((n) => {
      let out = n.replace(/[\\]/g, '/').replace(/^\/+/, '') || 'file';
      const m = out.match(/^(.*?)(\.[^./]*)?$/);
      for (let i = 2; seen.has(out.toLowerCase()); i++) out = `${m[1]} (${i})${m[2] || ''}`;
      seen.add(out.toLowerCase());
      return out;
    });
  }
  function zip(entries, { date = new Date() } = {}) {
    const enc = new TextEncoder();
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const dosDate = ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    const names = uniqueNames(entries.map((e) => e.name));
    const parts = [], central = [];
    let offset = 0;
    entries.forEach((e, i) => {
      const name = enc.encode(names[i]), data = e.data instanceof Uint8Array ? e.data : new Uint8Array(e.data);
      const crc = crc32(data);
      if (data.length >= 0xffffffff || offset >= 0xffffffff) throw new Error('zip too large (over 4 GB)');
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); // UTF-8 names
      local.setUint16(8, 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true); cen.setUint16(12, dosTime, true); cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
      cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
      parts.push(new Uint8Array(local.buffer), name, data);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + data.length;
    });
    const cenSize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
    return out;
  }
  return { zip, crc32 };
});
