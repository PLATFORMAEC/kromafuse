/*
 * Kromafuse — built-in looks (partial recipes). Shared by the app (window.ImageLooks) and Node (tests).
 * "B&W High Contrast" must stay identical to recipes/bw-high-contrast.json (enforced by tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageLooks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return {
    'B&W High Contrast': { mode: { grayscale: true, mixR: 40, mixG: 50, mixB: 10 }, levels: { auto: true, autoClip: 0.05, gamma: 1.15 },
      tone: { contrast: 22 }, clarity: { amount: 30, radius: 35 }, sharpen: { amount: 60, radius: 1, threshold: 2 } },
    'B&W Soft Gradation': { mode: { grayscale: true, mixR: 45, mixG: 50, mixB: 5 }, levels: { auto: true, autoClip: 0.02, gamma: 1.1 },
      tone: { contrast: 8 }, clarity: { amount: 15, radius: 40 }, sharpen: { amount: 40, radius: 0.8, threshold: 2 } },
    'B&W Dramatic': { mode: { grayscale: true, mixR: 65, mixG: 35, mixB: 0 }, levels: { auto: true, autoClip: 0.2, gamma: 1.0 },
      tone: { contrast: 40 }, clarity: { amount: 45, radius: 30 }, sharpen: { amount: 70, radius: 1, threshold: 2 } },
    'Color Punch': { levels: { auto: true, autoClip: 0.1 }, tone: { contrast: 20, brightness: 5 }, color: { vibrance: 25 },
      clarity: { amount: 20, radius: 40 }, sharpen: { amount: 70, radius: 1, threshold: 3 } },
  };
});
