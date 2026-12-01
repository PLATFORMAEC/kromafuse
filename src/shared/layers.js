/*
 * Kromafuse — layers: document model, layer transforms, per-layer pipeline and compositing.
 * Pure JS, UMD: runs in the app (window.ImageLayers) and in Node (require). All per-pixel adjustments and the
 * bicubic resampling come from engine.js, so the app, the CLI and the agents composite identically.
 *
 *   Document { canvas: { width, height }, crop, resize, layers: [bottom … top] }
 *            crop and resize work on the whole canvas, exactly as for a single photo.
 *   Layer    { id, name, src, visible, locked, opacity 0..100, blend, x, y, w, h, rot, flipH, flipV, settings }
 *            (x, y, w, h) is the layer's unrotated box on the canvas in document pixels; rot (degrees,
 *            clockwise) turns it about the box centre. settings = the engine's adjustment groups
 *            (mode, levels, tone, clarity, sharpen) for this layer only. locked = position locked.
 *   Sources  { [src]: { full, proxy?, proxyScale? } } — layer pixels; never modified once loaded.
 *
 * Each visible layer, bottom to top, is
 *   placed     transform → document crop → document resize, resampled once (engine bicubic, premultiplied alpha),
 *   adjusted   engine pipeline: mode → levels → tone → clarity → sharpen, radii in output pixels,
 *   composited blend mode + opacity (W3C compositing formulas, straight alpha).
 * A single untransformed opaque layer takes exactly the crop → resize → adjust path of ImageEngine.process(),
 * so a one-photo document is pixel-identical to the classic pipeline (tested).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.ImageLayers = factory(root.ImageEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const BLENDS = { normal: 'Normal', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', darken: 'Darken', lighten: 'Lighten' };
  const ADJUST = ['mode', 'balance', 'levels', 'tone', 'color', 'clarity', 'sharpen'];
  const NO_CROP = { left: 0, top: 0, right: 0, bottom: 0 };
  const PROJECT = 'kromafuse-project'; // Image Studio wrote "image-studio-project"; readProject accepts both
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------------- model ----------------
  function adjustDefaults() { const d = E.defaults(), o = {}; for (const g of ADJUST) o[g] = d[g]; return o; }
  // Engine settings that run only a layer's adjustments (crop and size belong to the document).
  function adjustOnly(s) { const n = E.normalize(s); n.crop = { ...NO_CROP }; n.resize = { scale: 100 }; return n; }
  const DEFAULT_KEY = JSON.stringify(E.defaults());
  const isIdentityAdjust = (s) => JSON.stringify(adjustOnly(s)) === DEFAULT_KEY;
  const normAngle = (a) => { a %= 360; if (a > 180) a -= 360; else if (a <= -180) a += 360; return a; };

  // A layer box (or canvas) within the engine's size limits, keeping its proportions. Rendering resamples the whole
  // box, so an unbounded box (from a project file, the transform fields or a handle drag) could exhaust memory.
  function capBox(w, h) {
    const { side, pixels } = E.LIMITS, k = Math.min(1, side / w, side / h, Math.sqrt(pixels / (w * h)));
    return k < 1 ? { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) } : { w, h };
  }
  // Fill a (possibly partial) layer with defaults. srcW/srcH size the box when the layer gives none.
  function normalizeLayer(l, srcW, srcH) {
    const out = { id: 0, name: 'Layer', src: null, visible: true, locked: false, opacity: 100, blend: 'normal',
      x: 0, y: 0, w: srcW || 1, h: srcH || 1, rot: 0, flipH: false, flipV: false };
    for (const k of Object.keys(out)) if (l[k] !== undefined && l[k] !== null) out[k] = l[k];
    if (!Object.prototype.hasOwnProperty.call(BLENDS, out.blend)) out.blend = 'normal';
    out.opacity = clamp(+out.opacity || 0, 0, 100);
    // Projects are files anyone can hand a user: sizes and positions must be finite and the box bounded
    // (a 1e7-px layer box used to run the tab out of memory).
    const num = (v, d) => (Number.isFinite(+v) ? +v : d);
    out.w = Math.max(1, num(out.w, num(srcW, 1))); out.h = Math.max(1, num(out.h, num(srcH, 1)));
    Object.assign(out, capBox(out.w, out.h));
    out.x = clamp(num(out.x, 0), -1e6, 1e6); out.y = clamp(num(out.y, 0), -1e6, 1e6);
    out.rot = normAngle(num(out.rot, 0)); out.visible = !!out.visible; out.locked = !!out.locked;
    out.flipH = !!out.flipH; out.flipV = !!out.flipV;
    const s = E.normalize(l.settings);
    out.settings = {}; for (const g of ADJUST) out.settings[g] = s[g];
    return out;
  }
  // dims(src) → [w, h] of that source's full-resolution pixels. Layer ids become 1..n.
  function normalizeDoc(doc, dims) {
    const n = (doc.layers || []).length;
    if (n > E.LIMITS.layers) throw new Error(`the document has ${n} layers; the limit is ${E.LIMITS.layers}`);
    const s = E.normalize({ crop: doc.crop, resize: doc.resize });
    const layers = (doc.layers || []).map((l, i) => {
      const [w, h] = dims ? dims(l.src) : [l.w, l.h];
      return normalizeLayer({ ...l, id: i + 1 }, w, h);
    });
    const c = (doc.canvas && typeof doc.canvas === 'object') ? doc.canvas : (layers[0] ? { width: layers[0].w, height: layers[0].h } : { width: 1, height: 1 });
    const fin = (v) => (Number.isFinite(+v) ? Math.max(1, Math.round(+v)) : 1);
    const cv = capBox(fin(c.width), fin(c.height));
    return { canvas: { width: cv.w, height: cv.h }, crop: s.crop, resize: s.resize, layers };
  }
  // A document holding one photo as its locked "Background" layer.
  function docFromImage(src, w, h, name = 'Background') {
    return normalizeDoc({ canvas: { width: w, height: h }, layers: [{ name, src, x: 0, y: 0, w, h, locked: true }] });
  }
  const isGray = (doc) => doc.layers.some((l) => l.visible) && doc.layers.every((l) => !l.visible || l.settings.mode.grayscale);

  // ---------------- geometry (affine [a, b, c, d, e, f]: X = a·u + c·v + e, Y = b·u + d·v + f) ----------------
  const rad = (deg) => (deg * Math.PI) / 180;
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const apply = (m, u, v) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
  function invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
  }
  // Source pixel (u, v) of an sw×sh image → document pixel: T(centre) · R(rot) · S(±w/sw, ±h/sh) · T(−sw/2, −sh/2).
  function layerMatrix(l, sw, sh) {
    const t = rad(l.rot || 0), cos = Math.cos(t), sin = Math.sin(t);
    const kx = (l.w / sw) * (l.flipH ? -1 : 1), ky = (l.h / sh) * (l.flipV ? -1 : 1);
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    return [cos * kx, sin * kx, -sin * ky, cos * ky, cx - (cos * kx * sw - sin * ky * sh) / 2, cy - (sin * kx * sw + cos * ky * sh) / 2];
  }
  // The layer's box corners on the canvas, unaffected by flips: [nw, ne, se, sw].
  function corners(l) {
    const m = layerMatrix({ ...l, flipH: false, flipV: false }, 1, 1);
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => apply(m, u, v));
  }
  // Document point → position inside the layer box (0..1 on each axis when inside).
  function toBox(l, X, Y) { return apply(invert(layerMatrix({ ...l, flipH: false, flipV: false }, 1, 1)), X, Y); }

  // New box fields for an on-canvas drag. mode: 'move' | 'rotate' | a handle 'nw','n','ne','e','se','s','sw','w'.
  // p0 = pointer at drag start, p = pointer now (document px), l = the layer at drag start.
  // o.keepAspect keeps proportions on corner handles; o.snap rotates in 15° steps.
  function dragTransform(l, mode, p0, p, o = {}) {
    if (mode === 'move') return { x: Math.round(l.x + p.x - p0.x), y: Math.round(l.y + p.y - p0.y) };
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    if (mode === 'rotate') {
      let a = l.rot + ((Math.atan2(p.y - cy, p.x - cx) - Math.atan2(p0.y - cy, p0.x - cx)) * 180) / Math.PI;
      if (o.snap) a = Math.round(a / 15) * 15;
      return { rot: Math.round(normAngle(a) * 10) / 10 };
    }
    const t = rad(l.rot), ux = Math.cos(t), uy = Math.sin(t), vx = -uy, vy = ux; // box axes on the canvas
    const sx = mode.includes('e') ? 1 : mode.includes('w') ? -1 : 0, sy = mode.includes('s') ? 1 : mode.includes('n') ? -1 : 0;
    // The opposite handle stays fixed on the canvas.
    const ax = cx - (ux * sx * l.w + vx * sy * l.h) / 2, ay = cy - (uy * sx * l.w + vy * sy * l.h) / 2;
    const dx = p.x - ax, dy = p.y - ay;
    let w = sx ? Math.max(1, sx * (dx * ux + dy * uy)) : l.w, h = sy ? Math.max(1, sy * (dx * vx + dy * vy)) : l.h;
    if (o.keepAspect && sx && sy) { const k = Math.max(w / l.w, h / l.h); w = l.w * k; h = l.h * k; }
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    ({ w, h } = capBox(w, h));
    const ncx = ax + (ux * sx * w + vx * sy * h) / 2, ncy = ay + (uy * sx * w + vy * sy * h) / 2;
    return { x: Math.round(ncx - w / 2), y: Math.round(ncy - h / 2), w, h };
  }

  // Output space of a render at `scale` (1 = full resolution, < 1 = preview proxy): canvas → crop → resize.
  function space(doc, scale = 1) {
    const W = doc.canvas.width, H = doc.canvas.height;
    const CW = scale === 1 ? W : Math.max(1, Math.round(W * scale)), CH = scale === 1 ? H : Math.max(1, Math.round(H * scale));
    const box = E.cropBox(CW, CH, doc.crop), [OW, OH] = E.outputSize(CW, CH, { crop: doc.crop, resize: doc.resize });
    const kx = CW / W, ky = CH / H, fx = OW / box.w, fy = OH / box.h;
    return { W, H, CW, CH, kx, ky, box, OW, OH, fx, fy, scale, toOut: [kx * fx, 0, 0, ky * fy, -box.x0 * fx, -box.y0 * fy] };
  }

  // ---------------- resampling ----------------
  const opaqueMemo = new WeakMap();
  function isOpaque(img) {
    if (opaqueMemo.has(img)) return opaqueMemo.get(img);
    const d = img.data; let ok = true;
    for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) { ok = false; break; }
    opaqueMemo.set(img, ok);
    return ok;
  }
  function premultiply(img) {
    const d = new Uint8ClampedArray(img.data);
    for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] / 255; d[i] *= a; d[i + 1] *= a; d[i + 2] *= a; }
    return { width: img.width, height: img.height, data: d };
  }
  function unpremultiply(img) {
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a && a < 255) { const k = 255 / a; d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; }
    }
    return img;
  }
  // Bicubic resize that keeps transparent edges clean (premultiplied); opaque images go straight to the engine.
  function resizeImage(img, w, h) {
    if (img.width === w && img.height === h) return img;
    if (isOpaque(img)) return E.resizeTo(img, w, h);
    return unpremultiply(E.resizeTo(premultiply(img), w, h));
  }
  function region(img, x, y, w, h) {
    if (x === 0 && y === 0 && w === img.width && h === img.height) return img;
    const out = new Uint8ClampedArray(w * h * 4);
    for (let r = 0; r < h; r++) { const s = ((r + y) * img.width + x) * 4; out.set(img.data.subarray(s, s + w * 4), r * w * 4); }
    return { width: w, height: h, data: out };
  }
  const isInt = (v) => Math.abs(v - Math.round(v)) < 1e-6;

  // Resample a layer's pixels into output space. Returns { x, y, img } (img straight RGBA, clipped to the output)
  // or null when the layer is entirely outside it.
  function place(img, l, sp) {
    const sw = img.width, sh = img.height, b = sp.box;
    // Fast, exact path: unrotated, unflipped, on whole level pixels → resize once, crop, resize — like E.process().
    if (!l.rot && !l.flipH && !l.flipV) {
      const m = mul([sp.kx, 0, 0, sp.ky, 0, 0], layerMatrix(l, sw, sh)), rw = m[0] * sw, rh = m[3] * sh;
      if (isInt(m[4]) && isInt(m[5]) && isInt(rw) && isInt(rh) && rw >= 0.5 && rh >= 0.5) {
        const ix = Math.round(m[4]), iy = Math.round(m[5]), iw = Math.round(rw), ih = Math.round(rh);
        const x0 = Math.max(ix, b.x0), y0 = Math.max(iy, b.y0), x1 = Math.min(ix + iw, b.x0 + b.w), y1 = Math.min(iy + ih, b.y0 + b.h);
        if (x1 <= x0 || y1 <= y0) return null;
        const unscaled = sp.OW === b.w && sp.OH === b.h;
        const covers = x0 === b.x0 && y0 === b.y0 && x1 === b.x0 + b.w && y1 === b.y0 + b.h;
        if (unscaled || covers) {
          const part = region(resizeImage(img, iw, ih), x0 - ix, y0 - iy, x1 - x0, y1 - y0);
          return unscaled ? { x: x0 - b.x0, y: y0 - b.y0, img: part } : { x: 0, y: 0, img: resizeImage(part, sp.OW, sp.OH) };
        }
      }
    }
    // General path: bicubic to the final size first (antialiased when shrinking), then the remaining rotation /
    // flip / sub-pixel offset with bilinear sampling, all in premultiplied alpha.
    const M = mul(sp.toOut, layerMatrix(l, sw, sh));
    const pw = Math.max(1, Math.round(sw * Math.hypot(M[0], M[1]))), ph = Math.max(1, Math.round(sh * Math.hypot(M[2], M[3])));
    const P = isOpaque(img) ? img : premultiply(img), pre = pw === sw && ph === sh ? P : E.resizeTo(P, pw, ph);
    const Mp = mul(M, [sw / pw, 0, 0, sh / ph, 0, 0]);
    const pts = [[0, 0], [pw, 0], [pw, ph], [0, ph]].map(([u, v]) => apply(Mp, u, v));
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(sp.OW, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(sp.OH, Math.ceil(Math.max(...ys)));
    if (x1 <= x0 || y1 <= y0) return null;
    const w = x1 - x0, h = y1 - y0, out = new Uint8ClampedArray(w * h * 4), inv = invert(Mp), S = pre.data;
    for (let y = 0; y < h; y++) {
      let [u, v] = apply(inv, x0 + 0.5, y0 + y + 0.5); u -= 0.5; v -= 0.5;
      for (let x = 0, o = y * w * 4; x < w; x++, o += 4, u += inv[0], v += inv[1]) {
        if (u <= -1 || v <= -1 || u >= pw || v >= ph) continue;
        const ix = Math.floor(u), iy = Math.floor(v), fx = u - ix, fy = v - iy;
        let r = 0, g = 0, bl = 0, a = 0;
        for (let k = 0; k < 4; k++) {
          const px = ix + (k & 1), py = iy + (k >> 1);
          if (px < 0 || py < 0 || px >= pw || py >= ph) continue;
          const wt = ((k & 1) ? fx : 1 - fx) * ((k >> 1) ? fy : 1 - fy);
          if (!wt) continue;
          const i = (py * pw + px) * 4;
          r += S[i] * wt; g += S[i + 1] * wt; bl += S[i + 2] * wt; a += S[i + 3] * wt;
        }
        out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = a;
      }
    }
    return { x: x0, y: y0, img: unpremultiply({ width: w, height: h, data: out }) };
  }

  // ---------------- compositing ----------------
  const BLEND_FN = {
    normal: (b, s) => s,
    multiply: (b, s) => b * s,
    screen: (b, s) => b + s - b * s,
    overlay: (b, s) => (b <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s)),
    darken: (b, s) => (b < s ? b : s),
    lighten: (b, s) => (b > s ? b : s),
  };
  // Composite a placed layer onto dst (straight RGBA, modified in place).
  // Cs' = (1 − αb)·Cs + αb·B(Cb, Cs);  αo = αs + αb(1 − αs);  Co = (αs·Cs' + αb(1 − αs)·Cb) / αo
  function composite(dst, p, blend, opacity) {
    const fn = BLEND_FN[blend] || BLEND_FN.normal, op = clamp(opacity, 0, 100) / 100;
    const D = dst.data, S = p.img.data, sw = p.img.width, W = dst.width;
    const x0 = Math.max(0, p.x), y0 = Math.max(0, p.y), x1 = Math.min(W, p.x + sw), y1 = Math.min(dst.height, p.y + p.img.height);
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = ((y - p.y) * sw + (x0 - p.x)) * 4, o = (y * W + x0) * 4; x < x1; x++, i += 4, o += 4) {
        const as = (S[i + 3] / 255) * op;
        if (as <= 0) continue;
        const ab = D[o + 3] / 255;
        if (ab === 0) { D[o] = S[i]; D[o + 1] = S[i + 1]; D[o + 2] = S[i + 2]; D[o + 3] = as * 255; continue; }
        const ao = as + ab * (1 - as);
        for (let c = 0; c < 3; c++) {
          const cs = S[i + c] / 255, cb = D[o + c] / 255, mix = (1 - ab) * cs + ab * fn(cb, cs);
          D[o + c] = ((as * mix + ab * (1 - as) * cb) / ao) * 255;
        }
        D[o + 3] = ao * 255;
      }
    }
    return dst;
  }

  // ---------------- per-layer pipeline + document render ----------------
  // Proxy pixels are used when they hold enough detail for this output scale (1% slack for rounding).
  function pick(source, l, sp) {
    const need = Math.max((sp.kx * l.w) / source.full.width, (sp.ky * l.h) / source.full.height);
    return source.proxy && source.proxy !== source.full && source.proxyScale * 1.01 >= need ? source.proxy : source.full;
  }
  // Placed + adjusted pixels of one layer, cached per layer id when a cache Map is given.
  function layerPixels(l, sources, sp, o) {
    const source = sources[l.src];
    if (!source) throw new Error(`layer "${l.name}" has no pixels (source ${l.src})`);
    const img = pick(source, l, sp), rs = o.radiusScale || sp.scale;
    const key = o.cache && JSON.stringify([l.src, img === source.full, l.x, l.y, l.w, l.h, l.rot, l.flipH, l.flipV,
      o.raw ? 0 : l.settings, sp.CW, sp.CH, sp.box, sp.OW, sp.OH, rs]);
    const hit = o.cache && o.cache.get(l.id);
    if (hit && hit.key === key) return hit.p;
    let p = place(img, l, sp);
    if (p && !o.raw && !isIdentityAdjust(l.settings)) p = { x: p.x, y: p.y, img: E.process(p.img, adjustOnly(l.settings), { radiusScale: rs }) };
    if (o.cache) o.cache.set(l.id, { key, p });
    return p;
  }
  // Composite the document. opts: scale (1 = full res), radiusScale (defaults to scale), cache (Map, reused
  // between renders so only changed layers are re-processed), raw (skip adjustments: the "before" view),
  // layers (render only these). Returns { img, space }.
  function render(doc, sources, opts = {}) {
    const sp = space(doc, opts.scale || 1);
    E.checkOutput(sp.OW, sp.OH); // e.g. a 30,000 px canvas at 400 %: a readable error, not a crashed tab
    const out = { width: sp.OW, height: sp.OH, data: new Uint8ClampedArray(sp.OW * sp.OH * 4) };
    const list = opts.layers || doc.layers, seen = new Set();
    for (const l of list) {
      seen.add(l.id);
      if (!l.visible || !l.opacity) continue;
      const p = layerPixels(l, sources, sp, opts);
      if (p) composite(out, p, l.blend, l.opacity);
    }
    if (opts.cache && !opts.layers) for (const id of [...opts.cache.keys()]) if (!seen.has(id)) opts.cache.delete(id);
    return { img: out, space: sp };
  }

  // Topmost visible layer with a visible pixel at document point (X, Y), or null.
  function layerAt(doc, sources, X, Y, minAlpha = 8) {
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const l = doc.layers[i];
      if (!l.visible || !l.opacity || !sources[l.src]) continue;
      const f = sources[l.src].full, [u, v] = apply(invert(layerMatrix(l, f.width, f.height)), X, Y);
      if (u < 0 || v < 0 || u >= f.width || v >= f.height) continue;
      if (f.data[(Math.floor(v) * f.width + Math.floor(u)) * 4 + 3] >= minAlpha) return l.id;
    }
    return null;
  }

  function alphaBounds(img) {
    const { width: w, height: h, data: d } = img;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  // Bake layers (adjustments, transforms, blend, opacity) into new canvas-space pixels at full resolution.
  // Used by Merge Down and Flatten. trim: crop to the visible pixels. Returns { img, x, y }.
  function rasterize(doc, sources, layers, { trim = true } = {}) {
    const d = { canvas: doc.canvas, crop: { ...NO_CROP }, resize: { scale: 100 }, layers };
    const { img } = render(d, sources, { scale: 1, layers });
    const bb = trim ? alphaBounds(img) : { x: 0, y: 0, w: img.width, h: img.height };
    if (!bb) return { img: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, x: 0, y: 0 };
    return { img: region(img, bb.x, bb.y, bb.w, bb.h), x: bb.x, y: bb.y };
  }

  // Full-resolution layers in output space (crop and size applied, adjustments and transforms baked) plus the
  // composite — what a layered PSD stores. Hidden layers are included.
  function exportLayers(doc, sources) {
    const cache = new Map(), sp = space(doc, 1);
    const layers = doc.layers.map((l) => {
      const p = layerPixels(l, sources, sp, { cache });
      return { name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend, x: p ? p.x : 0, y: p ? p.y : 0, img: p ? p.img : null };
    });
    return { width: sp.OW, height: sp.OH, layers, composite: render(doc, sources, { scale: 1, cache }).img };
  }

  // Small preview of a layer's pixels with its adjustments, fitted in a max×max box.
  function thumbnail(source, settings, max) {
    const f = source.proxy || source.full, k = Math.min(max / f.width, max / f.height, 1);
    const t = resizeImage(f, Math.max(1, Math.round(f.width * k)), Math.max(1, Math.round(f.height * k)));
    return isIdentityAdjust(settings) ? t : E.process(t, adjustOnly(settings), { radiusScale: (k * f.width) / source.full.width });
  }

  // Composite transparent areas onto a solid color (for formats without alpha, and for print).
  function flatten(img, bg = [255, 255, 255]) {
    if (isOpaque(img)) return img;
    const s = img.data, d = new Uint8ClampedArray(s.length);
    for (let i = 0; i < s.length; i += 4) {
      const a = s[i + 3] / 255;
      d[i] = s[i] * a + bg[0] * (1 - a); d[i + 1] = s[i + 1] * a + bg[1] * (1 - a); d[i + 2] = s[i + 2] * a + bg[2] * (1 - a); d[i + 3] = 255;
    }
    return { width: img.width, height: img.height, data: d };
  }

  // Automatic levels for one layer, measured on that layer's pixels as they land in the output.
  function autoLevelsForLayer(doc, sources, l, scale) {
    const sp = space(doc, scale), p = layerPixels(l, sources, sp, { raw: true });
    return p ? E.autoLevelsFor(p.img, adjustOnly(l.settings)) : { inBlack: 0, inWhite: 255 };
  }

  // ---------------- project / layer-stack files (JSON) ----------------
  // { format: "kromafuse-project", version: 1, canvas, crop, resize, layers: [layer…], sources: { id: { data | file } } }
  // data = base64 PNG embedded in the file (.kfproj; .isproj from Image Studio); file = path to an image, relative to the JSON file.
  // A layer may also give "file" directly instead of "src" (hand-written stacks for the CLI).
  function toProject(doc, encoded) {
    const layers = doc.layers.map((l) => { const o = { ...l }; delete o.id; return o; });
    return { format: PROJECT, version: 1, canvas: doc.canvas, crop: doc.crop, resize: doc.resize, layers, sources: encoded };
  }
  // → { doc (layers reference source ids; normalize after loading pixels), refs: { id: { data } | { file } } }
  function readProject(json) {
    const j = typeof json === 'string' ? JSON.parse(json) : json;
    if (!j || !Array.isArray(j.layers)) throw new Error('not a layer document (no "layers" list)');
    const refs = { ...(j.sources || {}) };
    const layers = j.layers.map((l, i) => {
      const o = { ...l };
      if (o.file) { o.src = `file${i}`; refs[o.src] = { file: o.file }; delete o.file; }
      if (!refs[o.src]) throw new Error(`layer ${i + 1} ("${o.name || ''}") has no image`);
      return o;
    });
    return { doc: { canvas: j.canvas, crop: j.crop, resize: j.resize, layers }, refs };
  }

  return {
    BLENDS, ADJUST, PROJECT, adjustDefaults, adjustOnly, isIdentityAdjust, normalizeLayer, normalizeDoc, docFromImage, isGray, capBox,
    mul, apply, invert, layerMatrix, corners, toBox, dragTransform, space, normAngle,
    resizeImage, place, composite, render, layerAt, rasterize, exportLayers, thumbnail, flatten, isOpaque, autoLevelsForLayer,
    toProject, readProject,
  };
});
