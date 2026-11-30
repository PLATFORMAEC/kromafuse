// Static consistency checks between UI, menu, the web platform adapter and engine.
// These catch the "renamed it in one place but not the other" class of bugs. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../src/shared/engine.js');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const html = read('src/renderer/index.html');
const app = read('src/renderer/app.js');
const css = read('src/renderer/app.css');
const web = read('src/renderer/platform-web.js');
const M = require('../src/shared/menu.js');
const all = (re, s) => [...s.matchAll(re)].map((m) => m[1]);
const LOOKS = require('../src/shared/looks.js');

// Top-level keys of the renderer's `const commands = { … }` object. Nested (…) / {…} / `…` / '…' groups are
// stripped first, so keys inside handler bodies (e.g. a modal's `title:`) can't be mistaken for commands.
const COMMANDS = (() => {
  const start = app.indexOf('{', app.indexOf('const commands = {')) + 1;
  let depth = 1, i = start;
  while (depth && i < app.length) { const ch = app[i++]; if (ch === '{') depth++; else if (ch === '}') depth--; }
  let body = app.slice(start, i - 1).replace(/`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'/g, "''");
  for (let prev; prev !== body;) { prev = body; body = body.replace(/\([^()]*\)|\{[^{}]*\}/g, ''); }
  return new Set(body.split(',').map((s) => (s.match(/^\s*(\w+)/) || [])[1]).filter(Boolean));
})();
const hasCommand = (c) => COMMANDS.has(c);

test('every slider maps to a real engine setting', () => {
  const d = E.defaults();
  for (const spec of all(/data-slider="([^"]+)"/g, html)) {
    const [p, , min, max] = spec.split('|');
    if (p.startsWith('export.')) continue;
    const [g, k] = p.split('.');
    assert.ok(d[g] && k in d[g], `slider ${p} not in defaults()`);
    assert.ok(+min <= d[g][k] && d[g][k] <= +max, `default for ${p} outside slider range`);
    const r = E.RANGES[g][k];
    assert.ok(r && r[0] <= +min && +max <= r[1], `slider ${p} (${min}..${max}) reaches outside the engine's clamp range ${r}`);
  }
});

test('the open-file size limit (formats.js) equals the engine limit', () => {
  assert.deepEqual(require('../src/shared/formats.js').LIMITS, E.LIMITS);
});

test('every menu command (shared menu and the web adapter) is handled by the renderer', () => {
  // the shared menu definition + bare send('cmd') calls in platform-web.js
  const cmds = new Set([...M.commands(), ...all(/(?<![.\w])send\('([^']+)'/g, web)]);
  assert.ok(cmds.size > 10);
  for (const c of cmds) {
    if (c.startsWith('focus:')) assert.ok(html.includes(`data-group="${c.slice(6)}"`), `no panel for ${c}`);
    else assert.ok(hasCommand(c), `renderer has no command "${c}"`);
  }
});

test('every toolbar/panel data-cmd button is handled', () => {
  for (const c of new Set(all(/data-cmd="([^"]+)"/g, html))) assert.ok(hasCommand(c), `no command "${c}"`);
});

// Names on the `window.studio = { … }` object the web adapter builds (shorthand and `name: value` entries).
const BRIDGE = (() => {
  const body = web.slice(web.indexOf('window.studio = {'));
  return new Set([...all(/^\s{4}(\w+)(?::|,)/gm, body), ...[...body.matchAll(/^\s{4}((?:\w+,\s*)+\w+),?\s*$/gm)].flatMap((m) => m[1].split(/,\s*/))]);
})();

test('every api.* the renderer uses exists on the web adapter, and the adapter exposes nothing unused', () => {
  const used = new Set(all(/\bapi\.(\w+)\b/g, app));
  assert.ok(BRIDGE.size > 8 && used.size > 8, 'bridge parsed');
  for (const fn of used) assert.ok(BRIDGE.has(fn), `platform-web.js does not expose ${fn}`);
  for (const fn of BRIDGE) assert.ok(used.has(fn), `platform-web.js exposes ${fn}, which app.js never uses`);
});

test('every menu shortcut is valid in a browser and unique', () => {
  for (const it of M.accelerators()) {
    assert.ok(it.cmd || it.webAction, `${it.label} has no action`);
    const k = it.key.replace(/CmdOrCtrl/g, 'Ctrl');
    assert.ok(!['Ctrl+W', 'Ctrl+T', 'Ctrl+N'].includes(k), `${it.label}: ${it.key} is reserved by browsers`);
    // keys people rely on in Chrome/Edge: reload / hard reload, bookmarks, history, dev tools, new windows
    const browserKeys = ['F5', 'Ctrl+R', 'Ctrl+H', ...['R', 'O', 'B', 'I', 'J', 'N', 'T', 'W', 'Delete'].map((x) => `Ctrl+Shift+${x}`)];
    assert.ok(!browserKeys.includes(k), `${it.label}: ${it.key} clashes with a browser shortcut`);
  }
  const keys = M.accelerators().map((it) => it.key);
  assert.equal(new Set(keys).size, keys.length, 'duplicate shortcuts');
  assert.doesNotMatch(JSON.stringify(M.MENU), /"(role|desktop|web|webKey|type)":/, 'no native-menu fields left in the menu');
});

test('product name and version come from one place', () => {
  const P = require('../src/shared/product.js'), V = require('../src/shared/version.js');
  assert.ok(P.name && P.url, 'product.js needs a name and a url');
  assert.equal(V.version, JSON.parse(read('package.json')).version, 'src/shared/version.js must match package.json');
  // no hard-coded product name in user-facing code (comments are fine)
  const code = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  for (const f of ['src/renderer/app.js', 'src/renderer/platform-web.js', 'src/shared/formats.js', 'scripts/build-web.js']) {
    assert.doesNotMatch(code(read(f)), /Image Studio/, `${f} hard-codes the product name; use src/shared/product.js`);
  }
  for (const name of ['Image Studio', P.name]) {
    assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ''), new RegExp(String.raw`>\s*${name}\s*<`, 'i'), 'index.html hard-codes the product name; app.js fills it in');
  }
});

test('every #id the renderer looks up exists in the page or a template', () => {
  const ids = new Set(all(/\$\('#([\w-]+)'\)/g, app));
  // ids come from index.html, from HTML templates in app.js, or from modal button configs ({ id: 'x' })
  for (const id of ids) {
    assert.ok(html.includes(`id="${id}"`) || app.includes(`id="${id}"`) || app.includes(`id: '${id}'`), `#${id} not found`);
  }
});

test('regression guard: [hidden] must beat CSS display rules', () => {
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
});

test('scripts referenced by the page exist', () => {
  for (const src of all(/<script src="([^"]+)"/g, html)) assert.ok(fs.existsSync(path.join(root, 'src/renderer', src)), src);
  for (const src of all(/loadScript\('([^']+)'\)/g, app)) assert.ok(fs.existsSync(path.join(root, 'src/renderer', src)), src);
});

test('command table parsed correctly (sanity check for the tests above)', () => {
  for (const c of ['open', 'save', 'print', 'undo', 'autoLevels', 'about', 'recentChanged']) assert.ok(COMMANDS.has(c), c);
  for (const notCmd of ['title', 'body', 'buttons', 'label', 'value']) assert.ok(!COMMANDS.has(notCmd), `${notCmd} is not a command`);
});

test('built-in looks only use known settings', () => {
  const d = E.defaults();
  for (const [name, look] of Object.entries(LOOKS)) {
    for (const [g, vals] of Object.entries(look)) {
      assert.ok(g in d, `${name}: unknown group ${g}`);
      for (const k of Object.keys(vals)) assert.ok(k in d[g], `${name}: unknown ${g}.${k}`);
    }
  }
});

test('"B&W High Contrast" look and recipes/bw-high-contrast.json are identical', () => {
  const recipe = JSON.parse(read('recipes/bw-high-contrast.json'));
  assert.deepEqual(E.normalize(recipe), E.normalize(LOOKS['B&W High Contrast']));
});

test('engine size helpers agree with the actual pipeline output', () => {
  const img = { width: 123, height: 77, data: new Uint8ClampedArray(123 * 77 * 4) };
  for (const s of [{}, { crop: { left: 10, top: 3, right: 7.5, bottom: 20 } }, { resize: { scale: 37 } },
    { crop: { left: 33, right: 33 }, resize: { scale: 250 } }]) {
    const out = E.process(img, s);
    assert.deepEqual(E.outputSize(123, 77, s), [out.width, out.height], JSON.stringify(s));
  }
});

test('regression guard: re-rendering the Layers list must not scroll the side panel', () => {
  // renderLayers() runs on every edit (each slider move). scrollIntoView() there scrolled the whole panel back up to
  // Layers, so the slider being dragged jumped out of view. Scroll only the list itself.
  const body = app.slice(app.indexOf('function renderLayers()'), app.indexOf('function renderLayers()') + 4000);
  assert.doesNotMatch(body.slice(0, body.indexOf('\n  }\n')), /scrollIntoView/, 'renderLayers() must not call scrollIntoView');
});
