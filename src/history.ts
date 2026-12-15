import { deflateSync, inflateSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Doc } from './engine';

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
  const doc = (d: Doc) => ({
    ...d,
    layers: d.layers.map(({ p, mask, ...m }) => ({ ...m, p: ref(p), mask: ref(mask) })),
  });
  const step = (x: Step) => ({ label: x.label, d: doc(x.d), s: ref(x.s) });
  const cost = (x: Step) => {
    let seen = new Set<Pixels>(),
      n = 0;
    for (let a of [x.s, ...x.d.layers.flatMap((l) => [l.p, l.mask])])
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
    return {
      ...d,
      layers: d.layers.map(({ p, mask, ...m }) => {
        const l: any = { ...m, p: get(p, 'u32', n) };
        if (!l.p) throw Error('Invalid history layer');
        if (mask != null) l.mask = get(mask, 'u32', n);
        return l;
      }),
    };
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
    for (let l of x.d.layers) {
      set.add(l.p.buffer);
      if (l.mask) set.add(l.mask.buffer);
    }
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
function equal(a?: Pixels, b?: Pixels) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when two documents hold the same pixels and project settings. */
export function sameDoc(a: Doc, b: Doc) {
  const pick = (d: Doc) => {
    const o = Object.fromEntries([...fields, ...fields2].map((k) => [k, d[k] ?? null]));
    o.layers = d.layers.map(({ p, mask, ...m }) => m);
    return stable(o);
  };
  return (
    a.layers.length === b.layers.length &&
    pick(a) === pick(b) &&
    a.layers.every((l, i) => equal(l.p, b.layers[i].p) && equal(l.mask, b.layers[i].mask))
  );
}

export const OUTSIDE = 'Changes outside history';

/**
 * Connects a stored history to the document that was opened.
 * When the stored head differs, the steps still lead to it and one bridging step
 * returns to that head. Redo steps cannot follow a different document and are dropped.
 */
export function reconnect(h: History, opened: Doc) {
  if (sameDoc(h.head, opened)) return { undo: h.undo, redo: h.redo, snapshots: h.snapshots, bridged: false };
  return {
    undo: [...h.undo, { label: OUTSIDE, d: h.head, s: null }],
    redo: [],
    snapshots: h.snapshots,
    bridged: true,
  };
}
