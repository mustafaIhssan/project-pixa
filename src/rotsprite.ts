import { over, transformPixels } from './engine.ts';
// RotSprite rotation for pixel art. The source is enlarged 8x with three passes of
// Scale2x, which rounds stair steps using only existing colors. Each destination pixel
// center is mapped back into the enlarged image and takes the nearest sample there, which
// is the center sample of its 8 x 8 block. Every output pixel is a color of the source.
// Measured against the mode of each 8 x 8 block, the center sample keeps quarter turns
// exact and single-pixel details intact, rounds off sprites about as well when turning
// back and forth, and runs about ten times faster, so live previews stay smooth.
type Pixels = Uint8Array | Uint16Array | Uint32Array;
export const methods = ['RotSprite', 'Nearest'];
// Enlarged images above this many samples fall back to Nearest (512 x 512 source pixels).
export const ROTSPRITE_LIMIT = 1 << 24;
// Quarter turns, flips and plain scaling map pixel centers exactly, so they never resample.
export const rightAngle = (a: number) => Math.abs(a / 90 - Math.round(a / 90)) < 1e-9;
export const fits = (box: number[]) => (box[2] + 2) * (box[3] + 2) * 64 <= ROTSPRITE_LIMIT;
// Scale2x (AdvMAME2x). Pixels beyond the edge repeat the border pixel. Output values are
// always copies of input values, so the same code works on colors or palette indices.
export function scale2x<T extends Pixels>(p: T, w: number, h: number): T {
  const W = w * 2,
    out = new (p.constructor as any)(W * h * 2) as T;
  for (let y = 0; y < h; y++) {
    const r = y * w,
      up = y > 0 ? r - w : r,
      down = y < h - 1 ? r + w : r,
      o = y * 2 * W;
    for (let x = 0; x < w; x++) {
      const e = p[r + x],
        b = p[up + x],
        hh = p[down + x],
        d = p[r + (x > 0 ? x - 1 : x)],
        f = p[r + (x < w - 1 ? x + 1 : x)],
        i = o + x * 2;
      let e0 = e,
        e1 = e,
        e2 = e,
        e3 = e;
      if (b !== hh && d !== f) {
        if (d === b) e0 = d;
        if (b === f) e1 = f;
        if (d === hh) e2 = d;
        if (hh === f) e3 = f;
      }
      out[i] = e0;
      out[i + 1] = e1;
      out[i + W] = e2;
      out[i + W + 1] = e3;
    }
  }
  return out;
}
export type Enlarged = { q: Uint16Array | Uint32Array; colors: Uint32Array; w: number; h: number };
const picker = (w: number, sel: Uint8Array | null, clip: number[]) => {
  const [cl, ct, cw, ch] = clip;
  return (i: number) => {
    const u = i % w,
      v = (i / w) | 0;
    return (!sel || sel[i]) && u >= cl && v >= ct && u < cl + cw && v < ct + ch;
  };
};
// The picked pixels inside box, as palette indices (0 is transparent) with a one-pixel
// transparent margin, enlarged 8x. Returns null when the area exceeds ROTSPRITE_LIMIT.
export function enlarge(
  p: Uint32Array,
  w: number,
  h: number,
  box: number[],
  sel: Uint8Array | null,
  clip: number[],
): Enlarged | null {
  if (!fits(box)) return null;
  const [x, y, bw, bh] = box,
    pw = bw + 2,
    ph = bh + 2,
    picked = picker(w, sel, clip),
    ids = new Map<number, number>([[0, 0]]),
    raw = new Uint32Array(pw * ph);
  for (let v = 0; v < bh; v++)
    for (let u = 0; u < bw; u++) {
      const X = x + u,
        Y = y + v,
        j = Y * w + X;
      if (X < 0 || Y < 0 || X >= w || Y >= h || !picked(j) || !(p[j] >>> 24)) continue;
      let k = ids.get(p[j]);
      if (k == null) ids.set(p[j], (k = ids.size));
      raw[(v + 1) * pw + u + 1] = k;
    }
  let q: Uint16Array | Uint32Array = ids.size <= 65536 ? Uint16Array.from(raw) : raw,
    s = 1;
  for (; s < 8; s *= 2) q = scale2x(q, pw * s, ph * s);
  return { q, colors: Uint32Array.from(ids.keys()), w: pw * 8, h: ph * 8 };
}
// Same parameters and output frame as transformPixels, sampled from the enlarged image.
export function rotsprite(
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
  big = enlarge(p, w, h, box, sel, clip),
) {
  const [x, y, bw, bh] = box,
    [cl, ct, cw, ch] = clip,
    picked = picker(w, sel, clip),
    out = p.map((c, i) => (picked(i) ? 0 : c));
  if (!sx || !sy || !big) return out;
  const rad = (angle * Math.PI) / 180,
    snap = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-9 ? Math.sign(v) : v),
    cos = snap(Math.cos(rad)),
    sin = snap(Math.sin(rad)),
    W = Math.max(1, Math.round(Math.abs(bw * sx * cos) + Math.abs(bh * sy * sin))),
    H = Math.max(1, Math.round(Math.abs(bw * sx * sin) + Math.abs(bh * sy * cos))),
    ox = Math.round(x + bw / 2 + dx - W / 2),
    oy = Math.round(y + bh / 2 + dy - H / 2),
    { q, colors, w: QW, h: QH } = big,
    // Enlarged coordinates of a destination offset (u, v) from the output center.
    ax = (8 * cos) / sx,
    bx = (8 * sin) / sx,
    ay = (-8 * sin) / sy,
    by = (8 * cos) / sy,
    gx0 = 8 * (bw / 2 + 1),
    gy0 = 8 * (bh / 2 + 1),
    at = (gx: number, gy: number) => {
      const X = Math.floor(gx),
        Y = Math.floor(gy);
      return X >= 0 && Y >= 0 && X < QW && Y < QH ? q[Y * QW + X] : 0;
    };
  for (let Y = Math.max(oy, ct, 0); Y < Math.min(oy + H, ct + ch, h); Y++)
    for (let X = Math.max(ox, cl, 0); X < Math.min(ox + W, cl + cw, w); X++) {
      const u = X + 0.5 - (ox + W / 2),
        v = Y + 0.5 - (oy + H / 2),
        c = at(gx0 + u * ax + v * bx, gy0 + u * ay + v * by);
      if (c) out[Y * w + X] = over(out[Y * w + X], colors[c]);
    }
  return out;
}
// Transform with the chosen method. Quarter turns, flips and scaling stay exact, and
// areas too large for RotSprite use Nearest.
export function transformWith(
  method: string,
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
  big?: Enlarged | null,
) {
  if (method === 'RotSprite' && !rightAngle(angle) && fits(box))
    return rotsprite(p, w, h, box, sel, clip, sx, sy, angle, dx, dy, big || enlarge(p, w, h, box, sel, clip));
  return transformPixels(p, w, h, box, sel, clip, sx, sy, angle, dx, dy);
}
