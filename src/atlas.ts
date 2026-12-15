// Packed texture atlases from a sprite sheet. Pure raster logic without DOM or React,
// shared by the Export dialog and the command-line export in cli.mjs.
import { zlibSync } from 'fflate';
import { cell, type Sheet } from './engine.ts';

export type AtlasOptions = {
  format: 'hash' | 'array';
  padding: number;
  extrude: number;
  pot: boolean;
  maxSize: number;
  dropEmpty: boolean;
  scale: number;
};
export const atlasDefaults: AtlasOptions = {
  format: 'hash',
  padding: 1,
  extrude: 0,
  pot: false,
  maxSize: 4096,
  dropEmpty: true,
  scale: 1,
};
// One packed cell. x, y, w, h locate it in the atlas, trim is its opaque box inside
// the cell in source pixels, and index is the cell number from 0.
export type AtlasFrame = {
  name: string;
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  trim: number[];
};

// Smallest box holding every non-transparent pixel of a cell, relative to the cell.
export function trim(p: Uint32Array, w: number, [x, y, cw, ch]: number[]) {
  let l = cw,
    t = ch,
    r = -1,
    b = -1;
  for (let v = 0; v < ch; v++) {
    const row = (y + v) * w + x;
    for (let u = 0; u < cw; u++)
      if (p[row + u] >>> 24) {
        if (u < l) l = u;
        if (u > r) r = u;
        if (t > v) t = v;
        b = v;
      }
  }
  return r < 0 ? null : [l, t, r - l + 1, b - t + 1];
}

type Rect = { x: number; y: number; w: number; h: number };
const contains = (a: Rect, b: Rect) =>
  b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
// MaxRects with the best short side fit rule. Places sizes in the given order without
// rotation and returns top-left positions, or null when something does not fit.
export function maxRects(sizes: number[][], width: number, height: number) {
  let free: Rect[] = [{ x: 0, y: 0, w: width, h: height }];
  const out: number[][] = [];
  for (const [w, h] of sizes) {
    let best: Rect | null = null,
      short = Infinity,
      long = Infinity;
    for (const f of free)
      if (f.w >= w && f.h >= h) {
        const s = Math.min(f.w - w, f.h - h),
          l = Math.max(f.w - w, f.h - h);
        if (s < short || (s === short && l < long)) {
          best = f;
          short = s;
          long = l;
        }
      }
    if (!best) return null;
    const n = { x: best.x, y: best.y, w, h },
      kept: Rect[] = [],
      split: Rect[] = [];
    out.push([n.x, n.y]);
    for (const f of free) {
      if (n.x >= f.x + f.w || n.x + w <= f.x || n.y >= f.y + f.h || n.y + h <= f.y) {
        kept.push(f);
        continue;
      }
      if (n.x > f.x) split.push({ x: f.x, y: f.y, w: n.x - f.x, h: f.h });
      if (n.x + w < f.x + f.w) split.push({ x: n.x + w, y: f.y, w: f.x + f.w - n.x - w, h: f.h });
      if (n.y > f.y) split.push({ x: f.x, y: f.y, w: f.w, h: n.y - f.y });
      if (n.y + h < f.y + f.h) split.push({ x: f.x, y: n.y + h, w: f.w, h: f.y + f.h - n.y - h });
    }
    // Kept rectangles never contain each other, so only the new pieces need checking.
    const fresh = split.filter(
      (a, i) =>
        !kept.some((b) => contains(b, a)) &&
        !split.some((b, j) => j !== i && contains(b, a) && (j < i || !contains(a, b))),
    );
    free = kept.filter((a) => !fresh.some((b) => contains(b, a))).concat(fresh);
  }
  return out;
}

const pow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));
// Choose a compact atlas for padded sizes. Each item reserves padding to its right
// and bottom, and the bin is padding larger, so the outer edge needs no padding.
export function packSizes(sizes: number[][], padding: number, pot: boolean, maxSize: number) {
  const order = sizes
      .map((_, i) => i)
      .sort(
        (a, b) =>
          Math.max(...sizes[b]) - Math.max(...sizes[a]) ||
          sizes[b][1] - sizes[a][1] ||
          sizes[b][0] - sizes[a][0] ||
          a - b,
      ),
    padded = order.map((i) => [sizes[i][0] + padding, sizes[i][1] + padding]),
    widest = Math.max(...sizes.map((s) => s[0])),
    area = sizes.reduce((n, [w, h]) => n + (w + padding) * (h + padding), 0),
    widths = new Set<number>();
  if (pot) for (let w = pow2(widest); w <= maxSize; w *= 2) widths.add(w);
  else
    for (let f = 0.5; f <= 3; f += 0.125)
      widths.add(Math.min(maxSize, Math.max(widest, Math.round(Math.sqrt(area) * f))));
  let best: { w: number; h: number; at: number[][] } | null = null;
  for (const width of [...widths].sort((a, b) => a - b)) {
    const at = maxRects(padded, width + padding, maxSize + padding);
    if (!at) continue;
    let w = Math.max(...at.map(([x], k) => x + padded[k][0] - padding)),
      h = Math.max(...at.map(([, y], k) => y + padded[k][1] - padding));
    if (pot) [w, h] = [pow2(w), pow2(h)];
    if (w > maxSize || h > maxSize) continue;
    // Prefer the shortest longest side, which GPUs limit, then the smallest area.
    const side = Math.max(w, h) - (best ? Math.max(best.w, best.h) : Infinity);
    if (side < 0 || (side === 0 && w * h < best.w * best.h)) {
      const positions: number[][] = [];
      order.forEach((i, k) => (positions[i] = at[k]));
      best = { w, h, at: positions };
    }
  }
  if (!best)
    throw Error('The sprites do not fit in ' + maxSize + ' × ' + maxSize + '. Lower the scale or padding.');
  return best;
}

// Trim, pack and composite the cells of a flattened sheet p (doc width w), and describe
// them in the TexturePacker JSON Hash or JSON Array layout. Frame data is in output
// pixels, so a scaled atlas reports scaled frames with meta.scale "1".
export function atlas(
  p: Uint32Array,
  w: number,
  sheet: Sheet,
  name: string,
  options: Partial<AtlasOptions> = {},
  image = name + '.png',
) {
  const o = { ...atlasDefaults, ...options },
    k = o.scale,
    e = o.extrude;
  if (!Number.isInteger(k) || k < 1 || k > 16) throw Error('Use an atlas scale from 1 to 16');
  if (!Number.isInteger(o.padding) || o.padding < 0 || o.padding > 64)
    throw Error('Use padding from 0 to 64');
  if (e !== 0 && e !== 1) throw Error('Extrude must be 0 or 1');
  if (!Number.isInteger(o.maxSize) || o.maxSize < 1 || o.maxSize > 4096)
    throw Error('Use a maximum size up to 4096');
  const { cw, ch } = sheet,
    seen = new Set<string>(),
    frames: AtlasFrame[] = [];
  for (let i = 0; i < sheet.cols * sheet.rows; i++) {
    const t = trim(p, w, cell(sheet, i));
    if (!t && o.dropEmpty) continue;
    let n = String(sheet.names?.[i] ?? '').trim() || name + '_' + i;
    if (seen.has(n)) n += '_' + i;
    while (seen.has(n)) n += '_';
    seen.add(n);
    // An empty cell that is kept becomes a single transparent pixel.
    const box = t || [0, 0, 1, 1];
    frames.push({ name: n, index: i, x: 0, y: 0, w: box[2] * k, h: box[3] * k, trim: box });
  }
  if (!frames.length) throw Error('Every cell is empty');
  const size = packSizes(
    frames.map((f) => [f.w + 2 * e, f.h + 2 * e]),
    o.padding,
    o.pot,
    o.maxSize,
  );
  const out = new Uint32Array(size.w * size.h);
  frames.forEach((f, j) => {
    f.x = size.at[j][0] + e;
    f.y = size.at[j][1] + e;
    const [cx, cy] = cell(sheet, f.index),
      sx = cx + f.trim[0],
      sy = cy + f.trim[1];
    // Extruded borders repeat the nearest edge pixel, corners included.
    for (let Y = -e; Y < f.h + e; Y++) {
      const src = (sy + Math.floor(Math.min(f.h - 1, Math.max(0, Y)) / k)) * w + sx,
        dst = (f.y + Y) * size.w + f.x;
      for (let X = -e; X < f.w + e; X++)
        out[dst + X] = p[src + Math.floor(Math.min(f.w - 1, Math.max(0, X)) / k)];
    }
  });
  const pivot = sheet.pivot ? { x: sheet.pivot[0] / cw, y: sheet.pivot[1] / ch } : { x: 0.5, y: 0.5 },
    s = sheet.slice || 0,
    entry = (f: AtlasFrame) => ({
      frame: { x: f.x, y: f.y, w: f.w, h: f.h },
      rotated: false,
      trimmed: f.trim[0] > 0 || f.trim[1] > 0 || f.trim[2] < cw || f.trim[3] < ch,
      spriteSourceSize: { x: f.trim[0] * k, y: f.trim[1] * k, w: f.w, h: f.h },
      sourceSize: { w: cw * k, h: ch * k },
      pivot,
      // Nine-slice center rectangle in source pixels, as TexturePacker writes it.
      ...(s > 0 && { scale9Borders: { x: s * k, y: s * k, w: (cw - 2 * s) * k, h: (ch - 2 * s) * k } }),
    }),
    data = {
      frames:
        o.format === 'array'
          ? frames.map((f) => ({ filename: f.name, ...entry(f) }))
          : Object.fromEntries(frames.map((f) => [f.name, entry(f)])),
      meta: {
        app: 'Pixa',
        version: '1.0',
        image,
        format: 'RGBA8888',
        size: { w: size.w, h: size.h },
        scale: '1',
      },
    };
  return { w: size.w, h: size.h, pixels: out, frames, data };
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
// Minimal lossless 8-bit RGBA PNG writer, so exports keep exact translucent colors
// and work without a canvas.
export function encodePng(p: Uint32Array, w: number, h: number) {
  const bytes = new Uint8Array(p.buffer, p.byteOffset, w * h * 4),
    raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(bytes.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunks: Uint8Array[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  function chunk(type: string, data: Uint8Array) {
    const c = new Uint8Array(data.length + 12),
      v = new DataView(c.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i);
    c.set(data, 8);
    v.setUint32(data.length + 8, crc(c.subarray(4, data.length + 8)));
    chunks.push(c);
  }
  const head = new Uint8Array(13),
    v = new DataView(head.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  head.set([8, 6, 0, 0, 0], 8);
  chunk('IHDR', head);
  chunk('IDAT', zlibSync(raw, { level: 6 }));
  chunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
