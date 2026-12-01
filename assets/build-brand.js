// Renders the Kromafuse brand SVGs to PNG in an offscreen (never shown) Electron/Chromium page.
// Electron is only a rendering tool here, not a product.   Run: npm run brand
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const B = require('./brand.js');

const ROOT = path.join(__dirname, '..');
const LOGO = path.join(ROOT, 'LOGO');

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 1400, height: 820, webPreferences: { offscreen: true } });
  await w.loadURL('data:text/html,<html><body style="margin:0;background:#fff"></body></html>');
  const js = (c) => w.webContents.executeJavaScript(c);

  async function png(svg, width) {
    const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
    const data = await js(`new Promise((res, rej) => { const i = new Image(); i.onload = () => {
      const c = document.createElement('canvas'); c.width = ${width}; c.height = Math.round(${width} * i.naturalHeight / i.naturalWidth);
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, c.width, c.height);
      res(c.toDataURL('image/png')); }; i.onerror = rej; i.src = '${url}'; })`);
    return Buffer.from(data.split(',')[1], 'base64');
  }

  fs.mkdirSync(LOGO, { recursive: true });
  const files = {
    'kromafuse-mark.svg': B.mark('#000'),
    'kromafuse-mark-white.svg': B.mark('#fff'),
    'kromafuse-wordmark.svg': B.wordmark('#000'),
    'kromafuse-wordmark-white.svg': B.wordmark('#fff'),
    'kromafuse-icon.svg': B.icon(),
    'kromafuse-icon-white.svg': B.icon(true),
  };
  for (const f of fs.readdirSync(LOGO)) if (/^(image-studio|kromfuse|kromafuse)-|^logo-sheet/.test(f)) fs.unlinkSync(path.join(LOGO, f));
  for (const [n, s] of Object.entries(files)) fs.writeFileSync(path.join(LOGO, n), s);
  fs.writeFileSync(path.join(LOGO, 'kromafuse-icon-1024.png'), await png(B.icon(), 1024));
  fs.writeFileSync(path.join(LOGO, 'kromafuse-icon-white-1024.png'), await png(B.icon(true), 1024));
  fs.writeFileSync(path.join(LOGO, 'kromafuse-mark-1024.png'), await png(B.mark('#000'), 1024));
  fs.writeFileSync(path.join(LOGO, 'kromafuse-mark-white-1024.png'), await png(B.mark('#fff'), 1024));
  fs.writeFileSync(path.join(LOGO, 'kromafuse-wordmark-2080.png'), await png(B.wordmark('#000'), 2080));
  fs.writeFileSync(path.join(LOGO, 'kromafuse-wordmark-white-2080.png'), await png(B.wordmark('#fff'), 2080));

  // App icon for the web build (favicon, PWA manifest; scripts/build-web.js makes the 192 px copy) and the in-app mark
  fs.writeFileSync(path.join(ROOT, 'assets', 'icon.png'), await png(B.icon(), 512));
  fs.writeFileSync(path.join(ROOT, 'src', 'renderer', 'logo-mark.svg'), B.mark('#fff'));

  // Link-preview card (Open Graph / LinkedIn: 1200 × 627), black and white only, served by the web build as og.png
  {
    const wm = 'data:image/svg+xml;base64,' + Buffer.from(B.wordmark('#fff')).toString('base64');
    const data = await js(`new Promise((res, rej) => { const i = new Image(); i.onload = async () => {
      await document.fonts.ready;
      const c = document.createElement('canvas'); c.width = 1200; c.height = 627; const x = c.getContext('2d');
      x.fillStyle = '#000'; x.fillRect(0, 0, 1200, 627); x.imageSmoothingQuality = 'high';
      const w = 720, h = Math.round(w * i.naturalHeight / i.naturalWidth); x.drawImage(i, (1200 - w) / 2, 200 - h / 2, w, h);
      x.textAlign = 'center'; x.fillStyle = '#fff'; x.font = '300 44px "Segoe UI", system-ui, sans-serif';
      x.fillText('A free photo editor that runs in your browser', 600, 385);
      x.fillStyle = '#a0a0a6'; x.font = '300 30px "Segoe UI", system-ui, sans-serif';
      x.fillText('Layers · blend modes · levels · print · batch', 600, 445);
      x.fillText('Kromafuse never uploads your photos  ·  kromafuse.com', 600, 545);
      res(c.toDataURL('image/png')); }; i.onerror = rej; i.src = '${wm}'; })`);
    fs.writeFileSync(path.join(ROOT, 'assets', 'og.png'), Buffer.from(data.split(',')[1], 'base64'));
  }

  // Review sheet
  const u = (s) => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64');
  await js(`document.body.innerHTML = ${JSON.stringify(`
    <div style="display:grid;grid-template-columns:1fr 1fr;height:820px">
      <div style="background:#fff;padding:50px;display:grid;gap:40px;align-content:start;justify-items:start">
        <img src="${u(B.mark('#000'))}" width="220">
        <img src="${u(B.wordmark('#000'))}" width="560">
        <div style="display:flex;gap:28px;align-items:end"><img src="${u(B.icon())}" width="150"><img src="${u(B.icon(true))}" width="150"></div>
      </div>
      <div style="background:#000;padding:50px;display:grid;gap:40px;align-content:start;justify-items:start">
        <img src="${u(B.mark('#fff'))}" width="220">
        <img src="${u(B.wordmark('#fff'))}" width="560">
        <div style="display:flex;gap:26px;align-items:end"><img src="${u(B.icon(true))}" width="64"><img src="${u(B.icon(true))}" width="32"><img src="${u(B.icon(true))}" width="16"></div>
      </div>
    </div>`)}`);
  await new Promise((r) => setTimeout(r, 800));
  fs.writeFileSync(path.join(LOGO, 'logo-sheet.png'), (await w.webContents.capturePage()).toPNG());
  console.log('brand assets written to', LOGO);
  app.quit();
});
