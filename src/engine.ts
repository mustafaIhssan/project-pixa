import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { isGroup, PASS, plan, repairGroups, type Node } from './groups.ts';
import { type Saved, validSaved } from './selection.ts';
import { repairSymmetry, type Symmetry } from './symmetry.ts';
import { needsV4, readOverride, repairTilemap, type Tilemap } from './tilemap.ts';
import {
  clampAt,
  materialize,
  readAnimations,
  SAFE_ID,
  syncFrame,
  type Animation,
  type At,
  type Cel,
} from './animation.ts';
export type Layer = {
  id: string;
  name: string;
  p: Uint32Array;
  mask?: Uint32Array;
  locked?: boolean;
  alpha?: boolean;
  clip?: boolean;
  visible: boolean;
  blend: string;
  opacity: number;
  group?: string;
  label?: string;
  fx?: string;
  fxColor?: string;
  // Drawing assist: symmetry applies only to layers with it on.
  assist?: boolean;
  /** "Same in every frame": one cel throughout each animation. */
  still?: boolean;
};
export type Sheet = {
  cw: number;
  ch: number;
  cols: number;
  rows: number;
  gap: number;
  pad: number;
  names?: string[];
  pivot?: number[];
  slice?: number;
};
export type Variant = { name: string; map: Record<string, string> };
export type Doc = {
  id: string;
  name: string;
  w: number;
  h: number;
  layers: Layer[];
  active: string;
  sheet: Sheet;
  palette: string[];
  variants: Variant[];
  variant: number;
  roles: Record<string, string>;
  indexed: boolean;
  guides: number[][];
  folder: string;
  hidden: string[];
  master?: string;
  groups?: Record<string, { opacity: number; blend: string }>;
  selections?: Saved[];
  // Drawing guide settings. Changing them is not an undo step.
  symmetry?: Symmetry;
  /** Rows of frames. See animation.ts; every open document has at least one. */
  animations?: Animation[];
  /** Cel pixels by cel id. Frames refer to them per layer. */
  cels?: Record<string, Cel>;
  /** The selected animation and frame, which doc.layers show. */
  at?: At;
  /** Tileset projects: the tile size and the map. See tilemap.ts. */
  tilemap?: Tilemap;
};
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
export const clamp = (x: number, l = 0, h = 1) => Math.min(h, Math.max(l, x));
export const rgb = (r: number, g: number, b: number, a = 255) =>
  (Math.round(r) | (Math.round(g) << 8) | (Math.round(b) << 16) | (Math.round(a) << 24)) >>> 0;
export const channels = (c: number) => [c & 255, (c >> 8) & 255, (c >> 16) & 255, c >>> 24];
export function col(s: string) {
  let n = parseInt(s.replace('#', ''), 16);
  return rgb(n >> 16, (n >> 8) & 255, n & 255);
}
export const hex = (c: number) =>
  '#' + ((c & 255) * 65536 + (c & 65280) + ((c >> 16) & 255)).toString(16).padStart(6, '0').toUpperCase();
export function hsv(c: number) {
  let [r, g, b] = channels(c),
    v = Math.max(r, g, b),
    d = v - Math.min(r, g, b);
  return [
    d ? ((v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360 : 0,
    v ? d / v : 0,
    v / 255,
  ];
}
export function color(h: number, s: number, v: number) {
  const f = (n: number) => {
    let k = (n + h / 60 + 60) % 6;
    return 255 * v * (1 - s * clamp(Math.min(k, 4 - k)));
  };
  return rgb(f(5), f(3), f(1));
}
export function shift(c: number, h: number, s = 0, v = 0, absolute = false) {
  let [a, b, d] = hsv(c);
  return color(absolute ? h : a + h, clamp(b + s), clamp(d + v));
}
export const dist = (a: number, b: number) =>
  Math.hypot(
    (a & 255) - (b & 255),
    ((a >> 8) & 255) - ((b >> 8) & 255),
    ((a >> 16) & 255) - ((b >> 16) & 255),
  );
export const nearest = (c: number, p: number[]) =>
  p.reduce((a, b) => (dist(c, b) < dist(c, a) ? b : a), c && p.length ? p[0] : c);
export function mix(a: number, b: number, t: number) {
  let u = channels(a),
    v = channels(b),
    f = (i: number) => u[i] * (1 - t) + v[i] * t;
  return rgb(f(0), f(1), f(2), f(3));
}
// Reduce alpha by an eraser opacity. Flooring guarantees every pass makes progress,
// so repeated low-opacity erasing always reaches full transparency.
export function erase(old: number, opacity: number) {
  if (opacity >= 1) return 0;
  const a = Math.floor((old >>> 24) * (1 - opacity));
  return a ? ((old & 0xffffff) | (a << 24)) >>> 0 : 0;
}
// Non-premultiplied source-over for two RGBA pixels.
export function over(dst: number, src: number) {
  const sa = (src >>> 24) / 255;
  if (sa >= 1) return src;
  if (!sa) return dst;
  const da = (dst >>> 24) / 255,
    a = sa + da * (1 - sa),
    s = channels(src),
    d = channels(dst),
    f = (i: number) => (s[i] * sa + d[i] * da * (1 - sa)) / a;
  return rgb(f(0), f(1), f(2), a * 255);
}
// Map every used color when a palette changes. By index keeps slot identity (palette
// edits and swaps of equal length). Otherwise colors still present stay and the rest
// move to their nearest new entry, so shortening or reordering never scrambles art.
export function retarget(used: string[], old: string[], next: string[], byIndex = false) {
  const key = (s: string) => col(s) & 0xffffff,
    slots = new Map<number, number>(),
    n = next.map(col),
    present = new Set(n.map((c) => c & 0xffffff));
  old.forEach((s, i) => {
    if (!slots.has(key(s))) slots.set(key(s), i);
  });
  const map: Record<string, string> = {};
  for (const c of used) {
    const k = key(c),
      i = slots.get(k);
    if (byIndex && i != null && i < next.length) map[c] = hex(col(next[i]));
    else if (!present.has(k) && n.length) map[c] = hex(nearest(col(c), n));
  }
  return map;
}
// Exact nearest-neighbor affine transform of the pixels inside box. Destination pixel
// centers map back to source pixels, so flips and quarter turns never resample.
export function transformPixels(
  p: Uint32Array,
  w: number,
  h: number,
  box: number[],
  sel: Uint8Array | null,
  clip: number[],
  sx = 1,
  sy = 1,
  angle = 0,
  dx = 0,
  dy = 0,
) {
  const [x, y, bw, bh] = box,
    [cl, ct, cw, ch] = clip,
    rad = (angle * Math.PI) / 180,
    snap = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-9 ? Math.sign(v) : v),
    cos = snap(Math.cos(rad)),
    sin = snap(Math.sin(rad)),
    W = Math.max(1, Math.round(Math.abs(bw * sx * cos) + Math.abs(bh * sy * sin))),
    H = Math.max(1, Math.round(Math.abs(bw * sx * sin) + Math.abs(bh * sy * cos))),
    ox = Math.round(x + bw / 2 + dx - W / 2),
    oy = Math.round(y + bh / 2 + dy - H / 2),
    inClip = (u: number, v: number) => u >= cl && v >= ct && u < cl + cw && v < ct + ch,
    picked = (i: number) => (!sel || sel[i]) && inClip(i % w, (i / w) | 0),
    out = p.map((c, i) => (picked(i) ? 0 : c));
  if (!sx || !sy) return out;
  for (let Y = Math.max(oy, ct, 0); Y < Math.min(oy + H, ct + ch, h); Y++)
    for (let X = Math.max(ox, cl, 0); X < Math.min(ox + W, cl + cw, w); X++) {
      const u = X + 0.5 - (ox + W / 2),
        v = Y + 0.5 - (oy + H / 2),
        su = Math.floor(x + bw / 2 + (u * cos + v * sin) / sx),
        sv = Math.floor(y + bh / 2 + (v * cos - u * sin) / sy);
      if (su < x || sv < y || su >= x + bw || sv >= y + bh) continue;
      const j = sv * w + su;
      if (picked(j) && p[j]) out[Y * w + X] = over(out[Y * w + X], p[j]);
    }
  return out;
}
// Exact nearest-neighbor resample of src (x, y, w, h) into a w2 x h2 array.
export function resizePixels(p: Uint32Array, w: number, src: number[], w2: number, h2: number) {
  const [x, y, sw, sh] = src,
    out = new Uint32Array(w2 * h2);
  for (let Y = 0; Y < h2; Y++) {
    const row = (y + Math.floor(((Y + 0.5) * sh) / h2)) * w;
    for (let X = 0; X < w2; X++) out[Y * w2 + X] = p[row + x + Math.floor(((X + 0.5) * sw) / w2)];
  }
  return out;
}
export const basics =
  '231F36 484466 78709E B5A0F5 EDDCFF FFFFFF FFDF91 F9AC69 F77E6E D84C6C B54283 7B3F82 363074 435DC6 4D95EE 75D6FF B9F7EF 6DE3B6 41B883 308178 21455A 352940 85505B B07662 DDA574 FFD5AD C2DB69 83BF55 57914D 35624B'
    .split(' ')
    .map((s) => '#' + s);
export function layer(name: string, n: number): Layer {
  return { name, id: uid(), p: new Uint32Array(n), blend: 'source-over', opacity: 100, visible: true };
}
export function blank(name: string, s: Sheet): Doc {
  const { cw, ch, cols, rows, gap, pad } = s,
    w = cw * cols + gap * (cols - 1) + 2 * pad,
    h = ch * rows + gap * (rows - 1) + 2 * pad;
  if (
    ![cw, ch, cols, rows, w, h].every((v) => Number.isInteger(v) && v > 0) ||
    gap < 0 ||
    pad < 0 ||
    w * h > 16777216 ||
    Math.max(w, h) > 8192 ||
    cols * rows > 16384
  )
    throw Error('Use positive dimensions up to 8192 per side, 16 megapixels and 16384 cells.');
  let l = layer('Layer 1', w * h);
  return {
    id: uid(),
    name: name || 'Untitled',
    w,
    h,
    sheet: s,
    layers: [l],
    active: l.id,
    palette: [...basics],
    variants: [],
    variant: -1,
    roles: {},
    indexed: false,
    guides: [],
    folder: '',
    hidden: [],
  };
}
export const single = (w: number, h: number) => ({ cw: w, ch: h, cols: 1, rows: 1, gap: 0, pad: 0 });
export const current = (d: Doc) => d.layers.find((l) => l.id === d.active) || d.layers.at(-1)!;
export const visible = (d: Doc, l: Layer) =>
  l.visible && !d.hidden.some((g) => l.group === g || l.group?.startsWith(g + '/'));
export const cell = (s: Sheet, i: number) => [
  s.pad + (i % s.cols) * (s.cw + s.gap),
  s.pad + Math.floor(i / s.cols) * (s.ch + s.gap),
  s.cw,
  s.ch,
];
export function box(sel: Uint8Array, w: number, h: number) {
  let x = w,
    y = h,
    r = -1,
    b = -1;
  sel?.forEach((v, i) => {
    if (v) {
      x = Math.min(x, i % w);
      y = Math.min(y, (i / w) | 0);
      r = Math.max(r, i % w);
      b = Math.max(b, (i / w) | 0);
    }
  });
  return r < 0 ? [0, 0, w, h] : [x, y, r - x + 1, b - y + 1];
}
export function line(x: number, y: number, u: number, v: number, put: (x: number, y: number) => void) {
  let n = Math.max(Math.abs(x - u), Math.abs(y - v));
  for (let i = 0; i <= n; i++)
    put(Math.round(x + ((u - x) * i) / (n || 1)), Math.round(y + ((v - y) * i) / (n || 1)));
}
export function flood(p: Uint32Array, w: number, start: number, tol = 0, all = false, sel?: Uint8Array) {
  const c = p[start],
    out = new Uint8Array(p.length),
    match = (i: number) =>
      (!sel || sel[i]) &&
      (p[i] === c || (tol > 0 && Math.abs((p[i] >>> 24) - (c >>> 24)) <= tol && dist(p[i], c) <= tol));
  if (all) {
    for (let i = 0; i < p.length; i++) if (match(i)) out[i] = 1;
    return out;
  }
  const stack = new Int32Array(p.length);
  let n = 0;
  function push(i: number) {
    if (i >= 0 && i < p.length && !out[i] && match(i)) {
      out[i] = 1;
      stack[n++] = i;
    }
  }
  push(start);
  while (n) {
    let i = stack[--n];
    if (i % w) push(i - 1);
    if (i % w < w - 1) push(i + 1);
    push(i - w);
    push(i + w);
  }
  return out;
}
export function remap(p: Uint32Array, map: Record<string, string>, sel?: Uint8Array) {
  let m = new Map(Object.entries(map).map(([a, b]) => [col(a) & 0xffffff, col(b) & 0xffffff]));
  return p.map((v, i) =>
    v >>> 24 && (!sel || sel[i]) ? (m.get(v & 0xffffff) ?? v & 0xffffff) | (v & 0xff000000) : v,
  );
}
export function counts(layers: Layer[], sel?: Uint8Array) {
  const m = new Map<number, number>();
  for (let { p } of layers)
    for (let i = 0; i < p.length; i++)
      if (p[i] >>> 24 && (!sel || sel[i])) {
        let k = p[i] & 0xffffff;
        m.set(k, (m.get(k) || 0) + 1);
      }
  return Array.from(m, ([v, n]) => ({ c: hex(v), n }));
}
// PIXA version 2: project.json holds layer metadata and animations, and each unique cel
// is stored once as cels/<id>.rgba (or .idx when indexed) with an optional .mask.
// Version 3 is version 2 with a tile map; its overrides are tilemap/<cell>.rgba and .set.
// Projects without a tile map stay version 2, so older builds keep opening them. Version 4
// is version 3 with flipped or turned cells, which older builds would show as empty.
export function pack(d: Doc) {
  d = syncFrame(d);
  let palette = d.palette.slice();
  const ids = new Map(palette.map((s, i) => [col(s) & 0xffffff, i]));
  const files: Record<string, Uint8Array> = {},
    bytes = (a: Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const encode = (p: Uint32Array) =>
    bytes(
      p.map((v) => {
        if (!(v >>> 24)) return 0;
        let k = v & 0xffffff;
        if (!ids.has(k)) {
          ids.set(k, palette.length);
          palette.push(hex(v));
        }
        return ids.get(k) | (v & 0xff000000);
      }),
    );
  for (const [id, c] of Object.entries(d.cels)) {
    files['cels/' + id + (d.indexed ? '.idx' : '.rgba')] = d.indexed ? encode(c.p) : bytes(c.p);
    if (c.mask) files['cels/' + id + '.mask'] = bytes(c.mask);
  }
  const { cels, tilemap, ...rest } = d,
    layers = d.layers.map(({ p, mask, ...meta }) => meta),
    out: any = { ...rest, palette, layers, format: tilemap ? (needsV4(tilemap) ? 4 : 3) : 2 };
  if (tilemap) {
    const { overrides, ...meta } = tilemap;
    out.tilemap = { ...meta, overrides: Object.keys(overrides || {}) };
    for (const [i, o] of Object.entries(overrides || {})) {
      files['tilemap/' + i + '.rgba'] = bytes(o.p);
      files['tilemap/' + i + '.set'] = o.m;
    }
  }
  files['project.json'] = strToU8(JSON.stringify(out));
  return zipSync(files, { level: 1 });
}
const array = (v: any) => (Array.isArray(v) ? v : []),
  record = (v: any) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
// Repair metadata that the editor relies on, so a damaged or hand-edited project
// opens instead of failing during rendering. Valid fields are left untouched.
function normalize(d: any) {
  if (typeof d.name !== 'string') d.name = 'Untitled';
  if (typeof d.folder !== 'string') d.folder = '';
  d.hidden = array(d.hidden).filter((g) => typeof g === 'string');
  d.guides = array(d.guides).filter((g) => Array.isArray(g) && g.length === 2 && g.every(Number.isFinite));
  d.variants = array(d.variants)
    .filter((v) => v && typeof v === 'object')
    .map((v) => ({ ...v, name: String(v.name ?? 'Variation'), map: record(v.map) }));
  d.roles = record(d.roles);
  if (d.symmetry !== undefined) {
    const s = repairSymmetry(d.symmetry, d.w, d.h);
    if (s) d.symmetry = s;
    else delete d.symmetry;
  }
  const groups = repairGroups(d.groups);
  if (groups) d.groups = groups;
  else delete d.groups;
  if (!Number.isInteger(d.variant) || d.variant < -1 || d.variant >= d.variants.length) d.variant = -1;
  d.indexed = !!d.indexed;
  const ids = new Set();
  for (const l of d.layers) {
    // Layer ids key frame cels, so they are limited to safe characters.
    if (typeof l.id !== 'string' || !SAFE_ID.test(l.id) || ids.has(l.id)) {
      const fresh = uid();
      if (l.id === d.active && !ids.has(l.id)) d.active = fresh;
      l.id = fresh;
    }
    ids.add(l.id);
    if (typeof l.name !== 'string') l.name = 'Layer';
    if (typeof l.blend !== 'string') l.blend = 'source-over';
    if (!Number.isFinite(l.opacity)) l.opacity = 100;
    l.opacity = clamp(l.opacity, 0, 100);
    if (typeof l.visible !== 'boolean') l.visible = true;
    if (l.group != null && typeof l.group !== 'string') delete l.group;
    if (l.assist != null && typeof l.assist !== 'boolean') delete l.assist;
  }
  if (!d.layers.some((l) => l.id === d.active)) d.active = d.layers.at(-1).id;
}
// Uncompressed archive limit. It holds a project within the 512 MB cel budget.
const ARCHIVE_LIMIT = 576 * 1024 * 1024;
export function unpack(bytes: Uint8Array): Doc {
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      if (total > ARCHIVE_LIMIT) throw Error('Archive exceeds 576 MB');
      return true;
    },
  });
  if (!files['project.json']) throw Error('Unsupported Pixa project');
  let d = JSON.parse(strFromU8(files['project.json']));
  if (
    !d ||
    ![1, 2, 3, 4].includes(d.format) ||
    !Array.isArray(d.layers) ||
    !d.layers.length ||
    !d.layers.every((l) => l && typeof l === 'object') ||
    !Array.isArray(d.palette) ||
    !d.palette.length ||
    !d.palette.every((c) => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c)) ||
    !d.layers.some((l) => l.id === d.active)
  )
    throw Error('Unsupported Pixa project');
  const { w, h } = blank('Check', d.sheet);
  if (w !== d.w || h !== d.h) throw Error('Invalid sheet');
  normalize(d);
  // A tile map that cannot be read is dropped; overrides that do not fit are skipped.
  if (d.format >= 3) {
    const tm = repairTilemap(d.tilemap);
    for (const k of Array.isArray(d.tilemap?.overrides) ? d.tilemap.overrides : [])
      if (tm) readOverride(tm, String(k), files['tilemap/' + k + '.rgba'], files['tilemap/' + k + '.set']);
    if (tm) d.tilemap = tm;
    else delete d.tilemap;
  } else delete d.tilemap;
  // Saved selections are optional. Entries whose runs do not cover the canvas are dropped.
  if (d.selections !== undefined) {
    d.selections = validSaved(d.selections, w * h);
    if (!d.selections.length) delete d.selections;
  }
  let palette = d.palette.map(col);
  const indices = (b: Uint8Array) =>
    new Uint32Array(b.slice().buffer).map((v) =>
      v >>> 24 ? (palette[v & 0xffffff] & 0xffffff) | (v & 0xff000000) : 0,
    );
  if (d.format === 1) {
    for (let [i, l] of d.layers.entries()) {
      if (files[i + '.idx']) l.p = indices(files[i + '.idx']);
      else l.p = new Uint32Array(files[i + '.rgba']?.slice().buffer);
      if (files[i + '.mask']) l.mask = new Uint32Array(files[i + '.mask'].slice().buffer);
      if (l.p.length !== w * h || (l.mask && l.mask.length !== w * h)) throw Error('Invalid layer');
    }
    delete d.format;
    delete d.animations;
    delete d.cels;
    delete d.at;
    return materialize(d);
  }
  // Versions 2 and 3. Cels that are missing or the wrong size become empty cels.
  const size = w * h * 4,
    load = (id: string): Cel | null => {
      const idx = files['cels/' + id + '.idx'],
        raw = idx || files['cels/' + id + '.rgba'],
        m = files['cels/' + id + '.mask'];
      if (!raw || raw.length !== size) return null;
      const c: Cel = { p: idx ? indices(idx) : new Uint32Array(raw.slice().buffer) };
      if (m?.length === size) c.mask = new Uint32Array(m.slice().buffer);
      return c;
    };
  for (const l of d.layers) {
    delete l.p;
    delete l.mask;
  }
  const { animations, cels } = readAnimations(
    d.animations,
    d.layers.map((l) => l.id),
    load,
  );
  d.animations = animations;
  d.cels = cels;
  d.at = clampAt(d.at, animations);
  delete d.format;
  return materialize(d);
}
export function canvas(w: number, h: number, p?: Uint32Array) {
  let c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  if (p)
    c.getContext('2d')!.putImageData(
      new ImageData(new Uint8ClampedArray(p.buffer as ArrayBuffer), w, h),
      0,
      0,
    );
  return c;
}
export function pixels(c: HTMLCanvasElement) {
  return new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer);
}
// Reuse prepared layer surfaces (variant colors and mask applied) and restrict stroke
// updates to the damaged area. The active layer may change in place during a stroke.
const surfaces = new Map<
  string,
  { p: Uint32Array; mask?: Uint32Array; map?: Record<string, string>; c: HTMLCanvasElement }
>();
function surface(
  l: Layer,
  w: number,
  h: number,
  map: Record<string, string>,
  active: boolean,
  damage: number[],
) {
  const cached = surfaces.get(l.id),
    same =
      cached &&
      cached.p === l.p &&
      cached.mask === l.mask &&
      cached.map === map &&
      cached.c.width === w &&
      cached.c.height === h;
  if (same && !active) return cached.c;
  if (same && !l.mask && !map) {
    const [x, y, r, b] = damage;
    cached.c
      .getContext('2d')!
      .putImageData(
        new ImageData(new Uint8ClampedArray(l.p.buffer as ArrayBuffer), w, h),
        0,
        0,
        x,
        y,
        r - x,
        b - y,
      );
    return cached.c;
  }
  const c = canvas(w, h, map ? remap(l.p, map) : l.p);
  if (l.mask) {
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(canvas(w, h, l.mask), 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
  surfaces.set(l.id, { p: l.p, mask: l.mask, map, c });
  return c;
}
// Groups with their own blend mode or opacity draw into one reusable buffer per nesting depth.
const isolation: HTMLCanvasElement[] = [];
// A layer array changed in place outside the active layer (a multi-layer move) needs a fresh surface.
export const forget = (id: string) => surfaces.delete(id);
export function composite(d: Doc, target = canvas(d.w, d.h), damage?: number[]) {
  const { w, h } = d,
    t = target.getContext('2d')!,
    map = d.variants[d.variant]?.map;
  if (surfaces.size > d.layers.length * 2 + 8) surfaces.clear();
  let [x, y, r, b] = damage || [0, 0, w, h];
  if (damage) {
    t.save();
    t.beginPath();
    t.rect(x, y, r - x, b - y);
    t.clip();
  }
  t.clearRect(x, y, r - x, b - y);
  draw(d, plan(d.layers, d.groups), t, map, [x, y, r, b], 0);
  if (damage) t.restore();
  return target;
}
/**
 * composite() for a frame other than the one on the stage, such as timeline thumbnails,
 * onion skins and the Preview player. The stage's cached layer surfaces are kept.
 */
export function compositeApart(d: Doc, target = canvas(d.w, d.h)) {
  const kept = new Map(surfaces);
  surfaces.clear();
  try {
    return composite(d, target);
  } finally {
    surfaces.clear();
    for (const [k, v] of kept) surfaces.set(k, v);
  }
}
// Clipped layers clip to the nearest base below them within the same group buffer.
function draw(
  d: Doc,
  nodes: Node[],
  t: CanvasRenderingContext2D,
  map: Record<string, string>,
  area: number[],
  depth: number,
) {
  const { w, h } = d,
    [x, y, r, b] = area,
    shown = (n: Node): boolean => (isGroup(n) ? n.children.some(shown) : visible(d, n));
  let base: HTMLCanvasElement;
  for (const l of nodes) {
    if (isGroup(l)) {
      base = null;
      if (!shown(l)) continue;
      let c = isolation[depth];
      if (!c || c.width !== w || c.height !== h) c = isolation[depth] = canvas(w, h);
      const g = c.getContext('2d')!;
      g.save();
      g.beginPath();
      g.rect(x, y, r - x, b - y);
      g.clip();
      g.clearRect(x, y, r - x, b - y);
      draw(d, l.children, g, map, area, depth + 1);
      g.restore();
      t.save();
      t.globalAlpha = l.opacity / 100;
      t.globalCompositeOperation = (l.blend === PASS ? 'source-over' : l.blend) as GlobalCompositeOperation;
      t.drawImage(c, 0, 0);
      t.restore();
      base = c;
      continue;
    }
    if (!l.clip) base = null;
    if (!visible(d, l)) continue;
    let c = surface(l, w, h, map, l.id === d.active, [x, y, r, b]);
    if (l.clip) {
      // Clipping consumes a private copy so the cached surface stays reusable.
      const copy = canvas(w, h),
        g = copy.getContext('2d')!;
      g.drawImage(c, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(base || canvas(w, h), 0, 0);
      c = copy;
    } else base = c;
    t.save();
    t.globalAlpha = l.opacity / 100;
    t.globalCompositeOperation = l.blend as GlobalCompositeOperation;
    if (l.fx) {
      let a = canvas(w, h),
        ctx = a.getContext('2d')!;
      ctx.drawImage(c, 0, 0);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = l.fxColor || '#19191d';
      ctx.fillRect(0, 0, w, h);
      for (let [x, y] of l.fx === 'Outline'
        ? [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]
        : [[2, 2]])
        t.drawImage(a, x, y);
    }
    t.drawImage(c, 0, 0);
    t.restore();
  }
}
