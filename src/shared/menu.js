/*
 * The menu bar, defined once. platform-web.js draws it as the in-page menu bar and turns the shortcuts into
 * key handlers; every item sends a command string to the renderer's `commands{}` table (app.js).
 *
 * Item fields:
 *   label        text
 *   cmd          command string handled by app.js `commands{}` ('focus:<group>' opens a panel)
 *   key          shortcut ('CmdOrCtrl+Shift+S', 'Alt+W', 'F1', 'V'). Never a key the browser reserves
 *                (Ctrl+W closes the tab, Ctrl+T opens one — pages cannot intercept those; a test checks it)
 *   pageKey      true = the key is shown in the menu but handled by the page itself (single keys such as
 *                V, C, Delete), so it keeps working while typing in text fields
 *   webAction    a browser action handled by the web adapter ('fullscreen', 'clearRecent')
 *   product      true = the product name is appended to the label ("About Kromafuse")
 *   recent       true = the "Open Recent" submenu, filled from the settings store
 *   submenu      nested items
 *   '-'          separator
 * Shared UMD: window.ImageMenu in the page, require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageMenu = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MENU = [
    { label: 'File', submenu: [
      { label: 'Open…', cmd: 'open', key: 'CmdOrCtrl+O' },
      { label: 'Open Recent', recent: true },
      '-',
      { label: 'Save', cmd: 'save', key: 'CmdOrCtrl+S' },
      { label: 'Save As…', cmd: 'saveAs', key: 'CmdOrCtrl+Shift+S' },
      '-',
      { label: 'Print…', cmd: 'print', key: 'CmdOrCtrl+P' },
      { label: 'Save as PDF…', cmd: 'savePdf' },
      '-',
      { label: 'Batch Process…', cmd: 'batch', key: 'CmdOrCtrl+B' },
      '-',
      { label: 'Load Recipe…', cmd: 'loadRecipe' },
      { label: 'Save Recipe…', cmd: 'saveRecipe' },
      '-',
      { label: 'Close Image', cmd: 'close', key: 'Alt+W' },
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', cmd: 'undo', key: 'CmdOrCtrl+Z' },
      { label: 'Redo', cmd: 'redo', key: 'CmdOrCtrl+Y' },
      '-',
      { label: 'Reset All Adjustments', cmd: 'resetAll', key: 'CmdOrCtrl+Alt+R' },
      { label: 'Save Settings as Preset…', cmd: 'savePreset' },
    ] },
    { label: 'Image', submenu: [
      { label: 'Mode', submenu: [
        { label: 'RGB Color', cmd: 'modeRGB' },
        { label: 'Grayscale', cmd: 'modeGray', key: 'CmdOrCtrl+Shift+G' },
      ] },
      '-',
      { label: 'Auto Levels', cmd: 'autoLevels', key: 'CmdOrCtrl+Shift+L' },
      { label: 'Levels', cmd: 'focus:levels', key: 'CmdOrCtrl+L' },
      { label: 'Brightness / Contrast', cmd: 'focus:tone', key: 'CmdOrCtrl+M' },
      { label: 'Sharpen', cmd: 'focus:sharpen' },
      '-',
      { label: 'Image Size…', cmd: 'focus:resize', key: 'CmdOrCtrl+Alt+I' },
      { label: 'Crop Tool', cmd: 'cropTool', key: 'C', pageKey: true },
    ] },
    { label: 'Layer', submenu: [
      { label: 'Add Image as Layer…', cmd: 'layerAdd', key: 'CmdOrCtrl+Alt+O' },
      { label: 'Duplicate Layer', cmd: 'layerDuplicate', key: 'CmdOrCtrl+J' },
      { label: 'Delete Layer', cmd: 'layerDelete', key: 'Delete', pageKey: true },
      '-',
      { label: 'Bring Forward', cmd: 'layerUp', key: 'CmdOrCtrl+]' },
      { label: 'Send Backward', cmd: 'layerDown', key: 'CmdOrCtrl+[' },
      '-',
      { label: 'Merge Down', cmd: 'layerMergeDown', key: 'CmdOrCtrl+E' },
      { label: 'Flatten Image', cmd: 'layerFlatten', key: 'CmdOrCtrl+Shift+E' },
      '-',
      { label: 'Move Tool', cmd: 'moveTool', key: 'V', pageKey: true },
      { label: 'Free Transform', cmd: 'transform', key: 'CmdOrCtrl+Alt+T' },
      { label: 'Flip Layer Horizontal', cmd: 'flipH' },
      { label: 'Flip Layer Vertical', cmd: 'flipV' },
      { label: 'Fit Layer to Image', cmd: 'fitLayer' },
      { label: 'Reset Layer Transform', cmd: 'resetTransform' },
    ] },
    { label: 'View', submenu: [
      { label: 'Fit on Screen', cmd: 'fit', key: 'CmdOrCtrl+0' },
      { label: 'Actual Pixels (100%)', cmd: 'actual', key: 'CmdOrCtrl+1' },
      { label: 'Zoom In', cmd: 'zoomIn', key: 'CmdOrCtrl+=' },
      { label: 'Zoom Out', cmd: 'zoomOut', key: 'CmdOrCtrl+-' },
      '-',
      { label: 'Full Screen', webAction: 'fullscreen', key: 'F11' },
    ] },
    { label: 'Help', submenu: [
      { label: 'User Guide', cmd: 'guide' },
      { label: 'Keyboard Shortcuts', cmd: 'shortcuts', key: 'F1' },
      { label: 'Send Feedback…', cmd: 'feedback' },
      { label: 'About', cmd: 'about', product: true }, // shown as "About <product name>"
    ] },
  ];

  // Every command string the menu can send (for wiring tests).
  function commands(items = MENU) {
    return items.flatMap((it) => (it === '-' ? [] : [...(it.cmd ? [it.cmd] : []), ...(it.submenu ? commands(it.submenu) : [])]));
  }
  // Every item with a shortcut the adapter must handle (everything except pageKey items, which app.js handles).
  function accelerators(items = MENU) {
    return items.flatMap((it) => (it === '-' ? [] : [...(it.key && !it.pageKey ? [it] : []), ...(it.submenu ? accelerators(it.submenu) : [])]));
  }
  // 'CmdOrCtrl+Shift+S' → 'Ctrl+Shift+S' for display.
  const keyLabel = (k) => (k ? k.replace('CmdOrCtrl', 'Ctrl') : '');
  return { MENU, commands, accelerators, keyLabel };
});
