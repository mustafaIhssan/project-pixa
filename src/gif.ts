// Animated GIF encoder. Pure: no DOM. Pixels are engine Uint32 values (red in the low
// byte, alpha in the high byte). GIF has 1-bit transparency and at most 256 colors per
// frame, so alpha below 128 becomes transparent and larger color sets are reduced.

export type GifFrame = { p: Uint32Array; duration: number };
export type GifOptions = {
  loop: boolean;
  /** Opaque colors (#RRGGBB) preferred when a frame needs reducing. */
  palette?: string[];
  /** Used in notices, e.g. the animation name. */
  label?: string;
};

const MAX_CODE = 4096;

/** Delay in centiseconds: nearest 10 ms, at least 20 ms, because browsers clamp smaller delays. */
export const gifDelay = (ms: number) => Math.min(65535, Math.max(2, Math.round(ms / 10)));

/**
 * GIF LZW with variable code sizes from minCodeSize + 1 up to 12 bits. A clear code starts
 * the stream and is written again whenever the 4096-entry table fills. Returns the packed
 * bytes before splitting into sub-blocks.
 */
export function lzw(indices: Uint8Array, minCodeSize: number) {
  const clear = 1 << minCodeSize,
    eoi = clear + 1,
    out = new Bytes();
  let size = minCodeSize + 1,
    next = eoi + 1,
    acc = 0,
    bits = 0,
    table = new Map<number, number>();
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };
  emit(clear);
  if (!indices.length) {
    emit(eoi);
    if (bits) out.push(acc & 255);
    return out.done();
  }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i],
      key = prefix * 256 + k,
      found = table.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next === MAX_CODE) {
      // The table is full: start again with a clear code.
      emit(clear);
      table = new Map();
      next = eoi + 1;
      size = minCodeSize + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  // The decoder adds one more entry after the last code, which may widen the end code.
  if (next < MAX_CODE && next >= 1 << size) size++;
  emit(eoi);
  if (bits) out.push(acc & 255);
  return out.done();
}

// A growable byte buffer, so large frames never pass through spread arguments.
class Bytes {
  b = new Uint8Array(1 << 16);
  n = 0;
  room(k: number) {
    if (this.n + k <= this.b.length) return;
    let size = this.b.length * 2;
    while (size < this.n + k) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.b.subarray(0, this.n));
    this.b = next;
  }
  push(...v: number[]) {
    this.room(v.length);
    for (const x of v) this.b[this.n++] = x;
  }
  word(v: number) {
    this.push(v & 255, (v >> 8) & 255);
  }
  array(a: ArrayLike<number>) {
    this.room(a.length);
    this.b.set(a, this.n);
    this.n += a.length;
  }
  // Data sub-blocks of at most 255 bytes, ended by an empty block.
  blocks(data: Uint8Array) {
    for (let i = 0; i < data.length; i += 255) {
      const k = Math.min(255, data.length - i);
      this.push(k);
      this.array(data.subarray(i, i + k));
    }
    this.push(0);
  }
  done() {
    return this.b.slice(0, this.n);
  }
}

const opaqueRGB = (c: number) => c & 0xffffff;
const parseHex = (s: string) => {
  const n = parseInt(String(s).replace('#', '').slice(0, 6), 16) || 0;
  // #RRGGBB to the engine's byte order (red low).
  return (n >> 16) | (n & 0xff00) | ((n & 255) << 16);
};

/** Unique opaque colors (alpha ≥ 128) of a frame and whether it has transparent pixels. */
function scan(p: Uint32Array) {
  const counts = new Map<number, number>();
  let clear = false;
  for (let i = 0; i < p.length; i++) {
    const v = p[i];
    if (v >>> 24 < 128) clear = true;
    else {
      const c = opaqueRGB(v);
      counts.set(c, (counts.get(c) || 0) + 1);
    }
  }
  return { counts, clear };
}

const channel = (c: number, i: number) => (c >>> (8 * i)) & 255;
const distance = (a: number, b: number) => {
  const r = channel(a, 0) - channel(b, 0),
    g = channel(a, 1) - channel(b, 1),
    bl = channel(a, 2) - channel(b, 2);
  return 2 * r * r + 4 * g * g + 3 * bl * bl;
};
function nearestOf(c: number, table: number[]) {
  let best = 0,
    d = Infinity;
  for (let i = 0; i < table.length; i++) {
    const e = distance(c, table[i]);
    if (e < d) {
      d = e;
      best = i;
      if (!e) break;
    }
  }
  return best;
}

/**
 * Deterministic median cut: splits the box with the widest channel range at the weighted
 * median until there are n boxes, then averages each box. Colors are sorted first so the
 * result does not depend on map order.
 */
export function medianCut(counts: Map<number, number>, n: number): number[] {
  const all = [...counts.keys()].sort((a, b) => a - b);
  if (all.length <= n) return all;
  type Box = { colors: number[]; range: number; axis: number };
  const measure = (colors: number[]): Box => {
    let range = -1,
      axis = 0;
    for (let i = 0; i < 3; i++) {
      let lo = 255,
        hi = 0;
      for (const c of colors) {
        const v = channel(c, i);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      // Ties prefer green, then red, then blue, as the eye is most sensitive to green.
      const weighted = (hi - lo) * [3, 4, 2][i];
      if (weighted > range) {
        range = weighted;
        axis = i;
      }
    }
    return { colors, range, axis };
  };
  const boxes: Box[] = [measure(all)];
  while (boxes.length < n) {
    let k = -1;
    for (let i = 0; i < boxes.length; i++)
      if (boxes[i].colors.length > 1 && (k < 0 || boxes[i].range > boxes[k].range)) k = i;
    if (k < 0) break;
    const { colors, axis } = boxes[k],
      sorted = colors.slice().sort((a, b) => channel(a, axis) - channel(b, axis) || a - b),
      total = sorted.reduce((s, c) => s + counts.get(c)!, 0);
    let acc = 0,
      cut = 1;
    for (let i = 0; i < sorted.length - 1; i++) {
      acc += counts.get(sorted[i])!;
      cut = i + 1;
      if (acc * 2 >= total) break;
    }
    boxes.splice(k, 1, measure(sorted.slice(0, cut)), measure(sorted.slice(cut)));
  }
  return boxes.map(({ colors }) => {
    let r = 0,
      g = 0,
      b = 0,
      w = 0;
    for (const c of colors) {
      const m = counts.get(c)!;
      r += channel(c, 0) * m;
      g += channel(c, 1) * m;
      b += channel(c, 2) * m;
      w += m;
    }
    return Math.round(r / w) | (Math.round(g / w) << 8) | (Math.round(b / w) << 16);
  });
}

const bitsFor = (n: number) => {
  let b = 1;
  while (1 << b < n) b++;
  return b;
};
const colorTable = (colors: number[], bits: number) => {
  const out = new Array((1 << bits) * 3).fill(0);
  colors.forEach((c, i) => {
    out[i * 3] = channel(c, 0);
    out[i * 3 + 1] = channel(c, 1);
    out[i * 3 + 2] = channel(c, 2);
  });
  return out;
};

/**
 * Encodes frames, in play order, as GIF89a. Each frame covers the whole canvas. Durations
 * round to centiseconds (see gifDelay). loop adds a NETSCAPE2.0 extension that loops
 * forever; without it the GIF plays once. One global color table is written when every
 * frame together needs at most 256 entries (transparency included), otherwise each frame
 * has its own table, and a frame with more colors is reduced: to the nearest project
 * palette colors when that palette fits, otherwise by median cut. Notices say what changed.
 */
export function encodeGIF(frames: GifFrame[], w: number, h: number, options: GifOptions) {
  if (!frames.length) throw Error('Nothing to export');
  if (!(w > 0 && h > 0) || w > 65535 || h > 65535) throw Error('GIF images are at most 65535 pixels wide');
  const notices: string[] = [],
    what = options.label ? ' in "' + options.label + '"' : '',
    scans = frames.map((f) => {
      if (f.p.length !== w * h) throw Error('Pixel count does not match size');
      return scan(f.p);
    });
  if (frames.some((f) => gifDelay(f.duration) * 10 !== f.duration))
    notices.push('GIF durations' + what + ' were rounded to 10 ms steps, with at least 20 ms per frame.');
  // A global table when all frames fit together.
  const union = new Set<number>();
  for (const s of scans) for (const c of s.counts.keys()) if (union.size <= 256) union.add(c);
  const anyClear = scans.some((s) => s.clear),
    global = union.size + (anyClear ? 1 : 0) <= 256 ? [...union].sort((a, b) => a - b) : null;
  // The project palette, as opaque colors, when it can stand in for a frame's colors.
  const preferred = [...new Set((options.palette || []).map(parseHex))];
  let reduced = 0,
    byPalette = false;
  const bytes = new Bytes(),
    word = (v: number) => bytes.word(v);
  bytes.push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  word(w);
  word(h);
  if (global) {
    const entries = global.length + (anyClear ? 1 : 0),
      bits = bitsFor(Math.max(2, entries));
    bytes.push(0x80 | ((bits - 1) << 4) | (bits - 1), 0, 0, ...colorTable(global, bits));
  } else bytes.push(0, 0, 0);
  if (options.loop)
    bytes.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  frames.forEach((f, i) => {
    const s = scans[i];
    let colors: number[];
    if (global) colors = global;
    else {
      const room = 256 - (s.clear ? 1 : 0);
      if (s.counts.size <= room) colors = [...s.counts.keys()].sort((a, b) => a - b);
      else {
        reduced++;
        if (preferred.length && preferred.length <= room) {
          colors = preferred;
          byPalette = true;
        } else colors = medianCut(s.counts, room);
      }
    }
    const lookup = new Map<number, number>();
    colors.forEach((c, k) => {
      if (!lookup.has(c)) lookup.set(c, k);
    });
    const clearIndex = s.clear ? colors.length : -1,
      bits = bitsFor(Math.max(2, colors.length + (global ? (anyClear ? 1 : 0) : s.clear ? 1 : 0))),
      transparent = global ? (anyClear ? global.length : -1) : clearIndex,
      indices = new Uint8Array(w * h);
    for (let j = 0; j < indices.length; j++) {
      const v = f.p[j];
      if (v >>> 24 < 128) indices[j] = transparent;
      else {
        const c = opaqueRGB(v);
        let k = lookup.get(c);
        if (k === undefined) {
          k = nearestOf(c, colors);
          lookup.set(c, k);
        }
        indices[j] = k;
      }
    }
    // Clear to the background before the next frame when it has transparent pixels, so
    // this frame does not show through them. Opaque next frames cover it anyway.
    const following = scans[(i + 1) % frames.length],
      disposal = following.clear ? 2 : 1;
    bytes.push(0x21, 0xf9, 4, (disposal << 2) | (transparent >= 0 ? 1 : 0));
    word(gifDelay(f.duration));
    bytes.push(Math.max(0, transparent), 0);
    bytes.push(0x2c);
    word(0);
    word(0);
    word(w);
    word(h);
    if (global) bytes.push(0);
    else bytes.push(0x80 | (bits - 1), ...colorTable(colors, bits));
    const min = Math.max(2, bits);
    bytes.push(min);
    bytes.blocks(lzw(indices, min));
  });
  bytes.push(0x3b);
  if (reduced)
    notices.push(
      'GIF frames hold at most 256 colors, so ' +
        reduced +
        (reduced === 1 ? ' frame' : ' frames') +
        what +
        (byPalette
          ? ' used the nearest project palette colors.'
          : (reduced === 1 ? ' was' : ' were') + ' reduced by median cut.'),
    );
  return { bytes: bytes.done(), notices };
}
