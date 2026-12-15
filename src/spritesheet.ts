// Sprite sheet export: one row per animation and one column per frame, plus TexturePacker
// JSON Hash data with Aseprite-style frame tags. Pure: compositing is passed in, so the
// browser can use composite() and tests or the command line flatten().
import { celId, framePivot, showFrame, syncFrame, type Direction } from './animation.ts';
import type { Doc } from './engine.ts';

export const TAG_DIRECTIONS: Record<Direction, 'forward' | 'reverse' | 'pingpong'> = {
  Forward: 'forward',
  Reverse: 'reverse',
  'Ping-pong': 'pingpong',
};

/**
 * compose(frameDoc) returns the flattened w × h pixels of a document showing one frame
 * (see showFrame). Frames with the same cels are composed once. Frames are named
 * "<animation>_<index from 0>"; a repeated name gets a numeric suffix.
 */
export function spriteSheet(
  d: Doc,
  compose: (frame: Doc) => Uint32Array,
  { name = d.name, scale = 1 }: { name?: string; scale?: number } = {},
) {
  d = syncFrame(d);
  const anims = d.animations!,
    k = Math.max(1, Math.floor(scale)),
    cw = d.w * k,
    ch = d.h * k,
    cols = Math.max(...anims.map((a) => a.frames.length)),
    W = cw * cols,
    H = ch * anims.length;
  if (W * H > 33554432 || Math.max(W, H) > 16384) throw Error('Reduce export scale');
  const pixels = new Uint32Array(W * H),
    frames: Record<string, any> = {},
    frameTags: any[] = [],
    memo = new Map<string, Uint32Array>();
  let index = 0;
  anims.forEach((an, r) => {
    const from = index;
    an.frames.forEach((fr, c) => {
      const key = d.layers.map((l) => celId(fr, l.id) || '').join('\n');
      let p = memo.get(key);
      if (!p) {
        p = compose(showFrame(d, r, c));
        memo.set(key, p);
      }
      const x0 = c * cw,
        y0 = r * ch;
      for (let y = 0; y < ch; y++) {
        const row = ((y / k) | 0) * d.w;
        for (let x = 0; x < cw; x++) pixels[(y0 + y) * W + x0 + x] = p[row + ((x / k) | 0)];
      }
      let n = an.name + '_' + c;
      for (let i = 2; frames[n]; i++) n = an.name + '_' + c + '_' + i;
      const [px, py] = framePivot(d, r, c);
      frames[n] = {
        frame: { x: x0, y: y0, w: cw, h: ch },
        rotated: false,
        trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: cw, h: ch },
        sourceSize: { w: cw, h: ch },
        pivot: { x: px / d.w, y: py / d.h },
        duration: fr.duration,
      };
      index++;
    });
    const tag: any = {
      name: an.name,
      from,
      to: index - 1,
      direction: TAG_DIRECTIONS[an.direction] || 'forward',
      loop: an.loop,
    };
    if (an.pivot) tag.pivot = { x: an.pivot[0] / d.w, y: an.pivot[1] / d.h };
    frameTags.push(tag);
  });
  const data = {
    frames,
    meta: {
      app: 'Pixa',
      image: name + '.png',
      format: 'RGBA8888',
      size: { w: W, h: H },
      scale: String(k),
      frameTags,
    },
  };
  return { w: W, h: H, pixels, data };
}
