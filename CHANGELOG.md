# Changelog

All notable changes to Kromafuse (formerly Image Studio). The format follows [Keep a Changelog](https://keepachangelog.com/), and versions follow [Semantic Versioning](https://semver.org/):
- **MAJOR**: breaking changes to recipes or files
- **MINOR**: new features
- **PATCH**: fixes

## [Unreleased]

## [1.3.0] - 2026-12-02
### Added
- **Color balance in RGB Color:** the Red/Green/Blue sliders add or remove that color. In Grayscale the panel shows tonal balance (Shadows, Midtones, Highlights) and the B&W filters, with no color sliders. Each mode shows only its own sliders, and only the RGB Color / Grayscale buttons change the mode.
- **Color panel: Vibrance and Saturation** (per layer, in recipes, looks and projects). Vibrance enriches muted colors and spares strong ones; Saturation changes all colors equally (−100 = gray). The Color Punch look now adds a little vibrance. Moving a Color slider in Grayscale switches back to RGB Color. At 0 nothing changes, so existing edits are pixel-identical.

### Fixed
- **Batch into a folder never replaces a file:** a name that is already taken (by a file in the folder, or by an earlier result with the same name) is saved as "… (2)". The log shows the name used.
- **A running batch can't be abandoned:** Close and Esc wait until it finishes, and a failure always shows a message.
- **PSDs with layer masks, clipping masks, layer effects or group opacity** open with a message that they may look different and that saving over the original would remove those features.
- **Downloads don't count as saved** (Firefox, Safari, phones): the browser can't tell the page whether a download finished, so the close-tab warning stays on.
- **Crafted TIFF files** (impossible bit depths, compressed data far larger than the image) are refused instead of using gigabytes of memory. Layered PSDs are limited to 240 MP of layers in total.

### Changed
- Clearer privacy wording: "Kromafuse never uploads your photos", a new "What Kromafuse can't control" section (synced folders, extensions, printers), and a precise description of what the Content Security Policy does and doesn't do.

## [1.2.0] - 2026-11-30
### Pre-launch hardening
- **Updates never interrupt work:** a new version reloads the page by itself only when no photo, dialog or task is open; otherwise it offers *Reload*.
- **Oversized and hostile files are refused before they load:** files over 1 GB (256 MB on iPhone and iPad), images over 120 megapixels or 30,000 px per side, and documents over 300 layers get a clear message instead of crashing the tab.
- **Recipes, looks and projects are validated:** every setting is clamped to its range and layer sizes are bounded, so a malformed file can't freeze the editor.
- **Phones and tablets:** a stacked layout, touch dragging, a one-time "works best on a computer" note, and large iPhone photos scaled to what Safari can hold.
- **Memory:** full-resolution previews are freed when you zoom back out.
- **Color mode:** moving a channel-mix slider switches to Grayscale (it had no effect in RGB).
- **Site:** link-preview card, branded 404 page, robots.txt, sitemap, security.txt, HSTS preload, and a single canonical address.
- **Privacy notice:** a section on feedback emails.
- **Open source:** the source code is public at https://github.com/PLATFORMAEC/kromafuse, with CONTRIBUTING.md and SECURITY.md.
- **Releases:** a release goes live only after the full test suite, including the browser test, passes.

## [1.1.0] - 2026-11-29
### Launch: live at https://kromafuse.com
- **Live** at kromafuse.com with automatic HTTPS.
- **Renamed** Image Studio → **Kromafuse**: package, app, projects (`.kfproj`; `.isproj` still opens), docs. Licensed **MIT** by Platform AEC Inc.
- **Logo:** a fused "KF" mark with a light, all-lowercase **"kromafuse"** wordmark. The welcome screen shows **"by Platform AEC"**.
- **User guide** at /guide (Help → User Guide, the welcome screen, About).
- **Feedback** button on the toolbar and in Help, opening a dialog: copy feedback@kromafuse.com, write in Gmail, or use your email app.
- **Legal pages published:** Privacy, Terms, Accessibility, Trademarks. A test blocks draft text and `[placeholders]` from ever reaching them.
- **Fixes:**
  - The side panel no longer jumps back to Layers while a slider is used.
  - The legal-page links no longer reopen the editor.
  - Shortcuts no longer clash with Chrome: Reset All is **Ctrl+Alt+R** (was Ctrl+Shift+R, Chrome's hard reload), and Add Image as Layer is **Ctrl+Alt+O**.

### Removed
- **The desktop app.** Kromafuse is a web app only, at https://kromafuse.com. The browser adapter (`platform-web.js`) is now the only platform. Electron stays as a dev dependency, only as the browser test's browser and the logo renderer.
- `npm start` now builds the site and serves it on http://127.0.0.1:8080/.

### Added
- **Web version.** The editor runs in the browser from a static site (`npm run build:web` → `dist-web/`): open by file picker, drag-drop or the File System Access API; save with the browser's save dialog (Chrome/Edge) or as a download; print and PDF through the browser's print dialog; zip download for batch; an in-page menu bar with the same commands and shortcuts; an unsaved-changes guard.
- **Installable PWA with automatic updates:** offline app shell, versioned cache. Help → About shows the version and build date.
- **Privacy hardening:** strict Content-Security-Policy, zero external requests (tested), exports proven free of EXIF/GPS metadata.
- `licenses.html` (third-party notices), and Privacy and Terms pages linked from About and the welcome screen.
- Accessibility: labels on icon buttons and sliders, visible focus rings, keyboard navigation for the menus and the Layers panel, 5:1 contrast on primary buttons.
- `npm run test:web`: drives the built site in a real Chromium page.
- **Layers.** A Layers panel (thumbnails, rename, visibility, lock, drag-to-reorder, blend modes Normal/Multiply/Screen/Overlay/Darken/Lighten, opacity, add image, duplicate, merge down, flatten, delete). Dropping images on an open photo adds them as layers.
- **Per-layer adjustments and looks.** The adjustment panels and looks edit the selected layer only; a blue "Adjustments apply to layer" bar shows which one. Crop and image size stay whole-image.
- **Move / Transform tool** (`V`, `Ctrl+Alt+T`): click-to-select, drag to move, resize handles (`Shift` keeps proportions), rotate handle (`Shift` snaps 15°), arrow-key nudges, flip, numeric X/Y/W/H/angle.
- **Layered PSD** save and open (names, opacity, blend, visibility, offsets) and the project format that keeps every layer, transform and adjustment editable.
- **Layer menu** with Photoshop shortcuts (`Ctrl+J`, `Ctrl+E`, `Ctrl+Shift+E`, `Ctrl+[`/`]`, `Delete`, `V`).
- **CLI `compose` and `layers`**: render a layer stack JSON, project or layered PSD with the same engine; list its layers.
- **ESLint** with zero warnings allowed (`npm run lint`), and a test suite (`npm test`) covering the engine, the file-format writers (round-tripped through independent decoders), the CLI, every saved recipe, layers and the wiring between UI, menus, sliders and the engine.
- **GitHub Actions CI.** It runs lint, tests, the browser test and a dependency audit on every push and pull request.

### Fixed
- The status bar kept the old layer count after Undo/Redo.
- Saving WebP in a browser that can't encode it no longer writes a PNG with a .webp name.
- **Auto Levels with "Auto clip %" at 0 did not move the black point.** Results with a clip above 0, including the built-in looks, are unchanged.

### Changed
- The product name, menu bar and version each live in one shared file (`product.js`, `menu.js`, `version.js`).
- The histogram, auto levels and stats ignore fully transparent pixels (layers). Opaque photos are unaffected.
- Saving to a format without transparency (JPEG, TIFF, BMP, PDF, print) puts transparent areas on white.
- Dependencies are pinned to exact versions.
- **Code simplification** (no behavior change; the built-in looks are pixel-identical to 1.0.0):
  - One format registry in `formats.js` drives file-type detection, decoding, encoding, the file types in menus, the CLI and the tests.
  - Output-size math lives in the engine (`cropBox`/`outputSize`).
  - Built-in looks live in `src/shared/looks.js`; a test enforces that the B&W look matches its recipe file.
- **Faster:** the vertical blur pass is about 3× faster on large images (bit-identical); one histogram per render; unchanged previews are served from a cache; moving the Quality slider no longer re-renders.

## [1.0.0] — 2026-11-27
### Added
- Desktop app with native menus, dialogs, recent files, drag and drop, and a guard against unsaved changes.
- Adjustments: color mode with a B&W channel mixer and filter presets; levels with auto; brightness/contrast; clarity; unsharp-mask sharpening; image size.
- Photoshop-style crop tool: drag grips, move, draw a new box, fixed ratios, `Shift` to lock proportions.
- Looks (built-in and user), JSON recipes, undo/redo, before/after, histogram and tonal-zone bar, batch processing.
- Open: JPG, PNG, TIFF, PSD, WebP, GIF, BMP, AVIF.
- Save: JPG, PNG, TIFF (8-bit gray for B&W), PSD, PDF, WebP, BMP, with ppi embedded.
- Print to a printer or to PDF with page layout, paper sizes, margins, captions, and an effective-ppi warning.
- CLI sharing the same engine.
- Black-and-white "iS" logo and app icon.
