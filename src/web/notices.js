// Third-party notices for licenses.html, for exactly the libraries the web build serves (see VENDOR in
// scripts/build-web.js). License texts are read from node_modules at build time; the few components that are
// bundled *inside* another package (and so have no LICENSE file of their own) carry their text here.
// If you add a vendored library, add its notice here — the build fails if a served package has no entry.
const fs = require('fs');
const path = require('path');

const MIT_BUFFER = `The MIT License (MIT)

Copyright (c) Feross Aboukhadijeh, and other contributors.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`;

const BSD3_IEEE754 = `Copyright 2008 Fair Oaks Labs, Inc.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

// The zlib license notice at the top of pako's zlib port.
function zlibNotice(nm) {
  const src = fs.readFileSync(path.join(nm, 'pako/lib/zlib/deflate.js'), 'utf8');
  const lines = [];
  for (const l of src.split(/\r?\n/).slice(1)) { if (!l.startsWith('//')) { if (lines.length) break; continue; } lines.push(l.replace(/^\/\/ ?/, '')); }
  if (!/Permission is granted to anyone/.test(lines.join('\n'))) throw new Error('pako zlib notice not found');
  return lines.join('\n').trim();
}

// → [{ name, version, license, url, note, texts: [{ title, text }] }]
function notices(root) {
  const nm = path.join(root, 'node_modules');
  const pkg = (n) => JSON.parse(fs.readFileSync(path.join(nm, n, 'package.json'), 'utf8'));
  const file = (n, f = 'LICENSE') => fs.readFileSync(path.join(nm, n, f), 'utf8').trim();
  const apache = fs.readFileSync(path.join(__dirname, 'licenses/Apache-2.0.txt'), 'utf8').trim();
  const zlib = zlibNotice(nm);
  return [
    { name: 'ag-psd', version: pkg('ag-psd').version, license: 'MIT', url: 'https://github.com/Agamnentzar/ag-psd',
      note: 'Reads and writes Photoshop (PSD) files. Loaded only when you open or save a PSD. Its browser bundle (vendor/ag-psd/dist/bundle.js) also contains the components listed under it.',
      texts: [{ title: 'ag-psd — MIT License', text: file('ag-psd') }] },
    { name: 'pdf.js / jpeg-js JPEG decoder (inside ag-psd)', license: 'Apache-2.0', url: 'https://github.com/mozilla/pdf.js',
      note: 'ag-psd decodes JPEG-compressed PSD data with code based on pdf.js (Copyright 2011 notmasteryet; Copyright 2012 Mozilla Foundation), and uses pdf.js CMYK conversion coefficients.',
      texts: [{ title: 'Apache License 2.0', text: apache }] },
    { name: 'buffer (inside ag-psd)', license: 'MIT', url: 'https://github.com/feross/buffer', texts: [{ title: 'buffer — MIT License', text: MIT_BUFFER }] },
    { name: 'ieee754 (inside ag-psd)', license: 'BSD-3-Clause', url: 'https://github.com/feross/ieee754', texts: [{ title: 'ieee754 — BSD 3-Clause License', text: BSD3_IEEE754 }] },
    { name: 'base64-js (inside ag-psd)', version: pkg('base64-js').version, license: 'MIT', url: 'https://github.com/beatgammit/base64-js',
      texts: [{ title: 'base64-js — MIT License', text: file('base64-js') }] },
    { name: 'pako (inside ag-psd, and vendor/pako for TIFF files)', version: pkg('pako').version, license: 'MIT AND Zlib', url: 'https://github.com/nodeca/pako',
      texts: [{ title: 'pako — MIT License', text: file('pako') }, { title: 'zlib license (pako is a port of zlib)', text: zlib }] },
    { name: 'UTIF.js', version: pkg('utif').version, license: 'MIT', url: 'https://github.com/photopea/UTIF.js',
      note: 'Reads TIFF files. Loaded only when you open a TIFF. It includes a JPEG decoder derived from Mozilla\'s pdf.js, under the Apache License 2.0 (its notice and license text are above, under "pdf.js / jpeg-js JPEG decoder").', texts: [{ title: 'UTIF.js — MIT License', text: file('utif') }] },
  ];
}
// Packages the build serves → must each appear above (checked by the build).
const COVERS = ['ag-psd', 'pako', 'utif'];
module.exports = { notices, COVERS };
