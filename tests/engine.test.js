// Unit tests for the image engine (src/shared/engine.js). Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/shared/engine.js');

function solid(w, h, [r, g, b]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { width: w, height: h, data };
}
function ramp(w = 256, h = 8) { // horizontal 0..255 gray ramp
  const img = solid(w, h, [0, 0, 0]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, v = Math.round((x / (w - 1)) * 255); img.data[i] = img.data[i + 1] = img.data[i + 2] = v; }
  return img;
}
function colorful(w = 64, h = 48) {
  const img = solid(w, h, [0, 0, 0]);
  for (let i = 0, p = 0; i < img.data.length; i += 4, p++) { img.data[i] = (p * 37) % 256; img.data[i + 1] = (p * 91) % 256; img.data[i + 2] = (p * 13) % 256; }
  return img;
}

test('defaults produce an exact identity', () => {
  const src = colorful(), out = E.process(src, E.defaults());
  assert.deepEqual(Array.from(out.data), Array.from(src.data));
});

test('process never mutates the source image', () => {
  const src = colorful(), before = Array.from(src.data);
  E.process(src, { mode: { grayscale: true }, tone: { contrast: 50 }, sharpen: { amount: 200 }, crop: { left: 10 } });
  assert.deepEqual(Array.from(src.data), before);
});

test('normalize fills a partial recipe with defaults', () => {
  const s = E.normalize({ tone: { contrast: 10 } });
  assert.equal(s.tone.contrast, 10);
  assert.equal(s.tone.brightness, 0);
  assert.equal(s.levels.inWhite, 255);
  assert.equal(s.resize.scale, 100);
});

test('crop trims the requested percentages', () => {
  const out = E.process(solid(400, 300, [9, 9, 9]), { crop: { left: 10, right: 10, top: 5, bottom: 5 } });
  assert.equal(out.width, 320); assert.equal(out.height, 270);
});

test('crop never collapses below 1 px', () => {
  const out = E.crop(solid(10, 10, [1, 1, 1]), { left: 60, right: 60, top: 0, bottom: 0 });
  assert.ok(out.width >= 1);
});

test('resize hits the target size and preserves flat color', () => {
  for (const scale of [25, 50, 150, 200]) {
    const out = E.process(solid(100, 60, [120, 60, 30]), { resize: { scale } });
    assert.equal(out.width, Math.round(100 * scale / 100));
    assert.equal(out.height, Math.round(60 * scale / 100));
    for (let i = 0; i < out.data.length; i += 4) {
      assert.ok(Math.abs(out.data[i] - 120) <= 1 && Math.abs(out.data[i + 1] - 60) <= 1 && Math.abs(out.data[i + 2] - 30) <= 1);
    }
  }
});

test('grayscale makes R=G=B and the channel mix changes the result', () => {
  const red = solid(4, 4, [200, 20, 20]);
  const neutral = E.process(red, { mode: { grayscale: true, mixR: 30, mixG: 59, mixB: 11 } });
  const redFilter = E.process(red, { mode: { grayscale: true, mixR: 60, mixG: 40, mixB: 0 } });
  for (let i = 0; i < neutral.data.length; i += 4) assert.ok(neutral.data[i] === neutral.data[i + 1] && neutral.data[i] === neutral.data[i + 2]);
  assert.ok(redFilter.data[0] > neutral.data[0], 'red filter should lighten reds');
});

test('levels map black/white points to 0/255', () => {
  const out = E.process(ramp(), { levels: { inBlack: 50, inWhite: 200 } });
  const at = (x) => out.data[x * 4];
  assert.equal(at(50), 0); assert.equal(at(200), 255); assert.equal(at(0), 0); assert.equal(at(255), 255);
  assert.ok(at(125) > 100 && at(125) < 155);
});

test('levels gamma > 1 brightens midtones, endpoints fixed', () => {
  const out = E.process(ramp(), { levels: { gamma: 1.5 } });
  assert.equal(out.data[0], 0); assert.equal(out.data[255 * 4], 255);
  assert.ok(out.data[128 * 4] > 128);
});

test('brightness and contrast keep pure black and white', () => {
  for (const tone of [{ brightness: 80 }, { brightness: -80 }, { contrast: 90 }, { contrast: -90 }]) {
    const lut = E.toneLUT(E.defaults().levels, Object.assign({ brightness: 0, contrast: 0 }, tone));
    if (tone.contrast < 0) { assert.ok(lut[0] > 0 && lut[255] < 255, 'negative contrast flattens toward gray'); continue; }
    assert.equal(lut[0], 0); assert.equal(lut[255], 255);
  }
});

test('contrast steepens the midtones (S-curve)', () => {
  const lut = E.toneLUT(E.defaults().levels, { brightness: 0, contrast: 50 });
  assert.ok(lut[64] < 64 && lut[192] > 192);
});

test('auto levels stretch a flat image to the full range', () => {
  const flat = ramp(); for (let i = 0; i < flat.data.length; i += 4) for (let c = 0; c < 3; c++) flat.data[i + c] = 60 + flat.data[i + c] * 0.5;
  const out = E.process(flat, { levels: { auto: true, autoClip: 0 } });
  const s = E.stats(out);
  assert.ok(s.p0_5 <= 2 && s.p99_5 >= 253, `range ${s.p0_5}..${s.p99_5}`);
});

test('sharpen amount 0 is identity; amount > 0 increases edge contrast', () => {
  const step = solid(40, 10, [60, 60, 60]);
  for (let y = 0; y < 10; y++) for (let x = 20; x < 40; x++) { const i = (y * 40 + x) * 4; step.data[i] = step.data[i + 1] = step.data[i + 2] = 180; }
  assert.deepEqual(Array.from(E.process(step, { sharpen: { amount: 0 } }).data), Array.from(step.data));
  const sh = E.process(step, { sharpen: { amount: 150, radius: 1.5, threshold: 0 } });
  const row = (x) => sh.data[(5 * 40 + x) * 4];
  assert.ok(row(19) < 60 && row(20) > 180, `edge ${row(19)} / ${row(20)}`);
});

test('clarity leaves pure black and pure white untouched', () => {
  const img = solid(30, 30, [0, 0, 0]);
  for (let i = 0; i < img.data.length / 2; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
  const out = E.process(img, { clarity: { amount: 100, radius: 10 } });
  for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === 0 || out.data[i] === 255);
});

test('stats: zones sum to ~100% and percentiles are ordered', () => {
  const s = E.stats(colorful(128, 96));
  const sum = s.zonesPct.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 0.5, `zones sum ${sum}`);
  assert.ok(s.p0_5 <= s.p25 && s.p25 <= s.median && s.median <= s.p75 && s.p75 <= s.p99_5);
});

test('preview with radiusScale approximates the full-size result', () => {
  const big = colorful(400, 300), s = { mode: { grayscale: true }, clarity: { amount: 40, radius: 20 }, sharpen: { amount: 80, radius: 2 } };
  const full = E.stats(E.process(big, s));
  const proxy = E.stats(E.process(E.resizeTo(big, 200, 150), s, { radiusScale: 0.5 }));
  assert.ok(Math.abs(full.mean - proxy.mean) < 6, `mean ${full.mean} vs ${proxy.mean}`);
});

// ---------------- hostile settings (recipes, looks and projects are files anyone can hand a user) ----------------
test('normalize clamps every setting: huge, infinite, NaN, negative and junk values cannot hang or crash', () => {
  const img = { width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4).fill(128) };
  const evil = [
    { sharpen: { amount: 100, radius: 1e9 } }, { clarity: { amount: 50, radius: Infinity } }, { clarity: { amount: 50, radius: -5 } },
    { resize: { scale: 1e6 } }, { resize: { scale: -10 } }, { crop: { left: -50, right: -50 } }, { crop: { left: 1e9 } },
    { levels: { gamma: 0 } }, { levels: { gamma: NaN, inBlack: '7' } }, { tone: { contrast: 1e300 } }, { mode: { grayscale: 'yes', mixR: 'x' } },
    { sharpen: 'bogus' }, 'nonsense', { __proto__: { evil: 1 }, levels: { __proto__: { gamma: 99 } } },
  ];
  const t0 = Date.now();
  for (const s of evil) {
    const out = E.process(img, s);
    assert.ok(out.width >= 1 && out.width <= 64 * 4 && out.height >= 1 && out.height <= 48 * 4, JSON.stringify(s));
    assert.equal(out.data.length, out.width * out.height * 4);
  }
  assert.ok(Date.now() - t0 < 3000, 'all finished quickly');
  const n = E.normalize({ sharpen: { radius: 1e9 }, crop: { left: -5 }, resize: { scale: 1e6 }, levels: { gamma: NaN }, mode: { grayscale: 1 } });
  assert.equal(n.sharpen.radius, 10); assert.equal(n.crop.left, 0); assert.equal(n.resize.scale, 400);
  assert.equal(n.levels.gamma, 1, 'non-finite falls back to the default'); assert.equal(n.mode.grayscale, true);
  assert.deepEqual(Object.keys(E.normalize({ levels: { junk: 1 } }).levels), Object.keys(E.defaults().levels), 'unknown keys dropped');
});

test('every default is inside its range, and results over the size limit give a readable error', () => {
  const d = E.defaults();
  for (const [g, keys] of Object.entries(E.RANGES)) for (const [k, [lo, hi]] of Object.entries(keys)) assert.ok(lo <= d[g][k] && d[g][k] <= hi, `${g}.${k}`);
  assert.deepEqual(E.normalize(d), d, 'defaults survive normalize unchanged');
  assert.throws(() => E.checkOutput(30001, 10), /over the limit/);
  assert.throws(() => E.checkOutput(20000, 20000), /400 MP/);
  assert.doesNotThrow(() => E.checkOutput(11648, 8736));
});

test('color: saturation −100 is gray, 0 is untouched, +100 intensifies; vibrance favors muted colors', () => {
  const px = (r, g, b) => ({ width: 1, height: 1, data: new Uint8ClampedArray([r, g, b, 255]) });
  const run = (img, color, mode) => Array.from(E.process(img, { color, mode }).data.slice(0, 3));
  assert.deepEqual(run(px(200, 120, 40), {}), [200, 120, 40], 'defaults change nothing');
  const g = run(px(200, 120, 40), { saturation: -100 });
  assert.ok(g[0] === g[1] && g[1] === g[2], `gray: ${g}`);
  const s = run(px(150, 120, 100), { saturation: 50 });
  assert.ok(s[0] > 150 && s[2] < 100, `more saturated: ${s}`);
  // Vibrance: the muted pixel moves (relatively) much more than the already-strong one.
  const spread = (p) => Math.max(...p) - Math.min(...p);
  const muted = run(px(140, 120, 110), { vibrance: 100 }), strong = run(px(250, 120, 10), { vibrance: 100 });
  assert.ok(spread(muted) / 30 > spread(strong) / 240 + 0.4, `muted ${muted} vs strong ${strong}`);
  assert.deepEqual(run(px(200, 120, 40), { saturation: 80 }, { grayscale: true }), run(px(200, 120, 40), {}, { grayscale: true }), 'no effect in grayscale');
  assert.equal(E.normalize({ color: { saturation: 900 } }).color.saturation, 100, 'clamped');
});

test('color balance: Red/Green/Blue scale their channel in RGB only; 0 is untouched', () => {
  const px = () => ({ width: 1, height: 1, data: new Uint8ClampedArray([100, 100, 100, 255]) });
  const run = (balance, mode) => Array.from(E.process(px(), { balance, mode }).data.slice(0, 3));
  assert.deepEqual(run({}), [100, 100, 100]);
  assert.deepEqual(run({ red: 100 }), [150, 100, 100], '+100 = 50 % more red');
  assert.deepEqual(run({ blue: -100 }), [100, 100, 50], '−100 = 50 % less blue');
  assert.deepEqual(run({ red: 100 }, { grayscale: true }), run({}, { grayscale: true }), 'no effect in grayscale');
  assert.equal(E.normalize({ balance: { green: -500 } }).balance.green, -100, 'clamped');
});
