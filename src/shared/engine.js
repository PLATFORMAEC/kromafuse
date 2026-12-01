/*
 * Kromafuse — image engine
 * Pure-JS, dependency-free. Runs in the browser (window.ImageEngine) and in Node (require).
 * An image is { width, height, data: Uint8ClampedArray (RGBA) }.
 *
 * Pipeline order (same as a sensible Photoshop workflow):
 *   crop -> resize -> mode (RGB / grayscale channel mix) -> levels -> (tone, then saturation/vibrance) ->
 *   brightness/contrast -> clarity (local contrast) -> sharpen (unsharp mask)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function defaults() {
    return {
      crop: { left: 0, top: 0, right: 0, bottom: 0 },            // % trimmed from each edge
      resize: { scale: 100 },                                     // % of (cropped) size
      mode: { grayscale: false, mixR: 30, mixG: 59, mixB: 11 },   // channel-mixer weights in %
      levels: { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255, auto: false, autoClip: 0.1 },
      tone: { brightness: 0, contrast: 0 },                       // -100..100 each
      color: { saturation: 0, vibrance: 0 },                      // -100..100 each (no effect in grayscale)
      balance: { red: 0, green: 0, blue: 0 },                     // color balance, -100..100 each (RGB only)
      clarity: { amount: 0, radius: 40 },                         // local midtone contrast
      sharpen: { amount: 0, radius: 1, threshold: 0 },            // unsharp mask: %, px, levels
    };
  }

  // The allowed range of every numeric setting. Recipes, looks and projects are files anyone can hand a user, so
  // every value is clamped here: a sharpen radius of 1e9 or Infinity used to hang the tab forever, a negative
  // crop read outside the image, a huge scale ran out of memory. The sliders (index.html) sit inside these ranges
  // (a test checks); crop goes to 100 % because the crop tool can trim more than the 95 % the sliders offer.
  const RANGES = {
    crop: { left: [0, 100], top: [0, 100], right: [0, 100], bottom: [0, 100] },
    resize: { scale: [5, 400] },
    mode: { mixR: [-50, 150], mixG: [-50, 150], mixB: [-50, 150] },
    levels: { inBlack: [0, 254], inWhite: [1, 255], gamma: [0.2, 3], outBlack: [0, 255], outWhite: [0, 255], autoClip: [0, 2] },
    tone: { brightness: [-100, 100], contrast: [-100, 100] },
    color: { saturation: [-100, 100], vibrance: [-100, 100] },
    balance: { red: [-100, 100], green: [-100, 100], blue: [-100, 100] },
    clarity: { amount: [0, 100], radius: [5, 120] },
    sharpen: { amount: [0, 300], radius: [0.3, 10], threshold: [0, 50] },
  };
  // Largest image the app handles (formats.js refuses bigger files on open with the same numbers; a test checks).
  const LIMITS = { pixels: 120e6, side: 30000, layers: 300, fileBytes: 1024 * 1024 * 1024 };
  // Throws a readable error when a result would be too large to hold in memory.
  function checkOutput(w, h) {
    if (w > LIMITS.side || h > LIMITS.side || w * h > LIMITS.pixels) {
      throw new Error(`the result would be ${w.toLocaleString('en-US')} × ${h.toLocaleString('en-US')} px (${Math.round(w * h / 1e6)} MP), over the limit of ` +
        `${LIMITS.pixels / 1e6} MP and ${LIMITS.side.toLocaleString('en-US')} px per side. Lower the Image Size scale or crop first.`);
    }
  }

  // Merge user settings onto defaults so partial recipes work. Only known keys are taken; numbers that aren't
  // finite fall back to the default, and every number is clamped to RANGES.
  function normalize(s) {
    const d = defaults();
    if (!s || typeof s !== 'object') return d;
    for (const g of Object.keys(d)) {
      const src = s[g];
      if (!src || typeof src !== 'object') continue;
      for (const k of Object.keys(d[g])) {
        const v = src[k];
        if (v === undefined || v === null) continue;
        if (typeof d[g][k] === 'boolean') { d[g][k] = !!v; continue; }
        const n = +v, r = RANGES[g][k];
        if (Number.isFinite(n)) d[g][k] = clamp(n, r[0], r[1]);
      }
    }
    return d;
  }

  function clone(img) {
    return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  }

  // ---------- crop ----------
  // The single source of truth for crop geometry (the UI's size readouts use it too).
  function cropBox(w, h, c) {
    const x0 = Math.round((w * c.left) / 100), y0 = Math.round((h * c.top) / 100);
    const x1 = Math.max(x0 + 1, w - Math.round((w * c.right) / 100)), y1 = Math.max(y0 + 1, h - Math.round((h * c.bottom) / 100));
    return { x0, y0, w: x1 - x0, h: y1 - y0 };
  }
  // Final pixel size for an image of w×h under the given settings (crop, then resize).
  function outputSize(w, h, settings) {
    const s = normalize(settings), b = cropBox(w, h, s.crop), f = s.resize.scale / 100;
    return f === 1 ? [b.w, b.h] : [Math.max(1, Math.round(b.w * f)), Math.max(1, Math.round(b.h * f))];
  }
  function crop(img, c) {
    const { width: w } = img, { x0, y0, w: nw, h: nh } = cropBox(img.width, img.height, c);
    if (nw === img.width && nh === img.height) return img;
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const s = ((y + y0) * w + x0) * 4;
      out.set(img.data.subarray(s, s + nw * 4), y * nw * 4);
    }
    return { width: nw, height: nh, data: out };
  }

  // ---------- resize (separable bicubic, antialiased when shrinking) ----------
  function cubic(x) {
    x = Math.abs(x);
    if (x < 1) return 1.5 * x * x * x - 2.5 * x * x + 1;
    if (x < 2) return -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2;
    return 0;
  }
  function weights(srcN, dstN) {
    const scale = dstN / srcN, fs = scale < 1 ? 1 / scale : 1, support = 2 * fs, out = [];
    for (let i = 0; i < dstN; i++) {
      const center = (i + 0.5) / scale - 0.5;
      const idx = [], w = [];
      let sum = 0;
      for (let j = Math.floor(center - support) + 1; j <= Math.floor(center + support); j++) {
        const wt = cubic((j - center) / fs);
        if (wt === 0) continue;
        idx.push(clamp(j, 0, srcN - 1)); w.push(wt); sum += wt;
      }
      for (let k = 0; k < w.length; k++) w[k] /= sum;
      out.push({ idx, w });
    }
    return out;
  }
  function resizeTo(img, dw, dh) {
    const { width: sw, height: sh, data } = img;
    if (dw === sw && dh === sh) return img;
    const wx = weights(sw, dw), wy = weights(sh, dh);
    const tmp = new Float32Array(dw * sh * 4);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < dw; x++) {
        const { idx, w } = wx[x];
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < idx.length; k++) {
          const p = (y * sw + idx[k]) * 4, wt = w[k];
          r += data[p] * wt; g += data[p + 1] * wt; b += data[p + 2] * wt; a += data[p + 3] * wt;
        }
        const o = (y * dw + x) * 4;
        tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b; tmp[o + 3] = a;
      }
    }
    const out = new Uint8ClampedArray(dw * dh * 4);
    for (let y = 0; y < dh; y++) {
      const { idx, w } = wy[y];
      for (let x = 0; x < dw; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = 0; k < idx.length; k++) {
          const p = (idx[k] * dw + x) * 4, wt = w[k];
          r += tmp[p] * wt; g += tmp[p + 1] * wt; b += tmp[p + 2] * wt; a += tmp[p + 3] * wt;
        }
        const o = (y * dw + x) * 4;
        out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
      }
    }
    return { width: dw, height: dh, data: out };
  }
  function resize(img, r) {
    if (!r || r.scale === 100) return img;
    const f = r.scale / 100;
    return resizeTo(img, Math.max(1, Math.round(img.width * f)), Math.max(1, Math.round(img.height * f)));
  }

  // ---------- color mode ----------
  function grayscale(img, m) {
    const d = img.data, wr = m.mixR / 100, wg = m.mixG / 100, wb = m.mixB / 100;
    for (let i = 0; i < d.length; i += 4) {
      const y = d[i] * wr + d[i + 1] * wg + d[i + 2] * wb;
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    return img;
  }

  // ---------- histogram / auto levels ----------
  // Fully transparent pixels (empty parts of a layer) are not counted, so they can't skew auto levels or stats.
  // Opaque images are unaffected.
  function histogram(img) {
    const d = img.data, lum = new Uint32Array(256), r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256);
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      r[d[i]]++; g[d[i + 1]]++; b[d[i + 2]]++; n++;
      lum[Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114)]++;
    }
    return { lum, r, g, b, total: n };
  }
  function percentile(hist, total, p) {
    const target = total * p;
    let acc = 0;
    // acc > 0: with a 0% clip the answer is the first non-empty bin, not bin 0
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > 0 && acc >= target) return i; }
    return 255;
  }
  function autoRange(img, clipPct) {
    const h = histogram(img), c = (clipPct || 0) / 100;
    let lo = percentile(h.lum, h.total, c), hi = percentile(h.lum, h.total, 1 - c);
    if (hi - lo < 2) { lo = 0; hi = 255; }
    return { inBlack: lo, inWhite: hi };
  }
  // Pass a histogram already computed for `img` to avoid a second full pass.
  function stats(img, hist) {
    const h = hist || histogram(img), t = h.total || 1, p = (q) => percentile(h.lum, t, q);
    let sum = 0, sq = 0;
    for (let i = 0; i < 256; i++) { sum += i * h.lum[i]; sq += i * i * h.lum[i]; }
    const mean = sum / t;
    // tonal zones (Ansel-Adams style, 0..X mapped onto 0..255)
    const zones = new Array(11).fill(0);
    for (let i = 0; i < 256; i++) zones[Math.min(10, Math.floor(i / 23.3))] += h.lum[i];
    return {
      width: img.width, height: img.height,
      mean: +mean.toFixed(1), stdDev: +Math.sqrt(sq / t - mean * mean).toFixed(1),
      p0_5: p(0.005), p5: p(0.05), p25: p(0.25), median: p(0.5), p75: p(0.75), p95: p(0.95), p99_5: p(0.995),
      clippedBlackPct: +((h.lum[0] / t) * 100).toFixed(2), clippedWhitePct: +((h.lum[255] / t) * 100).toFixed(2),
      zonesPct: zones.map((z) => +((z / t) * 100).toFixed(1)),
    };
  }

  // ---------- tone LUT (levels + brightness/contrast) ----------
  function toneLUT(lv, tone) {
    const lut = new Uint8ClampedArray(256);
    const inB = lv.inBlack, inW = Math.max(lv.inBlack + 1, lv.inWhite), g = Math.max(0.01, lv.gamma);
    const bExp = Math.pow(2, -tone.brightness / 100);   // +100 => exponent 0.5 (brighter), endpoints fixed
    const s = tone.contrast / 100, k = 1 + 2.5 * Math.max(0, s);
    for (let v = 0; v < 256; v++) {
      // levels
      let t = clamp((v - inB) / (inW - inB), 0, 1);
      t = Math.pow(t, 1 / g);
      t = (lv.outBlack + t * (lv.outWhite - lv.outBlack)) / 255;
      // brightness (midtone curve, preserves pure black & white)
      if (tone.brightness) t = Math.pow(t, bExp);
      // contrast: S-curve around mid-gray for +, flatten toward gray for -
      if (s > 0) t = t < 0.5 ? 0.5 * Math.pow(2 * t, k) : 1 - 0.5 * Math.pow(2 * (1 - t), k);
      else if (s < 0) t = 0.5 + (t - 0.5) * (1 + s);
      lut[v] = Math.round(t * 255);
    }
    return lut;
  }
  function applyLUT(img, lut) {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    return img;
  }

  // ---------- blur (3x box ≈ gaussian; O(n + r) per row and column, so radii are bounded by RANGES) ----------
  function boxSizes(sigma, n) {
    const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
    let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    const wu = wl + 2;
    const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    const out = []; for (let i = 0; i < n; i++) out.push(i < m ? wl : wu);
    return out;
  }
  function boxH(src, dst, w, h, r) {
    const n = 2 * r + 1;
    for (let y = 0; y < h; y++) {
      const row = y * w; let acc = 0;
      for (let x = -r; x <= r; x++) acc += src[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        dst[row + x] = acc / n;
        acc += src[row + Math.min(x + r + 1, w - 1)] - src[row + Math.max(x - r, 0)];
      }
    }
  }
  // Vertical pass walks rows (contiguous memory) with one running sum per column — same arithmetic as
  // a column-by-column walk, ~3× faster on large images.
  function boxV(src, dst, w, h, r) {
    const n = 2 * r + 1, acc = new Float64Array(w);
    for (let y = -r; y <= r; y++) { const row = clamp(y, 0, h - 1) * w; for (let x = 0; x < w; x++) acc[x] += src[row + x]; }
    for (let y = 0; y < h; y++) {
      const o = y * w, add = Math.min(y + r + 1, h - 1) * w, sub = Math.max(y - r, 0) * w;
      for (let x = 0; x < w; x++) { dst[o + x] = acc[x] / n; acc[x] += src[add + x] - src[sub + x]; }
    }
  }
  function gaussBlur(src, w, h, sigma) {
    const a = new Float32Array(src), b = new Float32Array(src.length);
    if (sigma < 0.3) return a;
    for (const s of boxSizes(sigma, 3)) {
      const r = (s - 1) / 2;
      if (r < 1) continue;
      boxH(a, b, w, h, r); boxV(b, a, w, h, r);
    }
    return a;
  }

  // Unsharp mask on luminance (no color fringing). midtoneMask=true protects shadows/highlights (clarity).
  function unsharp(img, amount, radius, threshold, midtoneMask) {
    if (!amount) return img;
    const { width: w, height: h, data: d } = img, n = w * h, L = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) L[i] = d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114;
    const B = gaussBlur(L, w, h, radius), a = amount / 100;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      let delta = L[i] - B[i];
      if (Math.abs(delta) < threshold) continue;
      if (midtoneMask) { const t = L[i] / 255; delta *= 4 * t * (1 - t); }
      const add = delta * a;
      d[p] += add; d[p + 1] += add; d[p + 2] += add;
    }
    return img;
  }

  // ---------- full pipeline ----------
  // opts.radiusScale: scale clarity/sharpen radii (used when previewing on a downscaled proxy)
  // Steps before levels (crop → resize → mode) on a private copy. Shared by process() and autoLevelsFor().
  function prepare(src, s) {
    checkOutput(...outputSize(src.width, src.height, s));
    let img = resize(crop(src, s.crop), s.resize);
    if (img === src) img = clone(src);
    if (s.mode.grayscale) grayscale(img, s.mode);
    return img;
  }
  // ---------- color balance (RGB only) ----------
  // Each slider scales its channel: +100 = 50 % more of that color, −100 = 50 % less, 0 = untouched.
  function balance(img, b) {
    if (!b.red && !b.green && !b.blue) return img;
    const kr = 1 + b.red / 200, kg = 1 + b.green / 200, kb = 1 + b.blue / 200, d = img.data;
    for (let i = 0; i < d.length; i += 4) { d[i] *= kr; d[i + 1] *= kg; d[i + 2] *= kb; } // Uint8ClampedArray clamps
    return img;
  }

  // ---------- color: saturation and vibrance ----------
  // Each pixel moves toward (or away from) its own luminance. Saturation scales every color equally (−100 = gray).
  // Vibrance scales by how muted the pixel already is, so dull colors gain much and strong ones (skin, bright amber)
  // little — the natural "more colorful". Both at 0 = untouched (exact identity, so old edits don't change).
  function saturate(img, c) {
    const sat = c.saturation / 100, vib = c.vibrance / 100;
    if (!sat && !vib) return img;
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = r > g ? (r > b ? r : b) : (g > b ? g : b), mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const chroma = (mx - mn) / 255; // 0 = gray, 1 = fully saturated
      const k = (1 + sat) * (1 + vib * (vib > 0 ? 1 - chroma : 1));
      d[i] = l + (r - l) * k; d[i + 1] = l + (g - l) * k; d[i + 2] = l + (b - l) * k; // Uint8ClampedArray clamps
    }
    return img;
  }

  function process(src, settings, opts) {
    const s = normalize(settings), rs = (opts && opts.radiusScale) || 1;
    const img = prepare(src, s);
    const lv = Object.assign({}, s.levels);
    if (lv.auto) Object.assign(lv, autoRange(img, lv.autoClip));
    applyLUT(img, toneLUT(lv, s.tone));
    if (!s.mode.grayscale) { balance(img, s.balance); saturate(img, s.color); }
    unsharp(img, s.clarity.amount, s.clarity.radius * rs, 0, true);
    unsharp(img, s.sharpen.amount, s.sharpen.radius * rs, s.sharpen.threshold, false);
    return img;
  }

  // Run only up to the mode step — used by "Auto levels" buttons.
  function autoLevelsFor(src, settings) {
    const s = normalize(settings);
    return autoRange(prepare(src, s), s.levels.autoClip);
  }

  return { defaults, normalize, RANGES, LIMITS, checkOutput, process, crop, cropBox, outputSize, resizeTo, histogram, autoLevelsFor, stats, toneLUT };
});
