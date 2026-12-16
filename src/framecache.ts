// Flattened images of frames for the timeline, onion skins, the light table and the
// Preview player.
//
// A frame's image depends only on its cels and the layer settings, so it is cached under
// a key built from cel array identities (committed arrays are never changed in place)
// and the layer properties. Frames are read from doc.cels, never from doc.layers, whose
// active array may be a stroke in progress.
import { celId, celOf, currentAnimation, at, showFrame } from './animation';
import { canvas, compositeApart, type Doc, type Layer } from './engine';
import { composeGhosts, ghostFrames, type OnionSettings } from './onion';
import { composeNeighbors, edgePath, lightNeighbors, midpoint, type LightTableSettings } from './lighttable';

const serials = new WeakMap<object, number>();
let serial = 0;
const idOf = (o: object | undefined | null) => {
  if (!o) return '';
  let n = serials.get(o);
  if (n == null) serials.set(o, (n = ++serial));
  return String(n);
};

// Layer settings without pixels, computed once per layer list.
const props = new WeakMap<Layer[], string>();
function settingsKey(d: Doc) {
  let k = props.get(d.layers);
  if (k == null) {
    k = JSON.stringify(
      d.layers.map((l) => {
        const out: any = { ...l };
        delete out.p;
        delete out.mask;
        return out;
      }),
    );
    props.set(d.layers, k);
  }
  return [d.w, d.h, k, d.variant, JSON.stringify(d.groups || null), d.hidden.join('/')].join('|');
}

/** A key that changes whenever frame f of animation a would look different. */
export function frameKey(d: Doc, a: number, f: number) {
  const fr = d.animations?.[a]?.frames[f];
  if (!fr) return '';
  return (
    idOf(d.variants?.[d.variant]?.map) +
    settingsKey(d) +
    '|' +
    d.layers
      .map((l) => {
        const c = celOf(d, celId(fr, l.id));
        return c ? idOf(c.p) + '.' + idOf(c.mask) : '';
      })
      .join(',')
  );
}

type Entry = { c: HTMLCanvasElement; p?: Uint32Array; urls: Map<number, string> };
const images = new Map<string, Entry>();
let bytes = 0;
const LIMIT = 96 * 1024 * 1024;

function entry(d: Doc, a: number, f: number): Entry | null {
  const key = frameKey(d, a, f);
  if (!key) return null;
  let e = images.get(key);
  if (e) {
    // Most recently used last.
    images.delete(key);
    images.set(key, e);
    return e;
  }
  e = { c: compositeApart(showFrame(d, a, f)), urls: new Map() };
  images.set(key, e);
  bytes += d.w * d.h * 4;
  for (const [k, old] of images) {
    if (bytes <= LIMIT || images.size <= 1) break;
    images.delete(k);
    bytes -= old.c.width * old.c.height * 4 * (old.p ? 2 : 1);
  }
  return e;
}

/** The flattened frame as a canvas. Do not draw on it. */
export const frameCanvas = (d: Doc, a: number, f: number) => entry(d, a, f)?.c || null;

/** The flattened frame's pixels. Do not change them. */
export function framePixels(d: Doc, a: number, f: number) {
  const e = entry(d, a, f);
  if (!e) return null;
  if (!e.p) {
    e.p = new Uint32Array(e.c.getContext('2d')!.getImageData(0, 0, e.c.width, e.c.height).data.buffer);
    bytes += e.p.byteLength;
  }
  return e.p;
}

/** A thumbnail data URL that fits in a size × size box, kept with the frame image. */
export function thumbnail(d: Doc, a: number, f: number, size = 96) {
  const e = entry(d, a, f);
  if (!e) return '';
  let url = e.urls.get(size);
  if (!url) {
    const k = Math.min(1, size / Math.max(d.w, d.h)),
      t = canvas(Math.max(1, Math.round(d.w * k)), Math.max(1, Math.round(d.h * k))),
      g = t.getContext('2d')!;
    g.imageSmoothingEnabled = k < 1;
    g.drawImage(e.c, 0, 0, t.width, t.height);
    url = t.toDataURL();
    e.urls.set(size, url);
  }
  return url;
}

let ghostKey = '',
  ghostImage: ImageData | null = null;
/**
 * The onion skin overlay for the current frame, or a null image when there is nothing to
 * show. The image is composed again only when its key changes.
 */
export function onionImage(d: Doc, o: OnionSettings): { key: string; image: ImageData | null } {
  const an = d.animations ? currentAnimation(d) : null;
  if (!o.on || !an || an.frames.length < 2) return { key: '', image: null };
  const { a, f } = at(d),
    ghosts = ghostFrames(an.frames.length, f, o.n, an.direction, o.loop && an.loop),
    key =
      [d.w, d.h, o.n, o.opacity].join() +
      ghosts.map((g) => '|' + g.side + g.k + ':' + frameKey(d, a, g.f)).join('');
  if (key !== ghostKey) {
    const p = composeGhosts(
      d.w * d.h,
      ghosts.map((ghost) => ({ p: framePixels(d, a, ghost.f)!, ghost, count: o.n, opacity: o.opacity })),
    );
    ghostKey = key;
    ghostImage = new ImageData(new Uint8ClampedArray(p.buffer), d.w, d.h);
  }
  return { key, image: ghostImage };
}

export type LightTableView = {
  key: string;
  /** The neighbors at half opacity, for the Overlaid mode. */
  image: ImageData | null;
  prev: number | null;
  next: number | null;
  /** SVG path of the midpoint outline in canvas pixels, or '' for none. */
  outline: string;
};
const NO_LIGHT: LightTableView = { key: '', image: null, prev: null, next: null, outline: '' };
let lightView = NO_LIGHT;
/**
 * The inbetween light table for the current frame: its neighbors in the current animation
 * and, in the Overlaid mode, their combined image. Composed again only when its key changes.
 */
export function lightTable(d: Doc, s: LightTableSettings): LightTableView {
  const an = d.animations ? currentAnimation(d) : null;
  if (!s.on || !an) return NO_LIGHT;
  const { a, f } = at(d),
    { prev, next } = lightNeighbors(an.frames.length, f, an.direction, an.loop);
  if (prev == null && next == null) return NO_LIGHT;
  const key = ['light', d.w, d.h, s.mode, s.outline, prev, next]
    .concat([prev, next].map((g) => (g == null ? '' : frameKey(d, a, g))))
    .join('|');
  if (key !== lightView.key) {
    const pixels = (g: number | null) => (g == null ? null : framePixels(d, a, g)),
      p = pixels(prev),
      n = pixels(next),
      mid = s.outline && p && n ? midpoint(p, n, d.w, d.h) : null;
    let image: ImageData | null = null;
    if (s.mode === 'Overlaid') {
      const out = composeNeighbors(d.w * d.h, [p, n]);
      image = new ImageData(new Uint8ClampedArray(out.buffer), d.w, d.h);
    }
    lightView = { key, image, prev, next, outline: mid ? edgePath(mid.shape, d.w, d.h) : '' };
  }
  return lightView;
}
