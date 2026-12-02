// Electron main for scripts/web-test.js. It loads the BUILT web app from a local server as a plain browser page:
// sandboxed, context-isolated, no Node, so the page runs on platform-web.js exactly as in Chrome/Edge. Electron is
// only the test browser here; there is no desktop app.
// It drives the page with real mouse and keyboard input, logs every network request, and writes screenshots and
// results.json to the output folder. The file pickers are the only part replaced:
//   phase 1  "no File System Access API" (Firefox/Safari path): <input type=file> answered through the DevTools
//            protocol's file-chooser interception, saves become real downloads
//   phase 2  "File System Access API" (Chrome/Edge path): the pickers return real handles in the browser's
//            private origin file system (OPFS), so createWritable() etc. run for real
//   phase 3  offline: the server is stopped and the page reloads from the service worker's cache
//   phase 4  update: a new build is "deployed" and the page must offer "A new version is available — Reload"
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { serve } = require('./serve-web.js');

const cfg = JSON.parse(process.env.STUDIO_WEB_TEST);
app.setPath('userData', path.join(cfg.out, 'profile')); // a fresh browser profile: no old service worker or storage
// keep painting even if the window is covered by other windows (otherwise requestAnimationFrame stalls)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
const R = { requests: [], downloads: [], console: [], csp: [], beforeunload: 0, steps: {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (f) => fs.readFileSync(f).toString('base64');

const PRELUDE = `(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  const names = ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'];
  if (sessionStorage.getItem('test.fsa') !== 'opfs') {
    for (const n of names) { try { delete window[n]; } catch {} try { delete Window.prototype[n]; } catch {} }
    return;
  }
  const root = () => navigator.storage.getDirectory();
  window.__picks = { open: [], save: [] };
  window.showOpenFilePicker = async () => {
    const list = window.__picks.open.shift();
    if (!list) throw new DOMException('cancelled', 'AbortError');
    const r = await root(); return Promise.all(list.map((n) => r.getFileHandle(n)));
  };
  window.showSaveFilePicker = async (o) => {
    window.__lastSave = o; const n = window.__picks.save.shift() || o.suggestedName;
    return (await root()).getFileHandle(n, { create: true });
  };
  window.showDirectoryPicker = async () => (await root()).getDirectoryHandle('batch-out', { create: true });
})();`;

app.whenReady().then(async () => {
  let srv = null, win = null, port = 0;
  let finished = false;
  const done = (err) => {
    if (finished) return; finished = true;
    if (err) fs.writeFileSync(path.join(cfg.out, 'error.txt'), String((err && err.stack) || err));
    fs.writeFileSync(path.join(cfg.out, 'results.json'), JSON.stringify(R, null, 1));
    app.exit(0);
  };
  setTimeout(() => done(new Error('web test timed out')), 170000);
  try {
    srv = await serve(cfg.siteA, { port: 0 });
    port = srv.server.address().port;
    R.base = srv.url;
    const ses = session.defaultSession;
    ses.webRequest.onBeforeRequest((d, cb) => { R.requests.push({ url: d.url, type: d.resourceType }); cb({}); });
    ses.on('will-download', (_e, item) => {
      const name = item.getFilename(), f = path.join(cfg.out, 'downloads', name);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      item.setSavePath(f);
      item.once('done', (_e2, state) => R.downloads.push({ name, state, file: f }));
    });
    win = new BrowserWindow({ width: 1500, height: 950, show: true, backgroundColor: '#1b1c1f',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    const wc = win.webContents;
    wc.on('console-message', (_e, level, message) => R.console.push({ level, message: typeof level === 'object' ? level.message : message }));
    wc.on('will-prevent-unload', (e) => { R.beforeunload++; e.preventDefault(); }); // the guard fired; let the test continue
    await win.loadURL('about:blank');
    const dbg = wc.debugger;
    dbg.attach('1.3');
    const cdp = (m, p = {}) => { R.steps.lastCdp = m; return dbg.sendCommand(m, p); };
    await cdp('Page.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: PRELUDE });
    await cdp('Page.setInterceptFileChooserDialog', { enabled: true });
    const chooser = [];
    dbg.on('message', (_e, method, params) => {
      if (method !== 'Page.fileChooserOpened') return;
      R.steps.fileChoosers = (R.steps.fileChoosers || 0) + 1;
      cdp('DOM.setFileInputFiles', { files: chooser.shift() || [], backendNodeId: params.backendNodeId }).catch((e) => R.console.push({ level: 'test', message: 'setFileInputFiles: ' + e.message }));
    });

    const js = (code) => wc.executeJavaScript(code, true);
    const until = async (code, what, ms = 15000) => {
      const t = Date.now();
      for (;;) {
        let v; try { v = await js(code); } catch { v = false; }
        if (v) return v;
        if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`);
        await wait(60);
      }
    };
    const idle = () => js(`new Promise((r) => { const c = () => document.querySelector('#busy').hidden ? requestAnimationFrame(() => requestAnimationFrame(r)) : setTimeout(c, 20); c(); })`);
    const shot = async (name) => { await idle(); await wait(120); fs.writeFileSync(path.join(cfg.out, name), (await wc.capturePage()).toPNG()); };
    const rect = async (code) => JSON.parse(await js(`(() => { const el = ${code}; if (!el) return 'null'; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return JSON.stringify([b.left + b.width / 2, b.top + b.height / 2]); })()`));
    const mouse = async (pts) => {
      const [x0, y0] = pts[0].map(Math.round);
      wc.sendInputEvent({ type: 'mouseMove', x: x0, y: y0 });
      wc.sendInputEvent({ type: 'mouseDown', x: x0, y: y0, button: 'left', clickCount: 1 });
      for (let i = 1; i < pts.length; i++) {
        const [xa, ya] = pts[i - 1], [xb, yb] = pts[i];
        for (let s = 1; s <= 10; s++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(xa + (xb - xa) * s / 10), y: Math.round(ya + (yb - ya) * s / 10), button: 'left' }); await wait(15); }
      }
      const [xe, ye] = pts[pts.length - 1].map(Math.round);
      wc.sendInputEvent({ type: 'mouseUp', x: xe, y: ye, button: 'left', clickCount: 1 });
      await wait(150);
    };
    // A toast can sit on top of the sidebar (smaller CI screens), so a real click would land on it. Hide it first,
    // and fail loudly if anything else still covers the target.
    const covered = (code, p) => js(`(() => { const el = ${code}, h = document.elementFromPoint(${p[0]}, ${p[1]}); return !!h && h !== el && !el.contains(h); })()`);
    const click = async (code, what) => {
      let p = await rect(code); if (!p) throw new Error(`no element for ${what || code}`);
      if (await covered(code, p)) { await js(`document.getElementById('toast').hidden = true`); p = await rect(code); }
      if (await covered(code, p)) throw new Error(`${what || code} is covered by another element`);
      await mouse([p]);
    };
    const byText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
    const key = async (keyCode, modifiers = []) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      if (keyCode.length === 1 && !modifiers.includes('control')) wc.sendInputEvent({ type: 'char', keyCode, modifiers });
      wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
      await wait(120);
    };
    const layerCount = () => js(`document.querySelectorAll('#layerList li').length`);
    const setFormat = (f) => js(`(() => { const s = document.querySelector('#fmtSel'); s.value = ${JSON.stringify(f)}; s.dispatchEvent(new Event('change')); })()`);
    const downloadsNamed = (re) => R.downloads.filter((d) => re.test(d.name) && d.state === 'completed');
    const waitDownload = async (re, what) => { const t = Date.now(); while (!downloadsNamed(re).length) { if (Date.now() - t > 15000) throw new Error('no download: ' + what); await wait(60); } return downloadsNamed(re).pop(); };
    const collectCsp = async () => { try { R.csp.push(...(await js('window.__csp || []'))); } catch { /* page gone */ } };
    const loaded = () => until(`document.readyState === 'complete' && document.body.classList.contains('web')`, 'the web app to start');
    const reload = async () => { await collectCsp(); const p = new Promise((r) => wc.once('did-finish-load', r)); wc.reload(); await p; await loaded(); };

    // ================= phase 1: browser without the File System Access API =================
    await win.loadURL(srv.url);
    await loaded();
    R.steps.platform = await js(`[typeof window.studio.printJob, typeof window.__studioTest, 'showSaveFilePicker' in window].join('|')`);
    R.steps.swActive = await until(`navigator.serviceWorker.ready.then((r) => !!r.active)`, 'the service worker');
    R.steps.swControlled = await until(`!!navigator.serviceWorker.controller`, 'the service worker to control the page');
    R.steps.title = await js('document.title');
    await shot('w1-welcome.png');

    chooser.push([cfg.image]);
    await click(`document.querySelector('#welcome button.primary')`, 'Open an image');
    await until(`/Source \\d+ × \\d+/.test(document.querySelector('#sSrc').textContent)`, 'the image to open');
    R.steps.opened = await js(`document.querySelector('#sFile').textContent + ' | ' + document.querySelector('#sSrc').textContent`);
    await shot('w2-open.png');

    await click(byText('#presetList button', 'B&W High Contrast'), 'look button');
    await idle();
    R.steps.lookGray = await js(`document.querySelector('[data-mode="gray"]').classList.contains('on')`);
    await shot('w3-look.png');

    // add a layer by dropping a PNG (with transparency) onto the open photo
    await js(`(() => {
      const bin = atob(${JSON.stringify(b64(cfg.graphic))}), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const dt = new DataTransfer(); dt.items.add(new File([u], 'graphic.png', { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    await until(`document.querySelectorAll('#layerList li').length === 2`, 'the dropped layer');
    await shot('w4-layer-added.png');

    // move it with a real mouse drag from its centre
    const tx = () => js(`[+document.querySelector('#tX').value, +document.querySelector('#tY').value]`);
    const before = await tx();
    const ov = JSON.parse(await js(`JSON.stringify(document.querySelector('#overlay').getBoundingClientRect())`));
    const c = [ov.left + ov.width / 2, ov.top + ov.height / 2];
    await mouse([c, [c[0] - 50, c[1] - 90]]);
    R.steps.move = { before, after: await tx() };
    await shot('w5-moved.png');

    // The side panel must stay where it is while a slider is used (it used to jump back up to Layers on every change).
    await js(`document.getElementById('panel').scrollTop = document.getElementById('panel').scrollHeight`);
    const sl = await rect(`document.getElementById('s_tone_contrast')`); // scrolls just enough to show the slider
    const scrollBefore = +(await js(`document.getElementById('panel').scrollTop`));
    await mouse([[sl[0] + 25, sl[1]]]); await wait(500);
    await mouse([[sl[0] - 25, sl[1]]]); await wait(500);
    R.steps.panelScroll = { before: scrollBefore, after: +(await js(`document.getElementById('panel').scrollTop`)) };
    await js(`document.getElementById('panel').scrollTop = 0`); // back to the top for the steps that follow

    // keyboard shortcuts through the web adapter: Ctrl+J duplicates, Ctrl+Z undoes
    await js(`document.activeElement && document.activeElement.blur()`);
    await key('J', ['control']); await idle();
    const dup = await layerCount();
    await key('Z', ['control']); await idle();
    R.steps.shortcuts = { afterCtrlJ: dup, afterCtrlZ: await layerCount() };

    // the in-page menu bar
    await click(byText('#menubar button.top', 'Layer'), 'Layer menu');
    R.steps.menuOpen = await js(`!!document.querySelector('ul.menu') && document.querySelector('ul.menu').innerText.includes('Merge Down')`);
    await shot('w6-menu-layer.png');
    await key('Escape');
    R.steps.menuClosed = await js(`!document.querySelector('ul.menu')`);

    // save as PNG and as PSD → browser downloads (no File System Access API)
    for (const [fmt, re] of [['png', /edited\.png$/], ['psd', /edited\.psd$/]]) {
      await setFormat(fmt);
      await key('S', ['control', 'shift']);
      R.steps['save_' + fmt] = (await waitDownload(re, fmt)).file;
    }
    await shot('w7-saved.png');

    // print: the in-app dialog, then the inch-based page in an iframe (print() itself is intercepted)
    await click(`document.querySelector('#toolbar [data-cmd="print"]')`, 'Print button');
    await until(`!document.querySelector('#modal').hidden`, 'the print dialog');
    await shot('w8-print-dialog.png');
    await js(`new MutationObserver((ms, mo) => { for (const m of ms) for (const n of m.addedNodes) if (n.tagName === 'IFRAME') {
        mo.disconnect();
        n.contentWindow.print = () => {
          const d = n.contentDocument;
          window.__printed = { css: d.querySelector('style').textContent, img: d.querySelector('img').naturalWidth, title: document.title };
          n.style.cssText = 'position:fixed;left:30px;top:30px;width:8.5in;height:11in;z-index:99;background:#fff;border:3px solid #4aa3ff;transform:scale(.75);transform-origin:0 0';
        };
      } }).observe(document.body, { childList: true })`);
    await click(byText('#mButtons button', 'Print…'), 'Print… button');
    R.steps.print = JSON.parse(await until(`window.__printed && JSON.stringify(window.__printed)`, 'the print page'));
    await shot('w9-print-page.png');
    await wait(3200); // the adapter removes the frame
    R.steps.printFrameRemoved = await js(`!document.querySelector('iframe.print-frame')`);

    // batch: two images → one .zip download
    await key('B', ['control']);
    await until(`document.querySelector('#bRun')`, 'the batch dialog');
    chooser.push([cfg.gps, cfg.image]);
    await click(`document.querySelector('#bFiles')`, 'batch Choose…');
    await until(`document.querySelector('#bFilesL').textContent === '2 files'`, 'batch files');
    await js(`(() => { const s = document.querySelector('#bFmt'); s.value = 'jpeg'; s.dispatchEvent(new Event('change')); })()`);
    await click(`document.querySelector('#bRun')`, 'Run batch');
    await until(`/Done:/.test(document.querySelector('#batchLog').textContent)`, 'the batch to finish', 30000);
    R.steps.batchLog = await js(`document.querySelector('#batchLog').innerText`);
    R.steps.batchZip = (await waitDownload(/\.zip$/, 'batch zip')).file;
    await shot('w10-batch.png');
    await click(byText('#mButtons button', 'Close'), 'Close batch');

    // metadata: open a JPEG with EXIF + GPS (replacing the edited image → the discard question), export every format
    await click(byText('#presetList button', 'Color Punch'), 'look button'); // an unsaved edit
    await idle();
    chooser.push([cfg.gps]);
    await key('O', ['control']);
    await until(`!document.querySelector('#modal').hidden && document.querySelector('#mTitle').textContent === 'Unsaved changes'`, 'the discard question');
    await click(byText('#mButtons button', 'Discard'), 'Discard');
    await until(`document.querySelector('#sFile').textContent === 'gps.jpg'`, 'the GPS photo to open');
    R.steps.gpsExports = {};
    for (const fmt of ['jpeg', 'png', 'webp', 'tiff', 'psd', 'bmp', 'isproj']) {
      const ext = { jpeg: 'jpg', tiff: 'tif', isproj: 'kfproj' }[fmt] || fmt;
      await setFormat(fmt);
      await key('S', ['control', 'shift']);
      R.steps.gpsExports[fmt] = (await waitDownload(new RegExp(`^gps - edited\\.${ext}$`), 'gps ' + fmt)).file;
    }

    // About, from the Help menu
    await click(byText('#menubar button.top', 'Help'), 'Help menu');
    await click(`[...document.querySelectorAll('ul.menu button')].find((b) => b.textContent.startsWith('About'))`, 'About');
    await until(`document.querySelector('#aboutBuild')`, 'the About box');
    R.steps.about1 = await js(`document.querySelector('#mBody').innerText`);
    await shot('w11-about.png');
    await key('Escape');

    // ================= phase 2: File System Access API (Chrome/Edge) =================
    await click(byText('#presetList button', 'Color Punch'), 'look button'); // unsaved edits → the reload must hit the guard
    // The dirty flag is set after the look renders; reloading before then (slow CI runners) skips the guard.
    await until(`document.title.startsWith('●')`, 'unsaved-changes mark in the title');
    R.steps.dirtyTitle = await js('document.title');
    await js(`sessionStorage.setItem('test.fsa', 'opfs')`);
    await reload();
    R.steps.fsa = await js(`'showSaveFilePicker' in window && window.studio.canPickFolder`);
    await js(`(async () => {
      const put = async (name, b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const h = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(u); await w.close(); };
      await put('photo.jpg', ${JSON.stringify(b64(cfg.image))});
      await put('graphic.png', ${JSON.stringify(b64(cfg.graphic))});
    })()`);
    const opfsSize = (n) => js(`navigator.storage.getDirectory().then((r) => r.getFileHandle(${JSON.stringify(n)})).then((h) => h.getFile()).then((f) => f.size)`);
    const srcSize = await opfsSize('photo.jpg');
    await js(`window.__picks.open.push(['photo.jpg'])`);
    await key('O', ['control']);
    await until(`document.querySelector('#sFile').textContent === 'photo.jpg'`, 'open through the picker');
    await js(`window.__picks.open.push(['graphic.png'])`);
    await key('O', ['control', 'alt']);
    await until(`document.querySelectorAll('#layerList li').length === 2`, 'add layer through the picker');
    // A size bomb (a small PNG whose header claims 20000 × 20000 px) added onto the open work: refused with a clear
    // message before decoding, and the document keeps its layers (it used to crash the tab).
    const bomb = Buffer.from(fs.readFileSync(cfg.graphic)); bomb.writeUInt32BE(20000, 16); bomb.writeUInt32BE(20000, 20);
    await js(`(async () => { const bin = atob(${JSON.stringify(bomb.toString('base64'))}), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const h = await (await navigator.storage.getDirectory()).getFileHandle('huge.png', { create: true }), w = await h.createWritable(); await w.write(u); await w.close(); })()`);
    await js(`window.__picks.open.push(['huge.png'])`);
    await key('O', ['control', 'alt']);
    await until(`/huge\\.png/.test(document.querySelector('#toast').textContent) && document.querySelector('#busy').hidden`, 'the oversized-image message');
    R.steps.sizeBomb = await js(`JSON.stringify({ toast: document.querySelector('#toast').textContent, layers: document.querySelectorAll('#layerList li').length })`);
    await shot('w12b-size-bomb.png');
    await setFormat('psd');
    await js(`window.__picks.save.push('saved.psd')`);
    await key('S', ['control', 'shift']);
    await until(`/^Saved saved\\.psd/.test(document.querySelector('#toast').textContent)`, 'save through the picker');
    R.steps.fsaSaveTypes = await js(`JSON.stringify(window.__lastSave)`);
    const psd64 = await js(`navigator.storage.getDirectory().then((r) => r.getFileHandle('saved.psd')).then((h) => h.getFile()).then((f) => f.arrayBuffer()).then((b) => {
      let s = ''; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); })`);
    fs.writeFileSync(path.join(cfg.out, 'fsa-saved.psd'), Buffer.from(psd64, 'base64'));
    await shot('w12-fsa-saved.png');
    // never overwrite the source without asking: choose the source file in the save picker
    await setFormat('jpeg');
    await js(`window.__picks.save.push('photo.jpg')`);
    await key('S', ['control', 'shift']);
    await until(`!document.querySelector('#modal').hidden`, 'the overwrite question');
    R.steps.overwriteGuard = await js(`document.querySelector('#mTitle').textContent`);
    await shot('w13-overwrite-guard.png');
    await click(byText('#mButtons button', 'Cancel'), 'Cancel');
    R.steps.sourceUntouched = (await opfsSize('photo.jpg')) === srcSize;

    // Batch into a folder never replaces an existing file: a file already named like the output stays intact,
    // and the result is saved as "… (2).jpg".
    await js(`(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('batch-out', { create: true });
      const w = await (await d.getFileHandle('photo - edited.jpg', { create: true })).createWritable(); await w.write('KEEP!'); await w.close(); })()`);
    await key('B', ['control']);
    await until(`document.querySelector('#bRun')`, 'the batch dialog (folder)');
    await js(`window.__picks.open.push(['photo.jpg'])`);
    await click(`document.querySelector('#bFiles')`, 'batch Choose… (folder)');
    await until(`document.querySelector('#bFilesL').textContent === '1 file'`, 'batch file (folder)');
    await click(`document.querySelector('#bOut')`, 'batch output folder');
    await until(`!/zip/.test(document.querySelector('#bOutL').textContent)`, 'the output folder');
    await js(`(() => { const s = document.querySelector('#bFmt'); s.value = 'jpeg'; s.dispatchEvent(new Event('change')); })()`);
    await click(`document.querySelector('#bRun')`, 'Run batch (folder)');
    await until(`/Done:/.test(document.querySelector('#batchLog').textContent)`, 'the folder batch to finish', 30000);
    R.steps.batchFolder = await js(`(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('batch-out');
      const names = []; for await (const [n] of d.entries()) names.push(n);
      const kept = await (await d.getFileHandle('photo - edited.jpg')).getFile();
      return JSON.stringify({ names: names.sort(), keptSize: kept.size, log: document.querySelector('#batchLog').innerText, closeEnabled: !document.querySelector('#bClose').disabled }); })()`);
    await click(byText('#mButtons button', 'Close'), 'Close batch (folder)');

    // ================= phase 3: offline =================
    srv.server.closeAllConnections(); await new Promise((r) => srv.server.close(r));
    R.steps.serverStopped = true;
    await reload();
    R.steps.offline = await js(`JSON.stringify({ app: !!window.ImageEngine && document.body.classList.contains('web'), controlled: !!navigator.serviceWorker.controller })`);
    await js(`window.__picks.open.push(['saved.psd'])`); // needs vendor/ag-psd, which must come from the cache
    await key('O', ['control']);
    await until(`/2 layers/.test(document.querySelector('#sSrc').textContent)`, 'the layered PSD to open offline');
    R.steps.offlinePsd = await js(`document.querySelector('#sSrc').textContent`);
    await shot('w14-offline.png');

    // ================= phase 4: a new deploy arrives =================
    // 4a. With a photo open — even one with no unsaved edits (the PSD just opened) — the page must not reload by
    // itself; it asks first ("A new version is available — Reload").
    srv = await serve(cfg.siteB, { port });
    R.steps.builtBefore = await js('window.ImageVersion.built');
    R.steps.openCleanBeforeUpdate = await js(`!!document.querySelector('#sSrc').textContent && !document.title.startsWith('●')`);
    await js(`navigator.serviceWorker.getRegistration().then((r) => r.update())`);
    await until(`/new version/.test(document.querySelector('#toast').textContent) && !document.querySelector('#toast').hidden`, 'the update toast', 20000);
    R.steps.updateToast = await js(`document.querySelector('#toast').innerText`);
    await shot('w15-update-toast.png');
    await collectCsp();
    const reloaded = new Promise((r) => wc.once('did-finish-load', r));
    await click(byText('#toast button', 'Reload'), 'Reload');
    await reloaded; await loaded();
    R.steps.builtAfter = await js('window.ImageVersion.built');
    R.steps.caches = await js(`caches.keys()`);
    await click(byText('#menubar button.top', 'Help'), 'Help menu');
    await click(`[...document.querySelectorAll('ul.menu button')].find((b) => b.textContent.startsWith('About'))`, 'About');
    await until(`document.querySelector('#aboutBuild')`, 'the About box');
    R.steps.about2 = await js(`document.querySelector('#aboutBuild').textContent`);
    await shot('w16-about-updated.png');
    await collectCsp();
    await key('Escape');

    // 4b. With no unsaved work (a fresh visit) the page must switch to the new version by itself, with no prompt.
    srv.server.closeAllConnections(); await new Promise((r) => srv.server.close(r));
    srv = await serve(cfg.siteA, { port }); // "deploy" the other build again: a new version for this page
    const autoReloaded = new Promise((r) => wc.once('did-finish-load', r));
    await js(`navigator.serviceWorker.getRegistration().then((r) => r.update())`);
    await Promise.race([autoReloaded, wait(20000)]); await loaded();
    R.steps.autoUpdate = { built: await js('window.ImageVersion.built'), toast: await js(`document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent`) };

    // ================= phase 5: a phone-sized screen =================
    // One-time "works best on a computer" notice, then a usable stacked layout with the photo on top.
    // A real 390 px wide window, not device emulation: emulation can be dropped by a navigation (the previous phase's
    // auto-update reload may land late), which left the page at desktop width on some runners.
    const desk = win.getContentSize(); await wc.executeJavaScript('0'); win.setContentSize(390, 700);
    await until('innerWidth <= 400', 'the window to become phone-sized');
    await reload();
    await until(`!document.querySelector('#modal').hidden && /computer/.test(document.querySelector('#mTitle').textContent)`, 'the phone notice');
    R.steps.phoneNotice = await js(`document.querySelector('#mTitle').textContent`);
    await shot('w17-phone-notice.png');
    await click(byText('#mButtons button', 'Continue anyway'), 'Continue anyway');
    await js(`window.__picks.open.push(['photo.jpg'])`);
    await key('O', ['control']);
    await until(`document.querySelector('#sFile').textContent === 'photo.jpg'`, 'open on the phone layout');
    await until(`document.querySelector('#view').width > 0`, 'the photo to render');
    R.steps.phoneLayout = await js(`JSON.stringify((() => { const s = document.querySelector('#stage').getBoundingClientRect(), p = document.querySelector('#panel').getBoundingClientRect();
      const m = document.querySelector('#menubar').getBoundingClientRect(), t = document.querySelector('#toolbar').getBoundingClientRect();
      return { stageW: Math.round(s.width), stageH: Math.round(s.height), panelTop: Math.round(p.top), stageBottom: Math.round(s.bottom), scrollW: document.documentElement.scrollWidth,
        menu: [Math.round(m.top), Math.round(m.height), document.querySelector('#menubar').hidden], toolbar: [Math.round(t.top), Math.round(t.height)], inner: [innerWidth, innerHeight] }; })())`);
    await shot('w18-phone-photo.png');
    // Controls appear only where they apply, and only the mode buttons change the mode: in RGB Color the channel mix
    // and filters are hidden and Vibrance works without leaving color; in Grayscale the mix shows and Color is disabled.
    R.steps.mixSwitch = await js(`(async () => {
      const q = (s) => document.querySelector(s), on = (m) => q('[data-mode="' + m + '"]').classList.contains('on');
      const rowHidden = () => q('#t_shadows').closest('.row').hidden && q('#filters').hidden; // the tonal (Grayscale) controls
      const balShown = () => !q('#s_balance_red').closest('.row').hidden;
      const rgb = { gray: on('gray'), mixHidden: rowHidden(), balanceShown: balShown(), vibOk: !q('#s_color_vibrance').disabled };
      const v = q('#s_color_vibrance'); v.value = 40; v.dispatchEvent(new Event('input', { bubbles: true }));
      const r = q('#s_balance_red'); r.value = 50; r.dispatchEvent(new Event('input', { bubbles: true }));
      rgb.stillRgb = on('rgb');
      q('[data-mode="gray"]').click(); await new Promise((r) => setTimeout(r, 50));
      const s = q('#t_shadows'); s.value = 20; s.dispatchEvent(new Event('input', { bubbles: true }));
      const gray = { mixShown: !rowHidden(), balanceHidden: !balShown(), vibDisabled: q('#s_color_vibrance').disabled, stillGray: on('gray'),
        noRgbSliders: [...document.querySelectorAll('details[data-group="mode"] .row')].filter((r) => !r.hidden).every((r) => !/^(Red|Green|Blue)$/.test(r.querySelector('label').textContent)),
        levelsFollow: q('#s_levels_inBlack').value === '20' };
      q('[data-mode="rgb"]').click();
      return JSON.stringify({ rgb, gray }); })()`);
    await reload(); // the notice is shown once only
    R.steps.phoneNoticeAgain = await js(`!document.querySelector('#modal').hidden`);
    win.setContentSize(desk[0], desk[1]);
    R.port = port;
    done();
  } catch (e) {
    try { if (win) fs.writeFileSync(path.join(cfg.out, 'w-error.png'), (await win.webContents.capturePage()).toPNG()); } catch { /* ignore */ }
    done(e);
  }
});
