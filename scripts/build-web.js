// Builds the web version into a static folder that any static host can serve (Netlify, GitHub Pages,
// Netlify, a USB stick). No bundler: the renderer and shared modules are copied as they are, with three path
// rewrites, plus only the library files the app loads, a PWA manifest, the service worker, the legal pages and
// the host headers.
//   npm run build:web                      → dist-web/
//   node scripts/build-web.js --out <dir> [--cname photos.example.com] [--built <ISO date>]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { PNG } = require('pngjs');
const P = require('../src/shared/product.js');
const L = require('../src/shared/layers.js');
const F = require('../src/shared/formats.js');
const { notices, COVERS } = require('../src/web/notices.js');

const root = path.join(__dirname, '..');
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const out = path.resolve(root, arg('--out', 'dist-web'));
const cname = arg('--cname', process.env.WEB_CNAME || '');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const built = arg('--built', new Date().toISOString());

// The only third-party files the site serves (app.js lazy-loads them; see loadScript in app.js).
const VENDOR = [
  { pkg: 'ag-psd', files: ['dist/bundle.js'] },
  { pkg: 'utif', files: ['UTIF.js'] },
  { pkg: 'pako', files: ['dist/pako.min.js'] },
];
const RENDERER = ['index.html', 'app.css', 'app.js', 'platform-web.js', 'logo-mark.svg'];
const SHARED = ['product.js', 'version.js', 'engine.js', 'formats.js', 'looks.js', 'layers.js', 'menu.js', 'zip.js'];
// Same policy as the <meta> in index.html, plus frame-ancestors (which only works as a header).
const CSP = "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'";

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const write = (p, data) => { const f = path.join(out, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const esc = F.escapeHtml;
function replaceExactly(text, from, to, count, what) {
  const n = text.split(from).length - 1;
  if (n !== count) throw new Error(`${what}: expected ${count} × "${from}", found ${n} — update scripts/build-web.js`);
  return text.split(from).join(to);
}
function gitCommit() {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { return null; }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// ---- app shell ----
let html = read('src/renderer/index.html');
html = replaceExactly(html, '"../shared/', '"shared/', SHARED.length, 'index.html scripts');
// Link previews (LinkedIn, Slack, iMessage, X): absolute URLs; og.png is the 1200 × 627 card from `npm run brand`.
const DESC = `A free photo editor that runs in your browser. Layers, levels, crop, print and batch. ${P.name} never uploads your photos.`;
html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(P.name)} — ${esc(P.tagline)}</title>
<meta name="description" content="${esc(DESC)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(P.name)}">
<meta property="og:title" content="${esc(P.name)} — ${esc(P.tagline)}">
<meta property="og:description" content="${esc(DESC)}">
<meta property="og:url" content="${esc(P.url)}">
<meta property="og:image" content="${esc(P.url)}og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="627">
<meta property="og:image:alt" content="${esc(P.name)}: a free photo editor that runs in your browser">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1b1c1f">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/icon-192.png">`);
write('index.html', html);
let app = read('src/renderer/app.js');
app = replaceExactly(app, "'../../node_modules/", "'vendor/", VENDOR.reduce((n, v) => n + v.files.length, 0), 'app.js library paths');
write('app.js', app);
for (const f of RENDERER.filter((f) => !['index.html', 'app.js'].includes(f))) write(f, fs.readFileSync(path.join(root, 'src/renderer', f)));
for (const f of SHARED.filter((f) => f !== 'version.js')) write(`shared/${f}`, fs.readFileSync(path.join(root, 'src/shared', f)));
const stamp = { version: pkg.version, built, commit: gitCommit() };
write('shared/version.js', read('src/shared/version.js').replace(/return \{ version: [^}]*\};/, `return ${JSON.stringify(stamp)};`));
if (!fs.readFileSync(path.join(out, 'shared/version.js'), 'utf8').includes(built)) throw new Error('version.js stamp not written');

// ---- the libraries, and nothing else from node_modules ----
for (const v of VENDOR) {
  for (const f of v.files) write(`vendor/${v.pkg}/${f}`, fs.readFileSync(path.join(root, 'node_modules', v.pkg, f)));
  write(`vendor/${v.pkg}/LICENSE`, fs.readFileSync(path.join(root, 'node_modules', v.pkg, 'LICENSE')));
}
for (const v of VENDOR) if (!COVERS.includes(v.pkg)) throw new Error(`no license notice for vendored package ${v.pkg} (src/web/notices.js)`);

// ---- icons + manifest (installable PWA) ----
const icon = PNG.sync.read(fs.readFileSync(path.join(root, 'assets/icon.png')));
write('icons/icon-512.png', fs.readFileSync(path.join(root, 'assets/icon.png')));
const small = L.resizeImage({ width: icon.width, height: icon.height, data: new Uint8ClampedArray(icon.data) }, 192, 192);
const png = new PNG({ width: 192, height: 192 }); png.data = Buffer.from(small.data.buffer, small.data.byteOffset, small.data.length);
write('icons/icon-192.png', PNG.sync.write(png));
write('manifest.webmanifest', JSON.stringify({
  name: P.name, short_name: P.shortName, description: P.tagline,
  id: './', start_url: './', scope: './', display: 'standalone',
  background_color: '#1b1c1f', theme_color: '#1b1c1f',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: `${icon.width}x${icon.height}`, type: 'image/png', purpose: 'any' },
  ],
}, null, 2));

// ---- legal pages ----
function page(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP.replace(/; frame-ancestors 'none'/, '')}">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(P.name)}</title>
<link rel="icon" type="image/png" href="icons/icon-192.png">
<style>
  body { margin: 0; background: #1b1c1f; color: #e8e8ea; font: 15px/1.55 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 820px; margin: 0 auto; padding: 32px 24px 48px; }
  a { color: #4aa3ff; } a:focus-visible { outline: 2px solid #4aa3ff; outline-offset: 2px; }
  h1 { font-weight: 300; letter-spacing: 1px; } h2 { font-size: 17px; margin-top: 28px; }
  .draft { border: 1px solid #ff9a57; color: #ffd2b3; background: #3a2a20; padding: 10px 14px; border-radius: 6px; }
  pre { white-space: pre-wrap; background: #232428; border: 1px solid #3e3f46; border-radius: 6px; padding: 12px 14px; font: 12.5px/1.5 Consolas, monospace; color: #d6d6da; }
  .meta { color: #9c9da4; font-size: 13px; }
  .lead { font-size: 16.5px; color: #d6d6da; }
  .toc { background: #232428; border: 1px solid #3e3f46; border-radius: 6px; padding: 10px 14px; line-height: 2; }
  .tip { border-left: 3px solid #4aa3ff; background: #232428; padding: 8px 14px; }
  table { border-collapse: collapse; width: 100%; margin: 10px 0; }
  th, td { border: 1px solid #3e3f46; padding: 7px 10px; vertical-align: top; text-align: left; }
  th { background: #2a2b30; font-weight: 600; }
  table.keys td:nth-child(odd) { white-space: nowrap; }
  kbd { display: inline-block; min-width: 1.1em; padding: 0 5px; border: 1px solid #55565e; border-bottom-width: 2px; border-radius: 4px; background: #2a2b30; font: 12.5px/1.6 Consolas, monospace; text-align: center; }
  code { font: 13px Consolas, monospace; background: #2a2b30; padding: 0 4px; border-radius: 3px; }
  dt { font-weight: 600; margin-top: 14px; } dd { margin: 4px 0 0 18px; color: #d6d6da; }
  h2 { scroll-margin-top: 12px; }
  footer { margin-top: 40px; color: #9c9da4; font-size: 13px; }
</style></head>
<body><main>
<p><a href="./">← Back to ${esc(P.name)}</a></p>
<h1>${esc(title)}</h1>
${body}
<footer>© ${new Date(built).getFullYear()} ${esc(P.publisher)} · <a href="guide.html">User guide</a> · <a href="privacy.html">Privacy</a> · <a href="terms.html">Terms</a> · <a href="accessibility.html">Accessibility</a> · <a href="trademarks.html">Trademarks</a> · <a href="licenses.html">Open-source licenses</a></footer>
</main></body></html>
`;
}
const fragment = (f) => read(`src/web/${f}`).replace(/<!--[\s\S]*?-->\s*/, '').replace(/\{\{name\}\}/g, esc(P.name)).replace(/\{\{NAME\}\}/g, esc(P.name.toUpperCase())); // {{NAME}}: inside ALL-CAPS legal text
write('guide.html', page('User guide', fragment('guide.html')));
write('privacy.html', page('Privacy', fragment('privacy.html')));
write('terms.html', page('Terms of use', fragment('terms.html')));
write('accessibility.html', page('Accessibility', fragment('accessibility.html')));
write('trademarks.html', page('Trademark policy', fragment('trademarks.html')));
// Netlify serves 404.html for any missing path, at that path: <base href="/"> keeps its relative links working.
write('404.html', page('Page not found', `<p class="lead">There is nothing at this address.</p>
<p><a href="./">Open ${esc(P.name)}</a> · <a href="guide.html">Read the user guide</a></p>`).replace('<meta charset="utf-8">', '<meta charset="utf-8"><base href="/">'));
const appLicense = fs.existsSync(path.join(root, 'LICENSE')) ? read('LICENSE').trim() : null;
const lic = notices(root);
write('licenses.html', page('Open-source licenses', `
<h2>${esc(P.name)}</h2>
<p>Source code: <a href="${esc(P.source)}" rel="noopener noreferrer">${esc(P.source)}</a></p>
${appLicense ? `<pre>${esc(appLicense)}</pre>`
    : `<p class="draft"><b>Pending.</b> The license for ${esc(P.name)} itself has not been added to the repository yet (package.json says "${esc(pkg.license)}"). Add a LICENSE file at the repository root and rebuild; it appears here automatically.</p>`}
<h2>Third-party software</h2>
<p class="meta">The web version serves only these libraries, from this site (never from a CDN). Versions are the ones this build was made with.</p>
${lic.map((n) => `<h2 id="${esc(n.name.split(' ')[0])}">${esc(n.name)}${n.version ? ` ${esc(n.version)}` : ''}</h2>
<p class="meta">${esc(n.license)} · <a href="${esc(n.url)}" rel="noopener noreferrer">${esc(n.url)}</a></p>
${n.note ? `<p>${esc(n.note)}</p>` : ''}
${n.texts.map((t) => `<p class="meta">${esc(t.title)}</p><pre>${esc(t.text)}</pre>`).join('\n')}`).join('\n')}`));

// ---- host configuration ----
write('_headers', `# Netlify response headers (Cloudflare Pages reads the same format). GitHub Pages ignores this file; the <meta> CSP still applies there.
/*
  Content-Security-Policy: ${CSP}
  Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cache-Control: no-transform
  Cross-Origin-Opener-Policy: same-origin
/sw.js
  Cache-Control: no-cache, no-transform
/index.html
  Cache-Control: no-cache, no-transform
/
  Cache-Control: no-cache, no-transform
/manifest.webmanifest
  Content-Type: application/manifest+json
`);
// One address: the netlify.app copy redirects to the real domain (a <link rel="canonical"> would be an external
// URL in the page, which the build and tests forbid; the 301 makes it unnecessary).
// Netlify drops dot-folders from zip uploads, so /.well-known/security.txt is served from /security.txt by a rewrite.
write('_redirects', `https://kromafuse.netlify.app/* ${P.url}:splat 301!\n/.well-known/security.txt /security.txt 200\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${P.url}sitemap.xml\n`);
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${['', 'guide', 'privacy', 'terms', 'accessibility', 'trademarks', 'licenses'].map((p) => `  <url><loc>${P.url}${p}</loc></url>`).join('\n')}
</urlset>
`);
// RFC 9116: where to report a security problem. Expires must be under a year away; every deploy renews it.
const securityTxt = `Contact: mailto:${P.feedback}
Expires: ${new Date(Date.parse(built) + 365 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z')}
Preferred-Languages: en
Canonical: ${P.url}.well-known/security.txt
`;
write('.well-known/security.txt', securityTxt); // hosts that keep dot-folders (GitHub Pages)
write('security.txt', securityTxt);
write('og.png', fs.readFileSync(path.join(root, 'assets/og.png')));
write('.nojekyll', ''); // GitHub Pages: serve files as they are
if (cname) write('CNAME', cname.trim() + '\n');

// ---- checks: every referenced file exists, nothing points off-site ----
const exists = (p) => fs.existsSync(path.join(out, p));
for (const m of html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)) {
  if (/^[a-z]+:|^\/\//i.test(m[1])) throw new Error(`index.html references an external URL: ${m[1]}`);
  if (!exists(m[1])) throw new Error(`index.html references a missing file: ${m[1]}`);
}
for (const m of app.matchAll(/loadScript\('([^']+)'\)/g)) if (!exists(m[1])) throw new Error(`app.js loads a missing file: ${m[1]}`);
if (/\.\.\//.test(html.replace(/<!--[\s\S]*?-->/g, ''))) throw new Error('index.html still has ../ paths');

// ---- service worker: precache every file; the version hashes all of them ----
const all = [];
(function walk(d) {
  for (const e of fs.readdirSync(path.join(out, d), { withFileTypes: true })) {
    const rel = d ? `${d}/${e.name}` : e.name;
    if (e.isDirectory()) walk(rel); else all.push(rel);
  }
})('');
// Files for hosts, crawlers and link previews: served, but not cached for offline use.
const HOST_ONLY = ['_headers', '_redirects', '.nojekyll', 'CNAME', '404.html', 'robots.txt', 'sitemap.xml', '.well-known/security.txt', 'security.txt', 'og.png'];
const assets = all.filter((f) => !HOST_ONLY.includes(f) && !/^vendor\/.*\/LICENSE$/.test(f)).sort();
const hash = crypto.createHash('sha256');
for (const f of assets) { hash.update(f); hash.update(fs.readFileSync(path.join(out, f))); }
const version = `${pkg.version}-${hash.digest('hex').slice(0, 12)}`;
const sw = replaceExactly(read('src/web/sw.js'), "const BUILD = { version: 'dev', assets: [] }; // replaced by build-web.js",
  `const BUILD = ${JSON.stringify({ version, assets: ['./', ...assets] })};`, 1, 'sw.js');
write('sw.js', sw);

const size = all.reduce((s, f) => s + fs.statSync(path.join(out, f)).size, 0) + Buffer.byteLength(sw);
console.log(`Built ${P.name} ${pkg.version} for the web → ${path.relative(root, out) || out}`);
console.log(`  ${all.length + 1} files, ${(size / 1024 / 1024).toFixed(2)} MB · cache ${version} · ${assets.length + 1} precached${cname ? ` · CNAME ${cname}` : ''}`);
