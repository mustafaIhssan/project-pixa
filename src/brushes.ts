// Brushes: tips, per-dab dynamics, patterns and the brush library. Pure: no DOM or React.
//
// A brush is a set of settings. The built-in tips (Square, Circle, Soft) have a pixel size.
// A custom tip is a small image with an anchor, the pixel that sits under the pointer; it is
// scaled by whole numbers, flipped and turned before each dab. Quarter turns are exact and
// other angles use RotSprite, so dabs stay on the pixel grid without new colors.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { clamp, mix } from './engine.ts';
import { decodeRGBA, encodeRGBA } from './png.ts';
import { rotsprite } from './rotsprite.ts';

/** Tip pixels in engine order (red in the low byte, alpha in the high byte). */
export type Tip = { w: number; h: number; p: Uint32Array };
/** A pattern: m is 1 where painting reaches, repeated from the canvas origin. */
export type PatternTile = { w: number; h: number; m: Uint8Array };
export type BrushSettings = {
  /** Built-in tip shape, used when tip is null and by the Pencil. */
  stroke: 'Square' | 'Circle' | 'Soft';
  tip: Tip | null;
  /** Shape paints the tip's alpha in the current color; Own paints the tip's pixels. */
  colors: 'Shape' | 'Own';
  /** The tip pixel under the pointer; null is the center. */
  anchor: number[] | null;
  /** Built-in tip size in pixels. */
  size: number;
  /** Whole-number scale of a custom tip. */
  scale: number;
  opacity: number;
  /** Built-in tips: pixels between dabs. */
  spacing: number;
  /** Custom tips: percent of the tip width between dabs. */
  gap: number;
  smooth: number;
  perfect: boolean;
  angleMode: 'Fixed' | 'Follow' | 'Random';
  angle: number;
  /** Angle steps in a full turn: 8, 16 or 24 (15°). */
  angleSteps: number;
  flipX: boolean;
  flipY: boolean;
  randomFlip: boolean;
  /** Random offset from the stroke, in pixels. */
  scatter: number;
  /** Percent. */
  sizeJitter: number;
  opacityJitter: number;
  /** Up to this many ramp steps either way (Shape colors only). */
  colorJitter: number;
  pressureSize: boolean;
  pressureOpacity: boolean;
  /** Percent of the size at the lightest pressure. */
  minSize: number;
  curve: 'Linear' | 'Soft' | 'Firm';
  pattern: string;
  patternTile: PatternTile | null;
  patternGaps: boolean;
};
export const BRUSH_KEYS = [
  'stroke',
  'tip',
  'colors',
  'anchor',
  'size',
  'scale',
  'opacity',
  'spacing',
  'gap',
  'smooth',
  'perfect',
  'angleMode',
  'angle',
  'angleSteps',
  'flipX',
  'flipY',
  'randomFlip',
  'scatter',
  'sizeJitter',
  'opacityJitter',
  'colorJitter',
  'pressureSize',
  'pressureOpacity',
  'minSize',
  'curve',
  'pattern',
  'patternTile',
  'patternGaps',
] as const;
export const DEFAULT_BRUSH: BrushSettings = {
  stroke: 'Square',
  tip: null,
  colors: 'Shape',
  anchor: null,
  size: 1,
  scale: 1,
  opacity: 100,
  spacing: 1,
  gap: 100,
  smooth: 0,
  perfect: true,
  angleMode: 'Fixed',
  angle: 0,
  angleSteps: 8,
  flipX: false,
  flipY: false,
  randomFlip: false,
  scatter: 0,
  sizeJitter: 0,
  opacityJitter: 0,
  colorJitter: 0,
  pressureSize: false,
  pressureOpacity: false,
  minSize: 0,
  curve: 'Linear',
  pattern: 'None',
  patternTile: null,
  patternGaps: false,
};
export const MAX_TIP = 128;
export const MAX_SCALE = 8;
export const MAX_PATTERN = 32;
export const STROKES = ['Square', 'Circle', 'Soft'];
export const CURVES = ['Linear', 'Soft', 'Firm'];
export const ANGLE_MODES = ['Fixed', 'Follow', 'Random'];
export const ANGLE_STEPS = [8, 16, 24];
export const PATTERNS = ['None', '50%', '25%', '75%', 'Custom'];
/** Tools that paint with the brush tip and its dynamics. The Pencil keeps a plain tip. */
export const TIP_TOOLS = ['Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon'];
/** Tools a pattern applies to. */
export const PATTERN_TOOLS = ['Pencil', 'Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon', 'Fill'];
/** Library folder of the read-only starter brushes. */
export const BUILTIN_FOLDER = 'Pixa';

const OPAQUE = 0xffffffff;

// ---------------------------------------------------------------------------
// Settings

/** The brush settings held in a state object such as ui. */
export function settingsOf(o: any): BrushSettings {
  const out: any = {};
  for (const k of BRUSH_KEYS) out[k] = o[k] === undefined ? DEFAULT_BRUSH[k] : o[k];
  return out;
}
const sameTip = (a: Tip | null, b: Tip | null) =>
  a === b || (!!a && !!b && a.w === b.w && a.h === b.h && a.p.every((v, i) => v === b.p[i]));
const samePattern = (a: PatternTile | null, b: PatternTile | null) =>
  a === b || (!!a && !!b && a.w === b.w && a.h === b.h && a.m.every((v, i) => v === b.m[i]));
/** Whether two brushes paint the same. */
export function sameSettings(a: BrushSettings, b: BrushSettings) {
  return BRUSH_KEYS.every((k) =>
    k === 'tip'
      ? sameTip(a.tip, b.tip)
      : k === 'patternTile'
        ? samePattern(a.patternTile, b.patternTile)
        : k === 'anchor'
          ? String(a.anchor) === String(b.anchor)
          : a[k] === b[k],
  );
}
/** The anchor of a tip: the chosen pixel, or the center. */
export function anchorOf(s: { anchor: number[] | null }, t: Tip) {
  const a = s.anchor;
  return a && a[0] >= 0 && a[1] >= 0 && a[0] < t.w && a[1] < t.h ? [a[0], a[1]] : [t.w >> 1, t.h >> 1];
}

// ---------------------------------------------------------------------------
// Tips

/** A tip from rows of '#' (opaque) and '.' (empty). */
export function tipFromRows(rows: string[]): Tip {
  const h = rows.length,
    w = Math.max(...rows.map((r) => r.length)),
    p = new Uint32Array(w * h);
  rows.forEach((r, y) => [...r].forEach((c, x) => c === '#' && (p[y * w + x] = OPAQUE)));
  return { w, h, p };
}
/**
 * The opaque part of an area of p as a tip, trimmed to its bounds. m, when given, keeps only
 * its selected pixels. Null when nothing is opaque. Throws past 128 × 128.
 */
export function tipFromPixels(p: Uint32Array, w: number, box: number[], m?: Uint8Array | null): Tip | null {
  const [bx, by, bw, bh] = box;
  let l = Infinity,
    t = Infinity,
    r = -1,
    b = -1;
  const on = (x: number, y: number) => {
    const i = y * w + x;
    return !!(p[i] >>> 24) && (!m || !!m[i]);
  };
  for (let y = by; y < by + bh; y++)
    for (let x = bx; x < bx + bw; x++)
      if (on(x, y)) {
        l = Math.min(l, x);
        t = Math.min(t, y);
        r = Math.max(r, x);
        b = Math.max(b, y);
      }
  if (r < 0) return null;
  const tw = r - l + 1,
    th = b - t + 1;
  if (tw > MAX_TIP || th > MAX_TIP) throw Error('Brush tips can be at most ' + MAX_TIP + ' × ' + MAX_TIP);
  const out = new Uint32Array(tw * th);
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++) if (on(l + x, t + y)) out[y * tw + x] = p[(t + y) * w + l + x];
  return { w: tw, h: th, p: out };
}
/** Tips from an image cut into cells of cw × ch. Empty cells are skipped. */
export function tipsFromImage(p: Uint32Array, w: number, h: number, cw = w, ch = h) {
  const out: Tip[] = [];
  cw = clamp(Math.round(cw), 1, w);
  ch = clamp(Math.round(ch), 1, h);
  for (let y = 0; y + ch <= h; y += ch)
    for (let x = 0; x + cw <= w; x += cw) {
      const t = tipFromPixels(p, w, [x, y, cw, ch]);
      if (t) out.push(t);
    }
  return out;
}
/** Nearest-neighbor scale by a whole number. */
export function scaleTip(t: Tip, s: number): Tip {
  if (s <= 1) return t;
  const w = t.w * s,
    h = t.h * s,
    p = new Uint32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) p[y * w + x] = t.p[((y / s) | 0) * t.w + ((x / s) | 0)];
  return { w, h, p };
}
/** A tip placed for one dab: its pixels and the pixel that goes under the pointer. */
export type Placed = Tip & { ax: number; ay: number };
/** Snap an angle in degrees to steps of a full turn, in 0..360. */
export function snapAngle(a: number, steps: number) {
  const k = 360 / (steps || 8);
  return (((Math.round(a / k) * k) % 360) + 360) % 360;
}
/**
 * Flip, scale and turn a tip, keeping its anchor. Flips come first, then the whole-number
 * scale (nearest neighbor), then the turn clockwise in degrees: quarter turns move pixels
 * exactly and other angles use RotSprite.
 */
export function placeTip(t: Tip, anchor: number[], scale = 1, angle = 0, fx = false, fy = false): Placed {
  let { w, h } = t,
    [ax, ay] = anchor,
    p = t.p;
  if (fx || fy) {
    const q = new Uint32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) q[y * w + x] = p[(fy ? h - 1 - y : y) * w + (fx ? w - 1 - x : x)];
    p = q;
    if (fx) ax = w - 1 - ax;
    if (fy) ay = h - 1 - ay;
  }
  const s = clamp(Math.round(scale), 1, MAX_SCALE);
  if (s > 1) {
    ({ w, h, p } = scaleTip({ w, h, p }, s));
    ax = ax * s + (s >> 1);
    ay = ay * s + (s >> 1);
  }
  const a = ((angle % 360) + 360) % 360;
  if (a % 90 === 0) {
    for (let n = a / 90; n > 0; n--) {
      const q = new Uint32Array(w * h);
      // Clockwise: (x, y) goes to (h - 1 - y, x).
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) q[x * h + (h - 1 - y)] = p[y * w + x];
      [ax, ay] = [h - 1 - ay, ax];
      [w, h] = [h, w];
      p = q;
    }
    return { w, h, p, ax, ay };
  }
  // RotSprite turns about the center of a padded square, then the result is trimmed.
  const D = Math.ceil(Math.hypot(w, h)) + 4,
    ox = (D - w) >> 1,
    oy = (D - h) >> 1,
    pad = new Uint32Array(D * D);
  for (let y = 0; y < h; y++) pad.set(p.subarray(y * w, y * w + w), (oy + y) * D + ox);
  const out = rotsprite(pad, D, D, [ox, oy, w, h], null, [0, 0, D, D], 1, 1, a),
    rad = (a * Math.PI) / 180,
    u = ax + 0.5 - w / 2,
    v = ay + 0.5 - h / 2,
    cx = Math.floor(ox + w / 2 + u * Math.cos(rad) - v * Math.sin(rad)),
    cy = Math.floor(oy + h / 2 + u * Math.sin(rad) + v * Math.cos(rad)),
    trimmed = tipFromPixels(out, D, [0, 0, D, D]);
  if (!trimmed) return { w: 1, h: 1, p: new Uint32Array(1), ax: 0, ay: 0 };
  // Where the trimmed tip starts inside the padded square.
  let l = D,
    top = D;
  for (let i = 0; i < out.length; i++)
    if (out[i] >>> 24) {
      l = Math.min(l, i % D);
      top = Math.min(top, (i / D) | 0);
    }
  return { ...trimmed, ax: cx - l, ay: cy - top };
}
/** The built-in tip of a stroke shape and size, with coverage in alpha (Soft fades out). */
export function builtinCoverage(stroke: string, size: number) {
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const r = (Math.hypot(i - (size - 1) / 2, j - (size - 1) / 2) * 2) / size;
      if (stroke !== 'Square' && r > 1) continue;
      out[j * size + i] = stroke === 'Soft' ? 1 - r : 1;
    }
  return out;
}

// ---------------------------------------------------------------------------
// Dabs

/** A seeded random source in [0, 1), so a stroke can be drawn again the same way. */
export function random(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Pen pressure through the response curve: Soft gives more at light pressure, Firm less. */
export function curve(p: number, c: string) {
  p = clamp(p, 0, 1);
  return c === 'Soft' ? Math.sqrt(p) : c === 'Firm' ? p * p : p;
}
export type Dab = {
  /** Pixel size (built-in tips) or whole-number scale (custom tips). */
  size: number;
  /** Opacity 0..1. */
  alpha: number;
  angle: number;
  fx: boolean;
  fy: boolean;
  dx: number;
  dy: number;
  /** Ramp steps from the paint color. */
  step: number;
};
/**
 * One dab's size, opacity, angle, flips, scatter and color step. dir is the stroke
 * direction in degrees (clockwise from the right) for Follow. plain dabs (the Pencil and
 * filled shapes) only follow pressure.
 */
export function dabOf(
  s: BrushSettings,
  rand: () => number,
  dir: number,
  pressure: number,
  plain = false,
): Dab {
  const custom = !!s.tip && !plain,
    p = curve(pressure, s.curve);
  let k = s.pressureSize ? s.minSize / 100 + (1 - s.minSize / 100) * p : 1,
    alpha = (s.opacity / 100) * (s.pressureOpacity ? p : 1);
  if (plain)
    return {
      size: clamp(Math.round(s.size * k), 1, 256),
      alpha,
      angle: 0,
      fx: false,
      fy: false,
      dx: 0,
      dy: 0,
      step: 0,
    };
  if (s.sizeJitter) k *= 1 - (rand() * s.sizeJitter) / 100;
  if (s.opacityJitter) alpha *= 1 - (rand() * s.opacityJitter) / 100;
  let angle = 0,
    fx = s.flipX,
    fy = s.flipY;
  if (custom) {
    angle = snapAngle(
      s.angleMode === 'Random' ? rand() * 360 : s.angle + (s.angleMode === 'Follow' ? dir : 0),
      s.angleSteps,
    );
    if (s.randomFlip) {
      fx = fx !== rand() < 0.5;
      fy = fy !== rand() < 0.5;
    }
  }
  const dx = s.scatter ? Math.round((rand() * 2 - 1) * s.scatter) : 0,
    dy = s.scatter ? Math.round((rand() * 2 - 1) * s.scatter) : 0,
    step =
      s.colorJitter && !(custom && s.colors === 'Own') ? Math.round((rand() * 2 - 1) * s.colorJitter) : 0,
    size = custom ? clamp(Math.round(s.scale * k), 1, MAX_SCALE) : clamp(Math.round(s.size * k), 1, 256);
  return { size, alpha, angle, fx, fy, dx, dy, step };
}
/**
 * The color of a dab that is step ramp entries from c. ramp is the palette ramp holding c,
 * dark to light; without one the color moves toward other, a quarter of the way per step.
 */
export function dabColor(c: number, other: number, step: number, ramp: number[] | null) {
  if (!step) return c;
  if (ramp) {
    const i = ramp.indexOf(c & 0xffffff);
    if (i >= 0) return ((ramp[clamp(i + step, 0, ramp.length - 1)] & 0xffffff) | (c & 0xff000000)) >>> 0;
  }
  return mix(c, other, Math.min(1, Math.abs(step) / 4));
}
/** Distance between dabs in pixels. */
export function spacingOf(s: BrushSettings, tipWidth = s.tip?.w || 1) {
  return s.tip ? Math.max(1, Math.round((s.gap / 100) * tipWidth * s.scale)) : Math.max(1, s.spacing);
}

// ---------------------------------------------------------------------------
// Patterns

const PRESET_PATTERNS: Record<string, PatternTile> = {
  '50%': { w: 2, h: 2, m: Uint8Array.of(1, 0, 0, 1) },
  '25%': { w: 2, h: 2, m: Uint8Array.of(1, 0, 0, 0) },
  '75%': { w: 2, h: 2, m: Uint8Array.of(1, 1, 1, 0) },
};
/** The pattern of a brush, or null for None. */
export function patternOf(s: { pattern: string; patternTile: PatternTile | null }) {
  return s.pattern === 'Custom' ? s.patternTile : PRESET_PATTERNS[s.pattern] || null;
}
/** Whether painting reaches pixel x, y. Patterns line up with the canvas origin. */
export function patternOn(t: PatternTile, x: number, y: number) {
  return !!t.m[(((y % t.h) + t.h) % t.h) * t.w + (((x % t.w) + t.w) % t.w)];
}
/** A pattern from the opaque pixels of an area, at most 32 × 32. */
export function patternFromPixels(
  p: Uint32Array,
  w: number,
  box: number[],
  m?: Uint8Array | null,
): PatternTile {
  const [bx, by, bw, bh] = box;
  if (bw > MAX_PATTERN || bh > MAX_PATTERN)
    throw Error('Patterns can be at most ' + MAX_PATTERN + ' × ' + MAX_PATTERN);
  const out = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const i = (by + y) * w + bx + x;
      out[y * bw + x] = p[i] >>> 24 && (!m || m[i]) ? 1 : 0;
    }
  if (!out.some(Boolean)) throw Error('Draw the pattern first · the selection has no pixels');
  return { w: bw, h: bh, m: out };
}

// ---------------------------------------------------------------------------
// Preview

/**
 * A sample stroke for the brush editor: an S-curve across w × h with pressure rising and
 * falling, drawn with the brush's dynamics and pattern from a fixed seed.
 */
export function previewStroke(
  s: BrushSettings,
  w: number,
  h: number,
  fg: number,
  bg: number,
  ramp: number[] | null,
) {
  const out = new Uint32Array(w * h),
    rand = random(7),
    pattern = patternOf(s),
    cache = new Map<string, Placed>(),
    gap = spacingOf(s),
    plot = (x: number, y: number, c: number, a: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
      if (pattern && !patternOn(pattern, x, y)) {
        if (!s.patternGaps) return;
        c = bg;
      }
      const i = y * w + x;
      out[i] = a >= 1 ? c : over(out[i], c, a);
    };
  let last: number[] | null = null;
  const steps = w * 4;
  for (let n = 0; n <= steps; n++) {
    const t = n / steps,
      x = Math.round(w * 0.12 + t * w * 0.76),
      y = Math.round(h / 2 - Math.sin(t * Math.PI * 2) * h * 0.25);
    if (last && Math.hypot(x - last[0], y - last[1]) < gap) continue;
    const dir = last ? (Math.atan2(y - last[1], x - last[0]) * 180) / Math.PI : 0,
      d = dabOf(s, rand, dir, 0.25 + 0.75 * Math.sin(t * Math.PI));
    last = [x, y];
    const c = dabColor(fg, bg, d.step, ramp);
    paintDab(s, d, x, y, cache, (u, v, tc, a) => plot(u, v, s.tip && s.colors === 'Own' ? tc : c, a));
  }
  return out;
}
/** Source-over of c at opacity a onto under. */
function over(under: number, c: number, a: number) {
  const ua = (under >>> 24) / 255,
    ca = ((c >>> 24) / 255) * a,
    t = ca + ua * (1 - ca);
  if (!t) return 0;
  const m = mix(under, c, ca / t);
  return ((m & 0xffffff) | (Math.round(t * 255) << 24)) >>> 0;
}
/**
 * Every pixel of one dab at x, y: calls put with the pixel, the tip color (custom tips) and
 * its opacity. cache keeps placed tips for the stroke.
 */
export function paintDab(
  s: BrushSettings,
  d: Dab,
  x: number,
  y: number,
  cache: Map<string, Placed>,
  put: (x: number, y: number, c: number, a: number) => void,
  plain = false,
) {
  x += d.dx;
  y += d.dy;
  if (s.tip && !plain) {
    const key = d.size + ',' + d.angle + ',' + d.fx + ',' + d.fy;
    let t = cache.get(key);
    if (!t) cache.set(key, (t = placeTip(s.tip, anchorOf(s, s.tip), d.size, d.angle, d.fx, d.fy)));
    for (let i = 0; i < t.p.length; i++) {
      const v = t.p[i];
      if (v >>> 24) put(x + (i % t.w) - t.ax, y + ((i / t.w) | 0) - t.ay, v, (d.alpha * (v >>> 24)) / 255);
    }
    return;
  }
  const size = d.size,
    cov = builtinCoverage(s.stroke, size);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const k = cov[j * size + i];
      if (k > 0) put(x + i - (size >> 1), y + j - (size >> 1), OPAQUE, d.alpha * k);
    }
}

// ---------------------------------------------------------------------------
// Library entries

const toBase64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** A brush as JSON for the library: the tip as a PNG in base64 and the pattern as rows of 0 and 1. */
export function toEntry(s: BrushSettings) {
  const out: any = { v: 2 };
  for (const k of BRUSH_KEYS) out[k] = s[k];
  out.tip = s.tip ? { w: s.tip.w, h: s.tip.h, png: toBase64(encodeRGBA(s.tip.p, s.tip.w, s.tip.h)) } : null;
  out.patternTile = s.patternTile
    ? { w: s.patternTile.w, h: s.patternTile.h, m: Array.from(s.patternTile.m).join('') }
    : null;
  return out;
}
const pick = <T>(v: any, list: readonly T[], d: T) => (list.includes(v) ? v : d);
const num = (v: any, lo: number, hi: number, d: number) =>
  Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : d;
/**
 * Settings from a library entry. Entries from before brush tips had a stamp of number
 * arrays: its pixels become an Own colors tip, so the brush paints as it did.
 */
export function fromEntry(e: any): BrushSettings {
  const s: any = { ...DEFAULT_BRUSH };
  if (!e || typeof e !== 'object') return s;
  s.stroke = pick(e.stroke, STROKES, 'Square');
  s.colors = pick(e.colors, ['Shape', 'Own'], 'Shape');
  s.size = num(e.size, 1, 256, 1);
  s.scale = num(e.scale, 1, MAX_SCALE, 1);
  s.opacity = num(e.opacity, 1, 100, 100);
  s.spacing = num(e.spacing, 1, 400, 1);
  s.gap = num(e.gap, 1, 400, 100);
  s.smooth = num(e.smooth, 0, 8, 0);
  s.perfect = e.perfect !== false;
  s.angleMode = pick(e.angleMode, ANGLE_MODES, 'Fixed');
  s.angle = Number.isFinite(e.angle) ? ((Math.round(e.angle) % 360) + 360) % 360 : 0;
  s.angleSteps = pick(e.angleSteps, ANGLE_STEPS, 8);
  for (const k of ['flipX', 'flipY', 'randomFlip', 'pressureSize', 'pressureOpacity', 'patternGaps'])
    s[k] = !!e[k];
  s.scatter = num(e.scatter, 0, 64, 0);
  s.sizeJitter = num(e.sizeJitter, 0, 100, 0);
  s.opacityJitter = num(e.opacityJitter, 0, 100, 0);
  s.colorJitter = num(e.colorJitter, 0, 4, 0);
  s.minSize = num(e.minSize, 0, 100, 0);
  s.curve = pick(e.curve, CURVES, 'Linear');
  s.pattern = pick(e.pattern, PATTERNS, e.dither ? '50%' : 'None');
  if (Array.isArray(e.anchor) && e.anchor.length === 2 && e.anchor.every(Number.isInteger))
    s.anchor = e.anchor;
  try {
    if (e.tip?.png) {
      const d = decodeRGBA(fromBase64(e.tip.png));
      if (d.w <= MAX_TIP && d.h <= MAX_TIP) s.tip = { w: d.w, h: d.h, p: d.p };
    } else if (e.stamp && Array.isArray(e.stamp.data)) {
      // Before version 2: a stamp of the selection's own colors, spaced in pixels.
      const { w, h, data } = e.stamp;
      if (Number.isInteger(w) && Number.isInteger(h) && data.length === w * h) {
        s.tip = tipFromPixels(
          Uint32Array.from(data, (v: number) => v >>> 0),
          w,
          [0, 0, w, h],
        );
        s.colors = 'Own';
        if (s.tip) s.gap = clamp(Math.round((100 * s.spacing) / s.tip.w), 1, 400);
      }
    }
  } catch {
    s.tip = null;
  }
  const pt = e.patternTile;
  if (
    pt &&
    Number.isInteger(pt.w) &&
    Number.isInteger(pt.h) &&
    pt.w > 0 &&
    pt.h > 0 &&
    pt.w <= MAX_PATTERN &&
    pt.h <= MAX_PATTERN &&
    typeof pt.m === 'string' &&
    pt.m.length === pt.w * pt.h
  )
    s.patternTile = { w: pt.w, h: pt.h, m: Uint8Array.from(pt.m, (c: string) => (c === '1' ? 1 : 0)) };
  if (s.pattern === 'Custom' && !s.patternTile) s.pattern = 'None';
  return s;
}
/** Whether a library entry predates brush tips and should be converted. */
export const legacyEntry = (e: any) => !!e && typeof e === 'object' && e.v !== 2;
/** Library brushes in version 2, converting older entries. */
export function migrateBrushes(brushes: Record<string, any> | undefined) {
  const out: Record<string, any> = {};
  let changed = false;
  for (const [k, e] of Object.entries(brushes || {})) {
    if (legacyEntry(e)) {
      out[k] = toEntry(fromEntry(e));
      changed = true;
    } else out[k] = e;
  }
  return { brushes: out, changed };
}
/** Approximate bytes of the library in browser storage (JSON in UTF-16). */
export const libraryBytes = (library: any) => JSON.stringify(library || {}).length * 2;
/** Browser storage gives a site about 5 MB; warn from 4 MB and refuse beyond the limit. */
export const LIBRARY_WARN = 4 * 1024 * 1024;
export const LIBRARY_LIMIT = 5 * 1024 * 1024 - 64 * 1024;
/** A name not yet used in brushes: name, name 2, name 3… */
export function freeName(brushes: Record<string, any>, name: string) {
  if (!brushes[name]) return name;
  let n = 2;
  while (brushes[name + ' ' + n]) n++;
  return name + ' ' + n;
}

// ---------------------------------------------------------------------------
// Brush sets

/** A ZIP of brushes: brushes.json with settings and folders, and one PNG per tip. */
export function packBrushSet(brushes: Record<string, BrushSettings>) {
  const files: Record<string, Uint8Array> = {},
    list: any[] = [];
  Object.entries(brushes).forEach(([name, s], i) => {
    const e = toEntry(s);
    if (s.tip) {
      files['tips/' + i + '.png'] = encodeRGBA(s.tip.p, s.tip.w, s.tip.h);
      e.tip = 'tips/' + i + '.png';
    }
    list.push({ name, ...e });
  });
  files['brushes.json'] = strToU8(
    JSON.stringify({ format: 'pixa-brushes', version: 1, brushes: list }, null, 1),
  );
  return zipSync(files, { level: 6 });
}
/** Brushes from a brush set ZIP, by name. */
export function unpackBrushSet(bytes: Uint8Array) {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw Error('Not a brush set');
  }
  const json = files['brushes.json'] && JSON.parse(strFromU8(files['brushes.json']));
  if (!json || json.format !== 'pixa-brushes' || !Array.isArray(json.brushes)) throw Error('Not a brush set');
  const out: Record<string, BrushSettings> = {};
  for (const e of json.brushes) {
    if (!e || typeof e.name !== 'string' || !e.name.trim()) continue;
    const png = typeof e.tip === 'string' ? files[e.tip] : null,
      s = fromEntry({ ...e, tip: png ? { png: toBase64(png) } : null });
    out[e.name.trim().slice(0, 80)] = s;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Starter brushes

const tipped = (rows: string[], o: Partial<BrushSettings> = {}): BrushSettings => ({
  ...DEFAULT_BRUSH,
  tip: tipFromRows(rows),
  gap: 100,
  ...o,
});
/** The read-only Pixa folder: plain tips first, then pixel shapes. */
export const BUILTIN_BRUSHES: Record<string, BrushSettings> = {
  'Pixa/Pixel': { ...DEFAULT_BRUSH },
  'Pixa/Round': { ...DEFAULT_BRUSH, stroke: 'Circle', size: 3 },
  'Pixa/Soft': { ...DEFAULT_BRUSH, stroke: 'Soft', size: 8, perfect: false },
  'Pixa/Dot': tipped(['#'], { gap: 100 }),
  'Pixa/Plus': tipped(['.#.', '###', '.#.']),
  'Pixa/X': tipped(['#.#', '.#.', '#.#']),
  'Pixa/Diamond': tipped(['..#..', '.###.', '#####', '.###.', '..#..']),
  'Pixa/Checker 2×2': tipped(['#.', '.#'], { gap: 100 }),
  'Pixa/Checker 4×4': tipped(['#.#.', '.#.#', '#.#.', '.#.#'], { gap: 100 }),
  'Pixa/Circle 5': tipped(['.###.', '#####', '#####', '#####', '.###.'], { gap: 40 }),
  'Pixa/Circle 7': tipped(['..###..', '.#####.', '#######', '#######', '#######', '.#####.', '..###..'], {
    gap: 30,
  }),
  'Pixa/Grass': tipped(['..#..', '#.#.#', '#.#.#', '.###.'], {
    anchor: [2, 3],
    gap: 120,
    randomFlip: true,
    colorJitter: 1,
    scatter: 1,
  }),
  'Pixa/Leaf': tipped(['.#.', '###', '###', '.#.', '.#.'], {
    anchor: [1, 4],
    gap: 160,
    angleMode: 'Random',
    randomFlip: true,
    colorJitter: 1,
  }),
  'Pixa/Sparkle': tipped(['...#...', '...#...', '..###..', '#######', '..###..', '...#...', '...#...'], {
    gap: 300,
    sizeJitter: 40,
  }),
  'Pixa/Specks': tipped(['#.....#', '..#....', '.......', '....#..', '.#.....', '......#', '...#...'], {
    gap: 100,
    angleMode: 'Random',
    randomFlip: true,
  }),
};
