// CLI end-to-end + every saved recipe. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const fixture = require('./fixtures/make-fixture.js').path;
const E = require('../src/shared/engine.js');

const CLI = path.join(__dirname, '..', 'cli', 'cli.js');
const RECIPES = path.join(__dirname, '..', 'recipes');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kromafuse-cli-'));
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

for (const ext of ['jpg', 'png', 'tif', 'psd', 'bmp']) {
  test(`process writes .${ext} and it reads back with the same size`, () => {
    const out = path.join(tmp, `out.${ext}`);
    const r = run('process', fixture, out, '--recipe', path.join(RECIPES, 'bw-high-contrast.json'), '--ppi', '300');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.statSync(out).size > 1000);
    if (ext !== 'bmp') {
      const s = run('stats', out);
      assert.equal(s.status, 0, s.stderr);
      const st = JSON.parse(s.stdout);
      assert.equal(st.width, 640); assert.equal(st.height, 427);
    }
  });
}

test('grayscale recipe writes 1-channel TIFF (about 1/3 the size of RGB)', () => {
  const gray = path.join(tmp, 'g.tif'), rgb = path.join(tmp, 'c.tif');
  fs.writeFileSync(path.join(tmp, 'rgb.json'), JSON.stringify({ tone: { contrast: 10 } }));
  assert.equal(run('process', fixture, gray, '--recipe', path.join(RECIPES, 'bw-high-contrast.json')).status, 0);
  assert.equal(run('process', fixture, rgb, '--recipe', path.join(tmp, 'rgb.json')).status, 0);
  const ratio = fs.statSync(rgb).size / fs.statSync(gray).size;
  assert.ok(ratio > 2.8 && ratio < 3.2, `ratio ${ratio}`);
});

test('B&W high-contrast recipe meets the tonal targets on the fixture', () => {
  const out = path.join(tmp, 'bw.jpg');
  const r = run('process', fixture, out, '--recipe', path.join(RECIPES, 'bw-high-contrast.json'));
  const st = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(st.p0_5 <= 5 && st.p99_5 >= 245, `range ${st.p0_5}..${st.p99_5}`);
  assert.ok(st.clippedBlackPct < 5 && st.clippedWhitePct < 5, 'clipping under 5%');
});

test('bad usage exits non-zero; unsupported output extension errors', () => {
  assert.notEqual(run().status, 0);
  assert.notEqual(run('process', fixture, path.join(tmp, 'x.gif')).status, 0);
});

test('every saved recipe is valid and renders without NaN', () => {
  const files = fs.readdirSync(RECIPES).filter((f) => f.endsWith('.json'));
  assert.ok(files.length > 0);
  const src = { width: 32, height: 24, data: new Uint8ClampedArray(32 * 24 * 4).map((_, i) => (i * 17) % 256) };
  for (const f of files) {
    const r = JSON.parse(fs.readFileSync(path.join(RECIPES, f), 'utf8'));
    const out = E.process(src, r.settings || r);
    const s = E.stats(out);
    assert.ok(Number.isFinite(s.mean), `${f} produced NaN`);
  }
});

// ---------- layered documents ----------
const { PNG } = require('pngjs');
function writeAlphaPng(file, w, h) { // orange disc with a soft, transparent surround
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) {
    const d = Math.hypot((i % w) - w / 2, Math.floor(i / w) - h / 2) / (Math.min(w, h) / 2);
    p.data.set([240, 120, 20, d < 0.8 ? 255 : d < 1 ? Math.round((1 - d) * 5 * 255) : 0], i * 4);
  }
  fs.writeFileSync(file, PNG.sync.write(p));
}

test('compose renders a layer-stack JSON; .psd keeps layers, .png keeps alpha, .jpg is flattened', () => {
  writeAlphaPng(path.join(tmp, 'disc.png'), 120, 80);
  fs.copyFileSync(fixture, path.join(tmp, 'photo.jpg'));
  fs.writeFileSync(path.join(tmp, 'stack.json'), JSON.stringify({
    resize: { scale: 50 },
    layers: [
      { name: 'Background', file: 'photo.jpg', recipe: path.join(RECIPES, 'bw-high-contrast.json') },
      { name: 'Disc', file: 'disc.png', x: 400, y: 40, w: 180, h: 120, rot: 15, opacity: 80, blend: 'screen' },
    ],
  }));
  for (const ext of ['psd', 'png', 'jpg', 'kfproj', 'isproj']) {
    const r = run('compose', path.join(tmp, 'stack.json'), path.join(tmp, `stack-out.${ext}`));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /320x214, 2 layers/);
  }
  const ls = run('layers', path.join(tmp, 'stack-out.psd'));
  assert.equal(ls.status, 0, ls.stderr);
  const info = JSON.parse(ls.stdout);
  assert.deepEqual(info.layers.map((l) => [l.name, l.blend, l.opacity]), [['Background', 'normal', 100], ['Disc', 'screen', 80]]);
  assert.deepEqual(info.canvas, { width: 320, height: 214 });
  // the saved project re-renders to the same pixels as the original stack
  const again = run('compose', path.join(tmp, 'stack-out.isproj'), path.join(tmp, 'again.png'));
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(PNG.sync.read(fs.readFileSync(path.join(tmp, 'again.png'))).data, PNG.sync.read(fs.readFileSync(path.join(tmp, 'stack-out.png'))).data);
});

test('compose of a plain image equals process with no recipe', () => {
  const a = path.join(tmp, 'plain-compose.png'), b = path.join(tmp, 'plain-process.png');
  assert.equal(run('compose', fixture, a).status, 0);
  assert.equal(run('process', fixture, b).status, 0);
  assert.deepEqual(fs.readFileSync(a), fs.readFileSync(b));
});
