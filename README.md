# Kromafuse

*Formerly Image Studio.* Projects saved by Image Studio (`.isproj`) still open.

Kromafuse is a free photo editor with layers, color, tone and print finishing. It is a web app: it runs in any modern web browser, with nothing to install, at **https://kromafuse.com**. The source code is open (MIT) at https://github.com/PLATFORMAEC/kromafuse; see CONTRIBUTING.md and SECURITY.md there.

## Open it
Go to **https://kromafuse.com** in Chrome or Edge (Firefox and Safari work too; see [Using it in the browser](#using-it-in-the-browser)).
To run your own copy from this folder, `npm start` builds the site and serves it at http://127.0.0.1:8080/.

## What it does
| Area | Controls |
|---|---|
| **Open** | File → Open, Open Recent, or drag a file onto the page. Supports JPG, PNG, **TIFF**, **PSD** (layered PSDs open with their layers), WebP, GIF, BMP, AVIF, and Kromafuse projects (**.kfproj**, and **.isproj** from Image Studio). |
| **Layers** | The **Layers** panel at the top of the sidebar. The photo you open becomes the locked **Background** layer.<br>• **Add image** (or Layer → Add Image as Layer…, `Ctrl+Alt+O`, or drop image files onto the open photo) adds a PNG with transparency, a JPG, or any readable image as a new layer.<br>• Click a row to select it; the selected layer is highlighted in blue. Double-click the name to rename it.<br>• The eye shows or hides a layer. The lock stops it from being moved, resized or rotated.<br>• Drag rows to change the order (top of the list = front).<br>• **Blend mode** (Normal, Multiply, Screen, Overlay, Darken, Lighten) and **Opacity** for the selected layer.<br>• Duplicate (`Ctrl+J`), Merge Down (`Ctrl+E`), Flatten Image (`Ctrl+Shift+E`), Delete (`Delete`), Bring Forward / Send Backward (`Ctrl+]` / `Ctrl+[`). |
| **Per-layer adjustments** | Color mode (RGB: red/green/blue color balance; Grayscale: shadows/midtones/highlights and filters), levels, brightness/contrast, color (vibrance and saturation), clarity, sharpen and **looks change only the selected layer**. The blue bar "Adjustments apply to layer …" under the Layers panel always shows which layer you are editing. Crop and Image Size work on the whole image. The histogram shows all layers combined. |
| **Move / Transform** | Press `V` (or the **Move** button, or `Ctrl+Alt+T`):<br>• Click on the photo to select the topmost layer under the cursor, and drag to move it.<br>• Drag a corner handle to resize (hold `Shift` to keep proportions); edge handles stretch one side.<br>• Drag the round handle above the box to rotate (hold `Shift` to snap to 15°).<br>• Arrow keys nudge 1 px, `Shift`+arrow 10 px.<br>• The **Transform** panel has exact X / Y / W / H / Angle fields, Flip H, Flip V, Fit, and reset. |
| **Color mode** | RGB or Grayscale. The B&W channel mixer has R/G/B sliders and filter presets (Neutral, Red, Yellow, Green, Blue). |
| **Levels** | Black point, midtones (gamma), white point, output black and white, and Auto Levels with a clip %. |
| **Brightness / Contrast** | Both keep pure black and pure white fixed. |
| **Clarity** | Local midtone contrast. Brings out texture without clipping the shadows or highlights. |
| **Sharpen** | Unsharp mask (amount, radius, threshold), applied to luminance so it adds no color fringes. |
| **Image size** | Scale %, or type a width or height in pixels. Shows the print size at 300 ppi. |
| **Crop** | Photoshop-style tool (press `C`):<br>• Drag a corner or edge grip to resize.<br>• Drag inside the box to move it.<br>• Drag outside the box to draw a new one.<br>• Hold `Shift` to lock the box's current proportions.<br>• Pick a fixed ratio: 1:1, 4:5, 3:2, 16:9, and others.<br>• Press `Enter` to apply, `Esc` to cancel. |
| **Looks** | Built-in B&W and color looks. **Save current as look…** creates your own. |
| **Compare** | Hold **Before / After** or the `\` key. |
| **Histogram** | Luminance or RGB histogram, a tonal-zone bar (Zones 0–X), and clipping warnings. |
| **Undo / Redo** | `Ctrl+Z` / `Ctrl+Y`, up to 200 steps. Every layer change (add, move, blend, rename, merge…) can be undone. |
| **Save** | `Ctrl+S` / `Ctrl+Shift+S` save at full resolution. The app asks before it overwrites an original. Formats:<br>• **JPEG**: universal, small files.<br>• **PNG**: lossless.<br>• **TIFF**: lossless print standard; grayscale edits are saved as true 8-bit gray.<br>• **Photoshop PSD**: keeps your layers (names, opacity, blend mode, visibility, position). Per-layer adjustments and rotations are baked into the layer pixels.<br>• **Kromafuse Project (.kfproj)**: keeps everything editable — layers, transforms and every per-layer adjustment. Opens only in Kromafuse (and the CLI).<br>• **PDF**: one page sized to the image, made through the browser's print dialog (choose **Save as PDF**).<br>• **WebP**: modern web format, about 30% smaller than JPEG, not for print.<br>• **BMP**<br>PNG and WebP keep transparent areas transparent; JPEG, TIFF, BMP, PDF and print put them on white. Saving a layered image as JPEG/PNG/TIFF/WebP/BMP/PDF writes a flattened copy, and the image stays marked unsaved until you save it as PSD or .kfproj, so the layers are not lost by accident.<br>The **Resolution** (ppi) set in Export is written into JPEG, PNG, TIFF, PSD, and BMP files, so they open at the right print size. |
| **Print / PDF** | File → Print… (`Ctrl+P`) shows a live page preview. Options:<br>• Paper: Letter, Legal, Tabloid, Super B 13×19, A4, A3, and photo sizes from 4×6 to 20×24.<br>• Orientation.<br>• Fit, Fill, actual size, or a custom width.<br>• Margins.<br>• An optional caption (file name or your own text).<br>It shows the effective print resolution and warns when the print will look soft. **Print…** and **Save as PDF…** both open the browser's print dialog with the page laid out in inches: choose a printer, or **Save as PDF**. |
| **Recipes** | File → Save or Load Recipe stores the settings as JSON. The command-line tool uses the same format. |
| **Batch** | File → Batch Process (`Ctrl+B`) applies a look to many images. In Chrome/Edge you can pick an output folder; otherwise (or if you don't pick one) the results download as one **.zip** file. |

Edits are non-destructive. Your source file is never changed unless you explicitly save over it.
Large images preview on a 1600 px proxy, while zooming past that and saving both use full resolution.
Press `F1` to see all keyboard shortcuts. The full **User guide** is at https://kromafuse.com/guide (Help → User Guide); keep `src/web/guide.html` in step with this README when features change.

**Size limits:** files up to 1 GB (256 MB on iPhone and iPad), and images up to 120 megapixels and 30,000 px per side. Larger ones are refused at once with a message, before they are loaded, instead of running the browser out of memory.

**Not yet supported:** RAW camera files; layer masks, layer groups, text and adjustment layers (PSD groups open as plain layers, and layers without pixels are skipped). Saved files do not keep EXIF or ICC metadata.

## Using it in the browser
All editing runs inside your browser, on your device.

- Open the site in **Chrome or Edge** for the full experience (saving straight into a file you pick, reopening recent files, batch into a folder). Firefox and Safari work too; there, saves arrive as downloads.
- **Install it** like an app: in Chrome/Edge use the install icon in the address bar (or ⋮ → *Install*). It then opens in its own window and **works offline**.
- **Updates are automatic.** When a new version is published, the app switches to it by itself within seconds. If you have a photo open or a batch running, it never interrupts you; it asks first: *"A new version is available — Reload"*.
- **Help → About** shows the version and the build date.
- **Privacy:** Kromafuse never uploads your photos. All editing runs inside the browser on your device. Kromafuse has no upload feature and no server that receives photos. It uses no tracking scripts, no cookies and no third-party requests (visit totals come only from Netlify Analytics, which reads server records), and its Content-Security-Policy (`connect-src 'self'`) stops the page from loading from, or sending data to, other sites in the background. Settings and looks are kept in the browser's local storage. Exported files carry **no EXIF or GPS metadata**.
- Menus are in the page (File, Edit, Image, Layer, View, Help). Where the browser reserves the usual key, the shortcut differs: **Close Image** is `Alt+W` (not `Ctrl+W`) and **Free Transform** is `Ctrl+Alt+T` (not `Ctrl+T`). `Tab` reaches the menu bar; `Enter`/`↓` opens a menu, the arrow keys move, `Esc` closes.

### Browser differences
| Feature | Chrome / Edge | Firefox / Safari |
|---|---|---|
| Open | File picker or drag-drop. Recent files survive a restart (the browser asks for permission again) | File picker or drag-drop. Recent files last for this session only |
| Save / Save As | Save dialog (File System Access API) | The file downloads to your Downloads folder |
| Overwrite protection | Asks before replacing the original | Downloads never overwrite anything |
| Print / Save as PDF | The browser's print dialog, page laid out in inches; choose **Save as PDF** for a PDF | Same |
| Batch | Into a folder you pick, or one **.zip** download | One .zip download |
| WebP export | Yes | Firefox yes; Safari can't encode WebP and says so |

Projects (`.kfproj`) open when their pixels are embedded, which is how the app always saves them. A layer stack that points at separate image files (see [Layer stacks](#layer-stacks-json)) is for the command line.
A web page can't open File Explorer, so there is no "Show in folder".

## Build, test and deploy (for developers)
```
npm start             # build:web, then serve:web
npm run build:web     # → dist-web/  (static files; any static host can serve them)
npm run serve:web     # → http://127.0.0.1:8080/
npm run check         # lint + unit, format, CLI, wiring and web-build tests
npm run test:web      # builds, serves and drives the site in Chromium (offline, update, zero external requests)
```
`dist-web/` holds the page, the shared modules, the three libraries it loads (ag-psd, UTIF, pako — copied from `node_modules`, never from a CDN), the service worker, the manifest and icons, `licenses.html`, `privacy.html`, `terms.html`, `accessibility.html`, and `_headers` (security headers; Netlify applies them).
`npm run test:web` and `npm run brand` use Electron, a dev dependency, as a test browser and an offscreen logo renderer. It is not part of the product.


## Command line
For batch and scripted work; it is a developer tool and not part of the web app. It uses the same engine, layers and format code as the app, so results match exactly.
```
node cli/cli.js process "<in>" "<out.jpg|.png|.tif|.psd|.bmp>" --recipe recipes/bw-high-contrast.json [--quality 97] [--ppi 300]
node cli/cli.js compose "<stack.json | project.kfproj | layered.psd>" "<out.jpg|.png|.tif|.psd|.bmp|.kfproj>" [--quality 97] [--ppi 300]
node cli/cli.js layers "<stack.json | project.kfproj | layered.psd>"
node cli/cli.js stats "<image>"
```
`compose` renders a layered document with the same engine as the app: `.psd` output keeps the layers, `.png` keeps transparency, other formats are flattened onto white. `layers` prints the layer list as JSON.

### Layer stacks (JSON)
A layer stack is a JSON file. A Kromafuse project (`.kfproj`) is the same format with the pixels embedded.
```json
{
  "canvas": { "width": 3000, "height": 2000 },
  "crop":   { "left": 0, "top": 0, "right": 0, "bottom": 0 },
  "resize": { "scale": 100 },
  "layers": [
    { "name": "Background", "file": "photo.jpg", "recipe": "recipes/bw-high-contrast.json" },
    { "name": "Logo", "file": "logo.png", "x": 2400, "y": 1650, "w": 500, "h": 250, "rot": 0,
      "flipH": false, "flipV": false, "opacity": 80, "blend": "screen", "visible": true,
      "settings": { "tone": { "contrast": 10 } } }
  ]
}
```
- Layers are listed **bottom to top**. `file` paths are relative to the JSON file.
- `x`, `y`, `w`, `h` are the layer's box on the canvas in pixels (default: the image's own size at 0, 0); `rot` is degrees clockwise around the box centre.
- `blend`: `normal`, `multiply`, `screen`, `overlay`, `darken`, `lighten`. `opacity`: 0–100.
- `settings` is a recipe (mode, levels, tone, clarity, sharpen) for that layer only; `recipe` loads one from a file (CLI only).
- `canvas` defaults to the size of the first layer's image. `crop` and `resize` apply to the whole image.
- In `.kfproj` files the layers use `"src": "<id>"` and the images sit in `"sources": { "<id>": { "data": "<base64 PNG>" } }`.

## Logo
The **KF** mark is a fused monogram: the K's arms land on the F's stem, so the two letters share their top and bottom joints. It is a single even monoline in black and white, with square ends. `LOGO/logo-sheet.png` shows every version (mark, wordmark, app icon, white versions, 16–64 px).
To change the logo, edit `assets/brand.js`, then run `npm run brand` (it renders `LOGO/`, `assets/icon.png` and the in-app mark; the web build makes the favicon and app icons from `assets/icon.png`).


## Project layout
```
src/shared/engine.js   image math (shared by the app and the CLI)
src/shared/formats.js  format registry, file-type detection, TIFF/PSD decode, TIFF/PSD/BMP writers, DPI (shared)
src/shared/looks.js    built-in looks (shared)
src/shared/layers.js   layers: document model, transforms, per-layer pipeline, blend modes, project files (shared)
src/renderer/          UI: index.html, app.css, app.js
src/shared/menu.js     the menu bar and its shortcuts, defined once
src/shared/product.js  product name, tagline, site URL (rename here)
src/renderer/platform-web.js  the platform adapter: files, print, settings, menu bar, updates (browser APIs)
src/web/               service worker, legal pages, license notices
scripts/build-web.js   npm run build:web → dist-web/
scripts/web-test*.js   npm run test:web (drives the built site in Chromium)
cli/cli.js             command-line interface
recipes/               saved recipes
assets/                brand.js (logo geometry) and build-brand.js (renders LOGO/ and the app icon)
LOGO/                  logo: mark, wordmark, and app icon as SVG and PNG, in black and white
```
