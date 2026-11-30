// A tiny static server for trying the web build locally. Listens on 127.0.0.1 only, and applies the
// build's _headers file (CSP etc.) the way Netlify does, so local tests run under the production policy.
//   npm run serve:web                 → http://127.0.0.1:8080/  (serves dist-web/)
//   node scripts/serve-web.js <dir> [--port 8080]
// Note: service workers need a secure context; http://127.0.0.1 and http://localhost count as secure.
const http = require('http');
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '': 'text/plain; charset=utf-8',
};

// Netlify-style _headers: a path pattern line, then indented "Name: value" lines.
function parseHeaders(file) {
  const rules = [];
  if (!fs.existsSync(file)) return rules;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) rules.push({ pattern: line.trim(), headers: [] });
    else if (rules.length) { const i = line.indexOf(':'); rules[rules.length - 1].headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]); }
  }
  return rules;
}
const matches = (pattern, p) => (pattern.endsWith('*') ? p.startsWith(pattern.slice(0, -1)) : p === pattern);

// → Promise<{ server, url, setRoot(dir), log: [{ method, url, status }] }>
function serve(dir, { port = 8080, host = '127.0.0.1' } = {}) {
  let root = path.resolve(dir), rules = parseHeaders(path.join(root, '_headers'));
  const log = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    let file = path.join(root, p);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    const ok = fs.existsSync(file) && !['_headers'].includes(path.basename(file));
    const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' };
    for (const r of rules) if (matches(r.pattern, p)) for (const [k, v] of r.headers) headers[k] = v;
    log.push({ method: req.method, url: req.url, status: ok ? 200 : 404 });
    if (!ok) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({
      server, log, url: `http://${host}:${server.address().port}/`,
      setRoot: (d) => { root = path.resolve(d); rules = parseHeaders(path.join(root, '_headers')); },
    }));
  });
}

if (require.main === module) {
  const args = process.argv.slice(2), i = args.indexOf('--port');
  const port = i >= 0 ? +args[i + 1] : 8080;
  const dir = args.find((a, k) => !a.startsWith('--') && args[k - 1] !== '--port') || path.join(__dirname, '..', 'dist-web');
  if (!fs.existsSync(path.join(dir, 'index.html'))) { console.error(`No index.html in ${dir}. Run "npm run build:web" first.`); process.exit(1); }
  serve(dir, { port }).then(({ url }) => console.log(`Serving ${path.resolve(dir)} at ${url}  (Ctrl+C to stop)`));
}
module.exports = { serve };
