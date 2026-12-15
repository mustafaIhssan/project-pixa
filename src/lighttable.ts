// The inbetween light table. Pure: which neighbors are shown, how they combine into one
// overlay image and where the midpoint outline goes. The stage draws the results beside
// or under the current frame as non-artwork overlays, so they never reach the document or
// exports. No DOM and no React.
import type { Direction } from './animation.ts';
import { over } from './engine.ts';
import { ghostFrames } from './onion.ts';

export type LightMode = 'Overlaid' | 'Side by side';
export const LIGHT_MODES: LightMode[] = ['Overlaid', 'Side by side'];
export type LightTableSettings = {
  on: boolean;
  /** Overlaid draws both neighbors under the artwork; Side by side beside the canvas. */
  mode: LightMode;
  /** The dashed outline midway between the neighbors. */
  outline: boolean;
};
export const LIGHT_DEFAULTS: LightTableSettings = { on: false, mode: 'Overlaid', outline: false };
/** Neighbors are shown at half opacity. */
export const LIGHT_ALPHA = 0.5;

/** Settings from storage, with every value valid. */
export function lightTableSettings(raw: any): LightTableSettings {
  return {
    on: !!raw?.on,
    mode: LIGHT_MODES.includes(raw?.mode) ? raw.mode : LIGHT_DEFAULTS.mode,
    outline: !!raw?.outline,
  };
}

/**
 * The frames played just before and after frame f of an n-frame animation, or null where
 * there is none. A looping Forward or Reverse animation wraps at its ends; otherwise, and
 * for Ping-pong, an end frame has only its one existing neighbor. A frame is never its own
 * neighbor, and in a looping two-frame animation the other frame shows once, as prev.
 */
export function lightNeighbors(n: number, f: number, direction: Direction, loop: boolean) {
  const out: { prev: number | null; next: number | null } = { prev: null, next: null };
  for (const g of ghostFrames(n, f, 1, direction, loop)) out[g.side < 0 ? 'prev' : 'next'] = g.f;
  return out;
}

/** Each pixel at alpha times its opacity. Returns a new array. */
export function fade(p: Uint32Array, alpha = LIGHT_ALPHA) {
  const out = new Uint32Array(p.length),
    k = Math.max(0, Math.min(1, alpha));
  for (let i = 0; i < p.length; i++) {
    const a = Math.round((p[i] >>> 24) * k);
    if (a) out[i] = ((p[i] & 0xffffff) | (a << 24)) >>> 0;
  }
  return out;
}

/** The neighbors combined into one image of size pixels, each faded, the later on top. */
export function composeNeighbors(
  size: number,
  frames: (Uint32Array | null | undefined)[],
  alpha = LIGHT_ALPHA,
) {
  const out = new Uint32Array(size);
  for (const p of frames) {
    if (!p) continue;
    const f = fade(p, alpha);
    for (let i = 0; i < size; i++) if (f[i]) out[i] = over(out[i], f[i]);
  }
  return out;
}

/** 1 for every pixel with any opacity. */
export const alphaMask = (p: Uint32Array) => Uint8Array.from(p, (v) => (v >>> 24 ? 1 : 0));

/** The center of the mask's pixels, as [x, y] in pixel centers, or null when it is empty. */
export function centroid(m: ArrayLike<number>, w: number): [number, number] | null {
  let n = 0,
    sx = 0,
    sy = 0;
  for (let i = 0; i < m.length; i++)
    if (m[i]) {
      n++;
      sx += i % w;
      sy += (i / w) | 0;
    }
  return n ? [sx / n, sy / n] : null;
}

/** The mask moved by whole pixels. Pixels moved past an edge are dropped. */
export function shiftMask(m: Uint8Array, w: number, h: number, dx: number, dy: number) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) {
    const v = y + dy;
    if (v < 0 || v >= h) continue;
    for (let x = 0; x < w; x++) {
      const u = x + dx;
      if (m[y * w + x] && u >= 0 && u < w) out[v * w + u] = 1;
    }
  }
  return out;
}

/** The mask's edge pixels: those with a side neighbor outside the mask or the canvas. */
export function outlineMask(m: Uint8Array, w: number, h: number) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (
        m[i] &&
        (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w])
      )
        out[i] = 1;
    }
  return out;
}

/**
 * Half the move between the centers of the two frames' pixels, rounded to whole pixels,
 * or null unless both frames have pixels.
 */
export function midShift(prev: Uint32Array, next: Uint32Array, w: number): [number, number] | null {
  const a = centroid(alphaMask(prev), w),
    b = centroid(alphaMask(next), w);
  if (!a || !b) return null;
  return [Math.round((b[0] - a[0]) / 2), Math.round((b[1] - a[1]) / 2)];
}

/**
 * The midpoint guide: the previous frame's shape moved halfway towards the next frame's.
 * shape is the moved silhouette and outline its edge pixels. Null unless both frames have
 * pixels.
 */
export function midpoint(prev: Uint32Array, next: Uint32Array, w: number, h: number) {
  const d = midShift(prev, next, w);
  if (!d) return null;
  const shape = shiftMask(alphaMask(prev), w, h, d[0], d[1]);
  return { dx: d[0], dy: d[1], shape, outline: outlineMask(shape, w, h) };
}

/**
 * An SVG path in pixel units along the border of the mask's pixels: every side between a
 * mask pixel and a pixel outside it (or the canvas edge), joined into straight runs.
 */
export function edgePath(m: Uint8Array, w: number, h: number) {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!m[y * w + x],
    out: string[] = [];
  // Horizontal borders lie on line y, between rows y - 1 and y.
  for (let y = 0; y <= h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const edge = x < w && at(x, y - 1) !== at(x, y);
      if (edge && start < 0) start = x;
      if (!edge && start >= 0) {
        out.push('M' + start + ' ' + y + 'H' + x);
        start = -1;
      }
    }
  }
  // Vertical borders lie on line x, between columns x - 1 and x.
  for (let x = 0; x <= w; x++) {
    let start = -1;
    for (let y = 0; y <= h; y++) {
      const edge = y < h && at(x - 1, y) !== at(x, y);
      if (edge && start < 0) start = y;
      if (!edge && start >= 0) {
        out.push('M' + x + ' ' + start + 'V' + y);
        start = -1;
      }
    }
  }
  return out.join('');
}
