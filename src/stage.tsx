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
import { SymmetryGuide } from './symmetryguide';
import { shade, shadeSteps, wrap, wrapFlood } from './tools';
import { TransformBox } from './transformbox';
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
export function fit() {
  let [, , w, h] = region(),
    s = Math.min((stage.clientWidth - 64) / w, (stage.clientHeight - 60) / h);
  set({ ox: 0, oy: 0, angle: 0, zoom: s >= 1 ? Math.floor(s) : Math.max(0.025, s) });
}
export function coords(x, y) {
  let b = stage.getBoundingClientRect(),
    u = x - b.x - b.width / 2 - ui.ox,
    v = y - b.y - b.height / 2 - ui.oy,
    a = (-ui.angle * Math.PI) / 180,
    [l, t, w, h] = region();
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
function draw() {
  if (!art || !doc) return;
  if (last !== doc || drag || oldArt !== art) {
    composite(doc, art, drag?.damage);
    if (drag) drag.damage = null;
    last = doc;
    oldArt = art;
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
  if (x >= 0 && y >= 0 && x < doc.w && y < doc.h) {
    let [r, g, b, a] = art.getContext('2d').getImageData(x, y, 1, 1).data;
    if (a) set({ fg: hex(rgb(r, g, b)), chosen: [] });
  }
}
function inside(x, y) {
  let [l, t, w, h] = region();
  return x >= l && y >= t && x < l + w && y < t + h;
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
    L = current(base);
  const size = clamp(Math.round(ui.size * (ui.pressureSize ? pressure : 1)), 1, 256),
    alpha = (ui.opacity / 100) * (ui.pressureOpacity ? pressure : 1);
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
    if (!inside(x, y)) return;
    let i = y * w + x,
      old = original[i];
    if ((sel && !sel[i]) || (L.alpha && !(old >>> 24))) return;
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
      if (!L.alpha) p[i] = erase(old, opacity);
      return;
    }
    if (ui.mask) v = 0xffffffff;
    let t = L.alpha ? (old >>> 24) / 255 : opacity + ((old >>> 24) / 255) * (1 - opacity),
      n = opacity >= 1 ? v : mix(old, v, L.alpha ? opacity : opacity / (t || 1));
    if (indexed) n = nearest(n, drag.palette);
    p[i] = (n & 0xffffff) | (Math.round(t * 255) << 24);
  };
  function brush(x, y) {
    let stamp = ui.stamp;
    if (stamp && tool === 'Brush') {
      stamp.data.forEach((v, i) => {
        if (v >>> 24)
          paint(
            x + (i % stamp.w) - (stamp.w >> 1),
            y + ((i / stamp.w) | 0) - (stamp.h >> 1),
            v,
            (alpha * (v >>> 24)) / 255,
          );
      });
      return;
    }
    for (let i = 0; i < size; i++)
      for (let j = 0; j < size; j++) {
        let r = (Math.hypot(i - (size - 1) / 2, j - (size - 1) / 2) * 2) / size;
        if (ui.stroke !== 'Square' && r > 1) continue;
        let u = x + i - (size >> 1),
          v = y + j - (size >> 1);
        if (ui.dither && (u + v) & 1) continue;
        paint(u, v, c, alpha * (ui.stroke === 'Soft' ? 1 - r : 1));
      }
  }
  const stamp = brush;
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
      if (z && Math.hypot(z[0] - u, z[1] - v) < ui.spacing) return;
      if (
        ui.perfect &&
        size === 1 &&
        q &&
        Math.abs(q[0] - u) === 1 &&
        Math.abs(q[1] - v) === 1 &&
        Math.abs(q[0] - z[0]) + Math.abs(q[1] - z[1]) === 1 &&
        Math.abs(z[0] - u) + Math.abs(z[1] - v) === 1
      ) {
        // The corner pixel goes back to its original color in every symmetry copy.
        for (const [zx, zy] of spots(z[0], z[1])) {
          if (!inside(zx, zy)) continue;
          const i = zy * w + zx;
          p[i] = original[i];
          drag.cover[i] = 0;
        }
        path.pop();
      }
      stamp(u, v);
      path.push([u, v]);
    });
  } else {
    // A fill depends only on its start point, so it runs once per gesture.
    if (['Fill', 'Wand', 'Select color'].includes(tool) && drag.filled) return;
    drag.filled = true;
    p.set(original);
    drag.cover.fill(0);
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
          mix(c, col(ui.bg), ui.dither ? clamp(Math.round(t * 5 + (((u + v) % 2) - 0.5) * 0.65) / 5) : t),
        );
      }
    }
    if (tool === 'Line') line(a, b, x, ui.iso ? b + Math.sign(y - b) * Math.round(rw / 2) : y, stamp);
    if (tool === 'Rectangle') {
      for (let j = top; j <= top + rh; j++)
        if (ui.filled || j === top || j === top + rh) line(left, j, left + rw, j, stamp);
        else {
          stamp(left, j);
          stamp(left + rw, j);
        }
    }
    if (tool === 'Ellipse') {
      let n = Math.ceil(Math.PI * (rw + rh + 1));
      for (let i = 0; i < n; i++) {
        let t = (i * 2 * Math.PI) / n,
          u = Math.round(left + (rw * (1 + Math.cos(t))) / 2),
          v = Math.round(top + (rh * (1 + Math.sin(t))) / 2);
        if (ui.filled) line(u, v, left + rw * 1 - u + left, v, stamp);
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
function move(e) {
  let [x, y] = coords(e.clientX, e.clientY).map(Math.floor);
  let pos = document.getElementById('coords');
  if (pos) pos.textContent = inside(x, y) ? 'X ' + x + '   Y ' + y : '—';
  let cursor = document.getElementById('cursor');
  if (cursor) {
    let [l, t] = region(),
      s = ui.size;
    cursor.style.cssText =
      inside(x, y) && ['Pencil', 'Brush', 'Eraser'].includes(ui.tool)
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
  const [l, t, w, h] = region(),
    z = ui.zoom,
    s = doc.sheet,
    N = s.rows * s.cols,
    style = { width: doc.w * z, height: doc.h * z, left: -l * z, top: -t * z },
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
          ref={(e) => {
            art = e;
          }}
          width={doc.w}
          height={doc.h}
          style={{ ...style, visibility: ui.previewImage ? 'hidden' : 'visible' }}
        />
        {ui.previewImage && <img src={ui.previewImage} style={{ ...style, position: 'absolute' }} />}
        <canvas
          ref={(e) => {
            overlay = e;
          }}
          width={doc.w}
          height={doc.h}
          style={style}
        />
        <canvas
          ref={(e) => {
            onion = e;
          }}
          className="onion"
          width={doc.w}
          height={doc.h}
          style={{ ...style, zIndex: -1, visibility: ui.previewImage ? 'hidden' : 'visible' }}
        />
        {light.outline && (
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
        {doc.guides.map(([x, y], i) => (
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
      {lt.on && lt.mode === 'Side by side' && (light.prev != null || light.next != null) && (
        <LightSides view={light} region={[l, t, w, h]} z={z} />
      )}
      <TransformBox l={l} t={t} z={z} />
      <SymmetryGuide toDoc={coords} />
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
