/*
 * Version stamp shown in Help → About. In the source tree this is a development stamp; `npm run build:web`
 * writes a real one into dist-web/ (version from package.json, build date, git commit). A test keeps
 * `version` equal to package.json. Shared UMD: window.ImageVersion in the page, require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageVersion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return { version: '1.3.0', built: null, commit: null };
});
