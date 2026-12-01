// Unit tests for layers: compositing, transforms, the per-layer pipeline and layered PSD round-trip. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/shared/engine.js');
const L = require('../src/shared/layers.js');
const F = require('../src/shared/formats.js');
const A = F.initAgPsdForNode(require('ag-psd'));

function solid(w, h, rgba) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba.length === 4 ? rgba : [...rgba, 255], i);
  return { width: w, height: h, data };
}
function colorful(w = 64, h = 48) {
  const img = solid(w, h, [0, 0, 0]);
  for (let i = 0, p = 0; i < img.data.length; i += 4, p++) { img.data[i] = (p * 37) % 256; img.data[i + 1] = (p * 91) % 256; img.data[i + 2] = (p * 13) % 256; }
  return img;
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const source = (full) => ({ full });
// Two-layer document: background `bg` (canvas size) and a layer `top` with the given fields.
function twoLayers(bg, top, fields = {}) {
  const sources = { bg: source(bg), top: source(top) };
  const doc = L.normalizeDoc({ canvas: { width: bg.width, height: bg.height }, layers: [
    { name: 'Background', src: 'bg' }, { name: 'Top', src: 'top', ...fields }] }, (s) => [sources[s].full.width, sources[s].full.height]);
  return { doc, sources };
}

test('a one-layer document is pixel-identical to ImageEngine.process (full res and proxy)', () => {
  const src = colorful(200, 130);
  const recipes = [{}, { mode: { grayscale: true }, levels: { auto: true, autoClip: 0.1 }, tone: { contrast: 20 }, clarity: { amount: 30, radius: 12 }, sharpen: { amount: 60 } },
    { crop: { left: 10, top: 5, right: 7.5, bottom: 12 }, tone: { brightness: 15 } }, { crop: { left: 20, right: 3 }, resize: { scale: 63 }, sharpen: { amount: 80, radius: 1.2 } },
    { resize: { scale: 150 } }];
  for (const r of recipes) {
    const s = E.normalize(r), doc = L.docFromImage('bg', src.width, src.height);
    Object.assign(doc, { crop: s.crop, resize: s.resize }); Object.assign(doc.layers[0].settings, L.adjustOnly(s));
    delete doc.layers[0].settings.crop; delete doc.layers[0].settings.resize;
    assert.deepEqual(Array.from(L.render(doc, { bg: source(src) }).img.data), Array.from(E.process(src, s).data), JSON.stringify(r));
    // preview: the background proxy at the canvas proxy scale, radii scaled like the app does
    const ps = 0.5, proxy = E.resizeTo(src, Math.round(src.width * ps), Math.round(src.height * ps));
    const got = L.render(doc, { bg: { full: src, proxy, proxyScale: ps } }, { scale: ps }).img;
    assert.deepEqual(Array.from(got.data), Array.from(E.process(proxy, s, { radiusScale: ps }).data), 'proxy ' + JSON.stringify(r));
  }
});

test('blend modes match their formulas on an opaque backdrop', () => {
  const b = 0.6, s = 0.3, f = (v) => Math.round(v * 255);
  const expect = { normal: s, multiply: b * s, screen: b + s - b * s, overlay: 1 - 2 * (1 - b) * (1 - s), darken: s, lighten: b };
  for (const [blend, v] of Object.entries(expect)) {
    const { doc, sources } = twoLayers(solid(4, 4, [f(b), f(b), f(b)]), solid(4, 4, [f(s), f(s), f(s)]), { blend });
    const out = L.render(doc, sources).img;
    assert.ok(Math.abs(px(out, 1, 1)[0] - v * 255) <= 1.01, `${blend}: ${px(out, 1, 1)[0]} vs ${v * 255}`);
    assert.equal(px(out, 1, 1)[3], 255);
  }
});

test('opacity mixes linearly; 0 % and hidden layers change nothing', () => {
  const bg = solid(4, 4, [200, 100, 0]), top = solid(4, 4, [0, 100, 200]);
  let r = twoLayers(bg, top, { opacity: 25 });
  assert.deepEqual(px(L.render(r.doc, r.sources).img, 0, 0), [150, 100, 50, 255]);
  for (const f of [{ opacity: 0 }, { visible: false }]) {
    r = twoLayers(bg, top, f);
    assert.deepEqual(px(L.render(r.doc, r.sources).img, 2, 2), [200, 100, 0, 255], JSON.stringify(f));
  }
});

test('a layer over transparency keeps its alpha; flatten puts it on white', () => {
  const sources = { a: source(solid(4, 4, [255, 0, 0, 128])) };
  const doc = L.normalizeDoc({ canvas: { width: 6, height: 6 }, layers: [{ src: 'a', x: 1, y: 1 }] }, () => [4, 4]);
  const out = L.render(doc, sources).img;
  assert.deepEqual(px(out, 0, 0), [0, 0, 0, 0], 'outside the layer stays transparent');
  assert.deepEqual(px(out, 2, 2), [255, 0, 0, 128]);
  assert.deepEqual(px(L.flatten(out), 2, 2), [255, 127, 127, 255]);
  assert.deepEqual(px(L.flatten(out), 0, 0), [255, 255, 255, 255]);
});

test('integer moves copy pixels exactly; flips mirror; 180° = flip H + flip V', () => {
  const bg = solid(20, 12, [0, 0, 0]), top = colorful(6, 4);
  let r = twoLayers(bg, top, { x: 5, y: 3 });
  let out = L.render(r.doc, r.sources).img;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) assert.deepEqual(px(out, 5 + x, 3 + y), px(top, x, y));
  r = twoLayers(bg, top, { x: 5, y: 3, flipH: true });
  out = L.render(r.doc, r.sources).img;
  for (let x = 0; x < 6; x++) assert.deepEqual(px(out, 5 + x, 4), px(top, 5 - x, 1), `flipH x=${x}`);
  const rot = twoLayers(bg, top, { x: 5, y: 3, rot: 180 }), both = twoLayers(bg, top, { x: 5, y: 3, flipH: true, flipV: true });
  const a = L.render(rot.doc, rot.sources).img, b = L.render(both.doc, both.sources).img;
  for (let i = 0; i < a.data.length; i++) assert.ok(Math.abs(a.data[i] - b.data[i]) <= 1, `pixel ${i}: ${a.data[i]} vs ${b.data[i]}`);
});

test('scaling resamples with the engine (flat color stays flat) and lands on the requested box', () => {
  const { doc, sources } = twoLayers(solid(100, 80, [0, 0, 0]), solid(40, 40, [90, 160, 30]), { x: 10, y: 20, w: 20, h: 10 });
  const out = L.render(doc, sources).img;
  assert.deepEqual(px(out, 10, 20), [90, 160, 30, 255]); assert.deepEqual(px(out, 29, 29), [90, 160, 30, 255]);
  assert.deepEqual(px(out, 30, 25), [0, 0, 0, 255]); assert.deepEqual(px(out, 15, 30), [0, 0, 0, 255]);
});

test('rotation by 90° turns the box about its centre', () => {
  const l = L.normalizeLayer({ x: 10, y: 20, w: 40, h: 10, rot: 90 });
  const c = L.corners(l).map(([x, y]) => [Math.round(x), Math.round(y)]);
  assert.deepEqual(c, [[35, 5], [35, 45], [25, 45], [25, 5]]); // nw ne se sw, centre (30, 25)
  const { doc, sources } = twoLayers(solid(60, 50, [0, 0, 0]), solid(40, 10, [255, 255, 255]), { x: 10, y: 20, w: 40, h: 10, rot: 90 });
  const out = L.render(doc, sources).img;
  assert.equal(px(out, 30, 10)[0], 255, 'inside the turned box'); assert.equal(px(out, 15, 25)[0], 0, 'outside it');
});

test('dragTransform: move, corner scale with fixed anchor and aspect, edge scale, rotate', () => {
  const l = L.normalizeLayer({ x: 100, y: 50, w: 200, h: 100 });
  assert.deepEqual(L.dragTransform(l, 'move', { x: 0, y: 0 }, { x: 12.4, y: -7.6 }), { x: 112, y: 42 });
  const se = L.dragTransform(l, 'se', { x: 300, y: 150 }, { x: 400, y: 160 }, { keepAspect: true });
  assert.deepEqual(se, { x: 100, y: 50, w: 300, h: 150 }, 'nw corner stays put, 2:1 kept');
  assert.deepEqual(L.dragTransform(l, 'w', { x: 100, y: 100 }, { x: 50, y: 130 }), { x: 50, y: 50, w: 250, h: 100 });
  assert.deepEqual(L.dragTransform(l, 'rotate', { x: 200, y: 0 }, { x: 300, y: 100 }), { rot: 90 });
  // on a rotated layer the opposite corner stays fixed on the canvas
  const r = L.normalizeLayer({ x: 100, y: 50, w: 200, h: 100, rot: 30 }), anchor = L.corners(r)[0];
  const moved = { ...r, ...L.dragTransform(r, 'se', L.corners(r)[2], { x: 420, y: 330 }) };
  const a2 = L.corners(moved)[0];
  assert.ok(Math.hypot(a2[0] - anchor[0], a2[1] - anchor[1]) < 1.5, `anchor moved ${anchor} → ${a2}`);
});

test('layerAt picks the topmost visible pixel and ignores transparent parts', () => {
  const top = solid(10, 10, [255, 0, 0]);
  for (let i = 0; i < 5 * 10 * 4; i += 4) top.data[i + 3] = 0; // upper half transparent
  let r = twoLayers(solid(40, 40, [0, 0, 0]), top, { x: 10, y: 10 });
  assert.equal(L.layerAt(r.doc, r.sources, 15, 17), 2);
  assert.equal(L.layerAt(r.doc, r.sources, 15, 12), 1, 'transparent part → layer below');
  assert.equal(L.layerAt(r.doc, r.sources, 2, 2), 1);
  r = twoLayers(solid(40, 40, [0, 0, 0]), top, { x: 10, y: 10, visible: false });
  assert.equal(L.layerAt(r.doc, r.sources, 15, 17), 1, 'hidden layers are not hit');
});

test('adjustments apply only to their own layer', () => {
  const { doc, sources } = twoLayers(solid(20, 10, [200, 40, 40]), solid(10, 10, [40, 200, 40]), { x: 10 });
  doc.layers[1].settings.mode.grayscale = true;
  const out = L.render(doc, sources).img, left = px(out, 2, 2), right = px(out, 15, 2);
  assert.deepEqual(left, [200, 40, 40, 255], 'background untouched');
  assert.ok(right[0] === right[1] && right[1] === right[2], 'top layer is gray');
});

test('per-layer cache: only the changed layer is re-processed', () => {
  const { doc, sources } = twoLayers(colorful(60, 40), solid(10, 10, [9, 9, 9]), { x: 5, y: 5 });
  doc.layers[0].settings.clarity.amount = 40;
  const cache = new Map();
  const a = L.render(doc, sources, { cache }).img, bgEntry = cache.get(1);
  doc.layers[1].x = 30;
  const b = L.render(doc, sources, { cache }).img;
  assert.equal(cache.get(1), bgEntry, 'background reused');
  assert.notDeepEqual(Array.from(a.data), Array.from(b.data));
  const fresh = L.render(doc, sources).img;
  assert.deepEqual(Array.from(b.data), Array.from(fresh.data), 'cached render equals an uncached one');
});

test('rasterize (merge down) reproduces the composite of the merged layers', () => {
  const { doc, sources } = twoLayers(colorful(30, 20), solid(8, 8, [250, 250, 0, 200]), { x: 4, y: 3, blend: 'multiply', opacity: 70, rot: 20 });
  const merged = L.rasterize(doc, sources, doc.layers, { trim: true });
  assert.deepEqual([merged.x, merged.y, merged.img.width, merged.img.height], [0, 0, 30, 20]);
  const before = L.render(doc, sources).img;
  const one = L.normalizeDoc({ canvas: doc.canvas, layers: [{ src: 'm', x: merged.x, y: merged.y }] }, () => [30, 20]);
  const after = L.render(one, { m: source(merged.img) }).img;
  assert.deepEqual(Array.from(after.data), Array.from(before.data));
});

test('layered PSD round-trip keeps names, offsets, opacity, blend, visibility and pixels', () => {
  const top = colorful(7, 5); for (let i = 3; i < top.data.length; i += 8) top.data[i] = 128;
  const { doc, sources } = twoLayers(colorful(32, 24), top, { name: 'Logo', x: 9, y: 6, opacity: 60, blend: 'screen', visible: false });
  doc.layers[0].settings.mode.grayscale = true;
  const ex = L.exportLayers(doc, sources), bytes = F.encodePsdLayers(ex, A, { ppi: 240 });
  assert.equal(F.sniff(bytes), 'psd');
  const back = F.decodePsdLayers(bytes, A);
  assert.deepEqual([back.width, back.height, back.layers.length], [32, 24, 2]);
  const [b0, b1] = back.layers;
  assert.deepEqual([b0.name, b0.x, b0.y, b0.opacity, b0.blend, b0.visible], ['Background', 0, 0, 100, 'normal', true]);
  assert.deepEqual([b1.name, b1.x, b1.y, b1.opacity, b1.blend, b1.visible], ['Logo', 9, 6, 60, 'screen', false]);
  assert.deepEqual(Array.from(b1.img.data), Array.from(top.data), 'layer pixels (with alpha) exact');
  const g = px(b0.img, 3, 3); assert.ok(g[0] === g[1] && g[1] === g[2], 'per-layer adjustment baked into the background');
  assert.ok(back.composite && back.composite.width === 32, 'flattened composite stored too');
  // flattened readers still get the composite
  assert.equal(F.decodePsd(bytes, A).width, 32);
});

test('cropped/resized documents export layers in output space', () => {
  const { doc, sources } = twoLayers(colorful(100, 50), solid(10, 10, [1, 2, 3]), { x: 60, y: 20 });
  doc.crop = { left: 50, top: 0, right: 0, bottom: 0 }; doc.resize = { scale: 50 };
  const ex = L.exportLayers(doc, sources);
  assert.deepEqual([ex.width, ex.height], [25, 25]);
  assert.deepEqual([ex.layers[1].x, ex.layers[1].y, ex.layers[1].img.width, ex.layers[1].img.height], [5, 10, 5, 5]);
});

test('project JSON round-trip, and hand-written stacks with "file" layers', () => {
  const { doc } = twoLayers(colorful(10, 10), solid(4, 4, [1, 1, 1]), { name: 'Mark', x: 3, rot: 45, opacity: 50, blend: 'overlay' });
  doc.layers[1].settings.tone.contrast = 33;
  const j = JSON.parse(JSON.stringify(L.toProject(doc, { bg: { data: 'x' }, top: { data: 'y' } })));
  assert.equal(j.format, L.PROJECT);
  const { doc: d2, refs } = L.readProject(j);
  assert.deepEqual(Object.keys(refs).sort(), ['bg', 'top']);
  const n = L.normalizeDoc(d2, (s) => (s === 'bg' ? [10, 10] : [4, 4]));
  assert.deepEqual(n, doc);
  const hand = L.readProject({ layers: [{ file: 'a.jpg' }, { file: 'b.png', x: 5, blend: 'screen' }] });
  assert.deepEqual(hand.refs, { file0: { file: 'a.jpg' }, file1: { file: 'b.png' } });
  assert.throws(() => L.readProject({ layers: [{ name: 'x' }] }), /no image/);
});

test('histogram ignores fully transparent pixels', () => {
  const img = solid(4, 2, [10, 10, 10]); for (let i = 0; i < 16; i += 4) img.data.set([250, 250, 250, 0], i);
  const h = E.histogram(img);
  assert.equal(h.total, 4); assert.equal(h.lum[250], 0); assert.equal(h.lum[10], 4);
});

// ---------------- hostile project files ----------------
test('normalizeDoc: absurd or non-finite sizes in a project are bounded, never allocated', () => {
  const doc = L.normalizeDoc({ canvas: { width: 1e9, height: NaN }, layers: [
    { src: 's1', w: 1e7, h: 1e7, x: Infinity, y: -1e300, rot: NaN, opacity: 'x', blend: 'constructor' },
    { src: 's1', w: -5, h: 'big' },
  ] });
  const [a, b] = doc.layers;
  for (const l of [a, b]) {
    assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y) && Number.isFinite(l.rot), 'finite position');
    assert.ok(l.w >= 1 && l.h >= 1 && l.w <= E.LIMITS.side && l.h <= E.LIMITS.side && l.w * l.h <= E.LIMITS.pixels, `${l.w}×${l.h}`);
  }
  assert.equal(a.blend, 'normal', 'inherited property names are not blend modes');
  assert.ok(doc.canvas.width <= E.LIMITS.side && doc.canvas.height >= 1, JSON.stringify(doc.canvas));
  assert.deepEqual(L.capBox(60000, 30000), { w: 15491, h: 7745 }, 'proportions kept');
  assert.deepEqual(L.capBox(640, 427), { w: 640, h: 427 }, 'normal sizes untouched');
});

test('a resize that would exceed the size limit is a readable error, not an out-of-memory crash', () => {
  const doc = L.normalizeDoc({ canvas: { width: 30000, height: 2 }, resize: { scale: 400 }, layers: [{ src: 's1', w: 30000, h: 2 }] });
  assert.throws(() => L.render(doc, {}), /result would be 120,000 × 8 px/);
});

test('layer-count limit: a project or PSD with more than 300 layers is refused before its pixels are decoded', () => {
  const many = Array.from({ length: E.LIMITS.layers + 1 }, () => ({ src: 's1', w: 2, h: 2 }));
  assert.throws(() => L.normalizeDoc({ canvas: { width: 4, height: 4 }, layers: many }), /301 layers; the limit is 300/);
  assert.doesNotThrow(() => L.normalizeDoc({ canvas: { width: 4, height: 4 }, layers: many.slice(1) }));
  const px = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) };
  const psd = F.encodePsdLayers({ width: 4, height: 4, composite: { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(255) },
    layers: many.map((_, i) => ({ name: `L${i}`, x: 0, y: 0, img: px, opacity: 100, blend: 'normal', visible: true })) }, A);
  assert.throws(() => F.decodePsdLayers(psd, A), /301 layers/);
  assert.deepEqual(F.LIMITS, E.LIMITS);
});

test('a PSD with masks, clipping or group opacity opens with a plain warning (it may look different)', () => {
  const px = (w, h, v) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(v) });
  const bytes = A.writePsdUint8Array({ width: 4, height: 4, imageData: px(4, 4, 255), children: [
    { name: 'base', left: 0, top: 0, imageData: px(4, 4, 200) },
    { name: 'grp', opacity: 0.5, children: [
      { name: 'masked', left: 0, top: 0, imageData: px(4, 4, 100), mask: { left: 0, top: 0, right: 4, bottom: 4, imageData: px(4, 4, 0) } },
      { name: 'clip', left: 0, top: 0, clipping: true, imageData: px(4, 4, 50) },
    ] },
  ] }, { generateThumbnail: false });
  const p = F.decodePsdLayers(bytes, A);
  assert.match(p.notes[0], /group opacity|layer masks|clipping masks/);
  for (const f of ['layer masks', 'clipping masks', 'group opacity']) assert.ok(p.notes[0].includes(f), `${f} in: ${p.notes[0]}`);
  assert.match(p.notes[0], /may look different .* saving over the original would remove them/);
  // A plain layered PSD gets no warning.
  const plain = F.decodePsdLayers(A.writePsdUint8Array({ width: 4, height: 4, imageData: px(4, 4, 255),
    children: [{ name: 'a', left: 0, top: 0, imageData: px(4, 4, 9) }, { name: 'b', left: 0, top: 0, imageData: px(4, 4, 99) }] }, { generateThumbnail: false }), A);
  assert.deepEqual(plain.notes, []);
});
