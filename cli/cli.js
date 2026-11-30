#!/usr/bin/env node
/*
 * Kromafuse CLI — same engine, layers and format code as the web app, for batch work and agents.
 *
 *   node cli.js process <input> <output> --recipe <recipe.json> [--quality 95] [--ppi 300]
 *   node cli.js compose <stack.json | project.kfproj | layered.psd> <output> [--quality 95] [--ppi 300]
 *   node cli.js layers  <stack.json | project.kfproj | layered.psd>   (the layer list as JSON)
 *   node cli.js stats   <image>                 (tonal statistics as JSON)
 *
 * Reads JPG, PNG, TIFF, PSD. Writes JPG, PNG, TIFF, PSD, BMP, ISPROJ — chosen by the output file extension.
 * Grayscale recipes are written as true 8-bit grayscale in TIFF and PSD.
 * compose: a .psd output keeps the layers; .png keeps transparency; other formats are flattened onto white.
 * Layer-stack JSON format: see README.md ("Layer stacks").
 */
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const { PNG } = require('pngjs');
const E = require('../src/shared/engine.js');
const L = require('../src/shared/layers.js');
const F = require('../src/shared/formats.js');

const agPsd = () => F.initAgPsdForNode(require('ag-psd'));

function decode(buf, name) {
  F.checkHeader(buf); // refuse oversized images before allocating them
  switch (F.sniff(buf)) {
    case 'png': { const p = PNG.sync.read(buf); return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) }; }
    case 'jpeg': {
      const j = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 4096 });
      return { width: j.width, height: j.height, data: new Uint8ClampedArray(j.data) };
    }
    case 'tiff': return F.decodeTiff(buf, require('utif'));
    case 'psd': return F.decodePsd(buf, agPsd());
    default: throw new Error('Unsupported format (JPG, PNG, TIFF, PSD): ' + name);
  }
}
const load = (file) => { F.checkFileSize(fs.statSync(file).size); return decode(fs.readFileSync(file), file); }; // size first, then read

function pngBytes(img) {
  const p = new PNG({ width: img.width, height: img.height });
  Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength).copy(p.data);
  return PNG.sync.write(p);
}

function save(img, file, { quality = 95, ppi = 300, gray = false } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const fmt = F.formatOfPath(file);
  if (!(F.FORMATS[fmt] || {}).alpha) img = L.flatten(img); // no alpha channel in this format: transparent areas → white
  const own = F.encode(img, fmt, { gray, ppi });
  if (own) return fs.writeFileSync(file, own);
  let bytes;
  if (fmt === 'png') bytes = pngBytes(img);
  else if (fmt === 'jpeg') bytes = jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength) }, quality).data;
  else throw new Error(`Unsupported output extension ${path.extname(file)} (use .jpg .png .tif .psd .bmp .kfproj)`);
  fs.writeFileSync(file, F.withDpi(bytes, fmt, ppi));
}

// A layered document from a layer-stack JSON / .kfproj file, a layered PSD, or any single image.
function loadDoc(file) {
  F.checkFileSize(fs.statSync(file).size);
  const buf = fs.readFileSync(file), dir = path.dirname(path.resolve(file)), sources = {};
  const kind = F.sniff(buf);
  if (kind === 'isproj' || /\.json$/i.test(file)) {
    const { doc, refs } = L.readProject(buf.toString('utf8'));
    for (const [id, r] of Object.entries(refs)) {
      sources[id] = { full: r.file ? load(path.resolve(dir, r.file)) : decode(Buffer.from(r.data, 'base64'), `${file} (${id})`) };
    }
    for (const l of doc.layers) { // CLI convenience: "recipe": "path/to/recipe.json" as a layer's settings
      if (l.recipe) { const r = JSON.parse(fs.readFileSync(path.resolve(dir, l.recipe), 'utf8')); l.settings = r.settings || r; delete l.recipe; }
    }
    return { doc: L.normalizeDoc(doc, (s) => [sources[s].full.width, sources[s].full.height]), sources };
  }
  if (kind === 'psd') {
    const p = F.decodePsdLayers(buf, agPsd());
    if (p.layers.length) {
      p.layers.forEach((l, i) => { sources['p' + i] = { full: l.img }; });
      const layers = p.layers.map((l, i) => ({ name: l.name, src: 'p' + i, x: l.x, y: l.y, opacity: l.opacity, blend: l.blend, visible: l.visible }));
      return { doc: L.normalizeDoc({ canvas: { width: p.width, height: p.height }, layers }, (s) => [sources[s].full.width, sources[s].full.height]), sources };
    }
  }
  const img = decode(buf, file);
  sources.bg = { full: img };
  return { doc: L.docFromImage('bg', img.width, img.height), sources };
}

function saveDoc({ doc, sources }, file, opts) {
  const fmt = F.formatOfPath(file);
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  if (fmt === 'psd' && doc.layers.length > 1) return fs.writeFileSync(file, F.encodePsdLayers(L.exportLayers(doc, sources), agPsd(), opts));
  if (fmt === 'isproj') {
    const enc = {}; for (const id of new Set(doc.layers.map((l) => l.src))) enc[id] = { data: pngBytes(sources[id].full).toString('base64') };
    return fs.writeFileSync(file, JSON.stringify(L.toProject(doc, enc)));
  }
  save(L.render(doc, sources).img, file, { ...opts, gray: L.isGray(doc) });
}

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : def;
}

const [cmd, a, b] = process.argv.slice(2);
const outOpts = () => ({ quality: +arg('quality', 95), ppi: +arg('ppi', 300) });
if (cmd === 'stats' && a) {
  console.log(JSON.stringify(E.stats(load(a)), null, 1));
} else if (cmd === 'process' && a && b) {
  const recipeFile = arg('recipe');
  const recipe = recipeFile ? JSON.parse(fs.readFileSync(recipeFile, 'utf8')) : {};
  const settings = E.normalize(recipe.settings || recipe);
  const src = load(a);
  const t = Date.now();
  const out = E.process(src, settings);
  save(out, b, { ...outOpts(), gray: settings.mode.grayscale });
  console.log(`saved ${b} (${out.width}x${out.height}) in ${Date.now() - t} ms`);
  console.log(JSON.stringify(E.stats(out)));
} else if (cmd === 'compose' && a && b) {
  const t = Date.now(), d = loadDoc(a);
  saveDoc(d, b, outOpts());
  const out = L.render(d.doc, d.sources).img;
  console.log(`saved ${b} (${out.width}x${out.height}, ${d.doc.layers.length} layer${d.doc.layers.length > 1 ? 's' : ''}) in ${Date.now() - t} ms`);
  console.log(JSON.stringify(E.stats(out)));
} else if (cmd === 'layers' && a) {
  const { doc } = loadDoc(a);
  console.log(JSON.stringify({ canvas: doc.canvas, layers: doc.layers.map(({ id, settings, ...l }) => l) }, null, 1));
} else {
  console.log('usage:\n  node cli.js process <in> <out> --recipe r.json [--quality 95] [--ppi 300]' +
    '\n  node cli.js compose <stack.json|project.kfproj|layered.psd> <out> [--quality 95] [--ppi 300]' +
    '\n  node cli.js layers <stack.json|project.kfproj|layered.psd>\n  node cli.js stats <image>');
  process.exit(1);
}
