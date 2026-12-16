import { deflateSync, inflateSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { celId, celOf, ensureAnimation, isBlank, materialize, SAFE_ID, type Cel } from './animation.ts';
import type { Doc } from './engine';
import type { Override } from './tilemap.ts';

export type Step = { d: Doc; label: string; s: Uint8Array | null };
export type History = { head: Doc; undo: Step[]; redo: Step[]; snapshots: Step[]; time: number };
type Pixels = Uint32Array | Uint8Array;
type Meta = {
  format: 1;
  id: string;
  time: number;
  dropped: number;
  arrays: { type: 'u32' | 'u8'; length: number }[];
  head: any;
  undo: any[];
  redo: any[];
  snapshots: any[];
};

/** Raw pixel bytes kept for undo and redo steps. The head and snapshots are always kept. */
export const BUDGET = 64 * 1024 * 1024;
const LIMIT = 512 * 1024 * 1024;

/**
 * Flattens a history into JSON metadata and the unique pixel arrays it references.
 * Steps share unchanged layers by reference, so each array is stored once.
 * The oldest undo steps and the farthest redo steps are dropped beyond the budget.
 */
export function collect(h: History, budget = BUDGET) {
  const arrays: Pixels[] = [],
    index = new Map<Pixels, number>();
  let bytes = 0;
  const ref = (a?: Pixels | null) => {
    if (!a) return null;
    let i = index.get(a);
    if (i == null) {
      i = arrays.length;
      index.set(a, i);
      arrays.push(a);
      bytes += a.byteLength;
    }
    return i;
  };
  const doc = (d: Doc) => {
    const out: any = {
      ...d,
      layers: d.layers.map(({ p, mask, ...m }) => ({ ...m, p: ref(p), mask: ref(mask) })),
    };
    // Cels share arrays with layers and with each other, so each is stored once.
    if (d.cels)
      out.cels = Object.fromEntries(
        Object.entries(d.cels).map(([id, c]) => [id, { p: ref(c.p), mask: ref(c.mask) }]),
      );
    // Tile map overrides are arrays too, shared between steps like cels.
    if (d.tilemap?.overrides)
      out.tilemap = {
        ...d.tilemap,
        overrides: Object.fromEntries(
          Object.entries(d.tilemap.overrides).map(([i, o]) => [i, { p: ref(o.p), m: ref(o.m) }]),
        ),
      };
    return out;
  };
  const overrideArrays = (d: Doc) => Object.values(d.tilemap?.overrides || {}).flatMap((o) => [o.p, o.m]);
  const step = (x: Step) => ({ label: x.label, d: doc(x.d), s: ref(x.s) });
  const cost = (x: Step) => {
    let seen = new Set<Pixels>(),
      n = 0;
    for (let a of [
      x.s,
      ...x.d.layers.flatMap((l) => [l.p, l.mask]),
      ...Object.values(x.d.cels || {}).flatMap((c) => [c.p, c.mask]),
      ...overrideArrays(x.d),
    ])
      if (a && !index.has(a) && !seen.has(a)) {
        seen.add(a);
        n += a.byteLength;
      }
    return n;
  };
  const head = doc(h.head),
    snapshots = h.snapshots.map(step),
    start = bytes;
  const keep = (list: Step[]) => {
    let out = [];
    for (let i = list.length - 1; i >= 0; i--) {
      if (bytes - start + cost(list[i]) > budget) break;
      out.unshift(step(list[i]));
    }
    return out;
  };
  const undo = keep(h.undo),
    redo = keep(h.redo);
  const meta: Meta = {
    format: 1,
    id: h.head.id,
    time: h.time,
    dropped: h.undo.length - undo.length + h.redo.length - redo.length,
    arrays: arrays.map((a) => ({ type: a instanceof Uint32Array ? 'u32' : 'u8', length: a.length })),
    head,
    undo,
    redo,
    snapshots,
  };
  return { meta, arrays };
}

export const bytesOf = (a: Pixels) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
export const compress = (a: Pixels) => deflateSync(bytesOf(a), { level: 1 });

/** Builds the archive from metadata and arrays already compressed with compress(). */
export function assemble(meta: Meta, compressed: Uint8Array[]) {
  const files: Record<string, any> = { 'history.json': strToU8(JSON.stringify(meta)) };
  compressed.forEach((z, i) => (files[i + '.z'] = [z, { level: 0 }]));
  return zipSync(files, { level: 0 });
}

export function encodeHistory(h: History, budget = BUDGET) {
  const { meta, arrays } = collect(h, budget);
  return assemble(meta, arrays.map(compress));
}

function entries(bytes: Uint8Array, only?: string) {
  let total = 0;
  return unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize;
      if (total > LIMIT) throw Error('History exceeds 512 MB');
      return !only || f.name === only;
    },
  });
}

function parse(files: Record<string, Uint8Array>): Meta {
  if (!files['history.json']) throw Error('Missing history metadata');
  const meta = JSON.parse(strFromU8(files['history.json']));
  if (meta.format !== 1 || !meta.head || !Array.isArray(meta.arrays)) throw Error('Unsupported history');
  return meta;
}

/** Reads only the metadata, for choosing between stored copies. */
export function peekHistory(bytes: Uint8Array) {
  const { id, time, dropped } = parse(entries(bytes, 'history.json'));
  return { id: String(id), time: Number(time) || 0, dropped: Number(dropped) || 0 };
}

export function decodeHistory(bytes: Uint8Array): History & { dropped: number } {
  const files = entries(bytes),
    meta = parse(files);
  let total = 0;
  const arrays = meta.arrays.map(({ type, length }, i) => {
    const size = type === 'u32' ? 4 : 1,
      z = files[i + '.z'];
    total += length * size;
    if (!z || !Number.isInteger(length) || length < 0 || total > LIMIT || !['u32', 'u8'].includes(type))
      throw Error('Invalid history data');
    const out = new Uint8Array(length * size),
      raw = inflateSync(z, { out });
    if (raw.length !== out.length) throw Error('Truncated history data');
    return size === 4 ? new Uint32Array(out.buffer) : out;
  });
  const get = (i: any, type: 'u32' | 'u8', length: number) => {
    if (i == null) return undefined;
    const a = arrays[i];
    if (!a || meta.arrays[i].type !== type || a.length !== length) throw Error('Invalid history reference');
    return a;
  };
  const doc = (d: any): Doc => {
    const n = d?.w * d?.h;
    if (!Number.isInteger(n) || n <= 0 || !d.layers?.length || !d.layers.some((l) => l.id === d.active))
      throw Error('Invalid history document');
    const out = {
      ...d,
      layers: d.layers.map(({ p, mask, ...m }) => {
        const l: any = { ...m, p: get(p, 'u32', n) };
        if (!l.p) throw Error('Invalid history layer');
        if (mask != null) l.mask = get(mask, 'u32', n);
        return l;
      }),
    };
    // Histories written before animation have no cels and get one frame.
    if (d.cels && typeof d.cels === 'object' && Array.isArray(d.animations) && d.animations.length) {
      const cels: Record<string, Cel> = {};
      for (const [id, c] of Object.entries<any>(d.cels)) {
        if (!SAFE_ID.test(id)) continue;
        const p = get(c?.p, 'u32', n) as Uint32Array;
        if (!p) throw Error('Invalid history cel');
        cels[id] = c.mask != null ? { p, mask: get(c.mask, 'u32', n) as Uint32Array } : { p };
      }
      out.cels = cels;
    } else {
      delete out.animations;
      delete out.cels;
      delete out.at;
    }
    if (d.tilemap && typeof d.tilemap === 'object') {
      const s = d.tilemap.size,
        overrides: Record<string, Override> = {};
      for (const [i, o] of Object.entries<any>(d.tilemap.overrides || {})) {
        const p = get(o?.p, 'u32', s * s) as Uint32Array,
          m = get(o?.m, 'u8', s * s) as Uint8Array;
        if (!p || !m) throw Error('Invalid history override');
        overrides[i] = { p, m };
      }
      out.tilemap = { ...d.tilemap, overrides };
      if (!Object.keys(overrides).length) delete out.tilemap.overrides;
    }
    return materialize(out);
  };
  const step = (x: any): Step => {
    const d = doc(x.d);
    return { label: String(x.label), d, s: (get(x.s, 'u8', d.w * d.h) as Uint8Array) || null };
  };
  const list = (v: any) => (Array.isArray(v) ? v.map(step) : []);
  return {
    head: doc(meta.head),
    undo: list(meta.undo),
    redo: list(meta.redo),
    snapshots: list(meta.snapshots),
    time: Number(meta.time) || 0,
    dropped: Number(meta.dropped) || 0,
  };
}

/** Unique array buffers in a history, for transferring between threads. */
export function buffers(h: History) {
  const set = new Set<ArrayBufferLike>();
  for (let x of [{ d: h.head, s: null }, ...h.undo, ...h.redo, ...h.snapshots]) {
    if (x.s) set.add(x.s.buffer);
    for (let a of [
      ...x.d.layers.flatMap((l) => [l.p, l.mask]),
      ...Object.values(x.d.cels || {}).flatMap((c) => [c.p, c.mask]),
      ...Object.values(x.d.tilemap?.overrides || {}).flatMap((o) => [o.p, o.m]),
    ])
      // The shared empty-cel array stays with this thread.
      if (a && !(a instanceof Uint32Array && isBlank(a))) set.add(a.buffer);
  }
  return [...set] as ArrayBuffer[];
}

const stable = (v: any) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
const fields = ['name', 'w', 'h', 'active', 'sheet', 'palette', 'variants', 'variant', 'roles', 'indexed'];
const fields2 = ['guides', 'folder', 'hidden', 'master', 'groups', 'selections', 'symmetry'];
// The tile map without its override arrays, which are compared apart.
const tileMeta = (d: Doc) => {
  if (!d.tilemap) return null;
  const { overrides, ...meta } = d.tilemap;
  return { ...meta, overrides: Object.keys(overrides || {}).sort() };
};
function sameOverrides(a: Doc, b: Doc) {
  const x = a.tilemap?.overrides || {},
    y = b.tilemap?.overrides || {};
  return Object.keys(x).every((k) => y[k] && equal(x[k].p, y[k].p) && equal(x[k].m, y[k].m));
}
function equal(a?: Pixels, b?: Pixels) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Animations compared by content: cel ids are replaced by the order they first appear,
// and animation and frame ids are ignored, so a reopened or converted file still matches.
function frames(d: Doc) {
  const order = new Map<string, number>(),
    cels: Cel[] = [];
  const shape = d.animations!.map(({ id, frames, ...an }) => ({
    ...an,
    frames: frames.map((fr) => {
      const { id, cels: refs, ...f } = fr;
      return {
        ...f,
        cels: d.layers.map((l) => {
          const c = celId(fr, l.id),
            cel = celOf(d, c);
          if (!cel) return -1;
          if (!order.has(c)) {
            order.set(c, cels.length);
            cels.push(cel);
          }
          return order.get(c);
        }),
      };
    }),
  }));
  return { shape: stable({ shape, at: d.at || null }), cels };
}

/** True when two documents hold the same pixels, frames and project settings. */
export function sameDoc(a: Doc, b: Doc) {
  const pick = (d: Doc) => {
    const o = Object.fromEntries([...fields, ...fields2].map((k) => [k, d[k] ?? null]));
    o.layers = d.layers.map(({ p, mask, ...m }) => m);
    o.tilemap = tileMeta(d);
    return stable(o);
  };
  if (
    a.layers.length !== b.layers.length ||
    pick(a) !== pick(b) ||
    !sameOverrides(a, b) ||
    !a.layers.every((l, i) => equal(l.p, b.layers[i].p) && equal(l.mask, b.layers[i].mask))
  )
    return false;
  const x = frames(ensureAnimation(a)),
    y = frames(ensureAnimation(b));
  return (
    x.shape === y.shape &&
    x.cels.length === y.cels.length &&
    x.cels.every((c, i) => equal(c.p, y.cels[i].p) && equal(c.mask, y.cels[i].mask))
  );
}

export const OUTSIDE = 'Changes outside history';

/**
 * Connects a stored history to the document that was opened.
 * When the stored head differs, the steps still lead to it and one bridging step
 * returns to that head. Redo steps cannot follow a different document and are dropped.
 */
export function reconnect(h: History, opened: Doc) {
  // Documents decoded in a worker carry their own empty-cel arrays; showing their frame
  // again on this thread restores the shared one.
  const fix = (list: Step[]) => list.map((x) => ({ ...x, d: materialize(x.d) }));
  if (sameDoc(h.head, opened))
    return { undo: fix(h.undo), redo: fix(h.redo), snapshots: fix(h.snapshots), bridged: false };
  return {
    undo: fix([...h.undo, { label: OUTSIDE, d: h.head, s: null }]),
    redo: [],
    snapshots: fix(h.snapshots),
    bridged: true,
  };
}
