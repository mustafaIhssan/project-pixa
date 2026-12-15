// Pure selection mask operations, free of DOM and React. A mask is a row-major Uint8Array
// of w * h values with 1 for selected pixels. Every function returns a new array and never
// changes its input, because undo history shares masks by identity. Results always cover
// exactly the document, and pixels outside it count as unselected.
export type Shape = 'Square' | 'Diamond';
export type Combine = 'Replace' | 'Add' | 'Subtract' | 'Intersect';
export type Saved = { name: string; rle: number[] };

const FAR = 65535;
// Two-pass distance transform: steps from each pixel to the nearest source pixel. Square
// counts diagonal steps as one (8-connected, chessboard distance). Diamond moves only
// through edges (4-connected, city-block distance). Both passes are exact for these metrics.
function distance(src: Uint8Array, w: number, h: number, shape: Shape, outsideIsSource: boolean) {
  // A one-pixel frame holds the distance assumed outside the document, so neighbors
  // need no bounds checks.
  const W = w + 2,
    d = new Uint16Array(W * (h + 2)).fill(outsideIsSource ? 0 : FAR),
    diag = shape !== 'Diamond';
  for (let y = 0; y < h; y++)
    for (let x = 0, i = (y + 1) * W + 1; x < w; x++, i++) {
      if (src[y * w + x]) {
        d[i] = 0;
        continue;
      }
      let m = Math.min(d[i - 1], d[i - W]);
      if (diag) m = Math.min(m, d[i - W - 1], d[i - W + 1]);
      d[i] = Math.min(FAR, m + 1);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1, i = (y + 1) * W + x + 1; x >= 0; x--, i--) {
      if (!d[i]) continue;
      let m = Math.min(d[i + 1], d[i + W]);
      if (diag) m = Math.min(m, d[i + W + 1], d[i + W - 1]);
      if (m + 1 < d[i]) d[i] = m + 1;
    }
  const out = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) out.set(d.subarray((y + 1) * W + 1, (y + 1) * W + 1 + w), y * w);
  return out;
}

/** Selects every pixel within n steps of the selection. */
export function grow(m: Uint8Array, w: number, h: number, n: number, shape: Shape = 'Square') {
  if (n <= 0) return m.slice();
  const d = distance(m, w, h, shape, false),
    out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i] <= n ? 1 : 0;
  return out;
}

/** Keeps selected pixels more than n steps from any unselected pixel or the document edge. */
export function shrink(m: Uint8Array, w: number, h: number, n: number, shape: Shape = 'Square') {
  if (n <= 0) return m.slice();
  const d = distance(invert(m, w * h), w, h, shape, true),
    out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = m[i] && d[i] > n ? 1 : 0;
  return out;
}

/** A ring n pixels wide just inside the selection edge. */
export function border(m: Uint8Array, w: number, h: number, n: number, shape: Shape = 'Square') {
  const out = shrink(m, w, h, n, shape);
  for (let i = 0; i < out.length; i++) out[i] = m[i] && !out[i] ? 1 : 0;
  return out;
}

/**
 * 3 × 3 majority filter: a pixel is selected when most of the pixels in its 3 × 3 block
 * are, counting only pixels inside the document, so a selection touching the edge keeps it.
 * Repeats until stable (at most 8 passes) to remove one-pixel spurs, specks and holes.
 * Single-pixel corners are rounded off.
 */
export function smooth(m: Uint8Array, w: number, h: number) {
  let a = m,
    out = m.slice();
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let n = 0,
          total = 0;
        for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++)
          for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) {
            n += a[v * w + u] ? 1 : 0;
            total++;
          }
        const i = y * w + x;
        out[i] = 2 * n > total ? 1 : 0;
        if (out[i] !== (a[i] ? 1 : 0)) changed = true;
      }
    if (!changed) break;
    a = out;
  }
  return out;
}

export function invert(m: Uint8Array | null, n: number) {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = m && m[i] ? 0 : 1;
  return out;
}

/** Pixels with any alpha. */
export function fromAlpha(p: Uint32Array) {
  const out = new Uint8Array(p.length);
  for (let i = 0; i < p.length; i++) out[i] = p[i] >>> 24 ? 1 : 0;
  return out;
}

/** Combines a mask with the current selection. A missing selection counts as empty. */
export function combine(base: Uint8Array | null, m: Uint8Array, mode: Combine = 'Replace') {
  if (mode === 'Replace' || (!base && mode === 'Add')) return m.slice();
  const out = new Uint8Array(m.length);
  if (!base) return out;
  for (let i = 0; i < m.length; i++)
    out[i] = (mode === 'Add' ? base[i] || m[i] : mode === 'Subtract' ? base[i] && !m[i] : base[i] && m[i])
      ? 1
      : 0;
  return out;
}

/** Moves the mask without its pixels. Parts moved past the document edge are dropped. */
export function shift(m: Uint8Array, w: number, h: number, dx: number, dy: number) {
  const out = new Uint8Array(w * h);
  for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++)
    for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) out[y * w + x] = m[(y - dy) * w + x - dx];
  return out;
}

/** The bounding box [x, y, width, height] of the selected pixels, or null when empty. */
export function bounds(m: Uint8Array, w: number, h: number) {
  let x = w,
    y = h,
    r = -1,
    b = -1;
  for (let i = 0; i < m.length; i++)
    if (m[i]) {
      const u = i % w,
        v = (i / w) | 0;
      if (u < x) x = u;
      if (u > r) r = u;
      if (v < y) y = v;
      b = v;
    }
  return r < 0 ? null : [x, y, r - x + 1, b - y + 1];
}

/**
 * Nearest-neighbor scale about the center of the selection bounds. Negative factors flip.
 * The rounding matches Edit → Transform, so a scaled mask lines up with scaled pixels.
 */
export function scale(m: Uint8Array, w: number, h: number, sx: number, sy: number) {
  const box = bounds(m, w, h),
    out = new Uint8Array(w * h);
  if (!box || !sx || !sy) return out;
  const [x, y, bw, bh] = box,
    W = Math.max(1, Math.round(Math.abs(bw * sx))),
    H = Math.max(1, Math.round(Math.abs(bh * sy))),
    ox = Math.round(x + bw / 2 - W / 2),
    oy = Math.round(y + bh / 2 - H / 2);
  for (let Y = Math.max(0, oy); Y < Math.min(h, oy + H); Y++)
    for (let X = Math.max(0, ox); X < Math.min(w, ox + W); X++) {
      const su = Math.floor(x + bw / 2 + (X + 0.5 - (ox + W / 2)) / sx),
        sv = Math.floor(y + bh / 2 + (Y + 0.5 - (oy + H / 2)) / sy);
      if (su >= x && sv >= y && su < x + bw && sv < y + bh && m[sv * w + su]) out[Y * w + X] = 1;
    }
  return out;
}

/** Nearest-neighbor resample of the source rectangle [x, y, sw, sh] into w2 × h2. */
export function resample(m: Uint8Array, w: number, src: number[], w2: number, h2: number) {
  const [x, y, sw, sh] = src,
    out = new Uint8Array(w2 * h2);
  for (let Y = 0; Y < h2; Y++) {
    const row = (y + Math.floor(((Y + 0.5) * sh) / h2)) * w;
    for (let X = 0; X < w2; X++) out[Y * w2 + X] = m[row + x + Math.floor(((X + 0.5) * sw) / w2)] ? 1 : 0;
  }
  return out;
}

/** Run lengths of alternating unselected and selected pixels, starting with unselected. */
export function encode(m: Uint8Array) {
  const runs: number[] = [];
  let state = 0,
    n = 0;
  for (let i = 0; i < m.length; i++) {
    const v = m[i] ? 1 : 0;
    if (v !== state) {
      runs.push(n);
      state = v;
      n = 0;
    }
    n++;
  }
  runs.push(n);
  return runs;
}

/** Expands run lengths into a mask of n pixels, or null when they do not total n. */
export function decode(rle: unknown, n: number) {
  if (!Array.isArray(rle) || rle.length > n + 1) return null;
  let total = 0;
  for (const r of rle) {
    if (!Number.isInteger(r) || r < 0) return null;
    total += r;
  }
  if (total !== n) return null;
  const out = new Uint8Array(n);
  let at = 0;
  rle.forEach((r, i) => {
    if (i & 1) out.fill(1, at, at + r);
    at += r;
  });
  return out;
}

/** Keeps only well-formed saved selections that cover n pixels. */
export function validSaved(list: unknown, n: number): Saved[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => s && typeof s === 'object' && typeof s.name === 'string' && decode(s.rle, n))
    .map((s) => ({ name: s.name, rle: s.rle.slice() }));
}

/** Resamples saved selections when the document is resized or cropped. */
export function resampleSaved(
  list: Saved[] | undefined,
  w: number,
  h: number,
  src: number[],
  w2: number,
  h2: number,
) {
  return list?.map(({ name, rle }) => {
    const m = decode(rle, w * h);
    return { name, rle: m ? encode(resample(m, w, src, w2, h2)) : [w2 * h2] };
  });
}
