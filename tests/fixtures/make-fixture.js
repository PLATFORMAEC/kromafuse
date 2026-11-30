// Generates tests/fixtures/sample.jpg — a deterministic synthetic photo (no private images in the repo):
// sky gradient, a figure with red/green stripes (tests the B&W mixer), skin tone, dark ground, fine detail.
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');

function make(W = 640, H = 427) {
  const d = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r, g, b;
      if (y < H * 0.55) { const t = y / (H * 0.55); r = 150 + 60 * t; g = 165 + 50 * t; b = 200 + 30 * t; } // hazy sky
      else { const t = (y - H * 0.55) / (H * 0.45); r = 110 - 80 * t; g = 95 - 70 * t; b = 80 - 60 * t; }  // ground
      if (((x * 7 + y * 3) % 23) === 0 && y > H * 0.55) { r += 40; g += 35; b += 30; }                   // texture
      const fx = x - W * 0.62, fy = y - H * 0.5;
      if (Math.abs(fx) < 40 && fy > -60 && fy < 90) {                                                    // striped shirt
        const s = Math.floor((fy + 60) / 12) % 3; [r, g, b] = s === 0 ? [200, 40, 45] : s === 1 ? [40, 150, 70] : [235, 235, 230];
      }
      if (Math.hypot(fx, fy + 95) < 30) { r = 205; g = 150; b = 120; }                                   // face
      if (Math.abs(x - W * 0.2) < 6 && y > H * 0.15) { r = 45; g = 35; b = 30; }                         // tree trunk
      d[i] = Math.max(0, Math.min(255, r)); d[i + 1] = Math.max(0, Math.min(255, g)); d[i + 2] = Math.max(0, Math.min(255, b)); d[i + 3] = 255;
    }
  }
  return jpeg.encode({ width: W, height: H, data: d }, 92).data;
}

const out = path.join(__dirname, 'sample.jpg');
if (require.main === module || !fs.existsSync(out)) fs.writeFileSync(out, make());
module.exports = { path: out };
