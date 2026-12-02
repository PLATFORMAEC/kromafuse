// Web test: builds the site twice (an "old" and a "new" deploy), serves it on 127.0.0.1, and lets
// scripts/web-test-main.js drive it in Chromium (Electron used only as a sandboxed test browser). Then it checks
// everything it produced. Exit code 0 = pass.
//   npm run test:web [-- --keep] [-- --image "<photo.jpg>"]     (WEB_TEST_OUT keeps artifacts there)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const electron = require('electron');
const { PNG } = require('pngjs');
const F = require('../src/shared/formats.js');
const P = require('../src/shared/product.js');
const { gpsJpeg, leaks } = require('../tests/fixtures/make-gps-jpeg.js');
const fixture = require('../tests/fixtures/make-fixture.js').path;

const root = path.join(__dirname, '..');
const argv = process.argv.slice(2), opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const out = process.env.WEB_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'studio-web-test-'));
const keep = argv.includes('--keep') || !!process.env.WEB_TEST_OUT;
const image = opt('--image') || fixture; // the synthetic fixture; personal photos are never used by the tests
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });

// a 360×240 PNG with transparency (soft edges, a hole)
function graphic(w = 360, h = 240) {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, dx = Math.max(0, Math.abs(x - w / 2) - (w / 2 - 40)), dy = Math.max(0, Math.abs(y - h / 2) - (h / 2 - 40));
      const stripe = Math.abs(x - y - 60) < 18, hole = Math.hypot(x - w * 0.72, y - h * 0.5) < 34;
      p.data[i] = stripe ? 250 : 235; p.data[i + 1] = stripe ? 250 : 110; p.data[i + 2] = stripe ? 245 : 30;
      p.data[i + 3] = hole ? 0 : Math.max(0, Math.min(255, Math.round((40 - Math.hypot(dx, dy)) * 64)));
    }
  }
  return PNG.sync.write(p);
}

function build(dir, built) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'build-web.js'), '--out', dir, '--built', built], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('build failed: ' + r.stderr);
}

(async () => {
  const t0 = Date.now();
  fs.mkdirSync(out, { recursive: true });
  const siteA = path.join(out, 'site-a'), siteB = path.join(out, 'site-b');
  const builtA = new Date(Date.now() - 3600e3).toISOString(), builtB = new Date().toISOString();
  build(siteA, builtA); build(siteB, builtB);
  const cfg = { out, siteA, siteB, image, gps: path.join(out, 'gps.jpg'), graphic: path.join(out, 'graphic.png') };
  fs.writeFileSync(cfg.gps, gpsJpeg(480, 320));
  fs.writeFileSync(cfg.graphic, graphic());

  const code = await new Promise((resolve) => {
    const p = spawn(electron, [path.join(__dirname, 'web-test-main.js')], { env: { ...process.env, STUDIO_WEB_TEST: JSON.stringify(cfg) }, stdio: 'ignore' });
    const timer = setTimeout(() => { p.kill(); resolve('timeout'); }, 200000);
    p.on('exit', (c) => { clearTimeout(timer); resolve(c); });
  });
  const file = (f) => path.join(out, f), exists = (f) => fs.existsSync(f);
  check('browser exits cleanly', code === 0, `exit ${code}`);
  check('no error.txt', !exists(file('error.txt')), exists(file('error.txt')) ? fs.readFileSync(file('error.txt'), 'utf8').split('\n').slice(0, 3).join(' | ') : '');
  let R = { steps: {}, requests: [], downloads: [], console: [], csp: [] };
  try { R = JSON.parse(fs.readFileSync(file('results.json'), 'utf8')); } catch { /* reported below */ }
  const S = R.steps;

  check('runs on the web adapter (no test hooks; no File System Access API in phase 1)', S.platform === 'function|undefined|false', S.platform);
  check(`page title is the product name (${P.name})`, S.title === P.name, S.title);
  check('service worker registers, activates and controls the page', S.swActive === true && S.swControlled === true);
  check('photo opened through <input type=file>', /Source \d+ × \d+/.test(S.opened || '') && S.fileChoosers >= 1, S.opened);
  check('look applied (B&W High Contrast → grayscale)', S.lookGray === true);
  check('side panel stays put while a slider is used (no jump back to Layers)',
    !!S.panelScroll && S.panelScroll.before > 0 && Math.abs(S.panelScroll.after - S.panelScroll.before) < 2, S.panelScroll && JSON.stringify(S.panelScroll));
  check('dropped PNG became a layer and a real drag moved it', S.move && (S.move.after[0] !== S.move.before[0] || S.move.after[1] !== S.move.before[1]), S.move);
  check('shortcuts: Ctrl+J duplicates, Ctrl+Z undoes', S.shortcuts && S.shortcuts.afterCtrlJ === 3 && S.shortcuts.afterCtrlZ === 2, S.shortcuts);
  check('in-page menu bar opens and Esc closes it', S.menuOpen === true && S.menuClosed === true);
  const sniff = (f) => (f && exists(f) ? F.sniff(fs.readFileSync(f)) : null);
  check('Save As PNG → download, valid PNG', sniff(S.save_png) === 'png', S.save_png);
  let psdLayers = null;
  try {
    const ag = F.initAgPsdForNode(require('ag-psd'));
    psdLayers = F.decodePsdLayers(fs.readFileSync(S.save_psd), ag).layers.map((l) => l.name).join(',');
  } catch (e) { psdLayers = String(e.message); }
  check('Save As PSD → download, layered PSD (Background + graphic)', sniff(S.save_psd) === 'psd' && psdLayers === 'Background,graphic', psdLayers);
  const pr = S.print || {};
  check('print page laid out in inches (@page size) with the image loaded', /@page \{ size: [\d.]+in [\d.]+in; margin: 0; \}/.test(pr.css || '') && pr.img > 0, pr.css && pr.css.slice(0, 80));
  check('print frame cleaned up afterwards', S.printFrameRemoved === true);
  let zipNames = [];
  try {
    const z = fs.readFileSync(S.batchZip), end = z.length - 22;
    let p = z.readUInt32LE(end + 16);
    for (let i = 0; i < z.readUInt16LE(end + 10); i++) { const nl = z.readUInt16LE(p + 28); zipNames.push(z.subarray(p + 46, p + 46 + nl).toString()); p += 46 + nl; }
  } catch (e) { zipNames = [String(e.message)]; }
  check('batch → one .zip download with both results', zipNames.length === 2 && zipNames.every((n) => / - edited\.jpg$/.test(n)), zipNames);
  // exports from the browser (canvas re-encoding) carry no EXIF/GPS
  const gpsOut = S.gpsExports || {};
  for (const fmt of ['jpeg', 'png', 'webp', 'tiff', 'psd', 'bmp', 'isproj']) {
    const f = gpsOut[fmt];
    let leaked = f && exists(f) ? leaks(fs.readFileSync(f)) : ['(not written)'];
    if (fmt === 'isproj' && f && exists(f)) { // embedded PNGs are base64 inside the JSON
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const s of Object.values(j.sources || {})) leaked = leaked.concat(leaks(Buffer.from(s.data, 'base64')));
    }
    check(`browser export .${(F.FORMATS[fmt] || {}).ext} has no EXIF/GPS (source had both)`, !leaked.length && (fmt === 'isproj' || F.sniff(fs.readFileSync(f)) === fmt), leaked.join(','));
  }
  for (const z of zipNames.length === 2 ? [S.batchZip] : []) check('batch outputs have no EXIF/GPS', !leaks(fs.readFileSync(z)).length);
  check('About shows version and build date', new RegExp(`${P.name} \\d+\\.\\d+\\.\\d+\\s`).test(S.about1 || '') && /Built /.test(S.about1 || ''), (S.about1 || '').split('\n').slice(0, 2).join(' / '));
  check('About links Privacy, Terms, Accessibility and licenses', /Privacy · Terms · Accessibility · Open-source licenses/.test(S.about1 || ''));
  check('File System Access path: open, add layer and save PSD through the pickers', S.fsa === true && F.sniff(fs.readFileSync(file('fsa-saved.psd'))) === 'psd');
  check('save picker offers the chosen format first', /"description":"Photoshop PSD"/.test((S.fsaSaveTypes || '').split('},')[0] || ''), S.fsaSaveTypes && S.fsaSaveTypes.slice(0, 120));
  check('an oversized image (header claims 20000 × 20000) is refused with a clear message and the open work keeps its layers',
    !!S.sizeBomb && /20,000 × 20,000 px/.test(JSON.parse(S.sizeBomb).toast) && JSON.parse(S.sizeBomb).layers === 2, S.sizeBomb);
  const bf = S.batchFolder ? JSON.parse(S.batchFolder) : null;
  check('batch into a folder never replaces an existing file (saved as "… (2).jpg"; the existing file is intact)',
    !!bf && bf.keptSize === 5 && bf.names.includes('photo - edited (2).jpg') && /photo - edited \(2\)\.jpg/.test(bf.log) && bf.closeEnabled, S.batchFolder);
  check('choosing the source photo in the save picker asks before overwriting', S.overwriteGuard === 'Replace the original?' && S.sourceUntouched === true, S.overwriteGuard);
  check('unsaved-changes guard (beforeunload) fired on reload with edits', R.beforeunload >= 1, R.beforeunload);
  const off = JSON.parse(S.offline || '{}');
  check('offline: the app reloads from the service-worker cache with the server stopped', S.serverStopped && off.app === true && off.controlled === true, S.offline);
  check('offline: layered PSD opens (ag-psd served from the cache)', /2 layers/.test(S.offlinePsd || ''), S.offlinePsd);
  check('update: with a photo open (even with no unsaved edits) a new deploy asks "A new version is available — Reload" instead of reloading',
    S.openCleanBeforeUpdate === true && /new version/.test(S.updateToast || '') && /Reload/.test(S.updateToast || ''), `${S.openCleanBeforeUpdate} · ${S.updateToast}`);
  check('update: Reload switches to the new build', S.builtBefore === builtA && S.builtAfter === builtB, `${S.builtBefore} → ${S.builtAfter}`);
  check('update: with no unsaved work the page switches to the new version by itself (no prompt)',
    !!S.autoUpdate && S.autoUpdate.built === builtA && !/new version/.test(S.autoUpdate.toast || ''), S.autoUpdate && JSON.stringify(S.autoUpdate));
  const ph = S.phoneLayout ? JSON.parse(S.phoneLayout) : null;
  check('phone: a one-time "works best on a computer" notice, not shown again', /computer/.test(S.phoneNotice || '') && S.phoneNoticeAgain === false, `${S.phoneNotice} · again: ${S.phoneNoticeAgain}`);
  check('phone: the photo gets the full width, panels stack below, nothing overflows sideways',
    !!ph && ph.stageW >= ph.inner[0] - 10 && ph.stageH >= 280 && ph.panelTop >= ph.stageBottom - 1 && ph.scrollW <= ph.inner[0], S.phoneLayout);
  check('phone: the menu bar is on top and the toolbar is one row', !!ph && ph.menu[0] === 0 && ph.menu[1] >= 20 && ph.toolbar[0] >= ph.menu[1] - 1 && ph.toolbar[1] <= 60, ph && JSON.stringify({ menu: ph.menu, toolbar: ph.toolbar, inner: ph.inner }));
  const mx = S.mixSwitch ? JSON.parse(S.mixSwitch) : null;
  check('color mode: in RGB Color the Red/Green/Blue color balance shows (gray mix hidden), and moving it or Vibrance keeps RGB (no jump)',
    !!mx && mx.rgb.gray === false && mx.rgb.mixHidden && mx.rgb.balanceShown && mx.rgb.vibOk && mx.rgb.stillRgb, S.mixSwitch);
  check('color mode: in Grayscale only tonal sliders show (Shadows/Midtones/Highlights, no Red/Green/Blue), Shadows drives Levels, mode stays',
    !!mx && mx.gray.mixShown && mx.gray.balanceHidden && mx.gray.noRgbSliders && mx.gray.levelsFollow && mx.gray.vibDisabled && mx.gray.stillGray, S.mixSwitch);
  check('update: the old cache is deleted', Array.isArray(S.caches) && S.caches.length === 1, S.caches);
  check('About shows the new build after the update', !!S.about2 && S.about2.includes(new Date(builtB).getFullYear()), S.about2);
  // privacy: nothing but the local server, ever
  const ext = R.requests.filter((r) => !r.url.startsWith(R.base) && !/^(blob|data|devtools|chrome-extension|about):/.test(r.url));
  check(`zero external requests (${R.requests.length} requests, all to ${R.base})`, R.requests.length > 10 && !ext.length, ext.slice(0, 5).map((r) => r.url));
  const photoReq = R.requests.filter((r) => /gps\.jpg|photo\.jpg|graphic\.png|sample\.jpg/i.test(r.url));
  check('no photo was ever requested over the network', !photoReq.length, photoReq.map((r) => r.url));
  check('no Content-Security-Policy violations', !R.csp.length && !R.console.some((m) => /Content Security Policy|Refused to/i.test(m.message || '')), R.csp.concat(R.console.filter((m) => /Content Security|Refused/i.test(m.message || '')).map((m) => m.message)).slice(0, 3));
  const errs = R.console.filter((m) => (m.level === 3 || m.level === 'error') && !/favicon/.test(m.message || ''));
  check('no errors in the browser console', !errs.length, errs.slice(0, 3).map((m) => m.message));
  for (const s of ['w1-welcome', 'w2-open', 'w3-look', 'w4-layer-added', 'w5-moved', 'w6-menu-layer', 'w8-print-dialog', 'w9-print-page', 'w10-batch',
    'w11-about', 'w12-fsa-saved', 'w12b-size-bomb', 'w13-overwrite-guard', 'w14-offline', 'w15-update-toast', 'w16-about-updated', 'w17-phone-notice', 'w18-phone-photo']) {
    check(`screenshot ${s}`, exists(file(`${s}.png`)) && fs.statSync(file(`${s}.png`)).size > 20000);
  }

  const failed = results.filter((x) => !x.ok);
  for (const x of results) console.log(`${x.ok ? '  ✓' : '  ✗'} ${x.name}${x.detail && !x.ok ? `  — ${x.detail}` : ''}`);
  console.log(`\n${results.length - failed.length}/${results.length} web checks passed in ${((Date.now() - t0) / 1000).toFixed(1)} s (photo: ${path.basename(image)})`);
  console.log(`artifacts: ${out}${keep || failed.length ? '' : ' (deleted)'}`);
  if (!keep && !failed.length) fs.rmSync(out, { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
})();
