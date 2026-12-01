/*
 * The product's public identity — the ONE place to rename it.
 * Used by the page title, welcome screen, menu bar and About box (app.js, platform-web.js),
 * the web build (manifest, <title>) and the CLI. Change `name` here and
 * everything follows. Shared UMD: window.ImageProduct in the page, require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageProduct = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const name = 'Kromafuse';                // exact styling: capital K, rest lowercase (formerly Image Studio)
  return {
    name,
    shortName: 'Kromafuse',                // PWA home-screen / taskbar label (≤ 12 characters)
    tagline: 'Free photo editor',
    url: 'https://kromafuse.com/',         // registered 2026-11-29 (Namecheap)
    publisher: 'Platform AEC Inc.',
    maker: 'Platform AEC',                // the short name in the welcome byline "by Platform AEC"
    makerUrl: 'https://platform-aec.com/',
    source: 'https://github.com/PLATFORMAEC/kromafuse', // public source code (MIT); About and the licenses page link it
    makerSite: 'platform-aec.com',         // shown as the visible link text on the welcome screen and in About
    feedback: 'feedback@kromafuse.com', // Namecheap forwarder: toolbar Feedback button, Help → Send Feedback, About, welcome
    // Precise on purpose: the app never uploads, but synced folders, extensions and printers are outside its control.
    privacy: `${name} never uploads your photos: editing happens in your browser, on this device. No analytics, no cookies.`,
  };
});
