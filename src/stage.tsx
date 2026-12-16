import React, { useLayoutEffect } from 'react';
import {
  canvas,
  cell,
  clamp,
  col,
  composite,
  current,
  erase,
  flood,
  forget,
  hex,
  line,
  mix,
  nearest,
  pixels,
  rgb,
  type Doc,
  type Layer,
} from './engine';
import { at, frameTotal, mapFrames, type Cel } from './animation';
import { frameCanvas, lightTable, onionImage } from './framecache';
import { lightTableSettings } from './lighttable';
import { shiftPixels } from './groups';
import { onionSettings } from './onion';
import { pausePlayback } from './player';
import { acrossRange, rangeFrames } from './rangeedit';
import {
  commit,
  doc,
  editable,
  editPixels,
  notify,
  preview,
  render,
  sel,
  select,
  set,
  target,
  ui,
  undoClick,
} from './session';
import { mirror } from './symmetry';
import { MapPainter } from './mapview';
import {
  emptyBrush,
  fillCells,
  freeTiles,
  grid,
  growRows,
  inGrid,
  mapOn,
  mapSize,
  moveCells,
  orientOf,
  ORIENT_NAMES,
  ref,
  refX,
  refY,
  source,
  stamp,
  strokeOverrides,
  tileOf,
  turnBrush,
  usage,
  EMPTY,
  type Brush,
  type Turn,
} from './tilemap';
import { SymmetryGuide } from './symmetryguide';
import { ramps, shade, shadeSteps, wrap, wrapFlood } from './tools';
import {
  curve,
  dabColor,
  dabOf,
  paintDab,
  patternOf,
  patternOn,
  placeTip,
  random,
  settingsOf,
  spacingOf,
  anchorOf,
  PATTERN_TOOLS,
  type Placed,
} from './brushes';
import { TransformBox } from './transformbox';
import { paintTerrain, terrainMisses, terrainRegion } from './terrain';
import { chosenSet, chosenTerrain, endMarking, markAt, TerrainMarks, terrainShown } from './terrainui';
export let execute: (cmd: string) => void;
export function commands(fn) {
  execute = fn;
}
let clickCandidate: any;
let stage: HTMLDivElement,
  art: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  onion: HTMLCanvasElement,
  drag: any,
  space = false,
  timer,
  gesture: any,
  frame = 0;
const fingers = new Map<number, number[]>();
export const region = () => (ui.isolated == null ? [0, 0, doc.w, doc.h] : cell(doc.sheet, ui.isolated));
/** Map view: the stage shows and edits the tile map instead of the tileset. */
export const mapView = () => ui.view === 'Map' && mapOn(doc);
/** What the stage shows: the map in Map view, otherwise the sheet or the isolated cell. */
export const area = () => (mapView() ? [0, 0, ...mapSize(doc.tilemap!)] : region());
export function fit() {
  let [, , w, h] = area(),
    s = Math.min((stage.clientWidth - 64) / w, (stage.clientHeight - 60) / h);
  set({ ox: 0, oy: 0, angle: 0, zoom: s >= 1 ? Math.floor(s) : Math.max(0.025, s) });
}
export function coords(x, y) {
  let b = stage.getBoundingClientRect(),
    u = x - b.x - b.width / 2 - ui.ox,
    v = y - b.y - b.height / 2 - ui.oy,
    a = (-ui.angle * Math.PI) / 180,
    [l, t, w, h] = area();
  return [
    l + w / 2 + (u * Math.cos(a) - v * Math.sin(a)) / ui.zoom,
    t + h / 2 + (v * Math.cos(a) + u * Math.sin(a)) / ui.zoom,
  ];
}
export function zoom(z: number, x?: number, y?: number) {
  z = clamp(z, 0.02, 128);
  if (x != null) {
    let b = stage.getBoundingClientRect(),
      k = 1 - z / ui.zoom;
    ui.ox += (x - b.left - b.width / 2 - ui.ox) * k;
    ui.oy += (y - b.top - b.height / 2 - ui.oy) * k;
  }
  set({ zoom: z });
}
export function isolate(i: number | null) {
  ui.isolated = i;
  select();
  fit();
}
export function redraw() {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
}
let last,
  oldArt,
  shown: any[] = [],
  ghosts: any[] = [];
// Onion skins, or the overlaid light table, sit under the artwork in their own canvas and
// never reach exports. They are composed again only when the document, the settings or the
// canvas change. The light table takes the canvas while it is on.
function drawOnion() {
  if (!onion) return;
  const raw = ui.opts.onion,
    light = ui.opts.lightTable,
    off = ui.playing || !!ui.previewImage,
    inputs = [onion, doc, raw, light, off, onion.width, onion.height];
  if (inputs.every((v, i) => v === ghosts[i])) return;
  const o = onionSettings(raw),
    lt = lightTableSettings(light),
    { key, image } = lt.on
      ? lightTable(doc, off ? { ...lt, on: false } : lt)
      : onionImage(doc, off ? { ...o, on: false } : o),
    same = inputs.every((v, i) => (i >= 1 && i <= 4) || v === ghosts[i]) && key === ghosts[7];
  ghosts = [...inputs, key];
  if (same) return;
  const g = onion.getContext('2d')!;
  g.clearRect(0, 0, onion.width, onion.height);
  if (image && image.width === onion.width && image.height === onion.height) g.putImageData(image, 0, 0);
}
// Selection, color highlight and mask overlays are built as one image and only when
// their inputs change, instead of one fillRect per pixel on every frame.
function drawOverlay() {
  let { w, h } = doc,
    mask = ui.mask ? current(doc).mask : null,
    key = [overlay, sel, ui.hover, mask, ui.hover ? doc.layers : null, w, h];
  // Mask strokes edit the mask array in place, so redraw while one is in progress.
  if (key.every((v, i) => v === shown[i]) && !(drag && mask)) return;
  shown = key;
  let g = overlay.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!sel && !ui.hover && !mask) return;
  let out = new Uint32Array(w * h),
    match = ui.hover ? col(ui.hover) & 0xffffff : null,
    hit: Uint8Array;
  if (ui.hover) {
    hit = new Uint8Array(w * h);
    for (let l of doc.layers)
      for (let i = 0; i < l.p.length; i++) if (l.p[i] >>> 24 && (l.p[i] & 0xffffff) === match) hit[i] = 1;
  }
  const tint = rgb(182, 160, 255, 84),
    dim = rgb(10, 10, 20, 166),
    red = rgb(255, 64, 116, 136);
  for (let i = 0; i < out.length; i++) {
    if (hit && !hit[i]) out[i] = dim;
    else if (sel?.[i]) out[i] = tint;
    if (mask && !mask[i]) out[i] = red;
  }
  g.putImageData(new ImageData(new Uint8ClampedArray(out.buffer), w, h), 0, 0);
}
// Tileset projects. In Map view the tileset is composed off screen and the map drawn from
// it; in Tileset view the map is drawn from the stage for the Preview window. Either way the
// other view and the Tiles panel follow every stroke.
const sheet = document.createElement('canvas'),
  stagePainter = new MapPainter(),
  previewPainter = new MapPainter();
let sheetKey: any[] = [],
  forceMap = false;
const FREEHAND = ['Pencil', 'Brush', 'Eraser'];
const looks = (d: Doc) => [d.layers, d.variant, d.variants, d.hidden, d.groups, d.w, d.h];
function mirrorTiles(src: HTMLCanvasElement) {
  for (const c of document.querySelectorAll<HTMLCanvasElement>('canvas.tilesheet')) {
    if (c.width !== src.width || c.height !== src.height) {
      c.width = src.width;
      c.height = src.height;
    }
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(src, 0, 0);
  }
}
function drawMap() {
  const tm = doc.tilemap!,
    key = looks(doc),
    linked = drag?.map && drag.linked;
  let damage: number[] | 'all' | null = forceMap ? 'all' : null;
  forceMap = false;
  if (sheet.width !== doc.w || sheet.height !== doc.h) {
    sheet.width = doc.w;
    sheet.height = doc.h;
    sheetKey = [];
  }
  const changed = !key.every((v, i) => v === sheetKey[i]);
  if (changed || linked) {
    const part = linked && !changed ? drag.damage : null;
    // Shapes repaint the whole layer on every move; freehand strokes report their damage.
    if (changed || part || !FREEHAND.includes(drag.tool)) {
      composite(doc, sheet, part || undefined);
      damage = part ? part.slice() : 'all';
    }
    if (linked) drag.damage = null;
    sheetKey = key;
  }
  stagePainter.draw(art, sheet, tm, damage);
  // An unlinked stroke paints map pixels that become overrides when it ends.
  if (drag?.map && drag.linked === false) {
    const [mw, mh] = mapSize(tm),
      [x, y, r, b] = drag.damage || [0, 0, mw, mh],
      l = clamp(x, 0, mw),
      t = clamp(y, 0, mh);
    drag.img ??= new ImageData(new Uint8ClampedArray(drag.p.buffer), mw, mh);
    if (clamp(r, 0, mw) > l && clamp(b, 0, mh) > t)
      art.getContext('2d')!.putImageData(drag.img, 0, 0, l, t, clamp(r, 0, mw) - l, clamp(b, 0, mh) - t);
    drag.damage = null;
  }
  const other = document.querySelector<HTMLCanvasElement>('#othermini');
  if (other) {
    if (other.width !== sheet.width || other.height !== sheet.height) {
      other.width = sheet.width;
      other.height = sheet.height;
    }
    const g = other.getContext('2d')!;
    g.clearRect(0, 0, other.width, other.height);
    g.drawImage(sheet, 0, 0);
  }
  mirrorTiles(sheet);
}
function draw() {
  if (!art || !doc) return;
  if (mapView()) return drawMap();
  let painted: number[] | 'all' | null = null;
  if (last !== doc || drag || oldArt !== art) {
    painted = drag?.damage ? drag.damage.slice() : 'all';
    composite(doc, art, drag?.damage);
    if (drag) drag.damage = null;
    last = doc;
    oldArt = art;
  }
  if (mapOn(doc)) {
    const other = document.querySelector<HTMLCanvasElement>('#othermini');
    if (other) previewPainter.draw(other, art, doc.tilemap!, painted);
    mirrorTiles(art);
  }
  let { w, h } = doc;
  drawOverlay();
  drawOnion();
  // The Preview player draws its own frames unless it mirrors the canvas.
  let mini = document.querySelector<HTMLCanvasElement>('#mini[data-live]');
  if (mini) {
    let ctx = mini.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(art, 0, 0);
  }
}
export function pick(x, y) {
  const [, , w, h] = area();
  if (x >= 0 && y >= 0 && x < w && y < h) {
    let [r, g, b, a] = art.getContext('2d').getImageData(x, y, 1, 1).data;
    if (a) set({ fg: hex(rgb(r, g, b)), chosen: [] });
  }
}
function inside(x, y) {
  let [l, t, w, h] = region();
  return x >= l && y >= t && x < l + w && y < t + h;
}
/** The brush of one stroke: settings, dabs and pattern, fixed when the stroke starts. */
type StrokeBrush = {
  s: ReturnType<typeof settingsOf>;
  /** The Pencil and filled shapes paint the plain tip without dynamics. */
  plain: boolean;
  seed: number;
  rand: () => number;
  cache: Map<string, Placed>;
  last: number[] | null;
  /** Pixels between dabs. */
  gap: number;
  own: boolean;
  ramp: number[] | null;
  other: number;
  pattern: ReturnType<typeof patternOf>;
  gaps: boolean;
  gapColor: number;
};
function strokeBrush(tool: string, button: number): StrokeBrush {
  const s = settingsOf(ui),
    plain = tool === 'Pencil' || (['Rectangle', 'Ellipse'].includes(tool) && !!ui.filled),
    seed = (Math.random() * 4294967296) >>> 0,
    c = col(button === 2 ? ui.bg : ui.fg) & 0xffffff;
  return {
    s,
    plain,
    seed,
    rand: random(seed),
    cache: new Map(),
    last: null,
    gap: plain ? Math.max(1, s.spacing) : spacingOf(s),
    own: !!s.tip && s.colors === 'Own',
    ramp: s.colorJitter ? ramps(doc.palette).find((r) => r.includes(c)) || null : null,
    other: col(button === 2 ? ui.fg : ui.bg),
    pattern: PATTERN_TOOLS.includes(tool) ? patternOf(s) : null,
    gaps: s.patternGaps,
    gapColor: col(ui.bg),
  };
}
function apply(x: number, y: number, pressure: number) {
  const {
      start: [a, b],
      p,
      base,
      tool,
      c,
      original,
      path,
    } = drag,
    { w, h, indexed } = base,
    L = current(base),
    // Map strokes find their pixel through drag.locate: a tile pixel when linked, a map
    // pixel when unlinked. The selection and alpha lock belong to the tileset only.
    locate: ((x: number, y: number) => number) | null = drag.locate || null,
    W = drag.W || w,
    lockAlpha = L.alpha && drag.linked !== false,
    index = (x: number, y: number) => (locate ? locate(x, y) : inside(x, y) ? y * w + x : -1);
  // Fill and Gradient paint at the brush opacity; tips get theirs from each dab.
  const B = drag.brush as StrokeBrush,
    alpha = (ui.opacity / 100) * (ui.pressureOpacity ? curve(pressure, ui.curve) : 1),
    thin = (B.plain || !B.s.tip) && B.s.size === 1 && !B.s.sizeJitter;
  // A pixel and its symmetry copies. Tiling wraps strokes, shapes and brush footprints
  // within the sheet or isolated cell, before and after mirroring.
  const spots = (x: number, y: number) => {
    if (drag.wrap) [x, y] = wrap(x, y, drag.wrap);
    if (!drag.sym) return [[x, y]];
    const out = drag.sym(x, y, drag.wrap ? null : [0, 0, w, h]);
    return drag.wrap ? out.map(([u, v]) => wrap(u, v, drag.wrap)) : out;
  };
  const paint = (x, y, v = c, opacity = alpha) => {
    for (const [u, t] of spots(x, y)) put(u, t, v, opacity);
  };
  const put = (x, y, v, opacity) => {
    const i = index(x, y);
    if (i < 0) return;
    let old = original[i];
    if ((!locate && sel && !sel[i]) || (lockAlpha && !(old >>> 24))) return;
    if (locate) {
      x = i % W;
      y = (i / W) | 0;
    }
    // Patterns line up with the pixels written: the canvas, or tiles on a linked map stroke.
    if (B.pattern && !patternOn(B.pattern, x, y)) {
      if (!B.gaps || tool === 'Eraser' || drag.ramp) return;
      v = B.gapColor;
    }
    // Within one stroke each pixel keeps its strongest coverage. Overlapping dabs
    // never fade earlier, stronger dabs (soft brushes, pressure, low opacity).
    if (opacity < drag.cover[i]) return;
    drag.cover[i] = opacity;
    if (['Pencil', 'Eraser', 'Brush'].includes(tool)) {
      let a = drag.damage || (drag.damage = [x, y, x + 1, y + 1]);
      a[0] = Math.min(x - 2, a[0]);
      a[1] = Math.min(y - 2, a[1]);
      a[2] = Math.max(x + 3, a[2]);
      a[3] = Math.max(y + 3, a[3]);
    }
    // Shading ink steps the original color along its ramp, so each pixel moves once a stroke.
    if (drag.ramp) {
      if (opacity > 0) p[i] = shade(old, drag.ramp);
      return;
    }
    if (tool === 'Eraser') {
      if (!lockAlpha) p[i] = erase(old, opacity);
      return;
    }
    if (ui.mask) v = 0xffffffff;
    let t = lockAlpha ? (old >>> 24) / 255 : opacity + ((old >>> 24) / 255) * (1 - opacity),
      n = opacity >= 1 ? v : mix(old, v, lockAlpha ? opacity : opacity / (t || 1));
    if (indexed) n = nearest(n, drag.palette);
    p[i] = (n & 0xffffff) | (Math.round(t * 255) << 24);
  };
  // One dab of the brush. dir is the stroke direction in degrees for Follow angles.
  function brush(x: number, y: number, dir = 0, plain = B.plain) {
    const d = dabOf(B.s, B.rand, dir, pressure, plain),
      color = d.step ? dabColor(c, B.other, d.step, B.ramp) : c,
      own = B.own && !plain;
    B.last = [x, y];
    paintDab(B.s, d, x, y, B.cache, (u, v, tc, a) => paint(u, v, own ? tc : color, a), plain);
  }
  // Outlines place dabs apart by the brush spacing, in drawing order.
  const stamp = (u: number, v: number) => {
    const l = B.last;
    if (l && Math.hypot(u - l[0], v - l[1]) < B.gap) return;
    brush(u, v, l ? (Math.atan2(v - l[1], u - l[0]) * 180) / Math.PI : 0);
  };
  // Filled shapes use the plain tip.
  const fillStamp = (u: number, v: number) => brush(u, v, 0, true);
  let left = Math.min(a, x),
    top = Math.min(b, y),
    rw = Math.abs(x - a),
    rh = Math.abs(y - b);
  if (['Marquee', 'Oval select', 'Lasso', 'Polygon select', 'Crop'].includes(tool)) {
    if (tool === 'Lasso' || tool === 'Polygon select') {
      let m = canvas(w, h),
        g = m.getContext('2d');
      g.fillStyle = 'white';
      path.push([x, y]);
      for (let [u, v] of path) g.lineTo(u + 0.5, v + 0.5);
      g.closePath();
      g.fill();
      select(Uint8Array.from(pixels(m), (v, i) => (inside(i % w, (i / w) | 0) && v >>> 24 > 120 ? 1 : 0)));
      return;
    }
    // Rectangles and ovals are computed directly, without an offscreen canvas per move.
    let m = new Uint8Array(w * h),
      cx = left + (rw + 1) / 2,
      cy = top + (rh + 1) / 2,
      ax = (rw + 1) / 2,
      ay = (rh + 1) / 2;
    for (let v = Math.max(0, top); v <= Math.min(h - 1, top + rh); v++)
      for (let u = Math.max(0, left); u <= Math.min(w - 1, left + rw); u++)
        if (
          inside(u, v) &&
          (tool !== 'Oval select' || ((u + 0.5 - cx) / ax) ** 2 + ((v + 0.5 - cy) / ay) ** 2 <= 1)
        )
          m[v * w + u] = 1;
    select(m);
    return;
  }
  if (['Pencil', 'Brush', 'Eraser'].includes(tool)) {
    line(drag.prev[0], drag.prev[1], x, y, (u, v) => {
      let z = path.at(-1),
        q = path.at(-2);
      if (z && Math.hypot(z[0] - u, z[1] - v) < B.gap) return;
      if (
        ui.perfect &&
        thin &&
        q &&
        Math.abs(q[0] - u) === 1 &&
        Math.abs(q[1] - v) === 1 &&
        Math.abs(q[0] - z[0]) + Math.abs(q[1] - z[1]) === 1 &&
        Math.abs(z[0] - u) + Math.abs(z[1] - v) === 1
      ) {
        // The corner pixel goes back to its original color in every symmetry copy.
        for (const [zx, zy] of spots(z[0], z[1])) {
          const i = index(zx, zy);
          if (i < 0) continue;
          p[i] = original[i];
          drag.cover[i] = 0;
        }
        path.pop();
      }
      brush(u, v, z ? (Math.atan2(v - z[1], u - z[0]) * 180) / Math.PI : 0);
      path.push([u, v]);
    });
  } else {
    // A fill depends only on its start point, so it runs once per gesture.
    if (['Fill', 'Wand', 'Select color'].includes(tool) && drag.filled) return;
    drag.filled = true;
    p.set(original);
    drag.cover.fill(0);
    // Shapes are drawn again on every move from the same seed, so random dabs hold still.
    B.rand = random(B.seed);
    B.last = null;
    if (tool === 'Fill' || tool === 'Wand' || tool === 'Select color') {
      const fill = (a: number, b: number) =>
        tool === 'Fill' && drag.wrap && !ui.global
          ? wrapFlood(original, w, drag.wrap, b * w + a, ui.tol, sel)
          : flood(
              original,
              w,
              b * w + a,
              ui.tol,
              ui.global || tool === 'Select color',
              tool === 'Fill' ? sel : null,
            );
      // With symmetry, a fill starts from the start point and each of its mirrored copies.
      let m = fill(a, b);
      if (tool === 'Fill' && drag.sym)
        for (const [u, t] of spots(a, b).slice(1))
          if (inside(u, t) && !m[t * w + u]) fill(u, t).forEach((v, i) => v && (m[i] = 1));
      m.forEach((v, i) => {
        if (v && !inside(i % w, (i / w) | 0)) m[i] = 0;
      });
      if (tool !== 'Fill') {
        select(m);
        return;
      }
      m.forEach((v, i) => {
        if (v) put(i % w, (i / w) | 0, c, alpha);
      });
    }
    if (tool === 'Move') {
      let dx = x - a,
        dy = y - b,
        m = drag.selection,
        next = shiftPixels(p, original, w, dx, dy, m, inside);
      // The other layers of a selected group or multi-selection move along.
      for (const e of drag.extra) {
        e.p.set(e.original);
        shiftPixels(e.p, e.original, w, dx, dy, m, inside);
        forget(e.id);
      }
      if (next) select(next);
    }
    if (tool === 'Gradient') {
      let dx = x - a,
        dy = y - b;
      for (let i = 0; i < p.length; i++) {
        let u = i % w,
          v = (i / w) | 0,
          t = clamp(((u - a) * dx + (v - b) * dy) / (dx * dx + dy * dy || 1));
        paint(
          u,
          v,
          mix(
            c,
            col(ui.bg),
            ui.pattern && ui.pattern !== 'None'
              ? clamp(Math.round(t * 5 + (((u + v) % 2) - 0.5) * 0.65) / 5)
              : t,
          ),
        );
      }
    }
    if (tool === 'Line') line(a, b, x, ui.iso ? b + Math.sign(y - b) * Math.round(rw / 2) : y, stamp);
    if (tool === 'Rectangle') {
      if (ui.filled) for (let j = top; j <= top + rh; j++) line(left, j, left + rw, j, fillStamp);
      else {
        // Around the edge in one direction, so spacing and Follow angles run along it.
        line(left, top, left + rw, top, stamp);
        line(left + rw, top, left + rw, top + rh, stamp);
        line(left + rw, top + rh, left, top + rh, stamp);
        line(left, top + rh, left, top, stamp);
      }
    }
    if (tool === 'Ellipse') {
      let n = Math.ceil(Math.PI * (rw + rh + 1));
      for (let i = 0; i < n; i++) {
        let t = (i * 2 * Math.PI) / n,
          u = Math.round(left + (rw * (1 + Math.cos(t))) / 2),
          v = Math.round(top + (rh * (1 + Math.sin(t))) / 2);
        if (ui.filled) line(u, v, left + rw * 1 - u + left, v, fillStamp);
        else stamp(u, v);
      }
    }
    if (tool === 'Polygon') {
      let n = ui.sides || 5,
        pt = (i) => [
          Math.round(
            a + (x - a) * Math.cos((i * 2 * Math.PI) / n) - (y - b) * Math.sin((i * 2 * Math.PI) / n),
          ),
          Math.round(
            b + (x - a) * Math.sin((i * 2 * Math.PI) / n) + (y - b) * Math.cos((i * 2 * Math.PI) / n),
          ),
        ];
      for (let i = 0; i < n; i++) {
        let [u, v] = pt(i),
          [s, t] = pt(i + 1);
        line(u, v, s, t, stamp);
      }
    }
  }
  drag.prev = [x, y];
  // Linked strokes give new tiles to empty cells as they reach them.
  if (drag.claimed && drag.cells !== doc.tilemap?.cells)
    preview({ ...doc, tilemap: { ...doc.tilemap!, cells: drag.cells } });
  redraw();
}
/**
 * Moves the active layer (its mask while editing one) and any other selected layers by
 * dx, dy in every selected frame, inside the sheet or isolated cell. m limits the move to
 * selected pixels. Null when edits apply to the current frame only.
 */
function moveAcross(base: Doc, dx: number, dy: number, m: Uint8Array | null, frames?: number[]) {
  if (!dx && !dy) return null;
  const w = base.w,
    mask = ui.mask && !!current(base).mask,
    ids = [base.active, ...(mask ? [] : (ui.multi || []).filter((id: string) => id !== base.active))],
    shift = (p: Uint32Array) => {
      const out = p.slice();
      shiftPixels(out, p, w, dx, dy, m, inside);
      return out;
    },
    fn = (c: Cel, l: Layer): Cel =>
      l.id !== base.active || !mask ? { ...c, p: shift(c.p) } : c.mask ? { ...c, mask: shift(c.mask) } : c;
  return frames ? mapFrames(base, at(base).a, frames, ids, fn) : acrossRange(base, ids, fn);
}
/**
 * Arrow keys with the Move tool move the layer's pixels, or the selected ones with the
 * selection, by 1 pixel or 10 with Shift. Consecutive nudges are one undo step. With
 * several frames selected every selected frame moves. False when the key is not a nudge.
 */
export function nudgeMove(key: string, big: boolean) {
  if (ui.tool !== 'Move' || drag || ui.xf || !doc) return false;
  const n = big ? 10 : 1,
    [dx, dy] = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[key] || [0, 0];
  if (!dx && !dy) return false;
  if (!editable()) return true;
  if (current(doc).locked) {
    notify('Layer locked');
    return true;
  }
  pausePlayback();
  const { w, h } = doc,
    next = moveAcross(doc, dx, dy, sel, rangeFrames() || [at(doc).f])!,
    // The outline moves with the pixels, keeping only the part still inside.
    moved = sel && shiftPixels(new Uint32Array(w * h), new Uint32Array(w * h), w, dx, dy, sel, inside);
  commit('Move', next, doc, moved?.some(Boolean) ? moved : null, 'nudge-move');
  return true;
}
function cancel() {
  ui.xf?.abort();
  if (drag?.map) forceMap = true;
  if (drag?.base) {
    preview(drag.base);
    select(drag.selection);
  }
  drag = null;
  clearTimeout(timer);
}
function pinch() {
  let [a, b] = [...fingers.values()];
  return {
    x: (a[0] + b[0]) / 2,
    y: (a[1] + b[1]) / 2,
    d: Math.hypot(a[0] - b[0], a[1] - b[1]),
    r: Math.atan2(b[1] - a[1], b[0] - a[0]),
  };
}
// A quick two-finger horizontal swipe in Canvas mode, without pinching, steps frames.
function swiped(g) {
  if (ui.mode !== 'Canvas' || g.n !== 2 || !g.end || Date.now() - g.time > 600) return false;
  if (!doc.animations || doc.animations[at(doc).a].frames.length < 2 || frameTotal(doc) < 2) return false;
  const dx = g.end.x - g.start.x,
    dy = g.end.y - g.start.y;
  return (
    Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) * 0.5 && Math.abs(g.end.d / (g.start.d || 1) - 1) < 0.2
  );
}
// ---------------------------------------------------------------------------
// Map view gestures

export const TILE_TOOLS = ['Tile stamp', 'Tile erase', 'Tile fill', 'Tile pick', 'Cell select'];
/** Pixel tools that paint on the map. The rest work on the whole tileset only. */
export const MAP_PIXEL_TOOLS = ['Pencil', 'Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon'];
/** The brush the tile tools place: the picked tile or stamp, else the first tile. */
export function tileBrush(): Brush {
  const b = ui.tileBrush as Brush | undefined;
  return b && b.cells.length === b.w * b.h ? b : { w: 1, h: 1, cells: [0] };
}
/** Tools whose brush X, Y, Z and Shift+Z flip and turn in Map view. */
export const ORIENT_TOOLS = ['Tile stamp', 'Tile fill'];
export const orienting = () => mapView() && ORIENT_TOOLS.includes(ui.tool);
/** Flips or turns the brush the tile tools place, with each tile in it. */
export function turnTiles(t: Turn) {
  set({ tileBrush: turnBrush(tileBrush(), t) });
  const o = orientOf(ui.tileBrush.cells.find((c: number) => c >= 0) ?? 0);
  if (ui.tileBrush.w * ui.tileBrush.h === 1) notify(ORIENT_NAMES[o] || 'Upright');
}
/** Painting is linked unless switched off; Shift turns it around for one stroke. */
export const linkedPainting = (shift = false) => !ui.unlinked !== shift;
const cellAt = (x: number, y: number) => {
  const tm = doc.tilemap!,
    s = tm.size;
  if (x < 0 || y < 0 || x >= tm.cols * s || y >= tm.rows * s) return null;
  const cx = Math.floor(x / s),
    cy = Math.floor(y / s);
  return { cx, cy, i: cy * tm.cols + cx };
};
function mapDown(e, a: number, b: number, tool: string) {
  const tm = doc.tilemap!,
    hit = cellAt(a, b);
  if (e.altKey && TILE_TOOLS.includes(ui.tool)) tool = 'Tile pick';
  if (!hit && tool !== 'Cell select') return;
  if (tool === 'Eyedropper') return pick(a, b);
  if (tool === 'Tile pick') {
    const r = tm.cells[hit.i];
    if (r === EMPTY) return notify('Empty cell');
    set({ tileBrush: { w: 1, h: 1, cells: [r] }, tool: 'Tile stamp' });
    return;
  }
  if (!editable()) return;
  if (tool === 'Cell select') {
    const c = hit || cellAt(clamp(a, 0, tm.cols * tm.size - 1), clamp(b, 0, tm.rows * tm.size - 1));
    const r = ui.cellSel;
    if (r && c.cx >= r[0] && c.cy >= r[1] && c.cx < r[0] + r[2] && c.cy < r[1] + r[3])
      drag = { map: true, tool: 'Cell move', base: doc, start: [c.cx, c.cy], rect: r };
    else {
      drag = { map: true, tool, start: [c.cx, c.cy] };
      set({ cellSel: [c.cx, c.cy, 1, 1] });
    }
    return;
  }
  if (tool === 'Terrain' || tool === 'Terrain fill') {
    const [, k] = chosenSet();
    if (k < 0) return notify('Add a terrain set first · Tiles panel → Terrain');
    pausePlayback();
    const t = e.button === 2 ? 0 : chosenTerrain(tm.terrains![k]);
    if (tool === 'Terrain fill') {
      const region = terrainRegion(tm, k, hit.cx, hit.cy);
      if (!region.length) return notify('Terrain fill starts on terrain or an empty cell');
      drag = { map: true, tool, base: doc };
      preview({ ...doc, tilemap: paintTerrain(tm, k, region, t) });
      return;
    }
    drag = { map: true, tool, base: doc, k, t, painted: new Set<number>() };
    mapTerrain(hit.i);
    return;
  }
  if (['Tile stamp', 'Tile erase', 'Tile fill'].includes(tool)) {
    pausePlayback();
    drag = { map: true, tool, base: doc, start: [hit.cx, hit.cy], at: null };
    mapTiles(hit.cx, hit.cy);
    return;
  }
  if (!MAP_PIXEL_TOOLS.includes(tool))
    return notify(tool + ' works in Tileset view · on the map use the tile tools or a brush');
  const linked = linkedPainting(e.shiftKey);
  if (linked && current(doc).locked) return notify('Layer locked');
  pausePlayback();
  ui.mask = false;
  const common = {
    map: true,
    linked,
    tool,
    pen: e.pointerType === 'pen',
    start: [a, b],
    prev: [a, b],
    selection: sel,
    c: col(e.button === 2 ? ui.bg : ui.fg),
    brush: strokeBrush(tool, e.button),
    path: [],
    palette: doc.palette.map(col),
    wrap: null,
    sym: null,
    extra: [],
    ramp:
      ui.shade && ['Pencil', 'Brush'].includes(tool)
        ? shadeSteps(doc.palette, e.button === 2 ? -1 : 1)
        : null,
  };
  const s = tm.size,
    [mw] = mapSize(tm);
  if (linked) {
    // A stroke that reaches empty cells gives each a free tile. With none left, a row of
    // tiles is ready; it is dropped again when the stroke gives out no tile.
    let work = doc,
      free = freeTiles(doc),
      grew = false;
    if (!free.length && tm.cells.includes(EMPTY))
      try {
        work = growRows(doc, 1);
        free = freeTiles(work);
        grew = true;
      } catch {}
    const original = current(work).p,
      p = original.slice(),
      W = work.w;
    drag = {
      ...common,
      base: doc,
      work,
      grew,
      free,
      cells: tm.cells,
      claimed: false,
      p,
      original,
      W,
      cover: new Float32Array(p.length),
      locate: (x: number, y: number) => {
        const c = cellAt(x, y);
        if (!c) return -1;
        let r = drag.cells[c.i];
        if (r === EMPTY) {
          r = drag.free.shift();
          if (r == null) {
            drag.full = true;
            return -1;
          }
          drag.cells = drag.cells.slice();
          drag.cells[c.i] = r;
          drag.claimed = true;
        }
        if (!inGrid(work, tileOf(r))) return -1;
        // A flipped or turned cell edits its tile where the stroke shows on the map.
        const [u, v] = source(orientOf(r), s, x % s, y % s);
        return (refY(r) * s + v) * W + refX(r) * s + u;
      },
    };
    preview(editPixels(work, p));
  } else {
    // Unlinked: paint the map as shown, then keep what changed as overrides.
    const original = pixels(art),
      p = original.slice();
    drag = {
      ...common,
      base: doc,
      p,
      original,
      W: mw,
      cover: new Float32Array(p.length),
      locate: (x: number, y: number) => {
        const c = cellAt(x, y);
        return c && tm.cells[c.i] !== EMPTY ? y * mw + x : -1;
      },
    };
  }
  apply(a, b, e.pointerType === 'pen' ? e.pressure : 1);
}
/** Terrain tool: paints the cells of the drag so far over the map it started on. */
function mapTerrain(i: number) {
  const g = drag;
  if (g.painted.has(i)) return;
  g.painted.add(i);
  preview({ ...g.base, tilemap: paintTerrain(g.base.tilemap, g.k, [...g.painted], g.t) });
}
/** Tile tools: place, erase or fill at a cell. Bigger brushes step by their own size. */
function mapTiles(cx: number, cy: number) {
  const g = drag,
    b = g.tool === 'Tile erase' ? emptyBrush(1, 1) : tileBrush(),
    x = g.tool === 'Tile fill' ? cx : g.start[0] + Math.floor((cx - g.start[0]) / b.w) * b.w,
    y = g.tool === 'Tile fill' ? cy : g.start[1] + Math.floor((cy - g.start[1]) / b.h) * b.h;
  if (g.at && g.at[0] === x && g.at[1] === y) return;
  g.at = [x, y];
  const tm = doc.tilemap!;
  if (x < 0 || y < 0 || x >= tm.cols || y >= tm.rows) return;
  const next = g.tool === 'Tile fill' ? fillCells(tm, x, y, b) : stamp(tm, x, y, b);
  if (next !== tm) preview({ ...doc, tilemap: next });
}
function mapMove(x: number, y: number, pressure: number) {
  const tm = doc.tilemap!,
    s = tm.size;
  if (drag.tool === 'Terrain') {
    const c = cellAt(clamp(x, 0, tm.cols * s - 1), clamp(y, 0, tm.rows * s - 1));
    if (c) mapTerrain(c.i);
    return;
  }
  if (drag.tool === 'Terrain fill') return;
  if (drag.tool === 'Cell select' || drag.tool === 'Cell move' || drag.tool.startsWith('Tile ')) {
    const cx = clamp(Math.floor(x / s), 0, tm.cols - 1),
      cy = clamp(Math.floor(y / s), 0, tm.rows - 1);
    if (drag.tool === 'Cell select') {
      const [a, b] = drag.start;
      set({ cellSel: [Math.min(a, cx), Math.min(b, cy), Math.abs(cx - a) + 1, Math.abs(cy - b) + 1] });
    } else if (drag.tool === 'Cell move') {
      const dx = cx - drag.start[0],
        dy = cy - drag.start[1],
        r = drag.rect;
      preview({ ...drag.base, tilemap: moveCells(drag.base.tilemap, r, dx, dy) });
      set({ cellSel: [r[0] + dx, r[1] + dy, r[2], r[3]] });
    } else mapTiles(Math.floor(x / s), Math.floor(y / s));
    return;
  }
  const [mw, mh] = mapSize(tm);
  apply(clamp(x, -mw, mw * 2), clamp(y, -mh, mh * 2), pressure);
}
function mapUp(g) {
  const { tool, base } = g;
  if (tool === 'Cell select') return;
  if (tool === 'Cell move' || tool.startsWith('Tile ') || tool.startsWith('Terrain')) {
    if (doc !== base)
      commit(
        {
          'Cell move': 'Move cells',
          'Tile stamp': 'Place tiles',
          'Tile erase': 'Erase tiles',
          Terrain: 'Paint terrain',
          'Terrain fill': 'Fill terrain',
        }[tool] || 'Fill tiles',
        doc,
        base,
      );
    return;
  }
  if (g.linked) {
    // Without new tiles, a row added for them in advance is dropped again.
    let next = doc;
    if (g.grew && !g.claimed) next = editPixels(base, g.p.slice(0, base.w * base.h));
    if (g.full) notify('The tileset is full · empty cells past the last free tile stay empty');
    commit(tool, next, base);
    return;
  }
  const tm = strokeOverrides(base.tilemap, g.original, g.p);
  forceMap = true;
  if (tm !== base.tilemap) commit(tool + ' (unlinked)', { ...base, tilemap: tm }, base);
  else preview(base);
}
const counted = new WeakMap<number[], Map<number, number>>();
/** Status text for the tile or cell under the pointer. */
function tileInfo(x: number, y: number) {
  if (!mapOn(doc)) return '';
  const tm = doc.tilemap!,
    s = tm.size;
  if (mapView()) {
    const c = cellAt(x, y);
    if (!c) return '';
    const r = tm.cells[c.i];
    return (
      '   Cell ' +
      c.cx +
      ', ' +
      c.cy +
      (r >= 0 ? ' · tile ' + refX(r) + ', ' + refY(r) : ' · empty') +
      (ORIENT_NAMES[orientOf(r)] ? ' · ' + ORIENT_NAMES[orientOf(r)] : '') +
      (tm.overrides?.[c.i] ? ' · unlinked' : '') +
      (chosenSet()[1] >= 0 && terrainMisses(tm, chosenSet()[1]).has(c.i) ? ' · no exact terrain tile' : '')
    );
  }
  if (!inside(x, y) || x >= Math.floor(doc.w / s) * s || y >= Math.floor(doc.h / s) * s) return '';
  let n = counted.get(tm.cells);
  if (!n) counted.set(tm.cells, (n = usage(tm)));
  const tx = Math.floor(x / s),
    ty = Math.floor(y / s),
    k = n.get(ref(tx, ty)) || 0;
  return '   Tile ' + tx + ', ' + ty + ' · on the map ' + k + (k === 1 ? ' time' : ' times');
}
/** The hovered cell in Map view, which outlines every cell showing the same tile. */
function hover(x: number, y: number) {
  const i = mapView() ? (cellAt(x, y)?.i ?? null) : null;
  if (i !== (ui.cellHover ?? null)) set({ cellHover: i });
}
function down(e) {
  if (e.button === 2 && ui.opts.rightMenu) return set({ radial: [e.clientX, e.clientY] });
  if (e.pointerType === 'touch' && drag?.pen) return;
  if (e.pointerType === 'pen' && !drag?.pen) {
    cancel();
    gesture = null;
    fingers.clear();
  }
  stage.setPointerCapture(e.pointerId);
  // The canvas takes keyboard focus, so Enter plays instead of pressing the last button used.
  if (document.activeElement !== stage) stage.focus({ preventScroll: true });
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size >= 2) {
      cancel();
      const p = pinch();
      gesture = { ...p, n: fingers.size, time: Date.now(), z: ui.zoom, angle: ui.angle };
      // The start, for telling a quick two-finger swipe (frame stepping) from panning.
      gesture.start = { x: p.x, y: p.y, d: p.d, ox: ui.ox, oy: ui.oy };
      return;
    }
  }
  // The transform box takes presses, except those that pan the view.
  if (ui.xf && !space && e.button !== 1 && !(ui.opts.pencilOnly && e.pointerType === 'touch'))
    return ui.xf.down(e, coords(e.clientX, e.clientY));
  let [a, b] = coords(e.clientX, e.clientY).map(Math.floor),
    tool =
      space || e.button === 1 || (ui.opts.pencilOnly && e.pointerType === 'touch')
        ? 'Hand'
        : e.altKey
          ? 'Eyedropper'
          : ui.tool;
  if (tool === 'Zoom') return zoom(ui.zoom * (e.button === 2 ? 0.5 : 2), e.clientX, e.clientY);
  // Pressing to draw or select pauses playback on the frame shown.
  if (tool !== 'Hand' && tool !== 'Rotate') pausePlayback();
  if (e.pointerType === 'touch')
    timer = setTimeout(() => {
      cancel();
      pick(a, b);
    }, 550);
  if (['Hand', 'Rotate'].includes(tool)) {
    drag = { tool, x: e.clientX, y: e.clientY };
    return;
  }
  if (mapView()) return mapDown(e, a, b, tool);
  // In Tileset view the Terrain tool marks the corners, sides and centers of tiles.
  if (tool === 'Terrain' && mapOn(doc)) {
    if (!editable()) return;
    const [fx, fy] = coords(e.clientX, e.clientY),
      size = doc.tilemap!.size;
    drag = { tool, marking: true };
    markAt(fx / size, fy / size, e.button === 2, true);
    return;
  }
  if (TILE_TOOLS.includes(tool) || tool === 'Terrain fill') return notify(tool + ' works in Map view');
  if (!inside(a, b)) return;
  if (
    doc.sheet.cols * doc.sheet.rows > 1 &&
    clickCandidate &&
    doc === clickCandidate.after &&
    Date.now() - clickCandidate.time < 370 &&
    clickCandidate.x === a &&
    clickCandidate.y === b
  ) {
    let s = doc.sheet;
    for (let i = 0; i < s.rows * s.cols; i++) {
      let [u, v] = cell(s, i);
      if (a >= u && b >= v && a < u + s.cw && b < v + s.ch) {
        undoClick();
        clickCandidate = null;
        clearTimeout(timer);
        return isolate(ui.isolated != null ? null : i);
      }
    }
  }
  clickCandidate = null;
  if (tool === 'Eyedropper') return pick(a, b);
  if (!editable()) return;
  if (
    current(doc).locked &&
    !['Marquee', 'Lasso', 'Oval select', 'Polygon select', 'Wand', 'Select color', 'Crop'].includes(tool)
  )
    return notify('Layer locked');
  if (tool === 'Polygon select') {
    ui.points = [...(ui.points || []), [a, b]];
    if (e.detail < 2 && ui.points.length < 3) return;
  }
  let original = target(),
    p = original.slice();
  drag = {
    base: doc,
    tool,
    p,
    original,
    pen: e.pointerType === 'pen',
    start: [a, b],
    prev: [a, b],
    selection: sel,
    c: col(e.button === 2 ? ui.bg : ui.fg),
    brush: strokeBrush(tool, e.button),
    path: tool === 'Polygon select' ? ui.points.slice() : [],
    palette: doc.palette.map(col),
    cover: new Float32Array(p.length),
    wrap: ui.tiles ? region() : null,
    // Shading ink: left button or pen goes one step lighter, right button one step darker.
    ramp:
      ui.shade && ['Pencil', 'Brush'].includes(tool) && !(ui.mask && current(doc).mask)
        ? shadeSteps(doc.palette, e.button === 2 ? -1 : 1)
        : null,
    // Symmetry copies, for layers with drawing assist on.
    sym:
      doc.symmetry?.on &&
      current(doc).assist &&
      ['Pencil', 'Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon', 'Fill'].includes(tool)
        ? mirror(doc.symmetry, region())
        : null,
  };
  if (tool !== 'Polygon select') ui.points = [];
  drag.extra =
    tool === 'Move' && !ui.mask
      ? doc.layers
          .filter((l) => l.id !== doc.active && !l.locked && ui.multi?.includes(l.id))
          .map((l) => ({ id: l.id, original: l.p, p: l.p.slice() }))
      : [];
  const moving = new Map<string, Uint32Array>(drag.extra.map((e) => [e.id, e.p])),
    next = editPixels(doc, p);
  preview({
    ...next,
    layers: next.layers.map((l) => (moving.has(l.id) ? { ...l, p: moving.get(l.id) } : l)),
  });
  apply(a, b, e.pointerType === 'pen' ? e.pressure : 1);
}
// The tip's silhouette under the pointer, at the brush's scale, angle and flips.
let ghostCache: { key: string; g: Placed & { url: string } } | null = null;
function tipGhost() {
  const s = settingsOf(ui),
    key = [
      s.scale,
      s.angleMode === 'Fixed' ? s.angle : 0,
      s.angleSteps,
      s.flipX,
      s.flipY,
      String(s.anchor),
    ].join();
  if (ghostCache && ghostCache.key === key && ui.tip === ghostTip) return ghostCache.g;
  ghostTip = ui.tip;
  const t = placeTip(
      s.tip!,
      anchorOf(s, s.tip!),
      s.scale,
      s.angleMode === 'Fixed' ? s.angle : 0,
      s.flipX,
      s.flipY,
    ),
    c = canvas(t.w, t.h),
    g = c.getContext('2d')!,
    img = g.createImageData(t.w, t.h),
    px = new Uint32Array(img.data.buffer);
  // A faint light fill with a dark edge reads on both light and dark artwork.
  for (let i = 0; i < t.p.length; i++)
    if (t.p[i] >>> 24) {
      const x = i % t.w,
        y = (i / t.w) | 0,
        edge = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ].some(([u, v]) => {
          const X = x + u,
            Y = y + v;
          return X < 0 || Y < 0 || X >= t.w || Y >= t.h || !(t.p[Y * t.w + X] >>> 24);
        });
      px[i] = edge ? 0x99202020 : 0x59ffffff;
    }
  g.putImageData(img, 0, 0);
  ghostCache = { key, g: { ...t, url: c.toDataURL() } };
  return ghostCache.g;
}
let ghostTip: any = null;
function move(e) {
  let [x, y] = coords(e.clientX, e.clientY).map(Math.floor);
  let pos = document.getElementById('coords'),
    shown = mapView() ? !!cellAt(x, y) : inside(x, y);
  if (pos) pos.textContent = shown ? 'X ' + x + '   Y ' + y + tileInfo(x, y) : '—';
  hover(x, y);
  let cursor = document.getElementById('cursor');
  if (cursor) {
    let [l, t] = area(),
      s = ui.size,
      ghost = shown && ui.tip && ['Brush', 'Eraser'].includes(ui.tool) ? tipGhost() : null;
    cursor.style.cssText = ghost
      ? 'left:' +
        (x - l - ghost.ax) * ui.zoom +
        'px;top:' +
        (y - t - ghost.ay) * ui.zoom +
        'px;width:' +
        ghost.w * ui.zoom +
        'px;height:' +
        ghost.h * ui.zoom +
        'px;outline:none;box-shadow:none;background:url(' +
        ghost.url +
        ') 0 0/100% 100%'
      : shown && ['Pencil', 'Brush', 'Eraser'].includes(ui.tool)
        ? 'left:' +
          (x - l - (s >> 1)) * ui.zoom +
          'px;top:' +
          (y - t - (s >> 1)) * ui.zoom +
          'px;width:' +
          s * ui.zoom +
          'px;height:' +
          s * ui.zoom +
          'px'
        : 'display:none';
  }
  if (e.pointerType === 'touch' && fingers.has(e.pointerId)) {
    let p = fingers.get(e.pointerId);
    if (Math.hypot(e.clientX - p[0], e.clientY - p[1]) > 1) clearTimeout(timer);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  }
  if (gesture && fingers.size >= 2) {
    let p = pinch();
    gesture.end = p;
    if (Math.abs(p.d - gesture.d) > 5 || Math.hypot(p.x - gesture.x, p.y - gesture.y) > 5)
      gesture.moved = true;
    if (gesture.moved) {
      ui.ox += p.x - gesture.x;
      ui.oy += p.y - gesture.y;
      gesture.x = p.x;
      gesture.y = p.y;
      if (!ui.opts.noRotate) ui.angle = gesture.angle + ((p.r - gesture.r) * 180) / Math.PI;
      zoom((gesture.z * p.d) / (gesture.d || 1), p.x, p.y);
    }
    return;
  }
  if (ui.xf?.move(e, coords(e.clientX, e.clientY))) return;
  if (!drag || (drag.pen && e.pointerType !== 'pen')) return;
  if (drag.tool === 'Hand' || drag.tool === 'Rotate') {
    let dx = e.clientX - drag.x;
    if (drag.tool === 'Hand') {
      ui.ox += dx;
      ui.oy += e.clientY - drag.y;
    } else ui.angle += dx / 2;
    drag.x = e.clientX;
    drag.y = e.clientY;
    render();
    return;
  }
  if (ui.smooth && ['Pencil', 'Brush'].includes(drag.tool)) {
    x = Math.round((x + drag.prev[0] * ui.smooth) / (1 + ui.smooth));
    y = Math.round((y + drag.prev[1] * ui.smooth) / (1 + ui.smooth));
  }
  if (drag.marking) {
    const [fx, fy] = coords(e.clientX, e.clientY),
      size = doc.tilemap!.size;
    return markAt(fx / size, fy / size, false, false);
  }
  if (drag.map) return mapMove(x, y, drag.pen ? e.pressure : 1);
  apply(clamp(x, -doc.w, doc.w * 2), clamp(y, -doc.h, doc.h * 2), drag.pen ? e.pressure : 1);
}
function up(e) {
  if (drag?.pen && e.pointerType !== 'pen') return;
  clearTimeout(timer);
  fingers.delete(e.pointerId);
  if (gesture) {
    if (!fingers.size) {
      if (!gesture.moved && Date.now() - gesture.time < 450) execute(ui.opts.gestures[gesture.n]);
      else if (swiped(gesture)) {
        // Undo the pan of the swipe itself, then step: swiping left shows the next frame.
        Object.assign(ui, {
          ox: gesture.start.ox,
          oy: gesture.start.oy,
          zoom: gesture.z,
          angle: gesture.angle,
        });
        execute(gesture.end.x < gesture.start.x ? 'Next frame' : 'Previous frame');
      }
      gesture = null;
      if (Math.abs(ui.angle % 360) < 4) ui.angle = 0;
      render();
    }
    return;
  }
  if (ui.xf?.up(e)) return;
  if (!drag || (drag.pen && e.pointerType !== 'pen')) return;
  const g = drag;
  let { tool, base, start, prev, ramp } = g;
  last = null;
  drag = null;
  if (g.marking) return endMarking();
  if (g.map) return mapUp(g);
  if (!base) return;
  if (['Marquee', 'Oval select', 'Lasso', 'Polygon select', 'Crop', 'Wand', 'Select color'].includes(tool)) {
    preview(base);
    if (tool === 'Crop' && sel) execute('Crop to selection');
    return;
  }
  // With several frames selected, Move moves the same pixels in each of them. Strokes and
  // every other tool change the current frame only.
  const range =
    tool === 'Move' ? moveAcross(base, prev[0] - start[0], prev[1] - start[1], g.selection) : null;
  commit(ramp ? 'Shade' : tool, range || doc, base);
  if (start[0] === prev[0] && start[1] === prev[1])
    clickCandidate = { x: start[0], y: start[1], time: Date.now(), after: doc };
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') space = true;
  if (e.key === 'Escape') {
    cancel();
    ui.points = [];
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') space = false;
});
window.addEventListener('blur', () => {
  space = false;
  cancel();
  gesture = null;
  fingers.clear();
});
/**
 * Side by side light table: the neighbors as small panels left and right of the canvas, at
 * half opacity, at the canvas zoom when there is room and smaller otherwise. They turn and
 * pan with the canvas and are never artwork.
 */
function LightSides({ view, region: [l, t, w, h], z }: { view: any; region: number[]; z: number }) {
  const gap = 14,
    room = ((stage?.clientWidth || innerWidth) - w * z) / 2 - gap * 2,
    k = Math.max(z / 4, Math.min(z, room / w)),
    pw = w * k,
    ph = h * k,
    { a } = at(doc);
  const panel = (f: number | null, side: -1 | 1) =>
    f != null && (
      <figure
        key={side}
        style={{ left: side < 0 ? -pw - gap : w * z + gap, top: (h * z - ph) / 2, width: pw }}
      >
        <canvas
          width={w}
          height={h}
          style={{ width: pw, height: ph }}
          ref={(c) => {
            const src = c && frameCanvas(doc, a, f);
            if (!c || !src) return;
            const g = c.getContext('2d')!;
            g.clearRect(0, 0, w, h);
            g.drawImage(src, l, t, w, h, 0, 0, w, h);
          }}
        />
        <figcaption>{(side < 0 ? 'Before · ' : 'After · ') + 'frame ' + (f + 1)}</figcaption>
      </figure>
    );
  return (
    <div
      className="lightsides"
      style={{
        width: w * z,
        height: h * z,
        transform:
          'translate(-50%,-50%) translate(' + ui.ox + 'px,' + ui.oy + 'px) rotate(' + ui.angle + 'deg)',
      }}
    >
      {panel(view.prev, -1)}
      {panel(view.next, 1)}
    </div>
  );
}
/**
 * Map view marks, drawn in cell units over the map: the cell grid, overrides, every cell
 * showing the hovered cell's tile, the cell selection and the brush about to be placed.
 */
function MapMarks({ z }: { z: number }) {
  const tm = doc.tilemap!,
    { cols, rows, size } = tm,
    h = ui.cellHover,
    r = h != null ? tm.cells[h] : EMPTY,
    b = ui.tool === 'Tile stamp' ? tileBrush() : ui.tool === 'Tile erase' ? emptyBrush(1, 1) : null,
    sel = ui.cellSel as number[] | null,
    same: number[] = [];
  if (r >= 0) tm.cells.forEach((x, i) => tileOf(x) === tileOf(r) && same.push(i));
  const cellRect = (i: number, cls: string, k: string | number = i) => (
    <rect key={k} className={cls} x={i % cols} y={Math.floor(i / cols)} width={1} height={1} />
  );
  return (
    <svg
      className="mapmarks"
      viewBox={'0 0 ' + cols + ' ' + rows}
      preserveAspectRatio="none"
      style={{ width: cols * size * z, height: rows * size * z }}
    >
      {ui.mapGrid &&
        Array.from({ length: cols + rows - 2 }, (_, k) =>
          k < cols - 1 ? (
            <line key={'v' + k} className="cellline" x1={k + 1} y1={0} x2={k + 1} y2={rows} />
          ) : (
            <line key={'h' + k} className="cellline" x1={0} y1={k - cols + 2} x2={cols} y2={k - cols + 2} />
          ),
        )}
      {ui.mapGrid &&
        tm.cells.map((c, i) => {
          const o = orientOf(c);
          if (!o) return null;
          // An arrow toward where the tile's top edge shows, hollow when it is mirrored.
          const k = [1, 3, 5, 7].find((k) => source(o, 3, k % 3, Math.floor(k / 3)).join() === '1,0')!,
            dx = (k % 3) - 1,
            dy = Math.floor(k / 3) - 1,
            x = (i % cols) + 0.5,
            y = Math.floor(i / cols) + 0.5,
            pt = (f: number, side: number) => x + dx * f - dy * side + ' ' + (y + dy * f + dx * side);
          return (
            <path
              key={'t' + i}
              className={'turned' + ([1, 2, 4, 7].includes(o) ? ' mirrored' : '')}
              d={'M' + pt(0.4, 0) + 'L' + pt(0.18, 0.16) + 'L' + pt(0.18, -0.16) + 'z'}
            />
          );
        })}
      {chosenSet()[1] >= 0 &&
        [...terrainMisses(tm, chosenSet()[1])].map((i) => {
          const x = (i % cols) + 0.5,
            y = Math.floor(i / cols) + 0.5;
          return (
            <path
              key={'m' + i}
              className="terrainmiss"
              d={
                'M' +
                x +
                ' ' +
                (y - 0.2) +
                'L' +
                (x + 0.2) +
                ' ' +
                y +
                'L' +
                x +
                ' ' +
                (y + 0.2) +
                'L' +
                (x - 0.2) +
                ' ' +
                y +
                'z'
              }
            />
          );
        })}
      {Object.keys(tm.overrides || {}).map((k) => {
        const i = +k,
          x = (i % cols) + 1,
          y = Math.floor(i / cols);
        return (
          <path
            key={'o' + k}
            className="unlinked"
            d={'M' + (x - 0.3) + ' ' + y + 'H' + x + 'V' + (y + 0.3) + 'z'}
          />
        );
      })}
      {same.map((i) => cellRect(i, i === h ? 'hovered' : 'linked', 's' + i))}
      {r < 0 && h != null && cellRect(h, 'hovered', 'h')}
      {b && h != null && (
        <rect
          className="ghost"
          x={h % cols}
          y={Math.floor(h / cols)}
          width={Math.min(b.w, cols - (h % cols))}
          height={Math.min(b.h, rows - Math.floor(h / cols))}
        />
      )}
      {sel && <rect className="cellsel" x={sel[0]} y={sel[1]} width={sel[2]} height={sel[3]} />}
    </svg>
  );
}
/** The Tileset and Map switch over the canvas of a tileset project. */
function ViewSwitch() {
  return (
    <div className="viewswitch" onPointerDown={(e) => e.stopPropagation()}>
      {['Tileset', 'Map'].map((v) => (
        <button
          key={v}
          type="button"
          className={(mapView() ? 'Map' : 'Tileset') === v ? 'active' : ''}
          title={v + ' view (Shift+Tab switches)'}
          onClick={() => execute(v + ' view')}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
export function Stage() {
  useLayoutEffect(() => {
    if (!ui.zoom) fit();
    draw();
  });
  useLayoutEffect(() => {
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      let s = ui.zoom;
      zoom(
        s >= 1 && s < 24
          ? e.deltaY > 0
            ? s > 1
              ? Math.ceil(s) - 1
              : 0.8
            : Math.floor(s) + 1
          : s * (e.deltaY > 0 ? 0.8 : 1.25),
        e.clientX,
        e.clientY,
      );
    };
    let el = stage;
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const [l, t, w, h] = area(),
    mv = mapView(),
    cw = mv ? w : doc.w,
    chh = mv ? h : doc.h,
    z = ui.zoom,
    s = doc.sheet,
    N = mv ? 0 : s.rows * s.cols,
    style = { width: cw * z, height: chh * z, left: -l * z, top: -t * z },
    // The inbetween light table, hidden while playing or previewing.
    lt = lightTableSettings(ui.opts.lightTable),
    light =
      lt.on && !ui.playing && !ui.previewImage ? lightTable(doc, lt) : lightTable(doc, { ...lt, on: false });
  return (
    <div
      ref={(e) => {
        stage = e;
      }}
      className="stage"
      tabIndex={-1}
      style={{ backgroundColor: ui.opts.surface, cursor: ui.tool === 'Hand' ? 'grab' : 'crosshair' }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={(e) => {
        cancel();
        gesture = null;
        fingers.clear();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg style={{ position: 'absolute', width: 0, height: 0 }}>
        {[
          ['Protanopia', '.567 .433 0 0 0 .558 .442 0 0 0 0 .242 .758 0 0'],
          ['Deuteranopia', '.625 .375 0 0 0 .7 .3 0 0 0 0 .3 .7 0 0'],
          ['Tritanopia', '.95 .05 0 0 0 0 .433 .567 0 0 0 .475 .525 0 0'],
        ].map(([n, m]) => (
          <filter key={n} id={n}>
            <feColorMatrix values={m + ' 0 0 0 1 0'} />
          </filter>
        ))}
      </svg>
      <div
        className="paper checker"
        style={{
          filter:
            ui.filter === 'Grayscale'
              ? 'grayscale(1)'
              : ui.filter && ui.filter !== 'Normal'
                ? 'url(#' + ui.filter + ')'
                : '',
          width: w * z,
          height: h * z,
          transform:
            'translate(-50%,-50%) translate(' + ui.ox + 'px,' + ui.oy + 'px) rotate(' + ui.angle + 'deg)',
          backgroundColor: ui.opts.paper || '',
          backgroundImage: ui.opts.paper ? 'none' : undefined,
          backgroundSize: ui.opts.checker * 2 + 'px ' + ui.opts.checker * 2 + 'px',
          outline: ui.opts.border ? '1px solid var(--accent)' : 'none',
        }}
      >
        <canvas
          key={mv ? 'map' : 'sheet'}
          ref={(e) => {
            art = e;
          }}
          width={cw}
          height={chh}
          style={{ ...style, visibility: ui.previewImage && !mv ? 'hidden' : 'visible' }}
        />
        {ui.previewImage && !mv && <img src={ui.previewImage} style={{ ...style, position: 'absolute' }} />}
        {!mv && (
          <canvas
            ref={(e) => {
              overlay = e;
            }}
            width={doc.w}
            height={doc.h}
            style={style}
          />
        )}
        {!mv && (
          <canvas
            ref={(e) => {
              onion = e;
            }}
            className="onion"
            width={doc.w}
            height={doc.h}
            style={{ ...style, zIndex: -1, visibility: ui.previewImage ? 'hidden' : 'visible' }}
          />
        )}
        {mv && <MapMarks z={z} />}
        {!mv && mapOn(doc) && terrainShown() && ui.isolated == null && chosenSet()[0] && (
          <div
            className="terrainoverlay"
            style={{
              width: grid(doc).cols * doc.tilemap!.size * z,
              height: grid(doc).rows * doc.tilemap!.size * z,
            }}
          >
            <TerrainMarks set={chosenSet()[0]!} cols={grid(doc).cols} rows={grid(doc).rows} />
          </div>
        )}
        {!mv && light.outline && (
          <svg
            className="midline"
            viewBox={'0 0 ' + doc.w + ' ' + doc.h}
            style={style}
            aria-label="Midpoint outline"
          >
            <path d={light.outline} />
            <path d={light.outline} />
          </svg>
        )}
        {(ui.grid || (z >= 14 && !ui.opts.noGrid)) && (
          <div
            className="grid"
            style={{
              backgroundSize:
                (ui.grid ? ui.opts.grid : 1) * z + 'px ' + (ui.grid ? ui.opts.grid : 1) * z + 'px',
            }}
          />
        )}
        {ui.cellGrid &&
          N > 1 &&
          ui.isolated == null &&
          Array.from({ length: N }, (_, i) => {
            let [x, y, w, h] = cell(s, i);
            return (
              <i
                key={i}
                style={{
                  position: 'absolute',
                  left: x * z,
                  top: y * z,
                  width: w * z,
                  height: h * z,
                  border: '1px dashed #cfbfff99',
                }}
              />
            );
          })}
        {!mv &&
          doc.guides.map(([x, y], i) => (
            <i
              key={i}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!e.buttons) return;
                e.stopPropagation();
                let [u, v] = coords(e.clientX, e.clientY).map(Math.round);
                if (x < 0) e.currentTarget.style.top = (v - t) * z + 'px';
                else e.currentTarget.style.left = (u - l) * z + 'px';
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                let [u, v] = coords(e.clientX, e.clientY).map(Math.round);
                commit('Drag guide', {
                  ...doc,
                  guides: doc.guides.map((g, j) =>
                    i !== j ? g : x < 0 ? [-1, clamp(v, 0, doc.h)] : [clamp(u, 0, doc.w), -1],
                  ),
                });
              }}
              style={{
                position: 'absolute',
                left: x < 0 ? 0 : (x - l) * z,
                top: y < 0 ? 0 : (y - t) * z,
                width: x < 0 ? '100%' : 1,
                height: y < 0 ? '100%' : 1,
                background: 'cyan',
                cursor: x < 0 ? 'ns-resize' : 'ew-resize',
                pointerEvents: 'auto',
                touchAction: 'none',
                zIndex: 8,
              }}
            />
          ))}
        {ui.cellGrid &&
          !mv &&
          (s.slice || s.pivot) &&
          Array.from({ length: ui.isolated != null ? 1 : Math.min(2048, N) }, (_, i) => {
            let [x, y] = cell(s, ui.isolated ?? i);
            return (
              <React.Fragment key={i}>
                {!!s.slice && (
                  <i
                    style={{
                      position: 'absolute',
                      left: (x - l + s.slice) * z,
                      top: (y - t + s.slice) * z,
                      width: (s.cw - 2 * s.slice) * z,
                      height: (s.ch - 2 * s.slice) * z,
                      border: '1px dashed #ffee7b',
                    }}
                  />
                )}
                {s.pivot && (
                  <i
                    style={{
                      position: 'absolute',
                      left: (x - l + s.pivot[0]) * z - 4,
                      top: (y - t + s.pivot[1]) * z - 4,
                      width: 9,
                      height: 9,
                      border: '2px solid #fff',
                      borderRadius: 10,
                      background: '#f55',
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}
        <div id="cursor" style={{ display: 'none' }} />
      </div>
      {!mv && lt.on && lt.mode === 'Side by side' && (light.prev != null || light.next != null) && (
        <LightSides view={light} region={[l, t, w, h]} z={z} />
      )}
      {!mv && <TransformBox l={l} t={t} z={z} />}
      {!mv && <SymmetryGuide toDoc={coords} />}
      {mapOn(doc) && <ViewSwitch />}
      {ui.rulers &&
        [w, h].map((n, i) => {
          let step = 2 ** Math.ceil(Math.log2(48 / z));
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: i ? 20 : '100%',
                height: i ? '100%' : 18,
                background: 'var(--bar)',
                pointerEvents: 'none',
                overflow: 'hidden',
                font: '10px Consolas',
              }}
            >
              {Array.from({ length: Math.ceil(n / step) }, (_, j) => {
                let a = 'calc(50% + ' + ((i ? ui.oy : ui.ox) + (j * step - n / 2) * z) + 'px)';
                return (
                  <b key={j} style={{ position: 'absolute', top: i ? a : 0, left: i ? 0 : a }}>
                    {j * step}
                  </b>
                );
              })}
            </div>
          );
        })}
    </div>
  );
}
