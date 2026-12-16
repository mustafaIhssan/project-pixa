import { brushCommand } from './brushui';
import { MAX_SCALE } from './brushes';
import { at, frameTotal, mapCels, materialize } from './animation';
import {
  blank,
  box,
  current,
  layer,
  pixels,
  resizePixels,
  single,
  transformPixels,
  uid,
  unpack,
} from './engine';
import { editLayers } from './groups';
import {
  addAnimation,
  convertAnimationToSheet,
  convertSheetToAnimation,
  deleteFrames,
  goFrame,
  newFrame,
  stepAnimation,
  stepFrame,
} from './frames';
import { onionSettings } from './onion';
import { pausePlayback, togglePlay } from './player';
import { selectedFrames, setLightTable, setOnion, toggleTimeline } from './timeline';
import { lightTableSettings } from './lighttable';
import { duplicate, merge, remove } from './layers';
import { nudgeSelection, selectionCommand } from './selectdialogs';
import { resampleSaved } from './selection';
import { acrossRange } from './rangeedit';
import { addReference, toggleReferences } from './references';
import {
  bitmap,
  commit,
  doc,
  editPixels,
  fork,
  gallery,
  imported,
  insert,
  modal,
  notify,
  openDoc,
  opt,
  publish,
  render,
  save,
  sel,
  set,
  target,
  ui,
  undo,
} from './session';
import { commands, fit, isolate, mapView, nudgeMove, orienting, region, TILE_TOOLS, zoom } from './stage';
import { TILE_COMMANDS, tileCommand } from './tiles';
import { mapOn, tileSheet } from './tilemap';
import { starter } from './starter';
import { settleTransform, startTransform } from './transformbox';
import { toggleSymmetry } from './symmetryguide';
export const groups = [
  ['Move', 'Marquee', 'Lasso', 'Wand', 'Crop'],
  ['Pencil', 'Brush', 'Eraser', 'Fill', 'Gradient', 'Eyedropper'],
  ['Line', 'Rectangle', 'Ellipse', 'Polygon'],
  ['Hand', 'Zoom', 'Rotate'],
];
// Map view swaps the selection and fill tools for tile tools.
const mapGroups = [
  [...TILE_TOOLS, 'Terrain', 'Terrain fill'],
  ['Pencil', 'Brush', 'Eraser', 'Eyedropper'],
  ['Line', 'Rectangle', 'Ellipse', 'Polygon'],
  ['Hand', 'Zoom', 'Rotate'],
];
// A tileset's Tileset view adds the Terrain tool, which marks tiles there.
const tilesetGroups = [[...groups[0], 'Terrain'], ...groups.slice(1)];
export const toolGroups = () => (mapView() ? mapGroups : mapOn(doc) ? tilesetGroups : groups);
export const tools = groups
  .flat()
  .concat(['Oval select', 'Polygon select', 'Select color'], TILE_TOOLS, ['Terrain', 'Terrain fill']);
const binds = {
  Pencil: 'B',
  Brush: 'Shift+B',
  Eraser: 'E',
  Move: 'V',
  Marquee: 'M',
  Lasso: 'L',
  Wand: 'W',
  Fill: 'G',
  Gradient: 'Shift+G',
  Eyedropper: 'I',
  Crop: 'C',
  Zoom: 'Z',
  Hand: 'H',
  Rotate: 'R',
  Line: 'U',
  'Tile stamp': 'S',
  Terrain: 'T',
  'Terrain fill': 'Shift+T',
  // In Map view with Tile stamp or Tile fill, these take X, Y and Z from the commands below.
  'Flip tiles horizontally': 'X',
  'Flip tiles vertically': 'Y',
  'Turn tiles clockwise': 'Z',
  'Turn tiles counter-clockwise': 'Shift+Z',
  'Switch view': 'Shift+Tab',
  'Toggle symmetry': 'Shift+S',
  'Swap colors': 'X',
  'Default colors': 'D',
  Undo: 'Ctrl+Z',
  Redo: 'Ctrl+Shift+Z',
  // Browsers reserve Ctrl+N and Ctrl+T in ordinary tabs, so each has an Alt alternative.
  'New project': 'Ctrl+N, Alt+N',
  Open: 'Ctrl+O',
  Save: 'Ctrl+S',
  Export: 'Ctrl+Shift+E',
  'Duplicate layer': 'Ctrl+J',
  Deselect: 'Ctrl+D',
  'Select all': 'Ctrl+A',
  Transform: 'Ctrl+T, Alt+T',
  Clear: 'Delete, Backspace',
  'Hide panels': 'Tab',
  'Decrease size': '[',
  'Previous brush': 'Shift+[',
  'Next brush': 'Shift+]',
  'Increase size': ']',
  Fit: 'Ctrl+0',
  Copy: 'Ctrl+C',
  Cut: 'Ctrl+X',
  Paste: 'Ctrl+V',
  'Radial menu': 'Q',
  Grid: "Ctrl+'",
  // Animation. Enter plays only when no transform, dialog or text field takes it.
  Play: 'Enter',
  'Previous frame': ',',
  'Next frame': '.',
  'First frame': 'Alt+,',
  'Last frame': 'Alt+.',
  'Previous animation': 'Alt+ArrowUp',
  'Next animation': 'Alt+ArrowDown',
  'New frame': 'Alt+F',
  'New blank frame': 'Alt+Shift+F',
  'Delete frame': 'Alt+Delete',
  'Onion skin': 'O',
  'Light table': 'Shift+O',
  Timeline: '',
};
export const shortcuts = () => ({ ...binds, ...ui.opts.bindings });
const TURN_COMMANDS = [
  'Flip tiles horizontally',
  'Flip tiles vertically',
  'Turn tiles clockwise',
  'Turn tiles counter-clockwise',
];
// Bindings may list alternatives separated by commas, such as "Delete, Backspace". A comma
// at the start or after + is the comma key itself, as in "," and "Alt+,".
export const matches = (binding: string, key: string) =>
  String(binding)
    .split(/(?<!(?:^|\+)\s*),/)
    .some((k) => k.trim() && k.trim().toLowerCase() === key.toLowerCase());
export const menus = {
  File: [
    'Gallery',
    'New project',
    'Open',
    'Import as layer',
    'Moonfall study',
    'Save',
    'Save a copy',
    'Export',
    'Linked PNG',
    'Preferences',
    'Devices',
  ],
  Edit: [
    'Undo',
    'Redo',
    'Cut',
    'Copy',
    'Paste',
    'Clear',
    'Transform',
    'Flip horizontal',
    'Flip vertical',
    'Rotate 90°',
    'Toggle symmetry',
    'Symmetry options',
    'Shortcuts',
  ],
  Image: [
    'Resize',
    'Offset…',
    'Crop to selection',
    'Sprite sheet',
    'Convert sheet to animation',
    'Convert animation to sheet',
    'Color mode',
    'Palette Studio',
    'Palette swap',
    'Replace colors',
    'Color values',
  ],
  Layer: [
    'New layer',
    'Duplicate layer',
    'Layer properties',
    'Outline…',
    'Merge down',
    'Flatten',
    'Delete layer',
  ],
  Select: [
    'Select all',
    'Deselect',
    'Invert selection',
    'Marquee',
    'Oval select',
    'Lasso',
    'Polygon select',
    'Wand',
    'Select color',
    'Select layer pixels',
    'Grow selection',
    'Shrink selection',
    'Border selection',
    'Smooth selection',
    'Transform selection',
    'Save selection',
    'Load selection',
  ],
  View: [
    'Fit',
    'Actual size',
    'Zoom in',
    'Zoom out',
    'Reset rotation',
    'Grid',
    'Sprite boundaries',
    'Rulers',
    'Guides',
    'Preview',
    'Tiling',
    'Hide panels',
  ],
  Animation: [
    'Play',
    'Previous frame',
    'Next frame',
    'First frame',
    'Last frame',
    'Previous animation',
    'Next animation',
    'New frame',
    'New blank frame',
    'Delete frame',
    'New animation',
    'Onion skin',
    'Light table',
    'Timeline',
  ],
  Tiles: TILE_COMMANDS,
  Window: [
    'Studio',
    'Canvas',
    'Timeline',
    'Layers',
    'History',
    'Used Colors',
    'Palette',
    'Brushes',
    'Brush settings',
    'Previous brush',
    'Next brush',
    'New brush from selection',
    'Replace tip from selection',
    'Pattern from selection',
    'References',
    'Radial menu',
    'Preferences',
    'Devices',
  ],
  Help: ['Quick guide', 'Shortcuts', 'About Pixa'],
};
// Commands shown only when they apply.
export function offered(cmd: string) {
  if (TILE_COMMANDS.includes(cmd) && cmd !== 'Tileset…') return mapOn(doc);
  if (cmd === 'Convert animation to sheet') return !!doc && frameTotal(doc) > 1;
  if (cmd === 'Convert sheet to animation') return !doc || frameTotal(doc) === 1;
  return true;
}
export function close() {
  ui.cancelPreview?.();
  set({ modal: '', menu: '', radial: null, hover: null });
}
// Transforms work on the pixel arrays directly, so translucent colors keep their exact
// values and quarter turns of odd-by-even areas stay on the pixel grid.
export function transform(sx = 1, sy = 1, angle = 0, dx = 0, dy = 0) {
  if (current(doc).locked) return notify('Layer locked');
  const move = (p: Uint32Array) =>
    transformPixels(
      p,
      doc.w,
      doc.h,
      sel ? box(sel, doc.w, doc.h) : region(),
      sel,
      region(),
      sx,
      sy,
      angle,
      dx,
      dy,
    );
  // A selected group or multi-selection transforms together around the same box.
  const others = ui.mask ? [] : (ui.multi || []).filter((id: string) => id !== doc.active);
  // With several frames selected, every selected frame turns the same way in one step.
  const mask = ui.mask && !!current(doc).mask,
    range = acrossRange(doc, [doc.active, ...others], (c, l) =>
      l.id !== doc.active || !mask ? { ...c, p: move(c.p) } : c.mask ? { ...c, mask: move(c.mask) } : c,
    );
  if (range) return commit('Transform', range, doc, null);
  commit('Transform', editLayers(editPixels(doc, move(target())), others, move), doc, null);
}
export function resize(w, h, src = [0, 0, doc.w, doc.h]) {
  blank('', single(w, h));
  const res = (p: Uint32Array) => resizePixels(p, doc.w, src, w, h);
  // Every cel of every frame is resized, then the current frame is shown at the new size.
  // A tileset keeps its tile grid when whole tiles still fit.
  const cels = mapCels(doc, (c) => (c.mask ? { p: res(c.p), mask: res(c.mask) } : { p: res(c.p) }));
  commit(
    'Resize',
    materialize({
      ...cels,
      w,
      h,
      sheet: doc.tilemap ? tileSheet(w, h, doc.tilemap.size) : single(w, h),
      selections: resampleSaved(doc.selections, doc.w, doc.h, src, w, h),
    }),
    doc,
    null,
  );
  ui.isolated = null;
  ui.zoom = 0;
  modal();
}
export async function read(file: Blob, name: string, as = 'Open') {
  try {
    if (as === 'Reference') return addReference(file);
    if (/\.pixa$/i.test(name)) {
      let d = unpack(new Uint8Array(await file.arrayBuffer()));
      d.id = uid();
      return openDoc(d);
    }
    if (/\.(psd|aseprite|ase)$/i.test(name)) {
      const { decodeFile } = await import('./formats'),
        { doc: d, notices } = decodeFile(new Uint8Array(await file.arrayBuffer()), name);
      await openDoc(d);
      if (notices.length) notify(notices.join(' '));
      return;
    }
    let c = await bitmap(file);
    if (as === 'Import as layer') {
      imported(c, name);
      modal();
      return;
    }
    let d = blank(name.replace(/\.[^.]+$/, ''), single(c.width, c.height));
    current(d).p = pixels(c);
    await openDoc(d);
  } catch (e) {
    notify(e.message);
  }
}
export function filePicker(as = 'Open') {
  let input = document.createElement('input');
  input.type = 'file';
  input.accept = as === 'Open' ? '.png,.pixa,.webp,.jpg,.jpeg,.psd,.ase,.aseprite' : 'image/*';
  input.onchange = () => {
    if (input.files.length) read(input.files[0], input.files[0].name, as);
  };
  input.click();
}
function copy() {
  let [x, y, w, h] = sel ? box(sel, doc.w, doc.h) : region(),
    p = target();
  ui.clipboard = {
    x,
    y,
    w,
    h,
    data: Array.from({ length: w * h }, (_, i) => {
      let j = (y + ((i / w) | 0)) * doc.w + x + (i % w);
      return !sel || sel[j] ? p[j] : 0;
    }),
  };
}
export function run(cmd: string) {
  ui.menu = '';
  ui.radial = null;
  if (settleTransform(cmd)) return render();
  if (doc && tileCommand(cmd)) return render();
  if (doc && brushCommand(cmd)) return render();
  if (tools.includes(cmd)) {
    set({ tool: cmd, points: [], pop: null });
    return;
  }
  if (!doc && !['Gallery', 'Open', 'New project', 'Moonfall study', 'Devices', 'Preferences'].includes(cmd))
    return;
  if (selectionCommand(cmd)) return render();
  switch (cmd) {
    case 'None':
      break;
    case 'Gallery':
      gallery();
      break;
    case 'Moonfall study':
      openDoc(starter());
      break;
    case 'Open':
    case 'Import as layer':
      filePicker(cmd);
      break;
    case 'Save':
      save(true);
      if (ui.link) publish();
      break;
    case 'Save a copy':
      fork();
      break;
    case 'Undo':
      undo();
      break;
    case 'Redo':
      undo(true);
      break;
    case 'Copy':
      copy();
      notify('Copied');
      break;
    case 'Cut':
      copy();
      run('Clear');
      break;
    case 'Paste':
      if (ui.clipboard) {
        // Paste in place, kept inside the canvas, without a lossy canvas round trip.
        let { data, w, h, x = 0, y = 0 } = ui.clipboard,
          p = new Uint32Array(doc.w * doc.h);
        x = Math.max(0, Math.min(x, doc.w - w));
        y = Math.max(0, Math.min(y, doc.h - h));
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++)
            if (x + i < doc.w && y + j < doc.h) p[(y + j) * doc.w + x + i] = data[j * w + i];
        insert({ ...layer('Pasted', 0), p });
      } else notify('Nothing copied yet');
      break;
    case 'Clear':
      if (!current(doc).locked) {
        let [x, y, w, h] = region();
        commit(
          cmd,
          editPixels(
            doc,
            target().map((v, i) =>
              (!sel || sel[i]) &&
              i % doc.w >= x &&
              i % doc.w < x + w &&
              Math.floor(i / doc.w) >= y &&
              Math.floor(i / doc.w) < y + h
                ? 0
                : v,
            ),
          ),
        );
      }
      break;
    case 'Flip horizontal':
      transform(-1);
      break;
    case 'Flip vertical':
      transform(1, -1);
      break;
    case 'Rotate 90°':
      transform(1, 1, 90);
      break;
    case 'Transform':
      startTransform();
      break;
    case 'Convert sheet to animation':
      if (convertSheetToAnimation()) {
        const n = doc.animations.length;
        notify(frameTotal(doc) + ' frames in ' + n + (n === 1 ? ' animation' : ' animations'));
      }
      break;
    case 'Convert animation to sheet':
      convertAnimationToSheet();
      break;
    case 'Play':
      togglePlay();
      break;
    case 'Next frame':
    case 'Previous frame':
      pausePlayback();
      stepFrame(cmd === 'Next frame' ? 1 : -1, true);
      ui.frames = null;
      break;
    case 'First frame':
    case 'Last frame': {
      pausePlayback();
      const { a } = at(doc);
      goFrame(a, cmd === 'First frame' ? 0 : doc.animations[a].frames.length - 1);
      ui.frames = null;
      break;
    }
    case 'Previous animation':
    case 'Next animation':
      pausePlayback();
      stepAnimation(cmd === 'Next animation' ? 1 : -1);
      ui.frames = null;
      break;
    case 'New frame':
    case 'New blank frame':
      if (newFrame(cmd === 'New blank frame')) ui.frames = null;
      break;
    case 'Delete frame':
      if (deleteFrames(selectedFrames())) ui.frames = null;
      break;
    case 'New animation':
      addAnimation();
      break;
    case 'Onion skin': {
      const o = onionSettings(ui.opts.onion);
      setOnion({ on: !o.on });
      if (!o.on && frameTotal(doc) < 2) notify('Onion skin shows other frames · add one with New frame');
      break;
    }
    case 'Light table': {
      const lt = lightTableSettings(ui.opts.lightTable);
      setLightTable({ on: !lt.on });
      if (!lt.on && doc.animations[at(doc).a].frames.length < 2)
        notify('The light table shows the frames on each side · add one with New frame');
      break;
    }
    case 'Timeline':
      toggleTimeline();
      break;
    case 'Crop to selection':
      if (sel) {
        let b = box(sel, doc.w, doc.h);
        resize(b[2], b[3], b);
      } else notify('Select an area first');
      break;
    case 'New layer':
      insert();
      break;
    case 'Duplicate layer':
      duplicate();
      break;
    case 'Merge down':
      merge();
      break;
    case 'Flatten':
      merge(true);
      break;
    case 'Delete layer':
      remove();
      break;
    case 'Fit':
      fit();
      break;
    case 'Actual size':
      zoom(1);
      break;
    case 'Zoom in':
      zoom(ui.zoom >= 1 ? ui.zoom + 1 : ui.zoom * 1.25);
      break;
    case 'Zoom out':
      zoom(ui.zoom > 1 ? ui.zoom - 1 : ui.zoom * 0.8);
      break;
    case 'Reset rotation':
      ui.angle = 0;
      break;
    case 'Rulers':
      ui.rulers = !ui.rulers;
      break;
    case 'Grid':
      ui.grid = !ui.grid;
      break;
    case 'Sprite boundaries':
      ui.cellGrid = !ui.cellGrid;
      break;
    case 'Hide panels':
      ui.hide = !ui.hide;
      break;
    case 'Preview':
      ui.mini = !ui.mini;
      break;
    case 'Tiling':
      ui.tiles = !ui.tiles;
      break;
    case 'Studio':
    case 'Canvas':
      ui.mode = cmd;
      ui.pop = null;
      ui.hide = false;
      opt({ mode: cmd });
      break;
    case 'Layers':
    case 'History':
      ui.panel = cmd;
      if (ui.mode === 'Studio') {
        opt({ closed: { ...ui.opts.closed, Layers: false } });
        break;
      }
      ui.pop = ui.pop === 'layers' ? null : 'layers';
      ui.hide = false;
      break;
    case 'Used Colors':
    case 'Palette':
      ui.swatches = cmd;
      if (ui.mode === 'Studio') {
        opt({ closed: { ...ui.opts.closed, Swatches: false } });
        break;
      }
      ui.pop = ui.pop === 'color' ? null : 'color';
      ui.hide = false;
      break;
    case 'Swap colors':
      [ui.fg, ui.bg] = [ui.bg, ui.fg];
      break;
    case 'Default colors':
      ui.fg = '#000000';
      ui.bg = '#FFFFFF';
      break;
    // A custom tip steps its whole-number scale; the built-in tips step their size.
    case 'Increase size':
      if (ui.tip) ui.scale = Math.min(ui.scale + 1, MAX_SCALE);
      else ui.size = Math.min(ui.size + 1, 256);
      break;
    case 'Decrease size':
      if (ui.tip) ui.scale = Math.max(1, ui.scale - 1);
      else ui.size = Math.max(1, ui.size - 1);
      break;
    case 'Radial menu':
      ui.radial = [innerWidth / 2, innerHeight / 2];
      break;
    case 'References':
      toggleReferences();
      break;
    case 'Toggle symmetry':
      toggleSymmetry();
      break;
    default:
      if (cmd) modal(cmd);
  }
  render();
}
commands(run);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!doc || ui.modal === 'Pair device') return;
    close();
    set({ pop: null });
    return;
  }
  if (!doc || ui.modal || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    return;
  }
  const mods =
    (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '');
  let key = mods + (e.key.length === 1 ? e.key.toUpperCase() : e.key);
  const bound = shortcuts(),
    // Flipping and turning tiles shares keys with other commands and wins only while a
    // tile tool that places tiles is chosen in Map view.
    find = (k: string) => {
      const all = Object.keys(bound).filter((s) => matches(bound[s], k)),
        tiles = orienting();
      return (
        all.find((s) => TURN_COMMANDS.includes(s) === tiles) ?? all.find((s) => !TURN_COMMANDS.includes(s))
      );
    };
  let cmd = find(key);
  // Option on Apple keyboards changes the character, so Alt+, arrives as ≤, and Shift turns
  // [ into {. Use the key's position.
  const plain = /^Key[A-Z]$/.test(e.code)
    ? e.code.slice(3)
    : { Comma: ',', Period: '.', BracketLeft: '[', BracketRight: ']' }[e.code];
  if (!cmd && (e.altKey || e.shiftKey) && plain) cmd = find(mods + plain);
  // Enter on a focused button presses that button instead of playing.
  if (e.key === 'Enter' && (e.target as HTMLElement).closest?.('button, a, [contenteditable]')) return;
  if (key === 'Ctrl+Alt+Z') cmd = 'Undo';
  // With a selection tool and a selection, arrows move the outline before navigating cells,
  // and with the Move tool they move pixels.
  if (/^(Shift\+)?Arrow/.test(key) && (nudgeSelection(e.key, e.shiftKey) || nudgeMove(e.key, e.shiftKey))) {
    e.preventDefault();
    return;
  }
  if (ui.isolated != null && e.key.startsWith('Arrow') && !e.altKey && !e.ctrlKey && !e.metaKey) {
    isolate(
      Math.max(
        0,
        Math.min(
          doc.sheet.cols * doc.sheet.rows - 1,
          ui.isolated +
            ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -doc.sheet.cols, ArrowDown: doc.sheet.cols }[e.key] ||
              0),
        ),
      ),
    );
    return;
  }
  if (cmd === 'Paste') {
    // Let the browser deliver its paste event so system clipboard images can arrive.
    // Without one (some browsers skip it outside text fields) use Pixa's clipboard.
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(() => run('Paste'), 120);
    return;
  }
  if (cmd) {
    e.preventDefault();
    run(cmd);
  }
});
let pasteTimer;
window.addEventListener('paste', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement)?.tagName)) return;
  clearTimeout(pasteTimer);
  if (!doc || ui.modal) return;
  e.preventDefault();
  let f = e.clipboardData?.files[0];
  if (f) read(f, f.name || 'Pasted.png', 'Import as layer');
  else run('Paste');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  let f = e.dataTransfer.files[0];
  if (f) read(f, f.name);
});
