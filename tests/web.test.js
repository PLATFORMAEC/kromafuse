// Web build, privacy guarantees and the helpers the web version adds. Run: npm test
//  - exports never carry EXIF/GPS metadata (CLI writers; the browser/canvas path is checked in scripts/web-test.js)
//  - the zip writer produces valid archives
//  - npm run build:web produces a self-contained site: strict CSP, no external URLs, service worker, manifest,
//    legal pages and license notices
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { gpsJpeg, readGpsLatitude, leaks } = require('./fixtures/make-gps-jpeg.js');
const Z = require('../src/shared/zip.js');
const P = require('../src/shared/product.js');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-web-test-'));
const node = (...args) => spawnSync(process.execPath, args, { encoding: 'utf8', cwd: root });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the GPS fixture really carries EXIF and a GPS position', () => {
  const b = gpsJpeg();
  assert.ok(Math.abs(readGpsLatitude(b) - (31 + 30 / 60 + 12.34 / 3600)) < 1e-6);
  assert.equal(leaks(b).length, 4);
});

for (const ext of ['jpg', 'png', 'tif', 'psd', 'bmp']) {
  test(`exported .${ext} carries no EXIF or GPS metadata`, () => {
    const src = path.join(tmp, 'gps.jpg'), out = path.join(tmp, `gps-out.${ext}`);
    fs.writeFileSync(src, gpsJpeg());
    fs.writeFileSync(path.join(tmp, 'r.json'), JSON.stringify({ tone: { contrast: 5 } }));
    const r = node('cli/cli.js', 'process', src, out, '--recipe', path.join(tmp, 'r.json'));
    assert.equal(r.status, 0, r.stderr);
    const b = fs.readFileSync(out);
    assert.deepEqual(leaks(b), []);
    assert.equal(readGpsLatitude(b), null);
  });
}

test('zip: valid archive (signatures, CRCs, sizes, unique names)', () => {
  const a = new Uint8Array([1, 2, 3, 4, 5]), b = new TextEncoder().encode('hello');
  const z = Buffer.from(Z.zip([{ name: 'a.jpg', data: a }, { name: 'a.jpg', data: b }, { name: 'ü.txt', data: new Uint8Array(0) }], { date: new Date(2026, 0, 2, 3, 4, 6) }));
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  const end = z.length - 22;
  assert.equal(z.readUInt32LE(end), 0x06054b50);
  assert.equal(z.readUInt16LE(end + 10), 3);
  let p = z.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < 3; i++) {
    assert.equal(z.readUInt32LE(p), 0x02014b50);
    const crc = z.readUInt32LE(p + 16), size = z.readUInt32LE(p + 20), nl = z.readUInt16LE(p + 28), off = z.readUInt32LE(p + 42);
    const name = z.subarray(p + 46, p + 46 + nl).toString('utf8'); names.push(name);
    const lnl = z.readUInt16LE(off + 26), data = z.subarray(off + 30 + lnl, off + 30 + lnl + size);
    assert.equal(crc, zlib.crc32(data), name);
    p += 46 + nl;
  }
  assert.deepEqual(names, ['a.jpg', 'a (2).jpg', 'ü.txt']);
  assert.equal(Z.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('build:web → self-contained static site', () => {
  const out = path.join(tmp, 'site');
  const r = node('scripts/build-web.js', '--out', out, '--cname', 'photos.example.com');
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const f = (p) => fs.readFileSync(path.join(out, p), 'utf8');
  for (const p of ['index.html', 'app.js', 'platform-web.js', 'sw.js', 'manifest.webmanifest', '_headers', 'licenses.html', 'privacy.html', 'terms.html', 'accessibility.html',
    'icons/icon-192.png', 'icons/icon-512.png', 'vendor/ag-psd/dist/bundle.js', 'vendor/utif/UTIF.js', 'vendor/pako/dist/pako.min.js', 'CNAME', '.nojekyll']) {
    assert.ok(fs.existsSync(path.join(out, p)), `missing ${p}`);
  }
  assert.equal(fs.existsSync(path.join(out, 'node_modules')), false);
  const html = f('index.html');
  // strict CSP in the page and in the host headers
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  for (const d of ["default-src 'self'", "connect-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'"]) assert.ok(csp.includes(d), d);
  assert.doesNotMatch(csp, /unsafe-eval|https?:|\*/);
  assert.match(f('_headers'), /Content-Security-Policy: .*frame-ancestors 'none'/);
  assert.match(f('_headers'), /\/sw\.js\n\s+Cache-Control: no-cache/);
  // no external URL is loaded by any page or script tag
  for (const page of ['index.html', 'licenses.html', 'privacy.html', 'terms.html', 'accessibility.html']) {
    assert.doesNotMatch(f(page), /<(script|link|img|iframe)[^>]+(src|href)="(https?:)?\/\//i, page);
  }
  assert.match(html, /<meta name="description" content="[^"]*">/);
  assert.ok(html.includes(`<title>${P.name} — ${P.tagline}</title>`));
  // link previews (LinkedIn etc.): absolute og:image to a real 1200 × 627 PNG, large-image card
  assert.match(html, new RegExp(`<meta property="og:image" content="${P.url}og\\.png">`));
  for (const t of ['og:title', 'og:description', 'og:url', 'og:type']) assert.match(html, new RegExp(`<meta property="${t}" content="[^"]+">`), t);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  const og = fs.readFileSync(path.join(out, 'og.png'));
  assert.deepEqual([og.readUInt32BE(16), og.readUInt32BE(20)], [1200, 627], 'og.png is 1200 × 627');
  assert.match(html, /<noscript>/);
  // host and crawler files: branded 404, one canonical host, robots/sitemap, security.txt, HSTS, manifest type
  assert.match(f('404.html'), /<base href="\/">[\s\S]*Page not found/);
  assert.match(f('_redirects'), new RegExp(`^https://kromafuse\\.netlify\\.app/\\* ${P.url}:splat 301!`));
  assert.match(f('robots.txt'), new RegExp(`Sitemap: ${P.url}sitemap\\.xml`));
  assert.match(f('sitemap.xml'), new RegExp(`<loc>${P.url}privacy</loc>`));
  assert.equal(f('security.txt'), f('.well-known/security.txt'));
  assert.match(f('_redirects'), /^\/\.well-known\/security\.txt \/security\.txt 200$/m, 'Netlify drops dot-folders: rewrite to /security.txt');
  const sec = f('.well-known/security.txt'), exp = Date.parse(sec.match(/^Expires: (.+)$/m)[1]);
  assert.match(sec, new RegExp(`^Contact: mailto:${P.feedback}`, 'm'));
  assert.ok(exp > Date.now() && exp < Date.now() + 366 * 864e5, 'security.txt expires within a year');
  assert.match(f('_headers'), /Strict-Transport-Security: max-age=63072000; includeSubDomains; preload/);
  assert.match(f('_headers'), /\/manifest\.webmanifest\n\s+Content-Type: application\/manifest\+json/);
  // service worker precaches the shell with a content-hashed version
  const sw = f('sw.js'), build = JSON.parse(sw.match(/const BUILD = (\{.*\});/)[1]);
  assert.match(build.version, /^\d+\.\d+\.\d+-[0-9a-f]{12}$/);
  for (const a of ['./', 'index.html', 'app.js', 'shared/engine.js', 'vendor/ag-psd/dist/bundle.js']) assert.ok(build.assets.includes(a), a);
  for (const a of build.assets) assert.ok(a === './' || fs.existsSync(path.join(out, a)), `precached file missing: ${a}`);
  // manifest uses the product constant and the icons exist
  const man = JSON.parse(f('manifest.webmanifest'));
  assert.equal(man.name, P.name); assert.equal(man.start_url, './');
  assert.match(f('shared/version.js'), /"built":"\d{4}-/);
  assert.match(f('app.js'), /loadScript\('vendor\/ag-psd\/dist\/bundle\.js'\)/);
  // licenses page: every served library with its license text; legal placeholders say so
  const lic = f('licenses.html');
  for (const s of ['ag-psd', 'UTIF.js', 'pako', 'zlib license', 'buffer', 'ieee754', 'base64-js', 'Apache License', 'pdf.js']) assert.ok(lic.includes(s), s);
  // legal pages are published: no draft banners, no unfilled [placeholders], and every page links to the others
  for (const p of ['guide.html', 'privacy.html', 'terms.html', 'accessibility.html', 'trademarks.html']) {
    assert.doesNotMatch(f(p), /pending attorney review|class="draft"|to be set at launch|coming soon/i, `${p} still shows draft text`);
    assert.doesNotMatch(f(p).replace(/<[^>]+>/g, ''), /\[[a-z][^\]]{2,}\]/i, `${p} has an unfilled [placeholder]`);
    assert.doesNotMatch(f(p), /{{name}}|{{NAME}}/, p);
    for (const l of ['privacy.html', 'terms.html', 'accessibility.html', 'licenses.html']) assert.ok(f(p).includes(`href="${l}"`), `${p} → ${l}`);
  }
  assert.ok(html.includes('href="accessibility.html"'), 'welcome screen links the accessibility statement');
  // Terms assent sits under the Open button and is tied to the action; the all-caps disclaimer stays all caps.
  assert.match(html, /Open an image…<\/button>[\s\S]{0,200}By opening an image, you agree to the <a href="terms.html"/);
  assert.ok(f('terms.html').includes(`THE ${P.name.toUpperCase()} CONTRIBUTORS`));
  assert.equal(f('CNAME').trim(), 'photos.example.com');
});
