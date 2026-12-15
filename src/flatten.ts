// Flatten a document without a canvas, for the command-line export. It follows
// composite() in engine.ts: visibility and hidden groups, the active palette variation,
// masks, clipping to the layer below, opacity, effects, isolated groups with their own
// opacity and blend mode, and the common blend modes.
import { col, remap, rgb, visible, type Doc } from './engine.ts';
import { isGroup, PASS, plan, type Node } from './groups.ts';

const mixers: Record<string, (b: number, s: number) => number> = {
  'source-over': (_, s) => s,
  multiply: (b, s) => (b * s) / 255,
  screen: (b, s) => b + s - (b * s) / 255,
  darken: Math.min,
  lighten: Math.max,
};
// 'lighter' is the canvas name for additive blending.
export const flattenBlends = [...Object.keys(mixers), 'lighter'];

// Draw color c with coverage a (0 to 1) over dst, using the W3C compositing formulas
// on non-premultiplied 8-bit RGBA.
export function blendPixel(dst: number, c: number, a: number, mode: string) {
  if (a <= 0) return dst;
  const da = (dst >>> 24) / 255;
  if (a >= 1 && mode === 'source-over') return (c | 0xff000000) >>> 0;
  const ch = (v: number, i: number) => (v >>> (i * 8)) & 255;
  if (mode === 'lighter') {
    const ao = Math.min(1, a + da),
      f = (i: number) => Math.min(255, Math.min(255, ch(c, i) * a + ch(dst, i) * da) / ao);
    return rgb(f(0), f(1), f(2), ao * 255);
  }
  const mix = mixers[mode] || mixers['source-over'],
    ao = a + da * (1 - a),
    f = (i: number) => {
      const s = ch(c, i),
        b = ch(dst, i);
      return Math.min(255, (a * (1 - da) * s + a * da * mix(b, s) + (1 - a) * da * b) / ao);
    };
  return rgb(f(0), f(1), f(2), ao * 255);
}

export function flatten(d: Doc, warn: (message: string) => void = () => {}) {
  const { w, h } = d,
    n = w * h,
    out = new Uint32Array(n),
    map = d.variants[d.variant]?.map,
    warned = new Set<string>();
  const usable = (mode: string, who: string) => {
    if (flattenBlends.includes(mode)) return mode;
    if (!warned.has(mode)) warn(who + ' uses ' + mode + ' blending, which is drawn as normal here.');
    warned.add(mode);
    return 'source-over';
  };
  // Draws a list of layers and isolated groups (see plan() in groups.ts) onto dst. Clipping
  // restarts inside each group, and a clipped layer right above a group clips to its result.
  function draw(nodes: Node[], dst: Uint32Array) {
    let base: Float32Array | null = null;
    for (const node of nodes) {
      if (isGroup(node)) {
        const buf = new Uint32Array(n),
          alpha = new Float32Array(n),
          o = node.opacity / 100;
        draw(node.children, buf);
        for (let i = 0; i < n; i++) alpha[i] = (buf[i] >>> 24) / 255;
        base = alpha;
        const mode = node.blend === PASS ? 'source-over' : usable(node.blend, 'Group "' + node.path + '"');
        if (o)
          for (let i = 0; i < n; i++) if (alpha[i]) dst[i] = blendPixel(dst[i], buf[i], alpha[i] * o, mode);
        continue;
      }
      const l = node;
      if (!l.clip) base = null;
      if (!visible(d, l)) continue;
      const p = map ? remap(l.p, map) : l.p,
        alpha = new Float32Array(n),
        clip = l.clip ? base : null;
      for (let i = 0; i < n; i++)
        alpha[i] =
          ((p[i] >>> 24) / 255) *
          (l.mask ? (l.mask[i] >>> 24) / 255 : 1) *
          (l.clip ? (clip ? clip[i] : 0) : 1);
      if (!l.clip) base = alpha;
      const mode = usable(l.blend, 'Layer "' + l.name + '"'),
        o = l.opacity / 100;
      if (!o) continue;
      if (l.fx) {
        const c = col(l.fxColor || '#19191d');
        for (const [ox, oy] of l.fx === 'Outline'
          ? [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ]
          : [[2, 2]])
          for (let y = Math.max(0, oy); y < Math.min(h, h + oy); y++)
            for (let x = Math.max(0, ox); x < Math.min(w, w + ox); x++) {
              const a = alpha[(y - oy) * w + x - ox];
              if (a) dst[y * w + x] = blendPixel(dst[y * w + x], c, a * o, mode);
            }
      }
      for (let i = 0; i < n; i++) if (alpha[i]) dst[i] = blendPixel(dst[i], p[i], alpha[i] * o, mode);
    }
  }
  draw(plan(d.layers, d.groups), out);
  return out;
}
