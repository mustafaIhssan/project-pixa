// Animation exports: GIF and APNG per animation and a ZIP of one PNG per frame. Pure:
// compositing is passed in, so the browser uses composite() and the command line and
// tests use flatten().
import { strToU8, zipSync } from 'fflate';
import { celId, framePivot, showFrame, syncFrame, type Animation } from './animation.ts';
import { encodeAPNG } from './apng.ts';
import type { Doc } from './engine.ts';
import { encodeGIF } from './gif.ts';
import { encodeRGBA } from './png.ts';
import { TAG_DIRECTIONS } from './spritesheet.ts';

export type Compose = (frame: Doc) => Uint32Array;
export type AnimFormat = 'GIF' | 'APNG';
export type Output = { files: Record<string, Uint8Array>; notices: string[] };

/**
 * Frame indices in play order. Reverse plays the frames backwards; Ping-pong plays forward
 * then back without repeating the end frames: 0 1 2 3 2 1.
 */
export function playOrder(an: Pick<Animation, 'direction' | 'frames'>) {
  const n = an.frames.length,
    forward = Array.from({ length: n }, (_, i) => i);
  if (an.direction === 'Reverse') return forward.reverse();
  if (an.direction === 'Ping-pong') return [...forward, ...forward.slice(1, -1).reverse()];
  return forward;
}

/** A file name from an animation or project name. */
export const fileName = (s: string, fallback = 'Animation') => s.replace(/[^\w -]/g, '_').trim() || fallback;

/** Unique file-safe names for the animations, in order. */
export function animationNames(d: Doc) {
  const used = new Set<string>();
  return d.animations!.map((an) => {
    const base = fileName(an.name);
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = base + '_' + i;
    used.add(n.toLowerCase());
    return n;
  });
}

const checkScale = (d: Doc, k: number) => {
  if (!Number.isInteger(k) || k < 1 || k > 16) throw Error('Scale must be a whole number from 1 to 16');
  if (d.w * k * d.h * k > 33554432 || Math.max(d.w, d.h) * k > 16384) throw Error('Reduce export scale');
};
function scaled(p: Uint32Array, w: number, h: number, k: number) {
  if (k === 1) return p;
  const W = w * k,
    out = new Uint32Array(W * h * k);
  for (let y = 0; y < h * k; y++) {
    const row = ((y / k) | 0) * w;
    for (let x = 0; x < W; x++) out[y * W + x] = p[row + ((x / k) | 0)];
  }
  return out;
}

/**
 * The composed, scaled pixels of every frame of animation a, in frame order. Frames with
 * the same cels are composed once.
 */
export function framePixels(d: Doc, a: number, compose: Compose, k = 1) {
  d = syncFrame(d);
  checkScale(d, k);
  const memo = new Map<string, Uint32Array>();
  return d.animations![a].frames.map((fr, f) => {
    const key = d.layers.map((l) => celId(fr, l.id) || '').join('\n');
    let p = memo.get(key);
    if (!p) {
      p = scaled(compose(showFrame(d, a, f)), d.w, d.h, k);
      memo.set(key, p);
    }
    return p;
  });
}

/** One GIF or APNG of animation a, with its direction and loop applied. */
export function encodeAnimation(d: Doc, a: number, format: AnimFormat, compose: Compose, k = 1) {
  d = syncFrame(d);
  const an = d.animations![a],
    pixels = framePixels(d, a, compose, k),
    frames = playOrder(an).map((i) => ({ p: pixels[i], duration: an.frames[i].duration })),
    w = d.w * k,
    h = d.h * k;
  if (format === 'APNG')
    return { bytes: encodeAPNG(frames, w, h, { loop: an.loop }), notices: [] as string[] };
  return encodeGIF(frames, w, h, { loop: an.loop, palette: d.palette, label: an.name });
}

/**
 * GIF or APNG files for the chosen animations (default: all), named
 * "<animation>.gif" or ".apng".
 */
export function animationFiles(
  d: Doc,
  format: AnimFormat,
  compose: Compose,
  { scale = 1, animations }: { scale?: number; animations?: number[] } = {},
): Output {
  d = syncFrame(d);
  const names = animationNames(d),
    files: Record<string, Uint8Array> = {},
    notices: string[] = [];
  for (const a of animations ?? d.animations!.map((_, i) => i)) {
    const out = encodeAnimation(d, a, format, compose, scale);
    files[names[a] + (format === 'GIF' ? '.gif' : '.apng')] = out.bytes;
    notices.push(...out.notices);
  }
  return { files, notices };
}

/**
 * One PNG per frame, as "<animation>/<animation>_<index from 0>.png", plus animation.json
 * with each animation's direction, loop and pivot and each frame's file, duration and
 * pivot. Pivots are normalized to the frame, like the sprite sheet JSON.
 */
export function frameFiles(
  d: Doc,
  compose: Compose,
  { scale = 1, animations, name = d.name }: { scale?: number; animations?: number[]; name?: string } = {},
): Output {
  d = syncFrame(d);
  const names = animationNames(d),
    files: Record<string, Uint8Array> = {},
    list: any[] = [],
    w = d.w * scale,
    h = d.h * scale;
  for (const a of animations ?? d.animations!.map((_, i) => i)) {
    const an = d.animations![a],
      dir = names[a],
      pixels = framePixels(d, a, compose, scale),
      entry: any = {
        name: an.name,
        direction: TAG_DIRECTIONS[an.direction] || 'forward',
        loop: an.loop,
        frames: an.frames.map((fr, f) => {
          const file = dir + '/' + dir + '_' + f + '.png',
            [px, py] = framePivot(d, a, f);
          files[file] = encodeRGBA(pixels[f], w, h);
          return { file, duration: fr.duration, pivot: { x: px / d.w, y: py / d.h } };
        }),
      };
    if (an.pivot) entry.pivot = { x: an.pivot[0] / d.w, y: an.pivot[1] / d.h };
    list.push(entry);
  }
  files['animation.json'] = strToU8(
    JSON.stringify({ app: 'Pixa', name, size: { w, h }, scale: String(scale), animations: list }, null, 2),
  );
  return { files, notices: [] };
}

/** A stored ZIP of files, which are already compressed images. */
export const zip = (files: Record<string, Uint8Array>) => zipSync(files, { level: 0 });
