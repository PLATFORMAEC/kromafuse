// Renderer (UI). Image math lives in ../shared/engine.js and ../shared/layers.js, formats in ../shared/formats.js.
// This file holds UI state and never touches pixels itself. All file, print, settings and menu access goes through
// `api` (window.studio), which platform-web.js implements with browser APIs.
(() => {
  'use strict';
  const E = window.ImageEngine;
  const F = window.ImageFormats;
  const L = window.ImageLayers;
  const LOOKS = window.ImageLooks;
  const P = window.ImageProduct;   // product name, tagline, site URL (rename in src/shared/product.js)
  const V = window.ImageVersion;   // version + build stamp
  const Z = window.ImageZip;
  const api = window.studio;
  const NOTES = {
    jpeg: 'Universal. Small files; best for sharing and most print labs.',
    png: 'Lossless. Larger files; good for web graphics and archiving. Keeps transparency.',
    tiff: 'Lossless print standard. Grayscale images are saved as true 8-bit gray.',
    psd: 'Photoshop document; opens in Photoshop, Affinity, GIMP. Keeps your layers (names, opacity, blend, visibility); adjustments and transforms are baked in.',
    pdf: 'One page sized to the image at the resolution below.',
    webp: 'Modern web format; ~30% smaller than JPEG. Keeps transparency. Not for print.',
    bmp: 'Uncompressed Windows bitmap.',
    isproj: `${P.name} project: keeps every layer, transform and per-layer adjustment editable. Opens only in ${P.name}.`,
  };
  // Save formats, in menu order, from the shared registry.
  const FORMATS = Object.fromEntries(F.writableFormats().map((k) => [k, { ...F.FORMATS[k], note: NOTES[k] }]));
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const esc = F.escapeHtml;
  const baseName = (p) => p.split(/[\\/]/).pop();
  const stem = (p) => p.replace(/\.[^.\\/]+$/, '');            // path or name without extension
  const dirName = (p) => p.replace(/[\\/][^\\/]+$/, '');
  const PROXY_MAX = 1600;
  const ZOOMS = [0.05, 0.1, 0.167, 0.25, 0.333, 0.5, 0.667, 1, 1.5, 2, 3, 4, 6, 8];
  const NO_CROP = { left: 0, top: 0, right: 0, bottom: 0 };
  const DOC_GROUPS = ['crop', 'resize'];                        // whole-image settings; everything else is per layer
  const EXP_DEFAULTS = { format: 'jpeg', quality: 95, ppi: 300 };
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    eye: svg('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    eyeOff: svg('<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" opacity=".45"/><path d="M4 4l16 16"/>'),
    lock: svg('<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    unlock: svg('<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 7.6-1.8"/>'),
  };

  const st = {
    doc: null,              // { id, path, name, state, sources, proxyScale, nextId, nextSrc, caches }
                            //   state = the undoable layer document (see layers.js), sources = layer pixels
    sel: null,              // id of the selected layer (selection is not an undo step)
    settings: E.defaults(), // view used by the panels: the document's crop/resize + the selected layer's adjustments
    history: [], future: [], savedJSON: '',
    zoom: 'fit', before: false,
    crop: false, cropBackup: null, aspect: 'free',
    exp: { ...EXP_DEFAULTS },
    print: { paper: 'Letter 8.5 × 11 in', orient: 'auto', size: 'fit', width: 6, margin: 0.5, caption: 'none', text: '' },
    savePath: null, store: {}, lastOut: null, view: null,
  };
  let docSeq = 0;
  const saveExp = () => api.storeSet('export', st.exp);

  // ======================= layer document helpers =======================
  const layers = () => st.doc.state.layers;
  const selLayer = () => (st.doc ? layers().find((l) => l.id === st.sel) || null : null);
  const selIndex = () => layers().findIndex((l) => l.id === st.sel);
  const canvasSize = () => st.doc.state.canvas;
  function ensureSel() { const ls = layers(); if (!ls.some((l) => l.id === st.sel)) st.sel = ls.length ? ls[ls.length - 1].id : null; }
  // The panels edit st.settings; its groups are the live objects of the document (crop/resize) and the selected layer.
  function bind() {
    if (!st.doc) { st.settings = E.defaults(); return; }
    ensureSel();
    const d = st.doc.state, l = selLayer();
    st.settings = { crop: d.crop, resize: d.resize };
    for (const g of L.ADJUST) st.settings[g] = l.settings[g];
  }
  function setGroup(g, v) { if (DOC_GROUPS.includes(g)) st.doc.state[g] = v; else selLayer().settings[g] = v; }
  function makeSource(full) {
    const m = Math.max(full.width, full.height), ps = m > PROXY_MAX ? PROXY_MAX / m : 1;
    return { full, proxy: ps < 1 ? L.resizeImage(full, Math.round(full.width * ps), Math.round(full.height * ps)) : full, proxyScale: ps };
  }
  function addSource(full) { const id = 's' + ++st.doc.nextSrc; st.doc.sources[id] = makeSource(full); return id; }
  const newId = () => st.doc.nextId++;
  function uniqueName(base) {
    const names = new Set(layers().map((l) => l.name));
    if (!names.has(base)) return base;
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
  }

  // One edit = change the document, refresh the UI and preview, and record an undo step.
  function edit(fn) {
    if (!st.doc) return;
    fn();
    bind(); syncUI(); schedule(); commit();
  }

  // ======================= sliders =======================
  const syncers = [];
  const twins = {}; // setting path → syncers of every slider showing it (e.g. Shadows in Color Mode and Levels' Black point)
  $$('[data-slider]').forEach((el) => {
    const [p, label, min, max, step, ownId] = el.dataset.slider.split('|'); // ownId: when one setting has two sliders
    const [g, k] = p.split('.'), isExport = g === 'export';
    const get = () => (isExport ? st.exp[k] : st.settings[g][k]);
    const id = ownId || 's_' + p.replace('.', '_');
    el.className = 'row';
    el.innerHTML = `<label for="${id}" title="Double-click to reset">${label}</label>
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}"><output></output>`;
    const input = el.querySelector('input'), out = el.querySelector('output');
    const dec = step.includes('.') ? step.split('.')[1].length : 0;
    const show = (v) => { out.textContent = (+v).toFixed(Math.min(dec, 2)); input.setAttribute('aria-valuetext', out.textContent); };
    const sync = () => { const v = get(); input.value = v; show(v); };
    syncers.push(sync); (twins[p] = twins[p] || []).push(sync);
    input.addEventListener('input', () => {
      show(input.value);
      if (isExport) { st.exp[k] = +input.value; return; } // export options don't affect the preview
      st.settings[g][k] = +input.value;
      for (const f of twins[p]) f(); // a linked slider for the same setting moves along while dragging
      if (g === 'levels' && k !== 'autoClip') st.settings.levels.auto = false;
      schedule();
    });
    input.addEventListener('change', () => (isExport ? saveExp() : commit()));
    el.querySelector('label').addEventListener('dblclick', () => {
      if (isExport) { st.exp[k] = EXP_DEFAULTS[k]; saveExp(); syncUI(); return; }
      edit(() => { st.settings[g][k] = E.defaults()[g][k]; });
    });
  });

  function syncUI() {
    syncers.forEach((f) => f());
    $$('[data-mode]').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'gray') === st.settings.mode.grayscale));
    // Show each control only where it does something; only the RGB Color / Grayscale buttons change the mode.
    const gray = st.settings.mode.grayscale;
    $('#filters').hidden = !gray;
    // RGB Color: Red/Green/Blue color balance. Grayscale: tonal balance (Shadows/Midtones/Highlights) + B&W filters.
    for (const id of ['t_shadows', 't_midtones', 't_highlights']) $(`#${id}`).closest('.row').hidden = !gray;
    for (const k of ['red', 'green', 'blue']) $(`#s_balance_${k}`).closest('.row').hidden = gray;
    $('#mixNote').textContent = gray
      ? 'Tonal balance: darken the shadows, lift the midtones, brighten the highlights. The filters change how colors turn to gray.'
      : 'Color balance: slide right for more of a color, left for less.';
    for (const k of ['saturation', 'vibrance']) $(`#s_color_${k}`).disabled = gray;
    $('#colorNote').textContent = gray
      ? 'Vibrance and saturation apply in RGB Color.'
      : 'Vibrance boosts muted colors most and spares strong ones. Saturation changes every color equally.';
    $('#fmtSel').value = st.exp.format;
    const layered = st.doc && layers().length > 1, keeps = st.exp.format === 'psd' || st.exp.format === 'isproj';
    $('#fmtNote').textContent = FORMATS[st.exp.format].note +
      (layered && !keeps ? ` This image has ${layers().length} layers: ${FORMATS[st.exp.format].label} saves a flattened copy. Choose PSD or ${FORMATS.isproj.label} to keep the layers.` : '');
    $('#qualityRow').hidden = !FORMATS[st.exp.format].lossy;
    $('#ppiIn').value = st.exp.ppi;
    const has = !!st.doc;
    $$('[data-needs-doc]').forEach((b) => (b.disabled = !has));
    $('#undoBtn').disabled = !has || st.history.length < 2;
    $('#redoBtn').disabled = !has || !st.future.length;
    $('#cropBtn').classList.toggle('on', st.crop);
    $('#moveBtn').classList.toggle('on', has && !st.crop);
    $('#overlay').classList.toggle('active', has);
    $('#overlay').classList.toggle('crop', st.crop);
    document.body.classList.toggle('has-doc', has);
    renderLayers(); syncTransform();
    updateDirty();
  }

  // ======================= history =======================
  function commit() {
    if (!st.doc) return;
    const cur = JSON.stringify(st.doc.state);
    if (cur === JSON.stringify(st.history[st.history.length - 1])) return;
    st.history.push(JSON.parse(cur));
    if (st.history.length > 200) st.history.shift();
    st.future = [];
    syncUI();
  }
  // Move one step between the undo and redo stacks (history keeps the current state on top).
  function step(from, to, nativeCmd, minFrom) {
    if (isTyping()) return document.execCommand(nativeCmd);
    if (!st.doc || from.length < minFrom) return;
    to.push(from.pop());
    st.doc.state = clone(st.history[st.history.length - 1]);
    bind(); syncUI(); schedule(); showSource(); // layer count in the status bar
  }
  const undo = () => step(st.history, st.future, 'undo', 2);
  const redo = () => step(st.future, st.history, 'redo', 1);
  function isDirty() { return !!st.doc && JSON.stringify(st.doc.state) !== st.savedJSON; }
  function updateDirty() {
    const d = isDirty();
    api.setDirty(d);
    document.title = st.doc ? `${d ? '● ' : ''}${st.doc.name} — ${P.name}` : P.name;
  }
  const isTyping = () => { const a = document.activeElement; return a && (a.type === 'text' || a.type === 'number'); };
  const inControl = () => { const a = document.activeElement; return a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); };

  // ======================= open / close =======================
  const confirmModal = async (title, html, okLabel) =>
    (await modal({ title, body: html, buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, primary: true }] })) === true;
  const confirmDiscard = () => !isDirty() || confirmModal('Unsaved changes', `<p>Discard your edits to <b>${esc(st.doc.name)}</b>?</p>`, 'Discard');

  // Formats Chromium can't decode (TIFF, PSD) are read with libraries that load on first use.
  const loaded = {};
  const loadScript = (src) => new Promise((res, rej) => {
    if (loaded[src]) return res();
    const s = document.createElement('script'); s.src = src;
    s.onload = () => { loaded[src] = true; res(); }; s.onerror = () => rej(new Error('could not load ' + src));
    document.head.appendChild(s);
  });
  // These paths are rewritten to vendor/… by the web build (scripts/build-web.js).
  const loadAgPsd = () => loadScript('../../node_modules/ag-psd/dist/bundle.js');
  const u8 = (bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  // iPhone/iPad Safari refuses any canvas over 16.7 MP (4096²), so a 24 or 48 MP phone photo would fail or come out
  // blank. There, photos the browser decodes open scaled down to fit (with a note); larger TIFF/PSD files are refused.
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const DEVICE_MAX = IOS ? 4096 * 4096 : Infinity;
  const FILE_MAX = IOS ? 256 * 1024 * 1024 : F.LIMITS.fileBytes; // a phone tab has far less memory
  // Every file the app opens goes through here: its size and the first 2 MB are checked BEFORE the whole file is
  // loaded, so a 5 GB file, or a small file declaring 400 MP, is refused at once instead of exhausting memory.
  async function readChecked(p) {
    const h = await api.readHead(p, 2 * 1024 * 1024);
    F.checkFileSize(h.size, FILE_MAX);
    const kind = F.sniff(h.bytes);
    if (kind && kind !== 'isproj') {
      const s = F.checkHeader(h.bytes);
      // On a phone, files the browser can't scale while decoding (TIFF, PSD) must fit as they are.
      if (s && (kind === 'tiff' || kind === 'psd') && s.width * s.height > DEVICE_MAX) throw tooBigForDevice(s.width, s.height);
    }
    return api.readFile(p);
  }
  const tooBigForDevice = (w, h) => new Error(`the image is ${w} × ${h} px, more than this device's browser can hold (about ${Math.round(DEVICE_MAX / 1e6)} MP). Open it on a computer instead.`);
  // One flat image (PSDs give their flattened composite).
  async function decode(bytes) {
    const img = await decodeAny(bytes);
    if (img.width * img.height > DEVICE_MAX) throw tooBigForDevice(img.width, img.height);
    return img;
  }
  async function decodeAny(bytes) {
    const b = u8(bytes);
    const kind = F.sniff(b);
    if (kind === 'tiff') {
      await loadScript('../../node_modules/pako/dist/pako.min.js');
      await loadScript('../../node_modules/utif/UTIF.js');
      return F.decodeTiff(b, window.UTIF);
    }
    if (kind === 'psd') {
      await loadAgPsd();
      return F.decodePsd(b, window.agPsd);
    }
    if (kind === 'isproj') throw new Error('a project file cannot be added as a single image');
    const hs = F.checkHeader(b); // refuse oversized images before the browser decodes them
    const opts = { imageOrientation: 'from-image', premultiplyAlpha: 'none' };
    if (hs && hs.width * hs.height > DEVICE_MAX) {
      // Scale the shorter side, so the result fits whichever way EXIF orientation turns the photo.
      opts.resizeWidth = Math.floor(Math.min(hs.width, hs.height) * Math.sqrt(DEVICE_MAX / (hs.width * hs.height)));
      opts.resizeQuality = 'high';
      toast(`Opened at a reduced size: this device's browser can't hold ${Math.round(hs.width * hs.height / 1e6)} MP. Use a computer for full resolution.`);
    }
    const bmp = await createImageBitmap(new Blob([b]), opts);
    try { F.checkSize(bmp.width, bmp.height); } catch (e) { bmp.close(); throw e; } // formats whose header we don't read
    const c = new OffscreenCanvas(bmp.width, bmp.height), ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0); bmp.close();
    const d = ctx.getImageData(0, 0, c.width, c.height);
    return { width: d.width, height: d.height, data: d.data };
  }
  const b64ToBytes = (s) => { const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
  function bytesToB64(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const resolvePath = (dir, p) => (/^([a-z]:[\\/]|[\\/])/i.test(p) ? p : `${dir}\\${p}`);
  // A layered document from any file: project (.kfproj / layer stack), layered PSD, or a single image.
  // → { state, sources, notes }
  async function decodeDocument(bytes, path) {
    const b = u8(bytes), kind = F.sniff(b), sources = {};
    let n = 0;
    const put = (full) => { const id = 's' + ++n; sources[id] = makeSource(full); return id; };
    if (kind === 'isproj') {
      const { doc, refs } = L.readProject(new TextDecoder().decode(b)), ids = {};
      for (const [id, r] of Object.entries(refs)) {
        ids[id] = put(await decode(r.file ? (await readChecked(resolvePath(dirName(path), r.file))).bytes : b64ToBytes(r.data)));
      }
      doc.layers.forEach((l) => { l.src = ids[l.src]; });
      return { state: L.normalizeDoc(doc, (s) => [sources[s].full.width, sources[s].full.height]), sources, notes: [] };
    }
    if (kind === 'psd') {
      await loadAgPsd();
      const p = F.decodePsdLayers(b, window.agPsd);
      if (p.layers.length > 1 || !p.composite) {
        const ls = p.layers.map((l, i) => ({ name: l.name, src: put(l.img), x: l.x, y: l.y, opacity: l.opacity, blend: l.blend, visible: l.visible,
          locked: i === 0 && l.name === 'Background' }));
        return { state: L.normalizeDoc({ canvas: { width: p.width, height: p.height }, layers: ls }, (s) => [sources[s].full.width, sources[s].full.height]), sources, notes: p.notes };
      }
      const id = put(p.composite);
      return { state: L.docFromImage(id, p.width, p.height), sources, notes: [] };
    }
    const full = await decode(b), id = put(full);
    return { state: L.docFromImage(id, full.width, full.height), sources, notes: [] };
  }
  async function openPath(p) {
    // File → Open Recent still works while a dialog is open; replacing that dialog with "Discard your edits?"
    // would leave the first one (a running batch, say) waiting forever.
    if (!$('#modal').hidden) return toast('Finish or close the open dialog first, then open the file.');
    if (!(await confirmDiscard())) return;
    busy(true, 'Opening…');
    try {
      const f = await readChecked(p);
      const { state, sources, notes } = await decodeDocument(f.bytes, f.path);
      const c = state.canvas, m = Math.max(c.width, c.height);
      st.doc = { id: ++docSeq, path: f.path, name: f.name, state, sources, proxyScale: m > PROXY_MAX ? PROXY_MAX / m : 1,
        nextId: Math.max(0, ...state.layers.map((l) => l.id)) + 1, nextSrc: Object.keys(sources).length, caches: {} };
      st.sel = null; bind();
      st.history = [clone(state)]; st.future = [];
      st.savedJSON = JSON.stringify(state); st.savePath = null; st.zoom = 'fit';
      exitCrop(false);
      $('#welcome').hidden = true; $('#canvasWrap').hidden = false;
      $('#sFile').textContent = f.path; showSource();
      api.addRecent(f.path).then((r) => { st.store.recent = r; });
      syncUI(); schedule();
      // Stays on screen until dismissed: "this PSD will look different" must not vanish after 6 seconds.
      if (notes.length) toast(`Opened with notes: ${notes.slice(0, 3).join('; ')}${notes.length > 3 ? '…' : ''}`, null, null, { sticky: true });
    } catch (e) {
      toast(`Couldn't open that file (${e.message || e}). Supported: JPG, PNG, TIFF, PSD, WebP, GIF, BMP, AVIF, ${P.name} projects.`);
    } finally { busy(false); }
  }
  function showSource() {
    const c = canvasSize(), n = layers().length;
    $('#sSrc').textContent = `Source ${c.width} × ${c.height}${n > 1 ? ` · ${n} layers` : ''}`;
  }
  async function openDialog() {
    const [p] = await api.openDialog({});
    if (p) openPath(p);
  }
  async function closeImage() {
    if (!st.doc || !(await confirmDiscard())) return;
    st.doc = null; cache = null; exitCrop(false); bind();
    $('#canvasWrap').hidden = true; $('#welcome').hidden = false;
    $('#sFile').textContent = 'No image'; ['#sSrc', '#sOut', '#sClip', '#sMs'].forEach((s) => ($(s).textContent = ''));
    $('#zoomLabel').textContent = '—';
    renderRecent(); syncUI(); drawHist(null);
  }

  // ======================= layers: add / duplicate / delete / order / merge / flatten =======================
  function selectLayer(id) {
    if (!st.doc || st.sel === id) return;
    st.sel = id; bind(); syncUI(); drawOverlay();
    const t = $('#target'); t.classList.add('flash'); setTimeout(() => t.classList.remove('flash'), 250);
  }
  async function addLayerDialog() {
    if (!st.doc) return;
    const paths = await api.openDialog({ title: 'Add image as a new layer', multi: true });
    if (paths.length) addLayersFromPaths(paths);
  }
  // New layers go above the selected one, centred; images larger than the canvas are scaled to fit 90% of it.
  async function addLayersFromPaths(paths, dropped) {
    if (!st.doc) return;
    busy(true, 'Adding layer…');
    const added = [];
    try {
      for (const p of paths) {
        try { added.push({ p, img: await decode((await readChecked(p)).bytes) }); } catch (e) { toast(`Couldn't add ${baseName(p)}: ${e.message || e}`); }
      }
      if (!added.length) return;
      const c = canvasSize();
      exitCrop(true);
      edit(() => {
        for (const { p, img } of added) {
          const k = Math.min(1, (c.width * 0.9) / img.width, (c.height * 0.9) / img.height);
          const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
          const l = L.normalizeLayer({ id: newId(), name: uniqueName(stem(baseName(p))), src: addSource(img),
            x: Math.round((c.width - w) / 2), y: Math.round((c.height - h) / 2), w, h }, img.width, img.height);
          layers().splice(selIndex() + 1, 0, l);
          st.sel = l.id;
        }
      });
      showSource();
      const what = added.length > 1 ? `${added.length} images as new layers` : `"${stem(baseName(added[0].p))}" as a new layer`;
      if (dropped) toast(`Added ${what}`, 'Open as a new image instead', () => { undo(); openPath(added[0].p); });
      else toast(`Added ${what}. Drag it on the photo to place it.`);
    } finally { busy(false); }
  }
  function duplicateLayer() {
    const l = selLayer(); if (!l) return;
    edit(() => {
      const c = { ...clone(l), id: newId(), name: uniqueName(`${l.name} copy`), locked: false };
      layers().splice(selIndex() + 1, 0, c); st.sel = c.id;
    });
    showSource();
  }
  function deleteLayer() {
    const l = selLayer(); if (!l) return;
    if (layers().length === 1) { toast('An image needs at least one layer.'); return; }
    edit(() => {
      const i = selIndex(); layers().splice(i, 1);
      st.sel = layers()[Math.max(0, i - 1)].id;
    });
    showSource();
    toast(`Deleted layer "${l.name}"`, 'Undo', undo);
  }
  function moveLayer(dir) {
    const i = selIndex(), j = i + dir;
    if (!st.doc || i < 0 || j < 0 || j >= layers().length) return;
    edit(() => { const ls = layers(); [ls[i], ls[j]] = [ls[j], ls[i]]; });
  }
  // Reorder by drag: ids in display order (top first) after the drop.
  function reorderTo(displayIds) {
    const byId = new Map(layers().map((l) => [l.id, l]));
    edit(() => { st.doc.state.layers = displayIds.slice().reverse().map((id) => byId.get(id)); });
  }
  async function mergeDown() {
    const i = selIndex();
    if (!st.doc || i < 0) return;
    if (i === 0) { toast('There is no layer below this one to merge into.'); return; }
    const up = layers()[i], lo = layers()[i - 1];
    if (!up.visible || !lo.visible) { toast('Show both layers before merging them.'); return; }
    busy(true, 'Merging layers…'); await tick();
    try {
      // the upper layer is blended into the lower layer's own pixels; the result keeps the lower layer's blend and opacity
      const r = L.rasterize(st.doc.state, st.doc.sources, [{ ...lo, opacity: 100, blend: 'normal' }, up]);
      const src = addSource(r.img);
      edit(() => {
        Object.assign(lo, { src, x: r.x, y: r.y, w: r.img.width, h: r.img.height, rot: 0, flipH: false, flipV: false, settings: L.adjustDefaults() });
        layers().splice(i, 1); st.sel = lo.id;
      });
      showSource();
    } finally { busy(false); }
  }
  async function flattenImage() {
    if (!st.doc) return;
    if (layers().length === 1) { toast('The image already has a single layer.'); return; }
    const hidden = layers().filter((l) => !l.visible);
    if (hidden.length && !(await confirmModal('Flatten image', `<p>Discard ${hidden.length} hidden layer${hidden.length > 1 ? 's' : ''}?</p>`, 'Flatten'))) return;
    busy(true, 'Flattening…'); await tick();
    try {
      const c = canvasSize(), r = L.rasterize(st.doc.state, st.doc.sources, layers().filter((l) => l.visible), { trim: false });
      const src = addSource(r.img);
      edit(() => {
        const l = L.normalizeLayer({ id: newId(), name: 'Background', src, w: c.width, h: c.height, locked: true }, c.width, c.height);
        st.doc.state.layers = [l]; st.sel = l.id;
      });
      showSource();
    } finally { busy(false); }
  }
  // Transform edits on the selected layer (blocked while it is locked).
  function txEdit(fn) {
    const l = selLayer(); if (!l) return;
    if (l.locked) { lockedToast(l); syncTransform(); return; }
    edit(() => fn(l));
  }
  let lockedToastAt = 0;
  function lockedToast(l) {
    if (Date.now() - lockedToastAt < 3000) return;
    lockedToastAt = Date.now();
    toast(`"${l.name}" is locked, so it can't be moved or resized.`, 'Unlock', () => edit(() => { l.locked = false; }));
  }
  const fitLayer = () => txEdit((l) => {
    const c = canvasSize(), k = Math.min(c.width / l.w, c.height / l.h);
    Object.assign(l, { w: Math.round(l.w * k), h: Math.round(l.h * k), rot: 0 });
    Object.assign(l, { x: Math.round((c.width - l.w) / 2), y: Math.round((c.height - l.h) / 2) });
  });
  const resetTransform = () => txEdit((l) => {
    const f = st.doc.sources[l.src].full, cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    Object.assign(l, { w: f.width, h: f.height, x: Math.round(cx - f.width / 2), y: Math.round(cy - f.height / 2), rot: 0, flipH: false, flipV: false });
  });
  function freeTransform() {
    const l = selLayer(); if (!l) return;
    if (st.crop) exitCrop(true);
    run('focus:transform');
    if (l.locked) lockedToast(l);
    drawOverlay();
  }

  // ======================= layers panel =======================
  const thumbCache = new Map();
  function paintThumb(canvas, l) {
    const key = `${st.doc.id}|${l.src}|${JSON.stringify(l.settings)}|${canvas.width}x${canvas.height}`; // source ids repeat across documents
    let t = thumbCache.get(key);
    if (!t) {
      t = L.thumbnail(st.doc.sources[l.src], l.settings, Math.min(canvas.width, canvas.height * 1.4));
      if (thumbCache.size > 200) thumbCache.clear();
      thumbCache.set(key, t);
    }
    const ctx = canvas.getContext('2d'), k = Math.min(canvas.width / t.width, canvas.height / t.height, 1);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (k >= 1) ctx.putImageData(new ImageData(t.data, t.width, t.height), Math.round((canvas.width - t.width) / 2), Math.round((canvas.height - t.height) / 2));
    else { // taller than the slot: draw scaled (display only; the pixels come from the engine)
      const c = new OffscreenCanvas(t.width, t.height); c.getContext('2d').putImageData(new ImageData(t.data, t.width, t.height), 0, 0);
      ctx.drawImage(c, (canvas.width - t.width * k) / 2, (canvas.height - t.height * k) / 2, t.width * k, t.height * k);
    }
  }
  function renderLayers() {
    const ul = $('#layerList'), has = !!st.doc;
    if (ul.dataset.dragging) return;
    $('#layerProps').hidden = !has; $('#target').hidden = !has;
    if (!has) {
      ul.innerHTML = ''; ul.hidden = true; $('#layerCount').textContent = '';
      $('#layerHint').textContent = 'Open an image to start. It becomes the Background layer; add graphics or photos on top.';
      return;
    }
    ul.hidden = false;
    const ls = layers(), sel = selLayer(), i = selIndex(), hadFocus = ul.contains(document.activeElement);
    ul.innerHTML = [...ls].reverse().map((l) => {
      const meta = [l.blend !== 'normal' ? L.BLENDS[l.blend] : '', l.opacity < 100 ? `${Math.round(l.opacity)}%` : '', !l.visible ? 'hidden' : '']
        .filter(Boolean).join(' · ');
      const on = l.id === st.sel, label = `${l.name}${meta ? `, ${meta}` : ''}${l.locked ? ', locked' : ''}`;
      return `<li class="layer${on ? ' sel' : ''}${l.visible ? '' : ' off'}" data-id="${l.id}" tabindex="${on ? 0 : -1}" aria-current="${on}"
          aria-label="${esc(label)}" title="Click to select · drag to reorder · double-click the name to rename (keyboard: ↑/↓ select, F2 rename)">
        <button class="eye" data-act="eye" aria-pressed="${!l.visible}" aria-label="${l.visible ? 'Hide' : 'Show'} layer ${esc(l.name)}" title="${l.visible ? 'Hide layer' : 'Show layer'}">${l.visible ? ICONS.eye : ICONS.eyeOff}</button>
        <canvas class="thumb" width="92" height="68"></canvas>
        <span class="lname">${esc(l.name)}${meta ? `<small>${esc(meta)}</small>` : ''}</span>
        <button class="lock${l.locked ? ' on' : ''}" data-act="lock" aria-pressed="${l.locked}" aria-label="${l.locked ? 'Unlock' : 'Lock'} layer ${esc(l.name)}" title="${l.locked ? 'Locked: can\'t be moved or resized. Click to unlock.' : 'Lock position (prevents moving, resizing and rotating)'}">${l.locked ? ICONS.lock : ICONS.unlock}</button>
      </li>`;
    }).join('');
    ul.querySelectorAll('li').forEach((li) => paintThumb(li.querySelector('canvas'), ls.find((l) => l.id === +li.dataset.id)));
    $('#layerCount').textContent = ls.length > 1 ? `${ls.length}` : '';
    $('#layerHint').textContent = ls.length === 1
      ? 'Tip: add a logo, texture or another photo on top with “Add image”, or drop image files onto the photo.' : '';
    $('#lBlend').value = sel.blend;
    $('#lOpacity').value = sel.opacity; $('#lOpacityOut').textContent = `${Math.round(sel.opacity)}%`;
    $('#lMerge').disabled = i < 1; $('#lDel').disabled = ls.length < 2; $('#lFlat').disabled = ls.length < 2;
    $('#targetName').textContent = sel.name;
    paintThumb($('#targetThumb'), sel);
    // Keep the selected row visible inside the layer list only, and only when the selection changes.
    // (Scrolling the row into view the browser way would also scroll the whole side panel back up to Layers on every slider move.)
    const li = ul.querySelector('li.sel');
    if (li && ul.dataset.shown !== String(st.sel)) {
      ul.dataset.shown = String(st.sel);
      const top = li.offsetTop - ul.offsetTop, bottom = top + li.offsetHeight;
      if (top < ul.scrollTop) ul.scrollTop = top;
      else if (bottom > ul.scrollTop + ul.clientHeight) ul.scrollTop = bottom - ul.clientHeight;
    }
    if (li && hadFocus) li.focus({ preventScroll: true });
  }
  $('#lBlend').innerHTML = Object.entries(L.BLENDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('#lBlend').addEventListener('change', (e) => { const l = selLayer(); if (l) edit(() => { l.blend = e.target.value; }); });
  $('#lOpacity').addEventListener('input', (e) => {
    const l = selLayer(); if (!l) return;
    l.opacity = +e.target.value; $('#lOpacityOut').textContent = `${l.opacity}%`; schedule();
  });
  $('#lOpacity').addEventListener('change', () => commit());

  // Row interactions: click selects, buttons toggle, drag reorders, double-click renames.
  const list = $('#layerList');
  let rowDrag = null;
  list.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('li'); if (!li || e.button !== 0 || e.target.closest('button, input')) return;
    rowDrag = { id: +li.dataset.id, y0: e.clientY, moving: false };
  });
  list.addEventListener('pointermove', (e) => {
    if (!rowDrag) return;
    if (!rowDrag.moving && Math.abs(e.clientY - rowDrag.y0) < 5) return;
    if (!rowDrag.moving) list.setPointerCapture(e.pointerId); // capture only once it is a drag, so clicks still reach the row
    rowDrag.moving = true; list.dataset.dragging = '1';
    const rows = [...list.querySelectorAll('li')];
    rows.forEach((r) => r.classList.remove('drop-above', 'drop-below'));
    list.querySelector(`li[data-id="${rowDrag.id}"]`).classList.add('dragging');
    let slot = rows.length;
    for (let k = 0; k < rows.length; k++) { const b = rows[k].getBoundingClientRect(); if (e.clientY < b.top + b.height / 2) { slot = k; break; } }
    rowDrag.slot = slot;
    if (slot < rows.length) rows[slot].classList.add('drop-above'); else rows[rows.length - 1].classList.add('drop-below');
  });
  list.addEventListener('pointerup', () => {
    const d = rowDrag; rowDrag = null; delete list.dataset.dragging;
    if (!d) return;
    if (!d.moving) { selectLayer(d.id); return; }
    const ids = [...list.querySelectorAll('li')].map((r) => +r.dataset.id), from = ids.indexOf(d.id);
    let to = d.slot; ids.splice(from, 1); if (to > from) to--;
    ids.splice(to, 0, d.id);
    if (ids.join() !== [...layers()].reverse().map((l) => l.id).join()) { st.sel = d.id; reorderTo(ids); } else renderLayers();
  });
  list.addEventListener('pointercancel', () => { rowDrag = null; delete list.dataset.dragging; renderLayers(); });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const l = layers().find((x) => x.id === +b.closest('li').dataset.id);
    edit(() => { if (b.dataset.act === 'eye') l.visible = !l.visible; else l.locked = !l.locked; });
  });
  // Keyboard: ↑/↓/Home/End select (top of the list = front), F2 or Enter renames.
  list.addEventListener('keydown', (e) => {
    const li = e.target.closest('li'); if (!li || e.target !== li || !st.doc) return;
    const ids = [...list.querySelectorAll('li')].map((r) => +r.dataset.id), k = ids.indexOf(+li.dataset.id);
    const to = { ArrowUp: k - 1, ArrowDown: k + 1, Home: 0, End: ids.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault(); e.stopPropagation(); // arrows here pick layers instead of nudging them
      if (to >= 0 && to < ids.length) selectLayer(ids[to]);
    } else if (e.key === 'F2' || e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      li.querySelector('.lname').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }
  });
  list.addEventListener('dblclick', (e) => {
    const span = e.target.closest('.lname'); if (!span) return;
    const l = layers().find((x) => x.id === +span.closest('li').dataset.id);
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = l.name; inp.maxLength = 120; inp.setAttribute('aria-label', 'Layer name');
    span.textContent = ''; span.appendChild(inp); inp.focus(); inp.select();
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      const v = inp.value.trim();
      if (ok && v && v !== l.name) edit(() => { l.name = v; }); else renderLayers();
    };
    inp.addEventListener('keydown', (k) => { k.stopPropagation(); if (k.key === 'Enter') finish(true); else if (k.key === 'Escape') finish(false); });
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('pointerdown', (k) => k.stopPropagation());
  });

  // ======================= transform panel =======================
  function syncTransform() {
    const l = selLayer(), off = !l || l.locked;
    for (const [id, v] of [['#tX', l && l.x], ['#tY', l && l.y], ['#tW', l && l.w], ['#tH', l && l.h], ['#tR', l && l.rot]]) {
      const el = $(id);
      el.disabled = off;
      if (document.activeElement !== el) el.value = l ? Math.round(v * 10) / 10 : '';
    }
    $$('[data-cmd="flipH"], [data-cmd="flipV"], [data-cmd="fitLayer"]').forEach((b) => (b.disabled = off));
    $('#txNote').innerHTML = !l ? '' : l.locked
      ? `<b>${esc(l.name)}</b> is locked. Click its lock in Layers to move or resize it.`
      : 'Move tool (V): drag the layer on the photo. Corner handles resize (hold Shift to keep proportions); the round handle rotates (Shift snaps to 15°). Arrow keys nudge 1 px, Shift+arrow 10 px.';
  }
  const txField = (id, fn) => $(id).addEventListener('change', (e) => { const v = +e.target.value; if (Number.isFinite(v)) txEdit((l) => fn(l, v)); });
  txField('#tX', (l, v) => { l.x = Math.round(v); });
  txField('#tY', (l, v) => { l.y = Math.round(v); });
  txField('#tW', (l, v) => { const w = Math.max(1, Math.round(v)); if (linked()) l.h = Math.max(1, Math.round((l.h * w) / l.w)); l.w = w; Object.assign(l, L.capBox(l.w, l.h)); });
  txField('#tH', (l, v) => { const h = Math.max(1, Math.round(v)); if (linked()) l.w = Math.max(1, Math.round((l.w * h) / l.h)); l.h = h; Object.assign(l, L.capBox(l.w, l.h)); });
  txField('#tR', (l, v) => { l.rot = L.normAngle(v); });
  const linked = () => $('#tLink').classList.contains('on');
  $('#tLink').addEventListener('click', () => $('#tLink').classList.toggle('on'));

  // ======================= save =======================
  const fmtOf = (p) => { const f = F.formatOfPath(p); return FORMATS[f] ? f : 'jpeg'; };
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const encOpts = (settings) => ({ quality: st.exp.quality, ppi: st.exp.ppi, gray: settings.mode.grayscale });
  // putImageData only reads, so engine buffers are wrapped without copying.
  const paint = (canvas, img) => canvas.getContext('2d').putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  async function encodeAs(img, fmt, { quality = 95, ppi = 300, gray = false } = {}) {
    const own = F.encode(img, fmt, { gray, ppi });
    if (own) return own;
    const c = new OffscreenCanvas(img.width, img.height);
    paint(c, img);
    const b = await c.convertToBlob({ type: 'image/' + fmt, quality: quality / 100 });
    // browsers that can't encode a type (e.g. WebP in Safari) silently return PNG instead
    if (b.type !== 'image/' + fmt) throw new Error(`this browser can't write ${FORMATS[fmt] ? FORMATS[fmt].label : fmt} files; choose another format`);
    return F.withDpi(new Uint8Array(await b.arrayBuffer()), fmt, ppi);
  }
  // The full-resolution composite (crop, size, every visible layer).
  const renderFull = () => L.render(st.doc.state, st.doc.sources).img;
  // Encode the whole document. PSD keeps layers, .kfproj keeps everything editable, the rest is flattened.
  async function encodeDoc(fmt) {
    const s = st.doc.state, n = s.layers.length;
    if (fmt === 'isproj') {
      const enc = {};
      for (const id of new Set(s.layers.map((l) => l.src))) enc[id] = { data: bytesToB64(await encodeAs(st.doc.sources[id].full, 'png')) };
      const [w, h] = outDims();
      return { bytes: new TextEncoder().encode(JSON.stringify(L.toProject(s, enc))), w, h, layers: n };
    }
    if (fmt === 'psd' && n > 1) {
      await loadAgPsd();
      const ex = L.exportLayers(s, st.doc.sources);
      return { bytes: F.encodePsdLayers(ex, window.agPsd, { ppi: st.exp.ppi }), w: ex.width, h: ex.height, layers: n };
    }
    let out = renderFull();
    if (!FORMATS[fmt].alpha) out = L.flatten(out); // transparent areas → white
    return { bytes: await encodeAs(out, fmt, { quality: st.exp.quality, ppi: st.exp.ppi, gray: L.isGray(s) }), w: out.width, h: out.height, layers: 1 };
  }
  // Saving a flattened copy of a layered image keeps the "unsaved" mark, so the layers aren't lost by accident.
  function markSaved(p, fmt) {
    st.savePath = p;
    // A download (Firefox, Safari, phones) can be cancelled or blocked by the browser without the page knowing, so it
    // never counts as saved: the close-tab warning stays on. Only a real file written through the picker does.
    const downloaded = p.startsWith('Downloads/');
    if (!downloaded && (layers().length === 1 || fmt === 'psd' || fmt === 'isproj')) st.savedJSON = JSON.stringify(st.doc.state);
    syncUI();
  }
  async function save(asNew) {
    if (!st.doc) return;
    let p = !asNew && st.savePath;
    if (st.exp.format === 'pdf' && !p) return pdfOnePage(); // the browser's print dialog writes the PDF
    if (!p) {
      const ext = FORMATS[st.exp.format].ext;
      p = await api.saveDialog({ defaultPath: `${stem(st.doc.path)} - edited.${ext}`, ext });
      if (!p) return;
      if (p.toLowerCase() === st.doc.path.toLowerCase() &&
        !(await confirmModal('Replace the original?', '<p>This overwrites your original photo. The original pixels cannot be recovered.</p>', 'Overwrite original'))) return;
    }
    const fmt = fmtOf(p);
    if (fmt === 'pdf') return pdfOnePage();
    busy(true, 'Saving full resolution…');
    await tick(); // let the busy badge paint
    try {
      const r = await encodeDoc(fmt);
      await api.writeFile(p, r.bytes);
      markSaved(p, fmt);
      const kept = r.layers > 1 ? `, ${r.layers} layers` : layers().length > 1 ? ', flattened' : '';
      toast(p.startsWith('Downloads/')
        ? `Downloaded ${baseName(p)} (${r.w} × ${r.h}, ${FORMATS[fmt].label}${kept}). Check your Downloads folder: this browser can't tell ${P.name} whether the download finished, so it will still warn before you close the tab.`
        : `Saved ${baseName(p)} (${r.w} × ${r.h}, ${FORMATS[fmt].label}${kept})`);
    } catch (e) { toast('Save failed: ' + (e.message || e)); }
    finally { busy(false); }
  }

  // One page, sized to the image at the export resolution. The browser's print dialog writes the PDF, so the app
  // never learns where it went and the image is not marked as saved.
  function pdfOnePage() {
    return runPrint('pdf', (iw, ih) => {
      const w = iw / st.exp.ppi, h = ih / st.exp.ppi, r = { x: 0, y: 0, w, h };
      return { page: { w, h }, frame: r, img: r, caption: null, ppi: st.exp.ppi };
    });
  }

  // ======================= print & PDF =======================
  const PAPERS = {
    'Letter 8.5 × 11 in': [8.5, 11], 'Legal 8.5 × 14 in': [8.5, 14], 'Tabloid 11 × 17 in': [11, 17],
    'Super B 13 × 19 in': [13, 19], 'A4 210 × 297 mm': [8.268, 11.693], 'A3 297 × 420 mm': [11.693, 16.535],
    'Photo 4 × 6 in': [4, 6], 'Photo 5 × 7 in': [5, 7], 'Photo 8 × 10 in': [8, 10],
    'Print 11 × 14 in': [11, 14], 'Print 16 × 20 in': [16, 20], 'Print 20 × 24 in': [20, 24],
  };
  // All geometry in inches. Returns page, frame (visible clip box), img (placed image), caption, effective ppi.
  function printLayout(o, iw, ih) {
    let [pw, ph] = PAPERS[o.paper] || PAPERS['Letter 8.5 × 11 in'];
    const land = o.orient === 'landscape' || (o.orient === 'auto' && iw > ih);
    if (land !== pw > ph) [pw, ph] = [ph, pw];
    const m = clamp(+o.margin || 0, 0, Math.min(pw, ph) / 3);
    const capText = o.caption === 'name' ? (st.doc ? stem(st.doc.name) : '') : o.caption === 'custom' ? o.text : '';
    const capH = capText ? 0.4 : 0;
    const area = { x: m, y: m, w: pw - 2 * m, h: ph - 2 * m - capH }, a = iw / ih;
    let img, frame;
    if (o.size === 'fill') {
      const s = Math.max(area.w / iw, area.h / ih), w = iw * s, h = ih * s;
      frame = { ...area }; img = { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
    } else {
      let w, h;
      if (o.size === 'actual') { w = iw / st.exp.ppi; h = ih / st.exp.ppi; }
      else if (o.size === 'width') { w = Math.max(0.5, +o.width || 1); h = w / a; }
      else { w = Math.min(area.w, area.h * a); h = w / a; }
      img = { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
      const x0 = Math.max(img.x, area.x), y0 = Math.max(img.y, area.y);
      const x1 = Math.min(img.x + w, area.x + area.w), y1 = Math.min(img.y + h, area.y + area.h);
      frame = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
    }
    const clipped = o.size !== 'fill' && (frame.w < img.w - 1e-3 || frame.h < img.h - 1e-3);
    const caption = capText ? { x: m, y: frame.y + frame.h + 0.14, w: pw - 2 * m, text: capText } : null;
    return { page: { w: pw, h: ph }, frame, img, caption, ppi: iw / img.w, clipped };
  }
  async function runPrint(mode, layoutFn) {
    busy(true, mode === 'pdf' ? 'Creating PDF…' : 'Preparing print…');
    await tick();
    try {
      const out = L.flatten(renderFull()), L2 = layoutFn(out.width, out.height);
      const big = out.width * out.height > 12e6; // keep very large prints manageable
      const bytes = await encodeAs(out, big ? 'jpeg' : 'png', { quality: 100, ppi: Math.round(L2.ppi) });
      if (mode === 'pdf') toast('In the print dialog, choose "Save as PDF" as the printer.');
      const title = st.doc ? stem(st.doc.name) + (mode === 'pdf' ? ' - print' : '') : P.name;
      const r = await api.printJob({ bytes, mime: big ? 'image/jpeg' : 'image/png', page: L2.page, frame: L2.frame, img: L2.img, caption: L2.caption, title });
      if (!r.ok) toast('Print failed: ' + r.reason);
      return r.ok;
    } catch (e) { toast('Print failed: ' + (e.message || e)); return false; }
    finally { busy(false); }
  }
  async function printDialog(pdfOnly) {
    if (!st.doc) return;
    const o = st.print, thumb = L.flatten(processed(st.doc.proxyScale, false).out); // usually the cached preview
    const tc = new OffscreenCanvas(thumb.width, thumb.height);
    paint(tc, thumb);
    const [ow, oh] = outDims();
    const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
    const action = await modal({
      title: pdfOnly ? 'Save as PDF' : 'Print', wide: true,
      body: `<div class="printgrid"><canvas id="pPrev" width="760" height="800"></canvas><div>
        <div class="field"><span>Paper</span><select id="pPaper">${Object.keys(PAPERS).map((k) => opt(k, k, o.paper)).join('')}</select></div>
        <div class="field"><span>Orientation</span><select id="pOrient">${opt('auto', 'Match image', o.orient)}${opt('portrait', 'Portrait', o.orient)}${opt('landscape', 'Landscape', o.orient)}</select></div>
        <div class="field"><span>Image size</span><select id="pSize">${opt('fit', 'Fit within margins', o.size)}${opt('fill', 'Fill page (crops edges)', o.size)}${opt('actual', `Actual size at ${st.exp.ppi} ppi`, o.size)}${opt('width', 'Custom width…', o.size)}</select></div>
        <div class="field" id="pWidthRow"><span>Width (in)</span><input type="number" id="pWidth" min="0.5" max="60" step="0.25" value="${o.width}"></div>
        <div class="field"><span>Margins (in)</span><input type="number" id="pMargin" min="0" max="4" step="0.125" value="${o.margin}"></div>
        <div class="field"><span>Caption</span><select id="pCap">${opt('none', 'None', o.caption)}${opt('name', 'File name', o.caption)}${opt('custom', 'Custom text…', o.caption)}</select></div>
        <div class="field" id="pTextRow"><span>Text</span><input type="text" id="pText" value="${esc(o.text)}" placeholder="Title · Place · Year"></div>
        <div id="pInfo" class="note"></div>
      </div></div>`,
      buttons: pdfOnly
        ? [{ label: 'Cancel', value: null }, { label: 'Save PDF…', value: 'pdf', primary: true }]
        : [{ label: 'Cancel', value: null }, { label: 'Save as PDF…', value: 'pdf' }, { label: 'Print…', value: 'print', primary: true }],
      onOpen: () => {
        const read = () => {
          Object.assign(o, { paper: $('#pPaper').value, orient: $('#pOrient').value, size: $('#pSize').value, width: +$('#pWidth').value,
            margin: +$('#pMargin').value, caption: $('#pCap').value, text: $('#pText').value });
          $('#pWidthRow').hidden = o.size !== 'width'; $('#pTextRow').hidden = o.caption !== 'custom';
          const P = printLayout(o, ow, oh), cv = $('#pPrev'), ctx = cv.getContext('2d');
          ctx.clearRect(0, 0, cv.width, cv.height);
          const k = Math.min((cv.width - 60) / P.page.w, (cv.height - 60) / P.page.h);
          const px = (cv.width - P.page.w * k) / 2, py = (cv.height - P.page.h * k) / 2;
          ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 24; ctx.fillStyle = '#fff';
          ctx.fillRect(px, py, P.page.w * k, P.page.h * k); ctx.shadowBlur = 0;
          ctx.save(); ctx.beginPath(); ctx.rect(px + P.frame.x * k, py + P.frame.y * k, P.frame.w * k, P.frame.h * k); ctx.clip();
          ctx.drawImage(tc, px + P.img.x * k, py + P.img.y * k, P.img.w * k, P.img.h * k); ctx.restore();
          if (o.margin > 0) {
            ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(74,163,255,.55)'; ctx.lineWidth = 1;
            ctx.strokeRect(px + o.margin * k, py + o.margin * k, (P.page.w - 2 * o.margin) * k, (P.page.h - 2 * o.margin) * k); ctx.setLineDash([]);
          }
          if (P.caption) {
            ctx.fillStyle = '#222'; ctx.textAlign = 'center'; ctx.font = `300 ${Math.max(9, 0.125 * k)}px "Segoe UI"`;
            ctx.fillText(P.caption.text, px + (P.caption.x + P.caption.w / 2) * k, py + (P.caption.y + 0.12) * k);
          }
          const q = P.ppi >= 240 ? 'excellent' : P.ppi >= 180 ? 'good' : P.ppi >= 120 ? 'fair' : 'low — will look soft';
          $('#pInfo').innerHTML = `Page ${P.page.w.toFixed(2)} × ${P.page.h.toFixed(2)} in<br>` +
            `Image ${P.img.w.toFixed(2)} × ${P.img.h.toFixed(2)} in from ${ow} × ${oh} px<br>` +
            `<span class="${P.ppi < 180 ? 'warn' : ''}">Print resolution ${Math.round(P.ppi)} ppi (${q})</span>` +
            (P.clipped ? '<br><span class="warn">Image is larger than the printable area and will be cut off.</span>' : '') +
            '<br>The browser’s print dialog opens next: choose a printer, or “Save as PDF”.';
        };
        ['#pPaper', '#pOrient', '#pSize', '#pWidth', '#pMargin', '#pCap', '#pText'].forEach((s) => $(s).addEventListener('input', read));
        read();
      },
    });
    api.storeSet('print', st.print);
    if (!action) return;
    runPrint(action, (iw, ih) => printLayout(o, iw, ih)); // 'print' or 'pdf': both open the browser's print dialog
  }

  // ======================= recipes & looks =======================
  async function saveRecipe() {
    const p = await api.saveDialog({ title: 'Save recipe', json: true, defaultPath: `${st.doc ? stem(st.doc.path) : 'recipe'}.recipe.json` });
    if (p) { await api.writeFile(p, new TextEncoder().encode(JSON.stringify(st.settings, null, 2))); toast('Recipe saved (selected layer + crop and size)'); }
  }
  async function loadRecipe() {
    const [p] = await api.openDialog({ title: 'Load recipe', json: true });
    if (!p) return;
    try {
      const r = JSON.parse(new TextDecoder().decode((await readChecked(p)).bytes));
      applyLook(r.settings || r, true);
    } catch { toast('That file is not a valid recipe.'); }
  }
  // Freeze "auto" levels into concrete slider values, measured on the selected layer.
  function resolveAuto() {
    const l = selLayer();
    if (l && l.settings.levels.auto) {
      Object.assign(l.settings.levels, L.autoLevelsForLayer(st.doc.state, st.doc.sources, l, st.doc.proxyScale), { auto: false });
    }
  }
  // A look changes the selected layer's tone/color. A recipe (`full`) also sets the image's crop and size.
  const applyLook = (look, full) => edit(() => {
    const n = E.normalize(clone(look)), l = selLayer();
    for (const g of L.ADJUST) l.settings[g] = n[g];
    if (full) for (const g of DOC_GROUPS) st.doc.state[g] = n[g];
    bind(); resolveAuto();
  });
  function userLooks() { return st.store.presets || {}; }
  function setUserLooks(p) { st.store.presets = p; api.storeSet('presets', p); renderLooks(); }
  function renderLooks() {
    const box = $('#presetList'); box.innerHTML = '';
    const lookBtn = (name, look) => {
      const b = document.createElement('button'); b.textContent = name; b.dataset.needsDoc = ''; b.onclick = () => applyLook(look);
      b.title = 'Apply to the selected layer';
      return b;
    };
    for (const [name, look] of Object.entries(LOOKS)) box.appendChild(lookBtn(name, look));
    for (const [name, look] of Object.entries(userLooks())) {
      const w = document.createElement('span'); w.className = 'user';
      const x = document.createElement('button'); x.textContent = '×'; x.title = `Delete "${name}"`;
      x.onclick = async () => {
        if (!(await confirmModal('Delete look', `<p>Delete the look <b>${esc(name)}</b>?</p>`, 'Delete'))) return;
        const p = userLooks(); delete p[name]; setUserLooks(p);
      };
      w.append(lookBtn(name, look), x); box.appendChild(w);
    }
    syncUI();
  }
  async function savePreset() {
    if (!st.doc) return;
    const name = await modal({ title: 'Save look', input: 'Look name', body: '<p>Saves the selected layer\'s color, levels, tone, clarity and sharpening settings (not crop or size).</p>',
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save', value: 'input', primary: true }] });
    if (!name || !name.trim()) return;
    const look = clone(st.settings); delete look.crop; delete look.resize;
    setUserLooks({ ...userLooks(), [name.trim()]: look });
    toast(`Saved look "${name.trim()}"`);
  }

  // ======================= render =======================
  let pending = false;
  let cache = null; // last composited preview: re-used when nothing that affects pixels changed (before/after, print preview)
  function schedule() { if (!pending) { pending = true; requestAnimationFrame(render); } }
  // Preview scale: the proxy, or full resolution when zoomed in past it.
  function level() {
    const ps = st.doc.proxyScale;
    return st.zoom !== 'fit' && st.zoom > ps * 1.01 && ps < 1 ? 1 : ps;
  }
  // The crop tool shows the whole canvas.
  const viewState = () => (st.crop ? { ...st.doc.state, crop: NO_CROP } : st.doc.state);
  function processed(scale, raw) {
    const s = viewState(), key = `${st.doc.id}|${scale}|${raw ? 'raw' : ''}|${JSON.stringify(s)}`;
    if (!cache || cache.key !== key) {
      const ck = `${scale}|${raw ? 1 : 0}`, layerCache = st.doc.caches[ck] || (st.doc.caches[ck] = new Map());
      // Keep layer caches for this scale only (with and without adjustments, for Before/After). Full-resolution
      // copies of every layer would otherwise stay in memory after zooming back out: gigabytes on a large document.
      for (const k of Object.keys(st.doc.caches)) if (!k.startsWith(`${scale}|`)) delete st.doc.caches[k];
      const t = performance.now(), r = L.render(s, st.doc.sources, { scale, raw, cache: layerCache }), ms = performance.now() - t;
      const hist = E.histogram(r.img);
      cache = { key, out: r.img, space: r.space, hist, stats: E.stats(r.img, hist), ms };
    }
    return cache;
  }
  function render() {
    pending = false;
    if (!st.doc) return;
    const scale = level();
    const { out, space, hist, stats, ms } = processed(scale, st.before);
    const cv = $('#view');
    if (cv.width !== out.width || cv.height !== out.height) { cv.width = out.width; cv.height = out.height; }
    paint(cv, out);
    st.view = space;
    st.lastOut = { w: out.width, h: out.height, scale: space.kx * space.fx };
    layout();
    drawHist(hist);
    const [ow, oh] = outDims();
    $('#sOut').textContent = `Output ${ow} × ${oh}`;
    $('#sMs').textContent = `${ms.toFixed(0)} ms${scale < 1 ? ' · preview' : ''}`;
    const warn = stats.clippedBlackPct > 3 || stats.clippedWhitePct > 3;
    $('#sClip').innerHTML = `Clipped <span class="${warn ? 'warn' : ''}">black ${stats.clippedBlackPct}% · white ${stats.clippedWhitePct}%</span>`;
    $('#statLine').textContent = `Mean ${stats.mean} · Spread (σ) ${stats.stdDev} · Median ${stats.median}`;
    $('#zones').innerHTML = stats.zonesPct.map((z, i) =>
      `<div style="height:${Math.max(1, Math.min(100, z * 4))}%" title="Zone ${i}: ${z}%"><span>${['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][i]}</span></div>`).join('');
    $('#pxW').value = ow; $('#pxH').value = oh;
    $('#sizeNote').textContent = `Output ${ow} × ${oh} px · ${(ow / 300).toFixed(1)} × ${(oh / 300).toFixed(1)} in at 300 ppi` +
      (st.settings.resize.scale > 100 ? ' — upscaling adds pixels, not detail.' : '');
    $('#badge').hidden = !st.before;
    drawOverlay();
  }
  const outDims = () => (st.doc ? E.outputSize(canvasSize().width, canvasSize().height, st.settings) : [0, 0]);

  // ======================= zoom & layout =======================
  function fitZoom() {
    const stage = $('#stage'), o = st.lastOut;
    if (!o) return 1;
    const k = Math.min((stage.clientWidth - 48) / o.w, (stage.clientHeight - 48) / o.h);
    return k * o.scale; // zoom expressed against full-resolution output pixels
  }
  function layout() {
    const o = st.lastOut; if (!o) return;
    const z = st.zoom === 'fit' ? fitZoom() : st.zoom;
    const cssW = Math.max(1, Math.round((o.w / o.scale) * z)), cssH = Math.max(1, Math.round((o.h / o.scale) * z));
    const cv = $('#view'), ov = $('#overlay');
    cv.style.width = cssW + 'px'; cv.style.height = cssH + 'px';
    cv.classList.toggle('pixelated', z >= 2);
    const dpr = window.devicePixelRatio || 1;
    ov.width = Math.round(cssW * dpr); ov.height = Math.round(cssH * dpr);
    $('#zoomLabel').textContent = `${Math.round(z * 100)}%${st.zoom === 'fit' ? ' fit' : ''}`;
  }
  function setZoom(z) {
    if (!st.doc) return;
    const prev = level();
    st.zoom = z;
    if (level() !== prev) schedule(); else { layout(); drawOverlay(); }
  }
  function zoomStep(dir) {
    const cur = st.zoom === 'fit' ? fitZoom() : st.zoom;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur * 1.01) : [...ZOOMS].reverse().find((z) => z < cur * 0.99);
    if (next) setZoom(next);
  }
  window.addEventListener('resize', () => { if (st.zoom === 'fit') { layout(); drawOverlay(); } });
  $('#stage').addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !st.doc) return;
    e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  // ======================= histogram =======================
  function drawHist(h) {
    const cv = $('#hist'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    if (!h) { $('#zones').innerHTML = ''; $('#statLine').textContent = ''; return; }
    const chans = st.doc && L.isGray(st.doc.state) ? [[h.lum, 'rgba(225,225,225,.85)']]
      : [[h.r, 'rgba(255,80,80,.5)'], [h.g, 'rgba(80,220,80,.5)'], [h.b, 'rgba(80,140,255,.5)'], [h.lum, 'rgba(230,230,230,.45)']];
    let max = 0; for (const [a] of chans) for (let i = 1; i < 255; i++) max = Math.max(max, a[i]);
    ctx.globalCompositeOperation = 'lighter';
    for (const [a, col] of chans) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, H);
      for (let i = 0; i < 256; i++) ctx.lineTo((i / 255) * W, H - Math.min(1, a[i] / (max || 1)) * H);
      ctx.lineTo(W, H); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ======================= overlay: crop tool + move/transform tool =======================
  const ov = $('#overlay');
  const dprNow = () => window.devicePixelRatio || 1;
  // document px → overlay canvas px (for what is on screen now)
  function ovMatrix() {
    const sp = st.view;
    return L.mul([ov.width / sp.OW, 0, 0, ov.height / sp.OH, 0, 0], sp.toOut);
  }
  const ovPt = (e) => { const b = ov.getBoundingClientRect(), k = ov.width / b.width; return [(e.clientX - b.left) * k, (e.clientY - b.top) * k]; };
  const ovToDoc = (P) => L.apply(L.invert(ovMatrix()), P[0], P[1]);

  function drawOverlay() {
    const ctx = ov.getContext('2d');
    ctx.clearRect(0, 0, ov.width, ov.height);
    if (!st.doc || !st.view) return;
    if (st.crop) drawCrop(ctx); else drawLayerBox(ctx);
  }

  // ---- move / transform ----
  // The selected layer's box is shown when there is more than one layer or the layer can move.
  const boxShown = () => { const l = selLayer(); return !!l && !st.before && !st.crop && (layers().length > 1 || !l.locked); };
  function txHandles(l) {
    const M = ovMatrix(), [nw, ne, se, sw] = L.corners(l).map(([x, y]) => L.apply(M, x, y));
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], c = mid(nw, se), n = mid(nw, ne);
    const dx = n[0] - c[0], dy = n[1] - c[1], len = Math.hypot(dx, dy) || 1, off = 26 * dprNow();
    return { nw, ne, se, sw, n, e: mid(ne, se), s: mid(se, sw), w: mid(sw, nw), c, rotate: [n[0] + (dx / len) * off, n[1] + (dy / len) * off] };
  }
  function drawLayerBox(ctx) {
    if (!boxShown()) return;
    const l = selLayer(), h = txHandles(l), dpr = dprNow(), pts = [h.nw, h.ne, h.se, h.sw];
    const poly = () => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
    ctx.save();
    poly(); ctx.lineWidth = 3.5 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.stroke();
    const fixed = l.locked || !l.visible; // locked or hidden: outline only, no handles
    if (fixed) ctx.setLineDash([6 * dpr, 4 * dpr]);
    poly(); ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = '#4aa3ff'; ctx.stroke(); ctx.setLineDash([]);
    if (!fixed) {
      const big = Math.hypot(h.ne[0] - h.nw[0], h.ne[1] - h.nw[1]) > 60 * dpr && Math.hypot(h.sw[0] - h.nw[0], h.sw[1] - h.nw[1]) > 60 * dpr;
      ctx.beginPath(); ctx.moveTo(...h.n); ctx.lineTo(...h.rotate); ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = '#4aa3ff'; ctx.stroke();
      const sq = (p, s) => { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2f7fd6'; ctx.lineWidth = 1.5 * dpr; ctx.fillRect(p[0] - s, p[1] - s, 2 * s, 2 * s); ctx.strokeRect(p[0] - s, p[1] - s, 2 * s, 2 * s); };
      for (const k of ['nw', 'ne', 'se', 'sw']) sq(h[k], 5 * dpr);
      if (big) for (const k of ['n', 'e', 's', 'w']) sq(h[k], 4 * dpr);
      ctx.beginPath(); ctx.arc(h.rotate[0], h.rotate[1], 6 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = '#4aa3ff'; ctx.fill(); ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = '#fff'; ctx.stroke();
    } else if (l.locked) {
      // small lock badge at the top-left corner
      const [x, y] = h.nw, s = 9 * dpr;
      ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(x + 4 * dpr, y + 4 * dpr, 2 * s + 6 * dpr, 2 * s + 4 * dpr);
      ctx.strokeStyle = '#ff9a57'; ctx.lineWidth = 1.6 * dpr;
      ctx.strokeRect(x + 4 * dpr + s * 0.45, y + 4 * dpr + s * 1.05, s * 1.7, s * 1.2);
      ctx.beginPath(); ctx.arc(x + 4 * dpr + s * 1.3, y + 4 * dpr + s * 1.05, s * 0.55, Math.PI, 0); ctx.stroke();
    }
    ctx.restore();
  }
  // Which part of the selected layer's box is under overlay point P: handle name, 'rotate', 'move', or null.
  function txHit(P) {
    const l = selLayer();
    if (!boxShown() || l.locked || !l.visible) return null;
    const h = txHandles(l), r = 10 * dprNow(), d = (q) => Math.hypot(q[0] - P[0], q[1] - P[1]);
    if (d(h.rotate) < r + 2) return 'rotate';
    for (const k of ['nw', 'ne', 'se', 'sw']) if (d(h[k]) < r) return k;
    for (const k of ['n', 'e', 's', 'w']) if (d(h[k]) < r) return k;
    const [X, Y] = ovToDoc(P), [u, v] = L.toBox(l, X, Y);
    return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? 'move' : null;
  }
  const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
  function txCursor(mode, l) {
    if (mode === 'move') return 'move';
    if (mode === 'rotate') return 'grab';
    const h = txHandles(l), p = h[mode], a = (Math.atan2(p[1] - h.c[1], p[0] - h.c[0]) * 180) / Math.PI;
    return RESIZE_CURSORS[((Math.round(a / 45) % 4) + 4) % 4];
  }
  let nudgeTimer = null;
  function nudge(dx, dy) {
    const l = selLayer(); if (!l) return;
    if (l.locked) { lockedToast(l); return; }
    l.x += dx; l.y += dy;
    schedule(); syncTransform();
    clearTimeout(nudgeTimer); nudgeTimer = setTimeout(commit, 350); // a burst of nudges = one undo step
  }

  // ---- crop ----
  const cropRect = () => { const c = st.settings.crop; return { x: c.left / 100, y: c.top / 100, w: 1 - (c.left + c.right) / 100, h: 1 - (c.top + c.bottom) / 100 }; };
  function setCropRect(r) {
    const x = clamp(r.x, 0, 1), y = clamp(r.y, 0, 1);
    const w = clamp(r.w, 0.01, 1 - x), h = clamp(r.h, 0.01, 1 - y), f = (v) => Math.round(v * 10000) / 100;
    Object.assign(st.settings.crop, { left: f(x), top: f(y), right: f(1 - x - w), bottom: f(1 - y - h) });
  }
  function aspectN() { // aspect as normalized w/h (image coordinates 0..1)
    if (st.aspect === 'free' || !st.doc) return 0;
    const c = canvasSize(), R = st.aspect === 'orig' ? c.width / c.height : +st.aspect;
    return R * c.height / c.width;
  }
  function enterCrop() {
    if (!st.doc || st.crop) return;
    st.crop = true; st.cropBackup = clone(st.settings.crop);
    $('#cropbar').hidden = false;
    syncUI(); schedule();
  }
  function exitCrop(keep) {
    if (!st.crop) return;
    if (!keep && st.cropBackup) Object.assign(st.settings.crop, st.cropBackup);
    st.crop = false; st.cropBackup = null;
    $('#cropbar').hidden = true;
    if (keep) commit();
    syncUI(); schedule();
  }
  $('#cropDone').onclick = () => exitCrop(true);
  $('#cropCancel').onclick = () => exitCrop(false);
  $('#cropReset').onclick = () => { setCropRect({ x: 0, y: 0, w: 1, h: 1 }); st.aspect = 'free'; $('#aspect').value = 'free'; drawOverlay(); syncUI(); };
  $('#aspect').onchange = (e) => {
    st.aspect = e.target.value;
    const a = aspectN(); if (!a) return;
    const r = cropRect(), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    let w = r.w, h = w / a; if (h > r.h) { h = r.h; w = h * a; }
    if (w < 0.05 || h < 0.05) { w = Math.min(1, a); h = w / a; if (h > 1) { h = 1; w = a; } }
    setCropRect({ x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h });
    drawOverlay(); syncUI();
  };

  function drawCrop(ctx) {
    const W = ov.width, H = ov.height, r = cropRect(), dpr = dprNow();
    const x = r.x * W, y = r.y * H, w = r.w * W, h = r.h * H;
    ctx.fillStyle = 'rgba(0,0,0,.58)';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(x, y, w, h); ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = dpr;
    ctx.beginPath();
    for (let i = 1; i < 3; i++) { ctx.moveTo(x + (w * i) / 3, y); ctx.lineTo(x + (w * i) / 3, y + h); ctx.moveTo(x, y + (h * i) / 3); ctx.lineTo(x + w, y + (h * i) / 3); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1 * dpr; ctx.strokeRect(x, y, w, h);
    // Photoshop-style grips: L-shaped corners + bars at edge midpoints, with a dark outline so they show on any image
    const Lg = Math.min(22 * dpr, w / 3, h / 3), T = 4 * dpr, B = Math.min(26 * dpr, w / 3, h / 3);
    const grips = [];
    // (cx, cy) = outer corner of the grip; sx/sy = direction the arms extend (+1 / -1)
    const corner = (cx, cy, sx, sy) => { grips.push([cx, cy, sx * Lg, sy * T], [cx, cy, sx * T, sy * Lg]); };
    corner(x - T / 2, y - T / 2, 1, 1); corner(x + w + T / 2, y - T / 2, -1, 1);
    corner(x - T / 2, y + h + T / 2, 1, -1); corner(x + w + T / 2, y + h + T / 2, -1, -1);
    if (!aspectN()) {
      grips.push([x + w / 2 - B / 2, y - T, B, T], [x + w / 2 - B / 2, y + h, B, T],
        [x - T, y + h / 2 - B / 2, T, B], [x + w, y + h / 2 - B / 2, T, B]);
    }
    const norm = ([gx, gy, gw, gh]) => [Math.min(gx, gx + gw), Math.min(gy, gy + gh), Math.abs(gw), Math.abs(gh)];
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    for (const g of grips) { const [a, b2, c2, d] = norm(g); ctx.fillRect(a - dpr, b2 - dpr, c2 + 2 * dpr, d + 2 * dpr); }
    ctx.fillStyle = '#fff';
    for (const g of grips) { const [a, b2, c2, d] = norm(g); ctx.fillRect(a, b2, c2, d); }
    const c = canvasSize();
    $('#cropSize').textContent = `${Math.round(r.w * c.width)} × ${Math.round(r.h * c.height)} px`;
  }
  function handles(x, y, w, h) {
    const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]];
    if (!aspectN()) pts.push([x + w / 2, y], [x + w / 2, y + h], [x, y + h / 2], [x + w, y + h / 2]);
    return pts;
  }
  const HANDLE_NAMES = ['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e'];
  let drag = null;
  function normPt(e) {
    const b = ov.getBoundingClientRect();
    return { x: clamp((e.clientX - b.left) / b.width, 0, 1), y: clamp((e.clientY - b.top) / b.height, 0, 1), b };
  }
  function cropHit(p) {
    const r = cropRect(), b = p.b, px = p.x * b.width, py = p.y * b.height;
    const x0 = r.x * b.width, y0 = r.y * b.height, x1 = x0 + r.w * b.width, y1 = y0 + r.h * b.height;
    const hp = handles(x0, y0, x1 - x0, y1 - y0);
    for (let i = 0; i < 4; i++) if (Math.hypot(hp[i][0] - px, hp[i][1] - py) < 16) return HANDLE_NAMES[i];
    if (!aspectN()) { // grab anywhere along an edge, like Photoshop
      const tol = 8, inX = px > x0 && px < x1, inY = py > y0 && py < y1;
      if (inX && Math.abs(py - y0) < tol) return 'n';
      if (inX && Math.abs(py - y1) < tol) return 's';
      if (inY && Math.abs(px - x0) < tol) return 'w';
      if (inY && Math.abs(px - x1) < tol) return 'e';
    }
    if (p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h) return 'move';
    return 'new';
  }
  const CURSORS = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move', new: 'crosshair' };
  function rectFromAnchor(ax, ay, px, py, a) {
    let w = Math.abs(px - ax), h = Math.abs(py - ay);
    if (a) {
      h = w / a;
      const maxW = px >= ax ? 1 - ax : ax, maxH = py >= ay ? 1 - ay : ay;
      if (w > maxW) { w = maxW; h = w / a; }
      if (h > maxH) { h = maxH; w = h * a; }
    }
    return { x: px >= ax ? ax : ax - w, y: py >= ay ? ay : ay - h, w, h };
  }
  function cropMove(e, p) {
    // Shift locks the current box's proportions while dragging (when no fixed ratio is chosen)
    const { mode, p0, r0 } = drag, a = aspectN() || (e.shiftKey && r0.h > 0 && mode.length === 2 ? r0.w / r0.h : 0);
    let r;
    if (mode === 'move') {
      r = { x: clamp(r0.x + p.x - p0.x, 0, 1 - r0.w), y: clamp(r0.y + p.y - p0.y, 0, 1 - r0.h), w: r0.w, h: r0.h };
    } else if (mode === 'new') {
      r = rectFromAnchor(p0.x, p0.y, p.x, p.y, a);
    } else if (a) { // corner with fixed aspect: anchor the opposite corner
      const ax = mode.includes('w') ? r0.x + r0.w : r0.x, ay = mode.includes('n') ? r0.y + r0.h : r0.y;
      r = rectFromAnchor(ax, ay, p.x, p.y, a);
    } else {
      let l = r0.x, t = r0.y, rr = r0.x + r0.w, bb = r0.y + r0.h;
      if (mode.includes('w')) l = Math.min(p.x, rr - 0.01);
      if (mode.includes('e')) rr = Math.max(p.x, l + 0.01);
      if (mode.includes('n')) t = Math.min(p.y, bb - 0.01);
      if (mode.includes('s')) bb = Math.max(p.y, t + 0.01);
      r = { x: l, y: t, w: rr - l, h: bb - t };
    }
    if (r.w > 0.005 && r.h > 0.005) { setCropRect(r); drawOverlay(); }
  }

  ov.addEventListener('pointerdown', (e) => {
    if (!st.doc || e.button !== 0 || !st.view) return;
    if (st.crop) {
      const p = normPt(e);
      drag = { kind: 'crop', mode: cropHit(p), p0: p, r0: cropRect() };
      ov.setPointerCapture(e.pointerId);
      return;
    }
    // Move tool: grab a handle of the selected layer, or select the topmost layer under the cursor and move it.
    const P = ovPt(e), D = ovToDoc(P);
    let mode = txHit(P);
    if (!mode) {
      const id = L.layerAt(st.doc.state, st.doc.sources, D[0], D[1]);
      if (!id) return;
      selectLayer(id);
      mode = 'move';
    }
    const l = selLayer();
    drag = l.locked ? { kind: 'locked', P0: P } : { kind: 'tx', mode, p0: { x: D[0], y: D[1] }, l0: { ...l }, moved: false };
    ov.setPointerCapture(e.pointerId);
    if (drag.kind === 'tx' && mode === 'rotate') ov.style.cursor = 'grabbing';
  });
  ov.addEventListener('pointermove', (e) => {
    if (!st.doc || !st.view) return;
    if (st.crop) {
      const p = normPt(e);
      if (!drag) { ov.style.cursor = CURSORS[cropHit(p)]; return; }
      if (drag.kind === 'crop') cropMove(e, p);
      return;
    }
    const P = ovPt(e);
    if (!drag) {
      const mode = txHit(P), D = ovToDoc(P);
      ov.style.cursor = mode ? txCursor(mode, selLayer()) : L.layerAt(st.doc.state, st.doc.sources, D[0], D[1]) ? 'pointer' : 'default';
      return;
    }
    if (drag.kind === 'locked') {
      if (Math.hypot(P[0] - drag.P0[0], P[1] - drag.P0[1]) > 6 * dprNow()) lockedToast(selLayer());
      return;
    }
    if (drag.kind !== 'tx') return;
    const D = ovToDoc(P), l = selLayer();
    Object.assign(l, L.dragTransform(drag.l0, drag.mode, drag.p0, { x: D[0], y: D[1] }, { keepAspect: e.shiftKey, snap: e.shiftKey }));
    drag.moved = true;
    schedule(); syncTransform();
  });
  ov.addEventListener('pointerup', () => {
    const d = drag; drag = null;
    if (!d) return;
    if (d.kind === 'crop') { syncers.forEach((f) => f()); return; }
    if (d.kind === 'tx' && d.moved) commit();
    ov.style.cursor = '';
    drawOverlay();
  });
  ov.addEventListener('dblclick', () => { if (st.crop) exitCrop(true); });

  // ======================= image size boxes =======================
  function setOutputPx(axis, v) {
    if (!st.doc || !(v > 0)) return;
    const c = canvasSize(), b = E.cropBox(c.width, c.height, st.settings.crop);
    edit(() => { st.settings.resize.scale = clamp((v / (axis === 'w' ? b.w : b.h)) * 100, 1, 800); });
  }
  $('#pxW').addEventListener('change', (e) => setOutputPx('w', +e.target.value));
  $('#pxH').addEventListener('change', (e) => setOutputPx('h', +e.target.value));

  // ======================= batch =======================
  async function batch() {
    const looks = { 'Current settings': clone(st.settings), ...LOOKS, ...userLooks() };
    let files = [], outDir = null;
    const opts = Object.keys(looks).filter((k) => k !== 'Current settings' || st.doc)
      .map((k) => `<option>${esc(k)}</option>`).join('');
    const run = modal({
      title: 'Batch process',
      body: `
        <div class="field"><span>Images</span><div class="pick"><button id="bFiles">Choose…</button><span id="bFilesL">none</span></div></div>
        <div class="field"><span>Look</span><select id="bLook">${opts}</select></div>
        <div class="field"><span>Output folder</span><div class="pick"><button id="bOut"${api.canPickFolder ? '' : ' hidden'}>Choose…</button><span id="bOutL">Download as one .zip file</span></div></div>
        <div class="field"><span>Name suffix</span><input type="text" id="bSuffix" value=" - edited"></div>
        <div class="field"><span>Format</span><select id="bFmt">${Object.entries(FORMATS).filter(([k, f]) => k !== 'pdf' && !f.project).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('')}</select></div>
        <p class="note">Auto levels are recalculated for each image. "Current settings" uses the selected layer's adjustments plus the current crop and size.${api.canPickFolder ? ' Without a folder, the results download as one .zip file.' : ' The results download as one .zip file.'} Images are processed in this browser; ${esc(P.name)} never uploads them.</p>
        <progress id="bProg" value="0" max="1" hidden></progress>
        <div id="batchLog"></div>`,
      buttons: [{ label: 'Close', value: false, id: 'bClose' }, { label: 'Run batch', id: 'bRun', primary: true, keepOpen: true }],
      onOpen: () => {
        $('#bFmt').value = FORMATS[st.exp.format].project || st.exp.format === 'pdf' ? 'jpeg' : st.exp.format;
        $('#bFiles').onclick = async () => {
          files = await api.openDialog({ title: 'Choose images', multi: true });
          $('#bFilesL').textContent = files.length ? `${files.length} file${files.length > 1 ? 's' : ''}` : 'none';
        };
        $('#bOut').onclick = async () => { const d = await api.pickFolder('Output folder'); if (d) { outDir = d; $('#bOutL').textContent = d; } };
        $('#bRun').onclick = async () => {
          const zipped = !outDir, entries = []; // without a folder: one .zip download
          if (!files.length) { log('Choose images first.'); return; }
          const look = E.normalize(clone(looks[$('#bLook').value]));
          if ($('#bLook').value !== 'Current settings') { look.crop = clone(NO_CROP); look.resize = { scale: 100 }; }
          const fmt = $('#bFmt').value, suffix = $('#bSuffix').value;
          const prog = $('#bProg'); prog.hidden = false; prog.max = files.length; prog.value = 0;
          // While it runs, Close and Esc can't abandon it: closing used to leave it running unseen, and it could
          // then fail with no message (or never build the zip).
          batchRunning = true; $('#bRun').disabled = true; $('#bClose').disabled = true;
          let ok = 0;
          try {
            for (const f of files) {
              const name = baseName(f), outName = `${stem(name)}${suffix}.${FORMATS[fmt].ext}`, outPath = zipped ? outName : `${outDir}\\${outName}`;
              try {
                if (!zipped && outPath.toLowerCase() === f.toLowerCase()) throw new Error('would overwrite the source');
                const img = await decode((await readChecked(f)).bytes);
                await new Promise((r) => setTimeout(r, 0));
                let out = E.process(img, look);
                if (!FORMATS[fmt].alpha) out = L.flatten(out);
                const bytes = await encodeAs(out, fmt, encOpts(look));
                // Into a folder: never replace an existing file (same-name inputs, or a file already there): "name (2)".
                const written = zipped ? (entries.push({ name: outName, data: bytes }), outPath) : await api.writeFile(outPath, bytes, { unique: true });
                log(`✓ ${name} → ${baseName(written)}`); ok++;
              } catch (e) { log(`✗ ${name}: ${e.message || e}`); }
              prog.value++;
            }
            if (zipped && entries.length) {
              const zipName = `${P.name} batch ${new Date().toISOString().slice(0, 10)}.zip`;
              await api.writeFile(zipName, Z.zip(entries));
              log(`Done: ${ok} of ${files.length} saved into ${zipName} (downloaded)`);
            } else log(`Done: ${ok} of ${files.length} saved to ${outDir || '—'}`);
            if (ok) toast(`Batch: ${ok} image${ok > 1 ? 's' : ''} saved`);
          } catch (e) {
            log(`Batch stopped: ${e.message || e}`); toast(`Batch stopped: ${e.message || e}`);
          } finally {
            batchRunning = false; $('#bRun').disabled = false; $('#bClose').disabled = false;
          }
        };
      },
    });
    function log(m) { const l = $('#batchLog'); if (!l) return; l.insertAdjacentHTML('beforeend', `<div>${esc(m)}</div>`); l.scrollTop = l.scrollHeight; }
    await run;
  }

  // ======================= modal / toast / busy =======================
  let modalResolve = null;
  let batchRunning = false; // a batch keeps its dialog open until it finishes (Close and Esc wait)
  function modal({ title, body = '', input, buttons, onOpen, wide }) {
    return new Promise((resolve) => {
      document.querySelector('.dialog').classList.toggle('wide', !!wide);
      $('#mTitle').textContent = title;
      $('#mBody').innerHTML = body + (input ? `<input type="text" id="mInput" placeholder="${esc(input)}">` : '');
      const bar = $('#mButtons'); bar.innerHTML = '';
      const finish = (v) => { $('#modal').hidden = true; modalResolve = null; resolve(v); };
      modalResolve = finish;
      for (const b of buttons) {
        const el = document.createElement('button'); el.textContent = b.label;
        if (b.primary) el.className = 'primary';
        if (b.id) el.id = b.id;
        if (!b.keepOpen) el.onclick = () => finish(b.value === 'input' ? $('#mInput').value : b.value);
        bar.appendChild(el);
      }
      $('#modal').hidden = false;
      if (onOpen) onOpen();
      const inp = $('#mInput');
      if (inp) { inp.focus(); inp.onkeydown = (e) => { if (e.key === 'Enter') finish(inp.value); }; }
      else bar.lastChild.focus();
    });
  }
  let toastTimer;
  function toast(msg, actionLabel, action, { sticky = false } = {}) {
    const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>`;
    if (actionLabel) { const b = document.createElement('button'); b.textContent = actionLabel; b.onclick = () => { t.hidden = true; action(); }; t.appendChild(b); }
    if (sticky) { const x = document.createElement('button'); x.textContent = '×'; x.setAttribute('aria-label', 'Dismiss'); x.onclick = () => { t.hidden = true; }; t.appendChild(x); }
    t.hidden = false; clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(() => (t.hidden = true), 6000);
  }
  function busy(on, msg) { $('#busy').hidden = !on; if (msg) $('#busy').textContent = msg; }

  function shortcuts() {
    const rows = [['Ctrl+O', 'Open'], ['Ctrl+S / Ctrl+Shift+S', 'Save / Save As'], ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
      ['V', 'Move / Transform tool: click a layer on the photo to select it'], ['Ctrl+Alt+T', 'Free Transform (selected layer)'],
      ['Arrows / Shift+Arrows', 'Nudge the selected layer 1 px / 10 px'], ['Shift while dragging', 'Keep proportions (corners) · snap rotation to 15°'],
      ['Ctrl+J', 'Duplicate layer'], ['Delete', 'Delete layer'], ['Ctrl+E / Ctrl+Shift+E', 'Merge down / Flatten image'],
      ['Ctrl+] / Ctrl+[', 'Move layer up / down'],
      ['C', 'Crop tool (Enter = done, Esc = cancel)'], ['\\ (hold)', 'Compare with original'], ['Ctrl+0 / Ctrl+1', 'Fit / 100%'],
      ['Ctrl + / Ctrl − / Ctrl+wheel', 'Zoom'], ['Ctrl+Shift+G', 'Grayscale'], ['Ctrl+Shift+L', 'Auto levels'],
      ['Ctrl+L / Ctrl+M', 'Jump to Levels / Brightness-Contrast'], ['Ctrl+P', 'Print / PDF'], ['Ctrl+B', 'Batch process'], ['Double-click a slider label', 'Reset that slider'],
      ['Tab / Shift+Tab', 'Move between controls; arrow keys change sliders and select layers'],
      ['Alt+W', 'Close image'], ['Tab to the menu bar', 'Enter or ↓ opens a menu; arrows move; Esc closes']];
    modal({ title: 'Keyboard shortcuts', body: `<table>${rows.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('')}</table>`,
      buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // ======================= commands =======================
  const commands = {
    open: openDialog, openPath, save: () => save(false), saveAs: () => save(true), close: closeImage,
    print: () => printDialog(false), savePdf: () => printDialog(true),
    batch, loadRecipe, saveRecipe, savePreset, feedback, guide,
    undo, redo,
    resetAll: () => edit(() => { selLayer().settings = L.adjustDefaults(); st.doc.state.crop = { ...NO_CROP }; st.doc.state.resize = { scale: 100 }; }),
    modeRGB: () => edit(() => { st.settings.mode.grayscale = false; }),
    modeGray: () => edit(() => { st.settings.mode.grayscale = true; }),
    autoLevels: () => edit(() => { st.settings.levels.auto = true; resolveAuto(); }),
    cropTool: () => (st.crop ? exitCrop(true) : enterCrop()),
    moveTool: () => { if (st.crop) exitCrop(true); drawOverlay(); },
    transform: freeTransform,
    layerAdd: addLayerDialog, layerDuplicate: duplicateLayer, layerDelete: deleteLayer,
    layerMergeDown: mergeDown, layerFlatten: flattenImage, layerUp: () => moveLayer(1), layerDown: () => moveLayer(-1),
    flipH: () => txEdit((l) => { l.flipH = !l.flipH; }), flipV: () => txEdit((l) => { l.flipV = !l.flipV; }),
    fitLayer, resetTransform,
    fit: () => setZoom('fit'), actual: () => setZoom(1), zoomIn: () => zoomStep(1), zoomOut: () => zoomStep(-1),
    shortcuts,
    about,
    updateReady: (apply) => {
      // A new deploy took over. Switch silently only when a reload can't cost anything: no photo open (even a clean
      // one has undo history and zoom), no dialog (a batch runs inside one) and nothing busy (opening, saving, printing).
      const reload = () => (typeof apply === 'function' ? apply() : location.reload());
      if (!st.doc && $('#modal').hidden && $('#busy').hidden) return reload();
      toast(`A new version of ${P.name} is available.`, 'Reload', reload, { sticky: true });
    },
    recentChanged: async () => { st.store = await api.storeGet(); renderRecent(); },
  };
  // Help → About: version, build, privacy, and the legal pages (shipped with the site).
  // Feedback: a dialog with the address (Copy), "Write in Gmail" (new tab) and "Use my email app" (mailto).
  // A bare mailto link does nothing at all on computers with no default email app, so it is never the only way.
  // The page itself sends nothing.
  const fbSubject = () => `${P.name} feedback (v${V.version}${V.commit ? ` · ${V.commit}` : ''})`;
  const fbBody = () => 'What happened, or what would you like to see?\n\n\n---\nBrowser: ' + navigator.userAgent;
  const feedbackUrl = () => `mailto:${P.feedback}?subject=${encodeURIComponent(fbSubject())}&body=${encodeURIComponent(fbBody())}`;
  const gmailUrl = () => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(P.feedback)}&su=${encodeURIComponent(fbSubject())}&body=${encodeURIComponent(fbBody())}`;
  // User guide: the guide.html page that ships with the site, in a new tab.
  function guide() { const a = document.createElement('a'); a.href = 'guide.html'; a.target = '_blank'; a.rel = 'noopener'; a.click(); }
  function feedback() {
    modal({ title: 'Send feedback', body: `
      <p>Ideas, problems, questions — we read everything. Write to:</p>
      <p class="fbaddr"><b id="fbAddr">${esc(P.feedback)}</b> <button type="button" id="fbCopy">Copy</button></p>
      <p><a class="btnlink" id="fbGmail" href="${esc(gmailUrl())}" target="_blank" rel="noopener noreferrer">Write in Gmail</a>
         <a class="btnlink" id="fbMail" href="${esc(feedbackUrl())}">Use my email app</a></p>
      <p class="note">Your version (${esc(V.version)}) and browser are filled in for you. Nothing is sent until you send the email yourself.</p>`,
    buttons: [{ label: 'Close', value: true, primary: true }],
    onOpen: () => {
      $('#fbCopy').onclick = async () => {
        try { await navigator.clipboard.writeText(P.feedback); $('#fbCopy').textContent = 'Copied'; }
        catch { const r = document.createRange(); r.selectNodeContents($('#fbAddr')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('#fbCopy').textContent = 'Press Ctrl+C'; }
      };
    } });
  }
  { const fl = document.getElementById('feedbackLink'); if (fl) fl.addEventListener('click', (e) => { e.preventDefault(); run('feedback'); }); }

  function about() {
    const built = V.built ? new Date(V.built) : null;
    const link = (f, label) => `<a href="${esc(f)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    const stamp = built ? `Built ${built.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}${V.commit ? ` · ${V.commit}` : ''}` : 'Development build (not from a release)';
    modal({ title: `About ${P.name}`, body: `
      <p><b>${esc(P.name)} ${esc(V.version)}</b><br><span class="note" id="aboutBuild">${esc(stamp)}</span></p>
      <p>${esc(P.tagline)}</p>
      <p>Layers with blend modes, opacity and transforms; levels, color mode and channel mixing, brightness/contrast, clarity and sharpening per layer; resizing, cropping, printing and batch processing.</p>
      <p class="note">${esc(P.privacy)}</p>
      <p class="links">${link('guide.html', 'User guide')} · ${link('privacy.html', 'Privacy')} · ${link('terms.html', 'Terms')} · ${link('accessibility.html', 'Accessibility')} · ${link('licenses.html', 'Open-source licenses')} · ${link(P.source, 'Source code')} · <a href="#" id="aboutFeedback">Send feedback</a> · ${link(P.makerUrl, P.makerSite)}</p>
      <p class="note">© ${new Date().getFullYear()} ${esc(P.publisher)} · Free and open source (MIT License)</p>`,
    buttons: [{ label: 'OK', value: true, primary: true }],
    onOpen: () => { $('#aboutFeedback').onclick = (e) => { e.preventDefault(); if (modalResolve) modalResolve(true); feedback(); }; } });
  }
  const ANY_TIME = new Set(['openPath', 'updateReady']); // also run while a dialog is open
  function run(cmd, arg) {
    if (cmd.startsWith('focus:')) {
      const d = document.querySelector(`details[data-group="${cmd.slice(6)}"]`);
      if (d) { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); d.classList.add('flash'); setTimeout(() => d.classList.remove('flash'), 700); }
      return;
    }
    if (!$('#modal').hidden && !ANY_TIME.has(cmd)) return;
    if (commands[cmd]) commands[cmd](arg);
  }
  api.onMenu(run);
  $$('[data-cmd]').forEach((b) => b.addEventListener('click', () => run(b.dataset.cmd)));

  // section resets / mode / channel filters / format
  $$('details[data-group] .reset').forEach((btn) => btn.addEventListener('click', (e) => {
    e.preventDefault();
    const g = btn.closest('details').dataset.group;
    if (g === 'transform') { resetTransform(); return; }
    // Color Mode's reset clears what the current mode shows (RGB: color balance; Grayscale: tonal balance and the
    // filter mix) and keeps the mode itself.
    if (g === 'mode') {
      edit(() => {
        if (st.settings.mode.grayscale) {
          Object.assign(st.settings.mode, { mixR: 30, mixG: 59, mixB: 11 });
          Object.assign(st.settings.levels, { inBlack: 0, gamma: 1, inWhite: 255 });
        } else setGroup('balance', E.defaults().balance);
      });
      return;
    }
    edit(() => { setGroup(g, E.defaults()[g]); });
  }));
  $$('[data-mode]').forEach((b) => b.addEventListener('click', () => run(b.dataset.mode === 'gray' ? 'modeGray' : 'modeRGB')));
  $$('[data-mix]').forEach((b) => b.addEventListener('click', () => {
    const [r, g, bl] = b.dataset.mix.split(',').map(Number);
    edit(() => { Object.assign(st.settings.mode, { grayscale: true, mixR: r, mixG: g, mixB: bl }); });
  }));
  $('#fmtSel').innerHTML = Object.entries(FORMATS).map(([k, f]) => `<option value="${k}">${f.label}</option>`).join('');
  $('#fmtSel').addEventListener('change', (e) => { st.exp.format = e.target.value; saveExp(); syncUI(); });
  $('#ppiIn').addEventListener('change', (e) => { st.exp.ppi = clamp(Math.round(+e.target.value || 300), 72, 1200); saveExp(); syncUI(); });

  // before/after
  const before = (on) => { if (!st.doc || st.before === on) return; st.before = on; $('#beforeBtn').classList.toggle('on', on); schedule(); };
  $('#beforeBtn').addEventListener('pointerdown', () => before(true));
  window.addEventListener('pointerup', () => before(false));

  // keyboard (non-menu keys)
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  window.addEventListener('keydown', (e) => {
    if (!$('#modal').hidden) { if (e.key === 'Escape' && modalResolve && !batchRunning) modalResolve(null); return; }
    if (isTyping()) return;
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === '\\' && !e.repeat) before(true);
    else if ((e.key === 'c' || e.key === 'C') && plain) run('cropTool');
    else if ((e.key === 'v' || e.key === 'V') && plain) run('moveTool');
    else if (st.crop && e.key === 'Enter') exitCrop(true);
    else if (st.crop && e.key === 'Escape') exitCrop(false);
    else if (st.doc && !st.crop && ARROWS[e.key] && plain && !inControl()) {
      e.preventDefault();
      const [dx, dy] = ARROWS[e.key], k = e.shiftKey ? 10 : 1;
      nudge(dx * k, dy * k);
    } else if (st.doc && !st.crop && (e.key === 'Delete' || e.key === 'Backspace') && plain && !inControl()) run('layerDelete');
  });
  window.addEventListener('keyup', (e) => { if (e.key === '\\') before(false); });

  // drag & drop: onto an open image = new layers; otherwise open the file
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    if (!paths.length || !$('#modal').hidden) return;
    const imgs = paths.filter((p) => F.formatOfPath(p) !== 'isproj');
    if (st.doc && imgs.length) addLayersFromPaths(imgs, true); else openPath(paths[0]);
  });

  function renderRecent() {
    const items = st.store.recent || [], ul = $('#recentList');
    $('#recentWrap').hidden = !items.length;
    ul.innerHTML = '';
    for (const p of items.slice(0, 8)) {
      const li = document.createElement('li'), parts = p.split(/[\\/]/);
      li.innerHTML = `${esc(parts.pop())}<small>${esc(parts.slice(-2).join('\\'))}</small>`;
      li.title = p; li.tabIndex = 0; li.onclick = () => openPath(p);
      li.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPath(p); } };
      ul.appendChild(li);
    }
  }

  // ======================= boot =======================
  (async () => {
    st.store = await api.storeGet();
    if (st.store.export) Object.assign(st.exp, st.store.export);
    if (!FORMATS[st.exp.format]) st.exp.format = 'jpeg';
    if (st.store.print) Object.assign(st.print, st.store.print);
    renderLooks(); renderRecent(); syncUI();
    // Phones and tablets: say once, plainly, what works best, then let them carry on.
    const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
    if ((touchOnly || innerWidth < 700) && !st.store.deviceNoticeSeen) {
      await modal({ title: `${P.name} works best on a computer`, body: `<p>It's built for a mouse or trackpad and a larger screen, in Chrome or Edge.
        On this device some tools are hard to use, and very large photos open at a reduced size or not at all.</p>
        <p class="note">${esc(P.privacy)}</p>`, buttons: [{ label: 'Continue anyway', value: true, primary: true }] });
      api.storeSet('deviceNoticeSeen', true);
    }
  })();
  $('#brandName').textContent = P.name;
  $('#brandTag').textContent = P.tagline;
  $('#brandBy').textContent = P.maker; $('#brandBy').href = P.makerUrl;
  $('#makerLink').textContent = P.makerSite; $('#makerLink').href = P.makerUrl;
  $('#privacyNote').textContent = P.privacy;
})();
