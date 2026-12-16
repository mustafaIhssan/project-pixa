// Pure PNG encoders, and a decoder for the 8-bit RGBA PNGs they write. Pixels are Uint32 values laid out like the engine: red in the low
// byte and alpha in the high byte, so their bytes read R, G, B, A on little-endian hosts.
import { unzlibSync, zlibSync } from 'fflate';

const table = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  table[n] = c >>> 0;
}
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(data.length + 12),
    v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}
export const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
export function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
// The IHDR chunk for 8-bit samples of a color type.
export function header(w: number, h: number, colorType: number) {
  if (!(w > 0 && h > 0)) throw Error('Image is empty');
  const head = new Uint8Array(13),
    v = new DataView(head.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  head[8] = 8;
  head[9] = colorType;
  return chunk('IHDR', head);
}
// The zlib stream of image data: rows holds bytes per pixel × width bytes for each row,
// and every row gets filter 0.
export function imageData(rows: Uint8Array, h: number) {
  const stride = rows.length / h,
    raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rows.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return zlibSync(raw, { level: 9 });
}
function png(w: number, h: number, colorType: number, rows: Uint8Array, extra: Uint8Array[] = []) {
  const head = header(w, h, colorType);
  return concat([
    SIGNATURE,
    head,
    ...extra,
    chunk('IDAT', imageData(rows, h)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
// 8-bit RGBA PNG (color type 6).
export function encodeRGBA(p: Uint32Array, w: number, h: number) {
  if (p.length !== w * h) throw Error('Pixel count does not match size');
  return png(w, h, 6, new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
}
export const MAX_INDEXED = 256;
const opaque = (s: string) => {
  const n = parseInt(s.replace('#', '').slice(0, 6), 16) || 0;
  return ((n >> 16) | (n & 0xff00) | ((n & 255) << 16) | 0xff000000) >>> 0;
};
// Assign every pixel an index. Palette entries keep their slots (index i is palette[i]),
// so palette-swap shaders keep working. Pixels missing from the palette are appended in
// reading order, all fully transparent pixels sharing one entry.
export function indexPixels(p: Uint32Array, palette: string[]) {
  const colors = palette.map(opaque),
    slots = new Map<number, number>();
  colors.forEach((c, i) => {
    if (!slots.has(c)) slots.set(c, i);
  });
  const indices = new Uint8Array(p.length);
  for (let i = 0; i < p.length; i++) {
    const v = p[i] >>> 24 ? p[i] >>> 0 : 0;
    let k = slots.get(v);
    if (k == null) {
      k = colors.length;
      slots.set(v, k);
      colors.push(v);
    }
    indices[i] = k;
  }
  if (colors.length > MAX_INDEXED)
    throw Error(
      'Indexed PNG holds at most 256 colors, but this image needs ' +
        colors.length +
        ' (' +
        palette.length +
        ' palette entries and ' +
        (colors.length - palette.length) +
        ' other colors). Reduce colors or use PNG.',
    );
  return { colors, indices };
}
// 8-bit palette PNG (color type 3) with PLTE and, when needed, tRNS.
export function encodeIndexed(indices: Uint8Array, w: number, h: number, colors: number[]) {
  if (indices.length !== w * h) throw Error('Pixel count does not match size');
  if (!colors.length || colors.length > MAX_INDEXED) throw Error('Indexed PNG needs 1 to 256 colors');
  const plte = new Uint8Array(colors.length * 3);
  let alphas = 0;
  colors.forEach((c, i) => {
    plte[i * 3] = c & 255;
    plte[i * 3 + 1] = (c >> 8) & 255;
    plte[i * 3 + 2] = (c >> 16) & 255;
    if (c >>> 24 < 255) alphas = i + 1;
  });
  const extra = [chunk('PLTE', plte)];
  if (alphas)
    extra.push(
      chunk(
        'tRNS',
        Uint8Array.from(colors.slice(0, alphas), (c) => c >>> 24),
      ),
    );
  return png(w, h, 3, indices, extra);
}
export function encodeIndexedPNG(p: Uint32Array, w: number, h: number, palette: string[]) {
  const { colors, indices } = indexPixels(p, palette);
  return encodeIndexed(indices, w, h, colors);
}

/**
 * Decodes an 8-bit RGBA PNG without interlacing, the kind encodeRGBA writes, with any of the
 * five row filters. Other PNGs throw; the browser decodes those.
 */
export function decodeRGBA(b: Uint8Array) {
  if (b.length < 33 || SIGNATURE.some((v, i) => b[i] !== v)) throw Error('Not a PNG');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    w = v.getUint32(16),
    h = v.getUint32(20);
  if (b[24] !== 8 || b[25] !== 6 || b[28] !== 0) throw Error('Only 8-bit RGBA PNGs are read here');
  if (!(w > 0 && h > 0 && w * h <= 1 << 24)) throw Error('Image size is out of range');
  const parts: Uint8Array[] = [];
  for (let i = 8; i + 8 <= b.length;) {
    const n = v.getUint32(i),
      type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    if (i + 12 + n > b.length) throw Error('PNG is truncated');
    if (type === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + n));
    if (type === 'IEND') break;
    i += 12 + n;
  }
  const stride = w * 4,
    raw = unzlibSync(concat(parts), { out: new Uint8Array((stride + 1) * h) }),
    out = new Uint8Array(stride * h);
  if (raw.length < (stride + 1) * h) throw Error('PNG is truncated');
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)],
      row = y * stride;
    for (let x = 0; x < stride; x++) {
      const c = raw[y * (stride + 1) + 1 + x],
        a = x >= 4 ? out[row + x - 4] : 0,
        up = y ? out[row - stride + x] : 0,
        ul = y && x >= 4 ? out[row - stride + x - 4] : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = up;
      else if (f === 3) pred = (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - ul,
          pa = Math.abs(p - a),
          pb = Math.abs(p - up),
          pc = Math.abs(p - ul);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? up : ul;
      } else if (f !== 0) throw Error('Unknown PNG filter');
      out[row + x] = (c + pred) & 255;
    }
  }
  return { w, h, p: new Uint32Array(out.buffer) };
}
