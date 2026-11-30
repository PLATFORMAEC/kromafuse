// Kromafuse brand: black & white "KF" monogram, fused. The K's arms land on the F's stem and stop flush with it,
// so the two letters share their top and bottom joints ("fuse"). Even monoline stroke (W), square ends, every
// stroke clipped to the cap line (y=18) and baseline (y=82) so diagonal ends sit flat. viewBox 100x100.
// (The Image Studio "iS" mark this replaces was drawn from Amro's sketch, LOGO/IMAGE STUDIO LOGO.png.)
const W = 10; // stroke weight (was 7; Amro wanted the mark heavier and the wordmark lighter)
// Geometry follows W so the joints stay flush at any weight. Cap line y=18, baseline y=82.
const KX = 18 + W / 2;                 // K stem centre (left edge at x=18)
const FX = 55 + W / 2;                 // F stem centre (left edge at x=55)
const VX = KX + 4.5;                   // where the K's arms meet
const TX = FX + 0.207 * W;             // arm centre at the cap line, so its outer edge lands on the F stem's left edge
const EX = (TX + (TX - VX) / 4).toFixed(2); // extended past the cap line (clipped flat)
const K_STEM = `M${KX} 10V90`;
const K_ARMS = `M${EX} 10L${VX} 50L${EX} 90`; // each arm meets the F stem exactly at the cap line / baseline
const F_STEM_TOP = `M${FX} 90V${18 + W / 2}H84`;
const F_BAR = `M${FX} 50H79`;
const ARM_CLIP = FX + W / 2;           // arms stop flush with the F stem's right edge

let uid = 0;
function markBody(fg) {
  const id = `kf${uid++}`; // unique clip ids, so several marks can share one page
  return `<defs><clipPath id="${id}c"><rect x="0" y="18" width="100" height="64"/></clipPath>
    <clipPath id="${id}a"><rect x="0" y="0" width="${ARM_CLIP}" height="100"/></clipPath></defs>
  <g clip-path="url(#${id}c)" fill="none" stroke="${fg}" stroke-width="${W}" stroke-linecap="square" stroke-linejoin="miter">
    <path d="${K_STEM}"/><g clip-path="url(#${id}a)"><path d="${K_ARMS}"/></g><path d="${F_STEM_TOP}"/><path d="${F_BAR}"/></g>`;
}
const mark = (fg = '#000') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${markBody(fg)}</svg>`;

// App icon: black tile, white mark (or inverted).
const icon = (inverse = false) => {
  const bg = inverse ? '#fff' : '#000', fg = inverse ? '#000' : '#fff';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">
  <rect x="2" y="2" width="96" height="96" rx="20" fill="${bg}"/>
  ${inverse ? '<rect x="2.5" y="2.5" width="95" height="95" rx="19.5" fill="none" stroke="#000" stroke-opacity=".15"/>' : ''}
  <g transform="translate(10 10) scale(0.8)">${markBody(fg)}</g></svg>`;
};

const wordmark = (fg = '#000') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="100" viewBox="0 0 460 100">
  ${markBody(fg)}
  <text x="106" y="72" font-family="Segoe UI Variable Display, Segoe UI, Helvetica Neue, Arial, sans-serif" font-weight="300"
    font-size="56" letter-spacing="0" fill="${fg}">kromafuse</text></svg>`;

module.exports = { mark, icon, wordmark };
