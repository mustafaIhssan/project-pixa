// Onion skinning. Pure: which frames are ghosted, how they are tinted and how the ghosts
// combine into one overlay image. The stage draws that image under the current frame as
// a non-artwork overlay, so it never reaches exports. No DOM and no React.
import type { Direction } from './animation.ts';
import { over, rgb } from './engine.ts';

export type OnionSettings = {
  on: boolean;
  /** Frames shown on each side, 1 to 5. */
  n: number;
  /** Opacity of the nearest ghost, 5 to 100 percent. */
  opacity: number;
  /** Wrap around a looping animation, so the last frame shows the first one ahead. */
  loop: boolean;
};
export const ONION_DEFAULTS: OnionSettings = { on: false, n: 2, opacity: 45, loop: false };
/** Frames played before the current one are tinted red, frames after it blue. */
export const BEFORE_TINT = rgb(255, 56, 72),
  AFTER_TINT = rgb(56, 128, 255);

/** A ghosted frame: side -1 plays before the current frame, 1 after; k counts away from it. */
export type Ghost = { f: number; side: -1 | 1; k: number };

/** Settings from storage, with every value in range. */
export function onionSettings(raw: any): OnionSettings {
  const num = (v: any, lo: number, hi: number, d: number) =>
    Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d;
  return {
    on: !!raw?.on,
    n: num(raw?.n, 1, 5, ONION_DEFAULTS.n),
    opacity: num(raw?.opacity, 5, 100, ONION_DEFAULTS.opacity),
    loop: !!raw?.loop,
  };
}

/**
 * The frames ghosted around frame f of an n-frame animation, nearest first on each side.
 * "Before" and "after" follow the playing order, so a Reverse animation ghosts higher
 * frames as before. With wrap (a looping Forward or Reverse animation), the first played
 * frame shows after the last one and the last before the first. Ping-pong never wraps.
 * The current frame and repeats are left out.
 */
export function ghostFrames(
  n: number,
  f: number,
  count: number,
  direction: Direction,
  wrap = false,
): Ghost[] {
  const out: Ghost[] = [],
    seen = new Set([f]),
    step = direction === 'Reverse' ? -1 : 1,
    turn = wrap && direction !== 'Ping-pong';
  count = Math.max(0, Math.min(5, Math.floor(count)));
  for (let k = 1; k <= count; k++)
    for (const side of [-1, 1] as const) {
      let g = f + side * step * k;
      if (turn) g = ((g % n) + n) % n;
      if (g < 0 || g >= n || seen.has(g)) continue;
      seen.add(g);
      out.push({ f: g, side, k });
    }
  return out;
}

/** Opacity (0 to 1) of a ghost k frames away: the nearest at full setting, fading outwards. */
export const ghostAlpha = (k: number, count: number, opacity: number) =>
  Math.max(0, Math.min(1, ((opacity / 100) * (count - k + 1)) / Math.max(1, count)));

/** A pixel recolored toward tint, keeping some of its own color, at alpha times its opacity. */
export function tintPixel(c: number, tint: number, alpha: number) {
  const a = Math.round((c >>> 24) * Math.max(0, Math.min(1, alpha)));
  if (!a) return 0;
  const mixc = (i: number) => ((c >>> i) & 255) * 0.35 + ((tint >>> i) & 255) * 0.65;
  return rgb(mixc(0), mixc(8), mixc(16), a);
}

/** Tints a whole image. Returns a new array. */
export function tint(p: Uint32Array, color: number, alpha: number) {
  const out = new Uint32Array(p.length);
  for (let i = 0; i < p.length; i++) if (p[i] >>> 24) out[i] = tintPixel(p[i], color, alpha);
  return out;
}

/**
 * Combines ghosts into one image of size pixels. Farther ghosts are drawn first, so the
 * nearest frames sit on top. Each source is a flattened frame.
 */
export function composeGhosts(
  size: number,
  ghosts: { p: Uint32Array; ghost: Ghost; count: number; opacity: number }[],
) {
  const out = new Uint32Array(size),
    order = ghosts.slice().sort((x, y) => y.ghost.k - x.ghost.k || x.ghost.side - y.ghost.side);
  for (const { p, ghost, count, opacity } of order) {
    const color = ghost.side < 0 ? BEFORE_TINT : AFTER_TINT,
      alpha = ghostAlpha(ghost.k, count, opacity);
    if (alpha <= 0) continue;
    for (let i = 0; i < size; i++) if (p[i] >>> 24) out[i] = over(out[i], tintPixel(p[i], color, alpha));
  }
  return out;
}
