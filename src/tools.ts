// Pure raster helpers for tiling, offset, shading ink and outlines. No DOM or React.
// Rectangles are [x, y, width, height] in document pixels, such as the whole sheet or
// an isolated sprite cell. Every function returns new arrays and never edits its input.
import { col, dist, hsv } from './engine.ts';

const mod = (a: number, n: number) => ((a % n) + n) % n;

// Wrap a point into a rectangle, so painting past one edge continues at the opposite edge.
export function wrap(x: number, y: number, r: number[]) {
  return [r[0] + mod(x - r[0], r[2]), r[1] + mod(y - r[1], r[3])];
}

// Four-connected flood fill limited to rectangle r, connected across its edges.
export function wrapFlood(p: Uint32Array, w: number, r: number[], start: number, tol = 0, sel?: Uint8Array) {
  const [l, t, rw, rh] = r,
    c = p[start],
    out = new Uint8Array(p.length),
    stack = new Int32Array(rw * rh);
  let n = 0;
  const match = (i: number) =>
    (!sel || sel[i]) &&
    (p[i] === c || (tol > 0 && Math.abs((p[i] >>> 24) - (c >>> 24)) <= tol && dist(p[i], c) <= tol));
  const push = (x: number, y: number) => {
    const i = (t + mod(y - t, rh)) * w + l + mod(x - l, rw);
    if (!out[i] && match(i)) {
      out[i] = 1;
      stack[n++] = i;
    }
  };
  push(start % w, (start / w) | 0);
  while (n) {
    const i = stack[--n],
      x = i % w,
      y = (i / w) | 0;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }
  return out;
}

// Shift the pixels inside rectangle r by dx, dy. Pixels leaving one edge reappear at the
// opposite edge. Pixels outside r are copied unchanged.
export function offsetPixels(p: Uint32Array, w: number, r: number[], dx: number, dy: number) {
  const [l, t, rw, rh] = r,
    out = p.slice();
  for (let y = 0; y < rh; y++) {
    const row = (t + mod(y + dy, rh)) * w + l;
    for (let x = 0; x < rw; x++) out[row + mod(x + dx, rw)] = p[(t + y) * w + l + x];
  }
  return out;
}

// Ramps are runs of consecutive palette entries. A run continues while each entry's hue is
// within 45 degrees of the run's first entry. Neutral colors (saturation below 10%) only
// group with other neutrals. A color repeated later in the palette belongs to its first
// ramp. Each ramp is ordered from dark to light by HSV value, then by lower saturation.
export function ramps(palette: string[]) {
  const out: number[][] = [],
    seen = new Set<number>(),
    light = (c: number) => {
      const [, s, v] = hsv(c);
      return v - s / 1000;
    };
  let anchor: number[] = null;
  for (const s of palette) {
    const c = col(s) & 0xffffff;
    if (seen.has(c)) continue;
    seen.add(c);
    const [h, sat] = hsv(c),
      neutral = sat < 0.1 ? 1 : 0,
      gap = anchor ? Math.min(Math.abs(h - anchor[0]), 360 - Math.abs(h - anchor[0])) : 0;
    if (!anchor || neutral !== anchor[1] || (!neutral && gap > 45)) {
      out.push([]);
      anchor = [h, neutral];
    }
    out.at(-1).push(c);
  }
  return out.map((r) => r.sort((a, b) => light(a) - light(b)));
}

// Map each ramp color (RGB without alpha) to its neighbor one step lighter (dir 1) or
// darker (dir -1). Colors at the end of their ramp, or on no ramp, have no entry.
export function shadeSteps(palette: string[], dir: number) {
  const m = new Map<number, number>();
  for (const r of ramps(palette))
    r.forEach((c, i) => {
      if (r[i + dir] != null) m.set(c, r[i + dir]);
    });
  return m;
}

// Shade one RGBA pixel, keeping its alpha. Transparent and off-ramp pixels are unchanged.
export function shade(c: number, steps: Map<number, number>) {
  const n = c >>> 24 ? steps.get(c & 0xffffff) : null;
  return n == null ? c : ((n & 0xffffff) | (c & 0xff000000)) >>> 0;
}

// Draw a one-pixel outline in color around the opaque shapes of p. Outside paints empty
// pixels that touch a shape. Inside paints the shape's own edge pixels. Square corners
// also count diagonal neighbors (8-connected); plus corners use only the four sides, like
// the Outline layer effect. Only pixels inside r and the selection change, and neighbors
// outside r are ignored, so isolated cells and canvas edges never get a frame.
export function outline(
  p: Uint32Array,
  w: number,
  r: number[],
  color: number,
  inside = false,
  square = false,
  sel?: Uint8Array,
) {
  const [l, t, rw, rh] = r,
    out = p.slice(),
    near = square
      ? [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ]
      : [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
  for (let y = t; y < t + rh; y++)
    for (let x = l; x < l + rw; x++) {
      const i = y * w + x,
        solid = p[i] >>> 24 > 0;
      if ((sel && !sel[i]) || solid !== inside) continue;
      for (const [dx, dy] of near) {
        const u = x + dx,
          v = y + dy;
        if (u >= l && v >= t && u < l + rw && v < t + rh && p[v * w + u] >>> 24 > 0 !== solid) {
          out[i] = color;
          break;
        }
      }
    }
  return out;
}
