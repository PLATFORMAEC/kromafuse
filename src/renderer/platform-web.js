// Platform adapter: the `window.studio` interface app.js uses for files, printing, settings and the menu bar,
// implemented with browser APIs. app.js never touches those APIs itself, so this file is the only place that does.
//
// Privacy: everything here is local. Files are read with <input type=file> / drag-drop / the File System Access
// API, written with the File System Access API or a Blob download, and settings live in localStorage. Nothing
// is ever sent over the network; the page's Content-Security-Policy ('self' only) enforces that.
//
// "Paths" on the web are keys into an in-memory registry of the files the user has opened or chosen in this
// session: the file name ("photo.jpg"), "2/photo.jpg" for a second, different file with the same name,
// "Downloads/<name>" for a save that becomes a download, and "<folder>\<name>" inside a picked folder.
(() => {
  'use strict';
  const P = window.ImageProduct, M = window.ImageMenu, F = window.ImageFormats, V = window.ImageVersion;
  const STORE_KEY = 'studio.settings';   // stable across product renames so settings survive them
  const IDB_NAME = 'studio.handles';     // recent-file handles (references to files, never their contents)
  const fsa = { open: 'showOpenFilePicker' in window, save: 'showSaveFilePicker' in window, dir: 'showDirectoryPicker' in window };
  const baseName = (p) => String(p).split(/[\\/]/).pop();
  const lower = (s) => String(s).toLowerCase();

  // ---------------- file registry ----------------
  const files = new Map();  // path → { file?: File, handle?: FileSystemFileHandle, download?: true, name }
  const dirs = new Map();   // folder path → FileSystemDirectoryHandle
  // Could two entries be the same file on disk? When it can't be proved either way, say yes: the app then shows
  // its "Replace the original?" confirmation instead of silently overwriting a source photo.
  async function sameEntry(a, b) {
    if (a.download || b.download) return false;
    if (a.handle && b.handle) { try { return await a.handle.isSameEntry(b.handle); } catch { return lower(a.name) === lower(b.name); } }
    if (a.file && b.file && !a.handle && !b.handle) return a.file === b.file || (a.file.name === b.file.name && a.file.size === b.file.size && a.file.lastModified === b.file.lastModified);
    return lower(a.name) === lower(b.name);
  }
  const keyFor = (name, i) => (i === 1 ? name : `${i}/${name}`);
  function registerFile(file) {
    const e = { file, name: file.name };
    for (let i = 1; ; i++) {
      const k = keyFor(file.name, i), cur = files.get(k);
      if (!cur || cur.file === file || (cur.file && !cur.handle && cur.file.name === file.name && cur.file.size === file.size && cur.file.lastModified === file.lastModified)) {
        files.set(k, e); return k;
      }
    }
  }
  async function registerHandle(handle, file = null) {
    const e = { handle, file, name: handle.name };
    for (let i = 1; ; i++) {
      const k = keyFor(handle.name, i), cur = files.get(k);
      if (!cur || await sameEntry(cur, e)) { files.set(k, cur && cur.handle ? { ...cur, file: file || cur.file } : e); return k; }
    }
  }
  function registerDownload(name) { const k = `Downloads/${name}`; files.set(k, { download: true, name }); return k; }

  // ---------------- recent files: handles kept in IndexedDB (Chrome/Edge only; other browsers: this session) ----------------
  let idb = null;
  const idbOpen = () => idb || (idb = new Promise((res, rej) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  async function idbDo(mode, fn) {
    try {
      const db = await idbOpen();
      return await new Promise((res, rej) => { const tx = db.transaction('h', mode), r = fn(tx.objectStore('h')); tx.oncomplete = () => res(r && r.result); tx.onerror = () => rej(tx.error); });
    } catch { return undefined; }
  }
  const idbPut = (k, h) => idbDo('readwrite', (s) => s.put(h, k));
  const idbGet = (k) => idbDo('readonly', (s) => s.get(k));
  const idbKeys = () => idbDo('readonly', (s) => s.getAllKeys());
  const idbClear = () => idbDo('readwrite', (s) => s.clear());

  // ---------------- settings (localStorage, never sent anywhere) ----------------
  function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } }
  function save(s) { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* storage full or disabled: settings just aren't kept */ } }
  let persisted = null; // recent paths that still have a stored handle
  async function storeGet() {
    const s = load();
    if (!persisted) persisted = new Set((fsa.open && (await idbKeys())) || []);
    s.recent = (s.recent || []).filter((p) => files.has(p) || persisted.has(p));
    return s;
  }

  // ---------------- open ----------------
  const acceptList = (json) => (json ? ['.json'] : F.readableExts().map((e) => '.' + e));
  function pickWithInput(accept, multi) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept.join(','); inp.multiple = !!multi; inp.hidden = true; inp.className = 'web-file-input';
      document.body.appendChild(inp);
      const done = (list) => { inp.remove(); resolve(list); };
      inp.addEventListener('change', () => done([...inp.files]), { once: true });
      inp.addEventListener('cancel', () => done([]), { once: true });
      inp.click();
    });
  }
  async function openDialog(opts = {}) {
    const accept = acceptList(opts.json);
    if (fsa.open) {
      try {
        const hs = await window.showOpenFilePicker({ id: opts.json ? 'recipes' : 'images', multiple: !!opts.multi,
          types: [{ description: opts.json ? 'Recipe' : 'Images and projects', accept: { [opts.json ? 'application/json' : 'image/*']: accept } }] });
        const out = [];
        for (const h of hs) out.push(await registerHandle(h, await h.getFile()));
        return out;
      } catch (e) {
        if (e && e.name === 'AbortError') return [];
        console.warn('File picker unavailable, using the file input instead:', e); // e.g. no user gesture
      }
    }
    return (await pickWithInput(accept, opts.multi)).map(registerFile);
  }
  async function fileOf(p) {
    let e = files.get(p);
    if (!e && persisted && persisted.has(p)) {
      const h = await idbGet(p);
      if (h) { e = { handle: h, name: h.name }; files.set(p, e); }
    }
    if (!e || e.download) throw new Error(`"${baseName(p)}" is not available any more. Browsers only keep access to files you open in this session — open it again`);
    if (e.file) return e.file;
    if (e.handle.queryPermission && (await e.handle.queryPermission({ mode: 'read' })) !== 'granted' &&
      (await e.handle.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('permission to read the file was not given');
    return (e.file = await e.handle.getFile());
  }
  async function readFile(p) {
    const f = await fileOf(p);
    return { path: p, name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
  }
  // The file's size and its first n bytes only (File.slice reads nothing else), so the app can refuse an oversized
  // file before loading it into memory.
  async function readHead(p, n) {
    const f = await fileOf(p);
    return { size: f.size, bytes: new Uint8Array(await f.slice(0, n).arrayBuffer()) };
  }

  // ---------------- save ----------------
  const extOf = (n) => ((String(n).match(/\.([^.\\/]+)$/) || [])[1] || '').toLowerCase();
  function saveTypes(ext, json) {
    if (json) return [{ description: 'Recipe', accept: { 'application/json': ['.json'] } }];
    const ks = F.writableFormats().filter((k) => k !== 'pdf'); // PDF is made by the browser's print dialog
    ks.sort((a, b) => (F.FORMATS[b].ext === ext) - (F.FORMATS[a].ext === ext));  // chosen format first = the default type
    return ks.map((k) => ({ description: F.FORMATS[k].label, accept: { [F.FORMATS[k].mime]: ['.' + F.FORMATS[k].ext] } }));
  }
  async function saveDialog(opts = {}) {
    const name = baseName(opts.defaultPath || 'image');
    if (fsa.save) {
      try {
        const h = await window.showSaveFilePicker({ id: opts.json ? 'recipes' : 'save', suggestedName: name, types: saveTypes(opts.ext || extOf(name), opts.json) });
        return await registerHandle(h);
      } catch (e) {
        if (e && e.name === 'AbortError') return null;
        console.warn('Save picker unavailable, downloading instead:', e);
      }
    }
    return registerDownload(name); // the browser's download goes to its Downloads folder; nothing is overwritten
  }
  function download(name, bytes) {
    const f = F.formatOfPath(name), type = (f && F.FORMATS[f].mime) || (extOf(name) === 'zip' ? 'application/zip' : 'application/octet-stream');
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.hidden = true;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function writeHandle(h, bytes) { const w = await h.createWritable(); await w.write(bytes); await w.close(); }
  // Returns the path actually written. opts.unique (batch into a folder): never replace ANY existing file; a taken
  // name gets " (2)", " (3)"… — so two inputs with the same name, or a file already in the folder, are never lost.
  async function writeFile(p, bytes, opts = {}) {
    const e = files.get(p);
    if (e && e.handle) { await writeHandle(e.handle, bytes); e.file = null; return p; }
    const cut = p.search(/[\\/][^\\/]*$/), dir = cut > 0 ? dirs.get(p.slice(0, cut)) : null;
    if (dir && opts.unique) {
      const want = p.slice(cut + 1), dot = want.lastIndexOf('.'), stem = dot > 0 ? want.slice(0, dot) : want, ext = dot > 0 ? want.slice(dot) : '';
      for (let i = 1; ; i++) {
        const name = i === 1 ? want : `${stem} (${i})${ext}`;
        try { await dir.getFileHandle(name); continue; } catch { /* free */ }
        await writeHandle(await dir.getFileHandle(name, { create: true }), bytes);
        return `${p.slice(0, cut)}\\${name}`;
      }
    }
    if (dir) { // output into a picked folder: never write over a file that was opened as a source
      const name = p.slice(cut + 1);
      let existing = null;
      try { existing = await dir.getFileHandle(name); } catch { /* new file */ }
      if (existing) {
        for (const src of files.values()) if (!src.download && await sameEntry(src, { handle: existing, name })) throw new Error('would overwrite a source file');
      }
      await writeHandle(await dir.getFileHandle(name, { create: true }), bytes);
      return p;
    }
    download(e ? e.name : baseName(p), bytes);
    return p;
  }
  async function pickFolder() {
    if (!fsa.dir) return null;
    try {
      const h = await window.showDirectoryPicker({ id: 'batch-out', mode: 'readwrite' });
      let k = h.name;
      for (let i = 2; dirs.has(k) && !(await dirs.get(k).isSameEntry(h)); i++) k = `${h.name} (${i})`;
      dirs.set(k, h);
      return k;
    } catch { return null; }
  }

  // ---------------- print (and PDF through the browser's print dialog) ----------------
  // An inch-based page (F.printPageHtml), printed from an invisible iframe.
  async function printJob(job) {
    const url = URL.createObjectURL(new Blob([job.bytes], { type: job.mime }));
    const fr = document.createElement('iframe');
    fr.className = 'print-frame'; fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
    fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(fr);
    const title = document.title;
    try {
      const d = fr.contentDocument;
      d.open(); d.write(F.printPageHtml(job, url, job.title || title)); d.close();
      const img = d.querySelector('img');
      await (img.complete ? Promise.resolve() : new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('could not prepare the page')); }));
      if (job.title) document.title = job.title; // the browser suggests the page title as the PDF file name
      await new Promise((res) => {
        fr.contentWindow.addEventListener('afterprint', res, { once: true });
        fr.contentWindow.focus();
        fr.contentWindow.print(); // blocks in Chrome/Edge until the dialog closes; others fire afterprint
        setTimeout(res, 1000);
      });
      return { ok: true, dialog: true };
    } catch (e) {
      return { ok: false, reason: String(e.message || e) };
    } finally {
      document.title = title;
      setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 2000);
    }
  }

  // ---------------- menu bar, shortcuts, unsaved-changes guard, updates ----------------
  let send = () => {};
  let dirty = false;
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  const WEB_ACTIONS = {
    fullscreen: () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}),
    clearRecent: async () => { const s = load(); s.recent = []; save(s); persisted = new Set(); await idbClear(); send('recentChanged'); },
  };
  function activate(it) {
    if (it.webAction) WEB_ACTIONS[it.webAction]();
    else if (it.path) send('openPath', it.path);
    else if (it.cmd) send(it.cmd);
  }
  function buildMenuBar() {
    const bar = document.getElementById('menubar');
    if (!bar) return;
    bar.hidden = false; bar.innerHTML = '';
    document.body.classList.add('web');
    let open = null;
    const close = (refocus) => {
      if (!open) return;
      const { btn, box } = open;
      btn.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); box.remove(); open = null;
      if (refocus) btn.focus();
    };
    const items = (ul) => [...ul.children].map((li) => li.querySelector(':scope > button')).filter((b) => b && !b.disabled);
    const list = (items, cls) => {
      const ul = document.createElement('ul'); ul.className = cls; ul.setAttribute('role', 'menu');
      for (const it of items) {
        const li = document.createElement('li');
        if (it === '-') { li.className = 'sep'; li.setAttribute('role', 'separator'); ul.appendChild(li); continue; }
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'menuitem'); b.disabled = !!it.disabled; b.tabIndex = -1;
        if (it.key && !it.submenu) b.setAttribute('aria-keyshortcuts', M.keyLabel(it.key).replace(/Ctrl/g, 'Control'));
        b.innerHTML = '<span class="l"></span><span class="k"></span>';
        b.querySelector('.l').textContent = it.product ? `${it.label} ${P.name}` : it.label;
        b.querySelector('.k').textContent = it.submenu ? '›' : M.keyLabel(it.key);
        li.appendChild(b);
        if (it.submenu) {
          li.className = 'has-sub';
          const sub = list(it.submenu, 'menu sub');
          li.appendChild(sub);
          b.setAttribute('aria-haspopup', 'menu');
          b.addEventListener('click', (e) => { e.stopPropagation(); li.classList.toggle('show'); if (li.classList.contains('show')) (items(sub)[0] || b).focus(); });
        } else b.addEventListener('click', () => { close(); activate(it); });
        ul.appendChild(li);
      }
      return ul;
    };
    const recentItems = async () => {
      const r = (await storeGet()).recent;
      return r.length ? [...r.map((p) => ({ label: p, path: p })), '-', { label: 'Clear Recent', webAction: 'clearRecent' }]
        : [{ label: '(none)', disabled: true }];
    };
    const resolve = async (items) => Promise.all(items.map(async (it) => (it !== '-' && it.recent ? { ...it, submenu: await recentItems() } : it)));
    const tops = [];
    const show = async (btn, top, focusFirst) => {
      close();
      const box = list(await resolve(top.submenu), 'menu');
      box.setAttribute('aria-label', btn.textContent);
      const r = btn.getBoundingClientRect();
      box.style.left = `${r.left}px`; box.style.top = `${r.bottom}px`;
      document.body.appendChild(box);
      btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); open = { btn, box, top };
      if (focusFirst) (items(box)[0] || btn).focus();
      // Keyboard inside the menu: ↑/↓ move, → opens a submenu (or the next menu), ← goes back, Esc closes.
      box.addEventListener('keydown', (e) => {
        const cur = document.activeElement, ul = cur.closest('ul'), its = items(ul), k = its.indexOf(cur);
        const li = cur.parentElement, inSub = ul !== box;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); its[(k + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus();
        } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); its[e.key === 'Home' ? 0 : its.length - 1].focus(); }
        else if (e.key === 'ArrowRight' && li.classList.contains('has-sub')) { e.preventDefault(); cur.click(); }
        else if (e.key === 'ArrowLeft' && inSub) { e.preventDefault(); const pl = ul.parentElement; pl.classList.remove('show'); pl.querySelector(':scope > button').focus(); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const j = (tops.indexOf(btn) + (e.key === 'ArrowRight' ? 1 : -1) + tops.length) % tops.length;
          tops[j].dispatchEvent(new CustomEvent('menu-open'));
        } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
        else if (e.key === 'Tab') close(false);
      });
    };
    for (const top of M.MENU) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'top'; btn.textContent = top.label;
      btn.setAttribute('role', 'menuitem'); btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false');
      // keyboard-triggered clicks (Enter/Space) have detail 0: put focus in the menu
      btn.addEventListener('click', (e) => { e.stopPropagation(); if (open && open.btn === btn) close(); else show(btn, top, e.detail === 0); });
      btn.addEventListener('menu-open', () => show(btn, top, true));
      btn.addEventListener('mouseenter', () => { if (open && open.btn !== btn) show(btn, top); });
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); show(btn, top, true); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault(); const j = (tops.indexOf(btn) + (e.key === 'ArrowRight' ? 1 : -1) + tops.length) % tops.length; tops[j].focus();
        }
      });
      tops.push(btn);
      bar.appendChild(btn);
    }
    const ver = document.createElement('span'); ver.className = 'ver'; ver.textContent = `v${V.version}`;
    ver.title = 'Runs entirely in this browser. ' + P.privacy;
    bar.appendChild(ver);
    window.addEventListener('pointerdown', (e) => { if (open && !open.box.contains(e.target) && !bar.contains(e.target)) close(false); }, true);
    window.addEventListener('keydown', (e) => { if (open && e.key === 'Escape') { e.stopPropagation(); close(true); } }, true);
    window.addEventListener('blur', () => close(false));
  }

  // Shortcuts: the menu's accelerators, matched on the physical key (e.code) so they work in any layout.
  const CODES = { '=': ['Equal', 'NumpadAdd'], '-': ['Minus', 'NumpadSubtract'], '[': ['BracketLeft'], ']': ['BracketRight'] };
  function parseKey(k) {
    const parts = k.split('+'), key = parts.pop() || '+';
    const mods = new Set(parts.map(lower));
    const codes = CODES[key] || (/^[A-Z]$/i.test(key) ? ['Key' + key.toUpperCase()] : /^\d$/.test(key) ? ['Digit' + key, 'Numpad' + key] : [key]);
    return { ctrl: mods.has('cmdorctrl') || mods.has('ctrl'), shift: mods.has('shift'), alt: mods.has('alt'), codes, ch: lower(key), anyShift: key === '=' };
  }
  function installShortcuts() {
    const keys = M.accelerators().map((it) => ({ it, k: parseKey(it.key) }));
    window.addEventListener('keydown', (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      // match the physical key; synthetic events without a code fall back to the character
      const hit = keys.find(({ k }) => (e.code ? k.codes.includes(e.code) : lower(e.key) === k.ch) && k.ctrl === ctrl && k.alt === e.altKey && (k.anyShift || k.shift === e.shiftKey));
      if (!hit) return;
      e.preventDefault(); // keep the browser's own meaning of Ctrl+S, Ctrl+P, Ctrl+O, … from firing
      activate(hit.it);
    }, true);
  }

  // Service worker: offline app shell + automatic updates. Registered only in a built site (dist-web has a build
  // stamp); serving src/ directly for development runs without one, so edits show up on a plain reload.
  const applyUpdate = () => location.reload();
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || !V.built) return;
    // The worker activates new versions at once (sw.js). When it takes over this page the app decides
    // (commands.updateReady): reload at once only when nothing is open or running, otherwise offer
    // "A new version is available — Reload". The first install is not an update.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) send('updateReady', applyUpdate);
    });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      if (reg.waiting) reg.waiting.postMessage('skipWaiting'); // a worker left waiting by an older build
      const check = () => reg.update().catch(() => { /* offline: try again later */ });
      setInterval(check, 30 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    }).catch((e) => console.warn('Offline support unavailable:', e));
  }

  window.studio = {
    openDialog, saveDialog, pickFolder, readFile, readHead, writeFile,
    storeGet,
    storeSet: async (k, v) => { const s = load(); s[k] = v; save(s); return true; },
    addRecent: async (p) => {
      const s = load(), e = files.get(p);
      s.recent = [p, ...(s.recent || []).filter((r) => r !== p)].slice(0, 12);
      save(s);
      if (e && e.handle) { await idbPut(p, e.handle); if (persisted) persisted.add(p); }
      return (await storeGet()).recent;
    },
    printJob,
    setDirty: (d) => { dirty = !!d; },
    pathForFile: (file) => registerFile(file),
    onMenu: (fn) => { send = fn; buildMenuBar(); installShortcuts(); registerServiceWorker(); },
    canPickFolder: fsa.dir,
  };
})();
