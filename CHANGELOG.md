# Changelog

All notable changes to Kromafuse (formerly Image Studio). The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/):
- **MAJOR**: breaking changes to recipes or files
- **MINOR**: new features
- **PATCH**: fixes

## [Unreleased]

## [1.1.0] - 2026-11-29
### Launch day: live at https://kromafuse.com
- **Live on Netlify** with the kromafuse.com domain (Namecheap DNS, automatic HTTPS). Every push to `main` runs the tests, then deploys.
- **Renamed** Image Studio → **Kromafuse**: package, app, projects (`.kfproj`; `.isproj` still opens), docs. The GitHub repo is now `PLATFORMAEC/kromafuse`. Licensed **MIT** by Platform AEC Inc.
- **Logo:** a heavier fused "KF" mark (stroke 10) with a light, all-lowercase **"kromafuse"** wordmark. The welcome screen shows **"by Platform AEC"** (linked) and a **platform-aec.com** link, which also appears in About.
- **User guide** at /guide (Help → User Guide, the welcome screen, About).
- **Feedback** button on the toolbar and in Help, opening a dialog: copy feedback@kromafuse.com, write in Gmail, or use your email app. A plain mailto link did nothing on computers with no email app.
- **Legal pages published:** Privacy (Netlify hosting), Terms (Minnesota law), Accessibility, Trademarks. A test blocks draft text and `[placeholders]` from ever reaching them.
- **Fixes:**
  - The side panel no longer jumps back to Layers while a slider is used.
  - The legal-page links no longer reopen the editor; the service worker now maps Netlify's pretty URLs.
  - Shortcuts no longer clash with Chrome: Reset All is **Ctrl+Alt+R** (was Ctrl+Shift+R, Chrome's hard reload), and Add Image as Layer is **Ctrl+Alt+O**.
- **ARCHITECTURE.md:** the full design, architecture and tooling reference, read at the start of every chat.

### Removed
- **The desktop app.** Kromafuse is a web app only, at https://kromafuse.com. Removed: the Electron main process and preload bridge (`src/main/`: window, native menu, IPC, settings store, print-to-PDF handler, the `IMAGE_STUDIO_SMOKE` self-test), `scripts/smoke.js` and `npm run smoke`, `make-shortcut.ps1` and the Desktop shortcuts, `assets/icon.ico`, the desktop-only menu items (Show in File Explorer, Exit, Cut/Copy/Paste, Developer Tools) and every desktop branch in the renderer. The web adapter (`platform-web.js`) is now the only platform. Electron stays as a dev dependency, only as the web test's browser and the logo renderer.
- `npm start` now builds the site and serves it on http://127.0.0.1:8080/.
- CI runs lint, tests, the web test and the audit; its screenshot artifact is now `web-test-screenshots`. The closeout's app-test gate is gone.
- The Privacy Notice's "desktop app" section.

### Added
- **Web version.** The same editor runs in the browser from a static site (`npm run build:web` → `dist-web/`). A web platform adapter (`src/renderer/platform-web.js`) implements the desktop bridge with browser APIs: file input, drag-drop and the File System Access API to open; native save dialog (Chrome/Edge) or download to save; print and PDF through the browser print dialog with the same inch layout; zip download for batch; in-page menu bar with the same commands and shortcuts; unsaved-changes guard.
- **Installable PWA with automatic updates**: offline app shell, versioned cache, and an in-app "A new version is available — Reload" toast. Help → About shows the version and build date.
- **Deploy workflow** (`.github/workflows/deploy-web.yml`): Netlify on every push to main, after the tests pass (skipped without secrets), GitHub Pages as the alternative.
- **Privacy hardening**: strict Content-Security-Policy (page and `_headers`), zero external requests (tested), exports proven free of EXIF/GPS metadata.
- `licenses.html` (third-party notices generated from `node_modules`), and draft Privacy and Terms pages linked from About and the welcome screen.
- Accessibility: labels on icon buttons and sliders, visible focus rings, keyboard navigation for the menus and the Layers panel, 5:1 contrast on primary buttons.
- `npm run test:web` (54 checks in a real Chromium page with no preload) and `tests/web.test.js`.
- **Layers.** A Layers panel (thumbnails, rename, visibility, lock, drag-to-reorder, blend modes Normal/Multiply/Screen/Overlay/Darken/Lighten, opacity, add image, duplicate, merge down, flatten, delete). Dropping images on an open photo adds them as layers.
- **Per-layer adjustments and looks.** The adjustment panels and looks edit the selected layer only; a blue "Adjustments apply to layer" bar shows which one. Crop and image size stay whole-image.
- **Move / Transform tool** (`V`, `Ctrl+T`): click-to-select, drag to move, resize handles (`Shift` keeps proportions), rotate handle (`Shift` snaps 15°), arrow-key nudges, flip, numeric X/Y/W/H/angle.
- **Layered PSD** save and open (names, opacity, blend, visibility, offsets) and the **Image Studio Project** format (`.isproj`) that keeps every layer, transform and adjustment editable.
- **Layer menu** with Photoshop shortcuts (`Ctrl+J`, `Ctrl+E`, `Ctrl+Shift+E`, `Ctrl+[`/`]`, `Delete`, `V`, `Ctrl+T`).
- **CLI `compose` and `layers`**: render a layer stack JSON, project or layered PSD with the same engine; list its layers.
- `src/shared/layers.js` (shared by app and CLI) and `tests/layers.test.js` (compositing, transforms, cache, merge, PSD round-trip). The app test now also drives layers with real mouse drags (43 checks).
- **Closeout protocol** (`CLOSEOUT.md`) and `npm run closeout`. This one command runs every quality gate: syntax, lint, tests, the real-app test, security audit, a secrets scan, and docs checks.
- **ESLint** with zero warnings allowed (`npm run lint`).
- **Test suite** (`npm test`, 49 tests) covering the engine, the file-format writers (round-tripped through independent decoders), the CLI, every saved recipe, and the wiring between UI, menus, preload, IPC, sliders and the engine.
- **Application test** (`npm run smoke`, 23 checks). It drives the real Electron app on a synthetic test image (`tests/fixtures/sample.jpg`).
- **GitHub Actions CI** on Windows. It runs lint, tests, the app test and the audit on every push and pull request, and uploads the screenshots.

### Fixed
- The status bar kept the old layer count after Undo/Redo.
- Saving WebP in a browser that can't encode it no longer writes a PNG with a .webp name.
- **Auto Levels with "Auto clip %" at 0 did not move the black point.** The percentile search returned the first histogram bin even when it was empty. Results with a clip above 0, including the built-in looks, are unchanged.

### Changed
- Help → About no longer says "web" after the version, and the Move button's tooltip shows the browser shortcut for Free Transform (`Ctrl+Alt+T`).
- The welcome screen's privacy line and legal links are part of the page instead of being switched on by script.
- Version 1.1.0. The product name, menu bar and version now each live in one shared file (`product.js`, `menu.js`, `version.js`).
- The histogram, auto levels and stats ignore fully transparent pixels (layers). Opaque photos are unaffected: the B&W High Contrast output is pixel-identical.
- Saving to a format without transparency (JPEG, TIFF, BMP, PDF, print) puts transparent areas on white.
- Dependencies are pinned to exact versions.
- Minor lint cleanups in `engine.js` and `app.js` (no behavior change).
- **Code simplification pass** (`/simplify`, four parallel reviews: reuse, simplification, efficiency, and whether each fix is at the right level). No behavior change: the B&W High Contrast output is pixel-identical to 1.0.0.
  - **One format registry** in `formats.js` now drives file-type detection, TIFF/PSD decoding, encoding, the menus' file types, the CLI and the tests. It replaces five separate copies, two of which had already drifted apart.
  - **Output-size math** lives in the engine (`cropBox`/`outputSize`). It used to be written three times with different rounding guards.
  - **Built-in looks** moved to `src/shared/looks.js`. A test now enforces that the B&W look matches its recipe file.
  - **Helpers replace repeated code:** `edit()` for the edit → refresh → undo sequence (9 copies), `confirmModal()` (3 copies), and path helpers. Dead code removed: the unused `exists` IPC call, no-op test lines, and unused engine exports.
- **Faster:**
  - The vertical blur pass is about 3× faster on large images, with bit-identical results.
  - One histogram per render instead of two, and no full-image copy before each draw.
  - Unchanged previews are served from a cache (before/after, print preview).
  - Moving the Quality slider no longer re-renders or writes settings to disk.
  - The settings store is kept in memory, and file reads and writes no longer block the window.
- **Steadier tests:**
  - The app test waits for real readiness signals instead of fixed sleeps (9 s → 2.5 s).
  - Test hooks exist only in test mode.
  - The wiring tests check the real command table and looks.
  - The closeout runs every tool without a shell.

## [1.0.0] — 2026-11-27
### Added
- Electron desktop app with native menus, dialogs, recent files, drag and drop, and a guard against unsaved changes.
- Adjustments: color mode with a B&W channel mixer and filter presets; levels with auto; brightness/contrast; clarity; unsharp-mask sharpening; image size.
- Photoshop-style crop tool: drag grips, move, draw a new box, fixed ratios, `Shift` to lock proportions.
- Looks (built-in and user), JSON recipes, undo/redo, before/after, histogram and tonal-zone bar, batch processing.
- Open: JPG, PNG, TIFF, PSD, WebP, GIF, BMP, AVIF.
- Save: JPG, PNG, TIFF (8-bit gray for B&W), PSD, PDF, WebP, BMP, with ppi embedded.
- Print to a printer or to PDF with page layout, paper sizes, margins, captions, and an effective-ppi warning.
- CLI sharing the same engine. Self-test mode (`IMAGE_STUDIO_SMOKE`).
- Black-and-white "iS" logo and app icon, drawn from the original sketch.
