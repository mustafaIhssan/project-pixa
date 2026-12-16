// Tile maps without the DOM. A tileset project cuts its canvas into square tiles, and
// its map is a grid of cells that each show one tile, or nothing. Cells refer to tiles
// by column and row, so widening the canvas never renumbers them. A cell may also carry
// an unlinked override: pixels that replace the tile's pixels in that cell only, even
// with transparency, while pixels it does not set keep following the tile. A cell shows
// its tile in one of 8 orientations, packed above the reference with the same bits as
// Tiled's flip flags.
import { mapCels, materialize, syncFrame, type Cel } from './animation.ts';
import type { Doc, Layer, Sheet } from './engine.ts';
import { decode, encode } from './selection.ts';

export type Override = { p: Uint32Array; m: Uint8Array };
/** How a terrain set matches tiles: by corners, by sides, or both (the 47-tile blob). */
export type TerrainMode = 'Corners' | 'Sides' | 'Both';
export type Terrain = { name: string; color: string };
/**
 * A tile's marks in a terrain set: 9 terrain numbers (0 is no terrain, 1 the first
 * terrain) for top, top right, right, bottom right, bottom, bottom left, left and top
 * left, as Tiled orders them, then the center. w is the weight, 1 when missing.
 */
export type TileMarks = { m: number[]; w?: number };
export type TerrainSet = {
  name: string;
  mode: TerrainMode;
  terrains: Terrain[];
  /** Whether autotiling may show tiles flipped or turned. */
  flips?: boolean;
  turns?: boolean;
  /** Marks by tile reference. */
  tiles: Record<string, TileMarks>;
};
export const TERRAIN_MODES: TerrainMode[] = ['Corners', 'Sides', 'Both'];
export const MAX_TERRAIN_SETS = 8;
export const MAX_TERRAINS = 16;
export const MAX_WEIGHT = 100;
export type Stamp = { name: string; w: number; h: number; cells: number[] };
export type Tilemap = {
  /** Off keeps the map in the file, hidden, so turning it on again restores it. */
  on: boolean;
  /** Tile side in pixels. */
  size: number;
  /** Map size in cells. */
  cols: number;
  rows: number;
  /** One per cell in reading order: EMPTY or a tile reference from ref(), with oriented(). */
  cells: number[];
  /** Unlinked overrides by cell index. */
  overrides?: Record<string, Override>;
  stamps?: Stamp[];
  terrains?: TerrainSet[];
};
/** A rectangle of cells to place: a stamp, a picked tile or copied cells. */
export type Brush = { w: number; h: number; cells: number[]; over?: (Override | undefined)[] };

export const EMPTY = -1;
/** Tile references are row × REF + column. */
export const REF = 65536;
export const MIN_TILE = 2;
export const MAX_TILE = 256;
/** Map limits: cells per side, and pixels per side. */
export const MAX_CELLS = 256;
export const MAX_PIXELS = 4096;
export const DEFAULT_COLS = 20;
export const DEFAULT_ROWS = 15;
/** The sprite sheet grid holds at most this many cells, so the tileset does too. */
export const MAX_TILES = 16384;

export const ref = (x: number, y: number) => y * REF + x;
export const refX = (r: number) => r % REF;
export const refY = (r: number) => Math.floor(r / REF) % 8192;

// ---------------------------------------------------------------------------
// Orientations

/**
 * A cell's orientation times ORIENT is added to its tile reference. Its bits are Tiled's:
 * 4 flips horizontally, 2 vertically and 1 swaps x and y, which comes first.
 */
export const ORIENT = REF * 8192;
/** The tile a cell shows, without its orientation. */
export const tileOf = (c: number) => (c >= 0 ? c % ORIENT : c);
export const orientOf = (c: number) => (c >= 0 ? Math.floor(c / ORIENT) % 8 : 0);
export const oriented = (c: number, o: number) => (c >= 0 ? tileOf(c) + (o & 7) * ORIENT : c);
/** The tile pixel that a cell in orientation o shows at u, v. */
export function source(o: number, s: number, u: number, v: number): [number, number] {
  if (o & 2) v = s - 1 - v;
  if (o & 4) u = s - 1 - u;
  return o & 1 ? [v, u] : [u, v];
}
export type Turn = 'h' | 'v' | 'cw' | 'ccw';
// Where each pixel of the turned picture was before: new u, v from old.
const before: Record<Turn, (u: number, v: number, w: number, h: number) => [number, number]> = {
  h: (u, v, w) => [w - 1 - u, v],
  v: (u, v, _w, h) => [u, h - 1 - v],
  cw: (u, v, _w, h) => [v, h - 1 - u],
  ccw: (u, v, w) => [w - 1 - v, u],
};
const turnTable = {} as Record<Turn, number[]>;
for (const t of Object.keys(before) as Turn[])
  turnTable[t] = Array.from({ length: 8 }, (_, o) => {
    for (let n = 0; n < 8; n++) {
      let same = true;
      for (let k = 0; k < 9 && same; k++) {
        const [a, b] = source(n, 3, k % 3, Math.floor(k / 3)),
          [c, d] = source(o, 3, ...before[t](k % 3, Math.floor(k / 3), 3, 3));
        same = a === c && b === d;
      }
      if (same) return n;
    }
    throw Error('No orientation');
  });
/** The orientation after flipping or turning a cell in orientation o. */
export const turnOrient = (o: number, t: Turn) => turnTable[t][o & 7];
/** Names of the orientations, as a flip and a clockwise turn. */
export const ORIENT_NAMES: string[] = [];
for (const [name, ts] of [
  ['', []],
  ['flipped H', ['h']],
  ['flipped V', ['v']],
  ['turned 90°', ['cw']],
  ['turned 180°', ['cw', 'cw']],
  ['turned 270°', ['ccw']],
  ['flipped H · turned 90°', ['h', 'cw']],
  ['flipped H · turned 270°', ['h', 'ccw']],
] as [string, Turn[]][])
  ORIENT_NAMES[ts.reduce(turnOrient, 0)] = name;
/** A square of tile pixels as a cell in orientation o shows them. */
export function orientPixels<T extends Uint32Array | Uint8Array>(px: T, s: number, o: number): T {
  if (!o) return px;
  const out = px.slice() as T;
  for (let v = 0; v < s; v++)
    for (let u = 0; u < s; u++) {
      const [x, y] = source(o, s, u, v);
      out[v * s + u] = px[y * s + x];
    }
  return out;
}
/** A square of s × s pixels flipped or turned. */
export function turnPixels<T extends Uint32Array | Uint8Array>(px: T, s: number, t: Turn): T {
  const out = px.slice() as T;
  for (let v = 0; v < s; v++)
    for (let u = 0; u < s; u++) {
      const [x, y] = before[t](u, v, s, s);
      out[v * s + u] = px[y * s + x];
    }
  return out;
}
/**
 * A brush flipped or turned as a block: cells move and each cell's orientation turns with
 * them. Overrides, which are pixels as shown, turn too.
 */
export function turnBrush(b: Brush, t: Turn): Brush {
  const side = t === 'cw' || t === 'ccw',
    w = side ? b.h : b.w,
    h = side ? b.w : b.h,
    cells: number[] = [],
    over: (Override | undefined)[] = [];
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const [x, y] = before[t](u, v, b.w, b.h),
        k = y * b.w + x,
        r = b.cells[k],
        o = b.over?.[k];
      cells.push(oriented(r, turnOrient(orientOf(r), t)));
      if (o) {
        const s = Math.round(Math.sqrt(o.m.length));
        over.push({ p: turnPixels(o.p, s, t), m: turnPixels(o.m, s, t) });
      } else over.push(undefined);
    }
  return over.some(Boolean) ? { w, h, cells, over } : { w, h, cells };
}
export const mapOn = (d?: Doc | null) => !!d?.tilemap?.on;
/** The most cells per side a map of this tile size may have. */
export const maxCells = (size: number) => Math.max(1, Math.min(MAX_CELLS, Math.floor(MAX_PIXELS / size)));

/** The tileset grid: whole tiles that fit the canvas. */
export function grid(d: Doc, size = d.tilemap!.size) {
  const cols = Math.floor(d.w / size),
    rows = Math.floor(d.h / size);
  return { size, cols, rows, count: cols * rows };
}
export function inGrid(d: Doc, r: number) {
  if (!(r >= 0)) return false;
  const g = grid(d);
  return refX(r) < g.cols && refY(r) < g.rows;
}
/** Reading-order position of a tile in the tileset. */
export const slotOf = (d: Doc, r: number) => refY(r) * grid(d).cols + refX(r);
export const refOf = (d: Doc, slot: number) => {
  const { cols } = grid(d);
  return ref(slot % cols, Math.floor(slot / cols));
};
/** The tile's rectangle on the canvas. */
export const tileRect = (size: number, r: number) => [refX(r) * size, refY(r) * size, size, size];

/** A sprite sheet grid that matches the tiles, or a single cell when it cannot. */
export function tileSheet(w: number, h: number, size: number): Sheet {
  const cols = w / size,
    rows = h / size;
  if (Number.isInteger(cols) && Number.isInteger(rows) && cols * rows <= MAX_TILES)
    return { cw: size, ch: size, cols, rows, gap: 0, pad: 0 };
  return { cw: w, ch: h, cols: 1, rows: 1, gap: 0, pad: 0 };
}

function checkCanvas(w: number, h: number, size: number) {
  if (Math.max(w, h) > 8192 || w * h > 16777216)
    throw Error('The tileset would pass 8192 pixels per side or 16 megapixels.');
  if (Math.floor(w / size) * Math.floor(h / size) > MAX_TILES)
    throw Error('Use a larger tile size: a tileset holds at most ' + MAX_TILES + ' tiles.');
}

// ---------------------------------------------------------------------------
// Canvas changes that keep tile positions

/**
 * Extends the canvas to w2 × h2, keeping every pixel where it is and adding transparent
 * pixels on the right and at the bottom, in every frame. Masks show the new area.
 */
export function extendCanvas(d: Doc, w2: number, h2: number): Doc {
  const { w, h } = d;
  if (w2 === w && h2 === h) return d;
  if (w2 < w || h2 < h) throw Error('A canvas can only be extended');
  const grow = (p: Uint32Array, fill: number) => {
    const out = new Uint32Array(w2 * h2);
    if (fill) out.fill(fill);
    for (let y = 0; y < h; y++) out.set(p.subarray(y * w, y * w + w), y * w2);
    return out;
  };
  const cels = mapCels(d, (c) => {
    const out: Cel = { p: grow(c.p, 0) };
    if (c.mask) out.mask = grow(c.mask, 0xffffffff);
    return out;
  });
  const selections = d.selections?.map(({ name, rle }) => {
    const m = decode(rle, w * h),
      out = new Uint8Array(w2 * h2);
    if (m) for (let y = 0; y < h; y++) out.set(m.subarray(y * w, y * w + w), y * w2);
    return { name, rle: encode(out) };
  });
  const next: Doc = { ...cels, w: w2, h: h2 };
  if (selections) next.selections = selections;
  if (d.tilemap) next.sheet = tileSheet(w2, h2, d.tilemap.size);
  return materialize(next);
}

/** Adds n rows of tiles at the bottom of the tileset. Existing references stay valid. */
export function growRows(d: Doc, n = 1): Doc {
  const size = d.tilemap!.size,
    h2 = (Math.floor(d.h / size) + n) * size;
  checkCanvas(d.w, h2, size);
  const out = extendCanvas(d, d.w, Math.max(d.h, h2));
  return { ...out, sheet: tileSheet(out.w, out.h, size) };
}

// ---------------------------------------------------------------------------
// Reading tiles

const hasPixels = (p: Uint32Array, w: number, [x, y, s]: number[]) => {
  for (let v = y; v < y + s; v++) for (let u = x; u < x + s; u++) if (p[v * w + u] >>> 24) return true;
  return false;
};
/** Tiles with anything drawn on any layer of the frame shown, in reading order. */
export function drawnTiles(d: Doc, size = d.tilemap!.size): number[] {
  const g = grid(d, size),
    out: number[] = [];
  for (let y = 0; y < g.rows; y++)
    for (let x = 0; x < g.cols; x++) {
      const r = ref(x, y);
      if (d.layers.some((l) => hasPixels(l.p, d.w, tileRect(size, r)))) out.push(r);
    }
  return out;
}
/** How many cells show each tile. */
export function usage(tm: Tilemap) {
  const n = new Map<number, number>();
  for (const c of tm.cells)
    if (c >= 0) {
      const r = tileOf(c);
      n.set(r, (n.get(r) || 0) + 1);
    }
  return n;
}
/** Whether a terrain set marks tile r. */
export const marked = (tm: Tilemap, r: number) => !!tm.terrains?.some((t) => t.tiles[r]);
/**
 * Free tiles in reading order: transparent on every layer in every frame, shown by no
 * cell and marked by no terrain set, so empty template tiles stay free for drawing. New
 * tiles go into the first one.
 */
export function freeTiles(d: Doc): number[] {
  const s = syncFrame(d),
    size = s.tilemap!.size,
    g = grid(s),
    used = usage(s.tilemap!),
    arrays = [...s.layers.map((l) => l.p), ...Object.values(s.cels || {}).map((c) => c.p)],
    out: number[] = [];
  for (let i = 0; i < g.count; i++) {
    const r = ref(i % g.cols, Math.floor(i / g.cols));
    if (used.has(r) || marked(s.tilemap!, r)) continue;
    if (!arrays.some((p) => hasPixels(p, s.w, tileRect(size, r)))) out.push(r);
  }
  return out;
}
/**
 * A free tile not in taken, adding a row of tiles when the tileset has none. Returns the
 * document, which is new when it grew.
 */
export function claimTile(d: Doc, taken: Set<number> = new Set()) {
  let free = freeTiles(d).find((r) => !taken.has(r));
  if (free != null) return { d, ref: free };
  const before = grid(d).rows,
    next = growRows(d, 1);
  return { d: next, ref: ref(0, before) };
}

// ---------------------------------------------------------------------------
// Turning the tileset on and off

/** The first two drawn tiles in a checkerboard, then the rest in a band across the middle. */
export function starterCells(cols: number, rows: number, drawn: number[], fallback: number[]): number[] {
  const pair = drawn.slice(0, 2);
  for (const r of fallback) if (pair.length < 2 && !pair.includes(r)) pair.push(r);
  const cells: number[] = new Array(cols * rows).fill(EMPTY);
  if (!pair.length) return cells;
  const [a, b = a] = pair;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) cells[y * cols + x] = (x + y) % 2 ? b : a;
  const rest = drawn.slice(2),
    x0 = cols > 2 ? 1 : 0,
    span = cols - 2 * x0,
    y0 = Math.floor(rows / 2);
  rest.forEach((r, k) => {
    const x = x0 + (k % span),
      y = (y0 + Math.floor(k / span)) % rows;
    cells[y * cols + x] = r;
  });
  return cells;
}
/** The starter map for the document's current tiles. */
export function starterMap(d: Doc, cols: number, rows: number) {
  const g = grid(d),
    fallback = Array.from({ length: Math.min(2, g.count) }, (_, i) =>
      ref(i % g.cols, Math.floor(i / g.cols)),
    );
  return starterCells(cols, rows, drawnTiles(d), fallback);
}

/**
 * Turns the tileset on with square tiles of size pixels. The canvas is extended, never
 * cropped, to whole tiles, and the sprite sheet grid becomes the tile grid. A new map gets
 * the starter layout. A map kept from before comes back; with another tile size its cells
 * keep their columns and rows and lose their overrides.
 */
export function enableTileset(d: Doc, size: number): Doc {
  if (!Number.isInteger(size) || size < MIN_TILE || size > MAX_TILE)
    throw Error('Tiles are ' + MIN_TILE + ' to ' + MAX_TILE + ' pixels square.');
  const w2 = Math.ceil(d.w / size) * size,
    h2 = Math.ceil(d.h / size) * size;
  checkCanvas(w2, h2, size);
  const old = d.tilemap;
  let out = extendCanvas({ ...d, tilemap: old ? { ...old, size } : undefined }, w2, h2);
  out = { ...out, sheet: tileSheet(w2, h2, size) };
  if (old) {
    const tm = old.size === size ? { ...old, on: true } : retile(old, size);
    return { ...out, tilemap: tm };
  }
  const n = maxCells(size),
    cols = Math.min(DEFAULT_COLS, n),
    rows = Math.min(DEFAULT_ROWS, n),
    tm: Tilemap = { on: true, size, cols, rows, cells: [] };
  out = { ...out, tilemap: tm };
  return { ...out, tilemap: { ...tm, cells: starterMap(out, cols, rows) } };
}
/** Keeps the map, hidden. */
export function disableTileset(d: Doc): Doc {
  return d.tilemap ? { ...d, tilemap: { ...d.tilemap, on: false } } : d;
}
/** The map for another tile size: cells keep columns and rows, overrides are cleared. */
function retile(tm: Tilemap, size: number): Tilemap {
  const n = maxCells(size),
    out = resizeMap({ ...tm, overrides: undefined }, Math.min(tm.cols, n), Math.min(tm.rows, n));
  return { ...out, on: true, size };
}
/** Number of overrides a tile size change would clear. */
export const overrideCount = (tm?: Tilemap) => Object.keys(tm?.overrides || {}).length;
/** Changes the tile size of an enabled tileset, extending the canvas to whole tiles. */
export function setTileSize(d: Doc, size: number): Doc {
  if (!d.tilemap) throw Error('Turn on the tileset first');
  if (size === d.tilemap.size) return d;
  return enableTileset(d, size);
}
/** Rebuilds the starter layout over the whole map. Overrides are cleared. */
export function regenerate(d: Doc): Doc {
  const tm = d.tilemap!;
  return { ...d, tilemap: { ...tm, cells: starterMap(d, tm.cols, tm.rows), overrides: undefined } };
}

// ---------------------------------------------------------------------------
// Cells

function withOverrides(tm: Tilemap, overrides: Record<string, Override>): Tilemap {
  const out = { ...tm, overrides };
  if (!Object.keys(overrides).length) delete out.overrides;
  return out;
}
/** Crops or extends the map at the right and bottom. */
export function resizeMap(tm: Tilemap, cols: number, rows: number): Tilemap {
  const n = maxCells(tm.size);
  if (![cols, rows].every((v) => Number.isInteger(v) && v >= 1 && v <= n))
    throw Error('Maps are 1 to ' + n + ' cells per side at this tile size.');
  const cells: number[] = new Array(cols * rows).fill(EMPTY),
    overrides: Record<string, Override> = {};
  for (let y = 0; y < Math.min(rows, tm.rows); y++)
    for (let x = 0; x < Math.min(cols, tm.cols); x++) {
      const i = y * tm.cols + x,
        j = y * cols + x;
      cells[j] = tm.cells[i];
      if (tm.overrides?.[i]) overrides[j] = tm.overrides[i];
    }
  return withOverrides({ ...tm, cols, rows, cells }, overrides);
}
/** Places a brush with its top-left cell at x, y. Brush cells that are EMPTY erase. */
export function stamp(tm: Tilemap, x: number, y: number, b: Brush): Tilemap {
  let cells: number[] | null = null,
    overrides: Record<string, Override> | null = null;
  for (let v = 0; v < b.h; v++)
    for (let u = 0; u < b.w; u++) {
      const cx = x + u,
        cy = y + v;
      if (cx < 0 || cy < 0 || cx >= tm.cols || cy >= tm.rows) continue;
      const i = cy * tm.cols + cx,
        k = v * b.w + u,
        r = b.cells[k],
        o = r >= 0 ? b.over?.[k] : undefined;
      if (tm.cells[i] === r && tm.overrides?.[i] === o) continue;
      (cells ??= tm.cells.slice())[i] = r;
      overrides ??= { ...tm.overrides };
      if (o) overrides[i] = o;
      else delete overrides[i];
    }
  if (!cells) return tm;
  return withOverrides({ ...tm, cells }, overrides!);
}
/** Fills the cells joined to x, y that show the same tile with the brush pattern. */
export function fillCells(tm: Tilemap, x: number, y: number, b: Brush): Tilemap {
  const { cols, rows } = tm,
    start = y * cols + x,
    target = tm.cells[start],
    seen = new Uint8Array(cols * rows),
    stack = [start],
    cells = tm.cells.slice(),
    overrides = { ...tm.overrides };
  seen[start] = 1;
  let changed = false;
  const mod = (a: number, n: number) => ((a % n) + n) % n;
  while (stack.length) {
    const i = stack.pop()!,
      cx = i % cols,
      cy = Math.floor(i / cols),
      k = mod(cy - y, b.h) * b.w + mod(cx - x, b.w),
      r = b.cells[k],
      o = r >= 0 ? b.over?.[k] : undefined;
    if (cells[i] !== r || overrides[i] !== o) changed = true;
    cells[i] = r;
    if (o) overrides[i] = o;
    else delete overrides[i];
    for (const [nx, ny] of [
      [cx - 1, cy],
      [cx + 1, cy],
      [cx, cy - 1],
      [cx, cy + 1],
    ]) {
      const j = ny * cols + nx;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen[j] || tm.cells[j] !== target) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return changed ? withOverrides({ ...tm, cells }, overrides) : tm;
}
/** The cells of a rectangle [x, y, w, h] as a brush, overrides included. */
export function copyCells(tm: Tilemap, [x, y, w, h]: number[]): Brush {
  const cells: number[] = [],
    over: (Override | undefined)[] = [];
  for (let v = y; v < y + h; v++)
    for (let u = x; u < x + w; u++) {
      const i = v * tm.cols + u,
        inside = u >= 0 && v >= 0 && u < tm.cols && v < tm.rows;
      cells.push(inside ? tm.cells[i] : EMPTY);
      over.push(inside ? tm.overrides?.[i] : undefined);
    }
  return over.some(Boolean) ? { w, h, cells, over } : { w, h, cells };
}
export const emptyBrush = (w: number, h: number): Brush => ({ w, h, cells: new Array(w * h).fill(EMPTY) });
export const clearCells = (tm: Tilemap, [x, y, w, h]: number[]) => stamp(tm, x, y, emptyBrush(w, h));
/** Moves the cells of a rectangle by dx, dy, leaving the old place empty. */
export function moveCells(tm: Tilemap, rect: number[], dx: number, dy: number): Tilemap {
  if (!dx && !dy) return tm;
  const b = copyCells(tm, rect);
  return stamp(clearCells(tm, rect), rect[0] + dx, rect[1] + dy, b);
}
/** Drops the overrides of the given cells. */
export function relink(tm: Tilemap, indices: number[]): Tilemap {
  const overrides = { ...tm.overrides };
  let changed = false;
  for (const i of indices)
    if (overrides[i]) {
      delete overrides[i];
      changed = true;
    }
  return changed ? withOverrides(tm, overrides) : tm;
}
/** Cell indices inside a rectangle of the map. */
export function cellsIn(tm: Tilemap, [x, y, w, h]: number[]) {
  const out: number[] = [];
  for (let v = Math.max(0, y); v < Math.min(tm.rows, y + h); v++)
    for (let u = Math.max(0, x); u < Math.min(tm.cols, x + w); u++) out.push(v * tm.cols + u);
  return out;
}

// ---------------------------------------------------------------------------
// Reordering tiles. These move pixels on every layer in every frame and update the map.

function permute(d: Doc, source: (slot: number) => number, remap: (r: number) => number, tm: Tilemap): Doc {
  const { size, cols, count } = grid(d),
    w = d.w;
  const move = (p: Uint32Array, fill: number) => {
    const out = p.slice();
    for (let k = 0; k < count; k++) {
      const s = source(k);
      if (s === k) continue;
      const dx = (k % cols) * size,
        dy = Math.floor(k / cols) * size,
        sx = (s % cols) * size,
        sy = Math.floor(s / cols) * size;
      for (let v = 0; v < size; v++) {
        const o = (dy + v) * w + dx;
        if (s < 0) out.fill(fill, o, o + size);
        else out.set(p.subarray((sy + v) * w + sx, (sy + v) * w + sx + size), o);
      }
    }
    return out;
  };
  const moved = mapCels(d, (c) => {
    const out: Cel = { p: move(c.p, 0) };
    if (c.mask) out.mask = move(c.mask, 0xffffffff);
    return out;
  });
  const next: Tilemap = {
    ...tm,
    cells: tm.cells.map((c) => (c >= 0 ? oriented(remap(tileOf(c)), orientOf(c)) : c)),
  };
  // Terrain marks and weights move with their tiles.
  if (tm.terrains)
    next.terrains = tm.terrains.map((t) => ({
      ...t,
      tiles: Object.fromEntries(Object.entries(t.tiles).map(([k, v]) => [remap(+k), v])),
    }));
  return { ...moved, tilemap: next };
}
/** Swaps two tiles. The map keeps showing the same pictures. */
export function swapTiles(d: Doc, a: number, b: number): Doc {
  if (a === b || !inGrid(d, a) || !inGrid(d, b)) return d;
  const sa = slotOf(d, a),
    sb = slotOf(d, b);
  return permute(
    d,
    (k) => (k === sa ? sb : k === sb ? sa : k),
    (r) => (r === a ? b : r === b ? a : r),
    d.tilemap!,
  );
}
/**
 * Inserts an empty tile at r. Later tiles move one place on, and the map follows. When
 * the last tile is in use, a row of tiles is added first.
 */
export function insertTile(d: Doc, r: number): Doc {
  if (!inGrid(d, r)) return d;
  const last = refOf(d, grid(d).count - 1);
  if (!freeTiles(d).includes(last)) d = growRows(d, 1);
  const at = slotOf(d, r),
    count = grid(d).count;
  return permute(
    d,
    (k) => (k < at ? k : k === at ? -1 : k - 1),
    (x) => {
      const s = slotOf(d, x);
      return s >= at && s < count - 1 ? refOf(d, s + 1) : x;
    },
    d.tilemap!,
  );
}
/** Deletes tile r. Cells showing it become empty and later tiles move one place back. */
export function deleteTile(d: Doc, r: number): Doc {
  if (!inGrid(d, r)) return d;
  const at = slotOf(d, r),
    count = grid(d).count,
    tm = d.tilemap!,
    gone = tm.cells.map((x, i) => (tileOf(x) === r ? i : -1)).filter((i) => i >= 0),
    cleared = relink({ ...tm, cells: tm.cells.map((x) => (tileOf(x) === r ? EMPTY : x)) }, gone);
  if (cleared.terrains)
    cleared.terrains = cleared.terrains.map((t) => {
      const tiles = { ...t.tiles };
      delete tiles[r];
      return { ...t, tiles };
    });
  return permute(
    d,
    (k) => (k < at ? k : k + 1 < count ? k + 1 : -1),
    (x) => {
      if (!inGrid(d, x)) return x;
      const s = slotOf(d, x);
      return s > at ? refOf(d, s - 1) : x;
    },
    cleared,
  );
}
/**
 * Turns overridden cells into tiles of their own: each gets a free tile (the tileset grows
 * when needed) holding a copy of its tile on every layer and frame, with the override
 * painted on layer and cleared from the other layers. Identical cells share one new tile.
 * The new tile is drawn as the cell shows it, so the cell loses its orientation.
 */
export function makeTiles(d: Doc, indices: number[], layer: string): Doc {
  const tm = d.tilemap!,
    size = tm.size,
    w = () => d.w,
    jobs: { from: number; to: number; o: Override; turn: number }[] = [],
    shared = new Map<string, number>(),
    cells = tm.cells.slice(),
    taken = new Set<number>();
  for (const i of indices) {
    const o = tm.overrides?.[i],
      from = tm.cells[i];
    if (!o || from < 0 || !inGrid(d, tileOf(from))) continue;
    const key = from + ':' + o.p.join(',') + ':' + o.m.join('');
    let to = shared.get(key);
    if (to == null) {
      const c = claimTile(d, taken);
      d = c.d;
      to = c.ref;
      taken.add(to);
      shared.set(key, to);
      jobs.push({ from: tileOf(from), to, o, turn: orientOf(from) });
    }
    cells[i] = to;
  }
  if (!jobs.length) return d;
  const W = w();
  const copy = (p: Uint32Array, mine: boolean, mask: boolean) => {
    const out = p.slice();
    for (const { from, to, o, turn } of jobs) {
      const [fx, fy] = tileRect(size, from),
        [tx, ty] = tileRect(size, to);
      for (let v = 0; v < size; v++)
        for (let u = 0; u < size; u++) {
          const k = v * size + u,
            t = (ty + v) * W + tx + u,
            [su, sv] = source(turn, size, u, v);
          out[t] = p[(fy + sv) * W + fx + su];
          if (o.m[k] && !mask) out[t] = mine ? o.p[k] : 0;
          else if (o.m[k] && mask && mine) out[t] = 0xffffffff;
        }
    }
    return out;
  };
  const next = mapCels(d, (c, l: Layer) => {
    const out: Cel = { p: copy(c.p, l.id === layer, false) };
    if (c.mask) out.mask = copy(c.mask, l.id === layer, true);
    return out;
  });
  // The chosen layer may have an empty cel in some frames: it gets the override there too.
  const filled = next.layers.some((l) => l.id === layer) ? fillEmpty(next, layer, jobs, size) : next;
  return { ...filled, tilemap: relink({ ...d.tilemap!, cells }, indices) };
}
// mapCels skips empty cels, so the override pixels are written on the shown frame's layer
// when its cel was empty.
function fillEmpty(d: Doc, layer: string, jobs: { to: number; o: Override }[], size: number): Doc {
  const l = d.layers.find((x) => x.id === layer)!,
    W = d.w;
  let p: Uint32Array | null = null;
  for (const { to, o } of jobs) {
    const [tx, ty] = tileRect(size, to);
    for (let k = 0; k < o.m.length; k++) {
      if (!o.m[k]) continue;
      const t = (ty + Math.floor(k / size)) * W + tx + (k % size);
      if (l.p[t] !== o.p[k]) (p ??= l.p.slice())[t] = o.p[k];
    }
  }
  if (!p) return d;
  return syncFrame({ ...d, layers: d.layers.map((x) => (x.id === layer ? { ...x, p: p! } : x)) });
}

// ---------------------------------------------------------------------------
// Pixels

/** The tile's pixels from a flattened tileset of width w. */
export function tilePixels(sheet: Uint32Array, w: number, size: number, r: number) {
  const out = new Uint32Array(size * size),
    [x, y] = tileRect(size, r);
  for (let v = 0; v < size; v++) out.set(sheet.subarray((y + v) * w + x, (y + v) * w + x + size), v * size);
  return out;
}
/** Tile pixels with an override applied: set pixels replace, transparency included. */
export function applyOverride(tile: Uint32Array, o?: Override) {
  if (!o) return tile;
  const out = tile.slice();
  for (let k = 0; k < out.length; k++) if (o.m[k]) out[k] = o.p[k];
  return out;
}
/** Map size in pixels. */
export const mapSize = (tm: Tilemap) => [tm.cols * tm.size, tm.rows * tm.size];
/** The map as pixels, from the flattened tileset (w × h). Missing tiles show nothing. */
export function renderMap(sheet: Uint32Array, w: number, h: number, tm: Tilemap) {
  const { size, cols, rows } = tm,
    [mw, mh] = mapSize(tm),
    out = new Uint32Array(mw * mh),
    gc = Math.floor(w / size),
    gr = Math.floor(h / size);
  for (let i = 0; i < cols * rows; i++) {
    const r = tm.cells[i];
    if (!(r >= 0) || refX(r) >= gc || refY(r) >= gr) continue;
    const px = applyOverride(
        orientPixels(tilePixels(sheet, w, size, r), size, orientOf(r)),
        tm.overrides?.[i],
      ),
      x = (i % cols) * size,
      y = Math.floor(i / cols) * size;
    for (let v = 0; v < size; v++) out.set(px.subarray(v * size, v * size + size), (y + v) * mw + x);
  }
  return out;
}
/**
 * Overrides from a stroke on the map: every map pixel that differs from before is set in
 * its cell's override. Empty cells take none. before and after are map pixels.
 */
export function strokeOverrides(tm: Tilemap, before: Uint32Array, after: Uint32Array): Tilemap {
  const { size, cols } = tm,
    mw = cols * size,
    overrides = { ...tm.overrides };
  let changed = false;
  for (let i = 0; i < after.length; i++) {
    if (after[i] === before[i]) continue;
    const x = i % mw,
      y = Math.floor(i / mw),
      c = Math.floor(y / size) * cols + Math.floor(x / size);
    if (!(tm.cells[c] >= 0)) continue;
    const k = (y % size) * size + (x % size);
    let o = overrides[c];
    if (!o || o === tm.overrides?.[c]) {
      o = overrides[c] = o
        ? { p: o.p.slice(), m: o.m.slice() }
        : { p: new Uint32Array(size * size), m: new Uint8Array(size * size) };
    }
    o.p[k] = after[i];
    o.m[k] = 1;
    changed = true;
  }
  return changed ? withOverrides(tm, overrides) : tm;
}

/**
 * A Tiled map (JSON, .tmj) and its tileset image. Orientations become Tiled's flip flags,
 * which use the same bits. Each distinct overridden cell becomes an extra tile, drawn as
 * shown, after the tileset's own, in the exported image only.
 */
export function tiledMap(sheet: Uint32Array, w: number, h: number, tm: Tilemap, name: string, image: string) {
  const { size } = tm,
    gc = Math.floor(w / size),
    gr = Math.floor(h / size),
    count = gc * gr,
    extra: Uint32Array[] = [],
    known = new Map<string, number>();
  const data = tm.cells.map((r, i) => {
    if (!(r >= 0) || refX(r) >= gc || refY(r) >= gr) return 0;
    const o = tm.overrides?.[i];
    if (!o) return refY(r) * gc + refX(r) + 1 + orientOf(r) * ORIENT;
    const px = applyOverride(orientPixels(tilePixels(sheet, w, size, r), size, orientOf(r)), o),
      key = px.join(',');
    let k = known.get(key);
    if (k == null) {
      k = count + extra.length;
      known.set(key, k);
      extra.push(px);
    }
    return k + 1;
  });
  const iw = gc * size,
    ih = (gr + Math.ceil(extra.length / gc)) * size,
    pixels = new Uint32Array(iw * ih);
  for (let y = 0; y < gr * size; y++) pixels.set(sheet.subarray(y * w, y * w + iw), y * iw);
  extra.forEach((px, j) => {
    const k = count + j,
      x = (k % gc) * size,
      y = Math.floor(k / gc) * size;
    for (let v = 0; v < size; v++) pixels.set(px.subarray(v * size, v * size + size), (y + v) * iw + x);
  });
  const map = {
    type: 'map',
    version: '1.10',
    tiledversion: '1.10.2',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    compressionlevel: -1,
    width: tm.cols,
    height: tm.rows,
    tilewidth: size,
    tileheight: size,
    nextlayerid: 2,
    nextobjectid: 1,
    layers: [
      {
        id: 1,
        name: 'Tiles',
        type: 'tilelayer',
        x: 0,
        y: 0,
        width: tm.cols,
        height: tm.rows,
        opacity: 1,
        visible: true,
        data,
      },
    ],
    tilesets: [
      {
        firstgid: 1,
        name,
        image,
        imagewidth: iw,
        imageheight: ih,
        tilewidth: size,
        tileheight: size,
        tilecount: count + extra.length,
        columns: gc,
        margin: 0,
        spacing: 0,
        ...wangSets(tm, gc, gr),
      },
    ],
  };
  return { map, pixels, w: iw, h: ih, extra: extra.length };
}

/** Terrain sets as Tiled Wang sets, which mark tiles in the same order. */
function wangSets(tm: Tilemap, gc: number, gr: number) {
  const sets = tm.terrains || [];
  if (!sets.length) return {};
  const id = (k: string) => refY(+k) * gc + refX(+k),
    fits = (k: string) => refX(+k) < gc && refY(+k) < gr,
    weights = new Map<number, number>();
  const wangsets = sets.map((t) => {
    for (const [k, v] of Object.entries(t.tiles))
      if (fits(k) && v.w != null && v.w !== 1) weights.set(id(k), v.w);
    return {
      name: t.name,
      type: { Corners: 'corner', Sides: 'edge', Both: 'mixed' }[t.mode],
      tile: -1,
      colors: t.terrains.map((c) => ({ name: c.name, color: c.color, tile: -1, probability: 1 })),
      wangtiles: Object.entries(t.tiles)
        .filter(([k]) => fits(k))
        // Corner sets keep only corners and edge sets only sides, as Tiled expects.
        .map(([k, v]) => ({
          tileid: id(k),
          wangid: v.m
            .slice(0, 8)
            .map((x, i) => (t.mode === 'Both' || i % 2 === (t.mode === 'Corners' ? 1 : 0) ? x : 0)),
        })),
    };
  });
  const out: any = { wangsets };
  if (weights.size) out.tiles = [...weights].map(([id, probability]) => ({ id, probability }));
  const flips = sets.some((t) => t.flips),
    turns = sets.some((t) => t.turns);
  if (flips || turns)
    out.transformations = { hflip: flips, vflip: flips, rotate: turns, preferuntransformed: true };
  return out;
}

// ---------------------------------------------------------------------------
// Files

const whole = (v: any, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
/**
 * Repairs tile map metadata read from a file, or returns undefined when it cannot be used.
 * Overrides are read separately.
 */
export function repairTilemap(raw: any): Tilemap | undefined {
  if (!raw || typeof raw !== 'object' || !whole(raw.size, MIN_TILE, MAX_TILE)) return undefined;
  const size = raw.size,
    n = maxCells(size),
    cols = whole(raw.cols, 1, n) ? raw.cols : Math.min(DEFAULT_COLS, n),
    rows = whole(raw.rows, 1, n) ? raw.rows : Math.min(DEFAULT_ROWS, n),
    list = Array.isArray(raw.cells) ? raw.cells : [],
    cells = Array.from({ length: cols * rows }, (_, i) => {
      const r = list[i];
      return Number.isInteger(r) && r >= 0 && r < 8 * ORIENT && r % REF < 8192 ? r : EMPTY;
    });
  const tm: Tilemap = { on: raw.on !== false, size, cols, rows, cells };
  const stamps = (Array.isArray(raw.stamps) ? raw.stamps : [])
    .filter(
      (s) =>
        s &&
        typeof s.name === 'string' &&
        whole(s.w, 1, MAX_CELLS) &&
        whole(s.h, 1, MAX_CELLS) &&
        Array.isArray(s.cells) &&
        s.cells.length === s.w * s.h &&
        s.cells.every((r) => Number.isInteger(r) && r >= EMPTY && r < 8 * ORIENT),
    )
    .map((s) => ({ name: s.name, w: s.w, h: s.h, cells: s.cells.slice() }));
  if (stamps.length) tm.stamps = stamps;
  const terrains = repairTerrains(raw.terrains);
  if (terrains.length) tm.terrains = terrains;
  return tm;
}
/** Terrain sets read from a file: broken sets are dropped and broken marks cleared. */
export function repairTerrains(raw: any): TerrainSet[] {
  if (!Array.isArray(raw)) return [];
  const out: TerrainSet[] = [];
  for (const t of raw.slice(0, MAX_TERRAIN_SETS)) {
    if (!t || typeof t !== 'object' || !TERRAIN_MODES.includes(t.mode)) continue;
    const terrains = (Array.isArray(t.terrains) ? t.terrains : [])
      .slice(0, MAX_TERRAINS)
      .map((c, i) => ({
        name: typeof c?.name === 'string' ? c.name : 'Terrain ' + (i + 1),
        color:
          typeof c?.color === 'string' && /^#[\da-f]{6}$/i.test(c.color) ? c.color : TERRAIN_COLORS[i % 16],
      }));
    if (!terrains.length) continue;
    const tiles: Record<string, TileMarks> = {};
    for (const [k, v] of Object.entries((t.tiles && typeof t.tiles === 'object' ? t.tiles : {}) as any)) {
      const r = Number(k),
        m = (v as any)?.m,
        w = (v as any)?.w;
      if (!whole(r, 0, ORIENT - 1) || refX(r) >= 8192 || !Array.isArray(m) || m.length !== 9) continue;
      const marks = m.map((x) => (whole(x, 0, terrains.length) ? x : 0)),
        entry: TileMarks = { m: marks };
      if (whole(w, 0, MAX_WEIGHT) && w !== 1) entry.w = w;
      tiles[r] = entry;
    }
    const set: TerrainSet = {
      name: typeof t.name === 'string' ? t.name : 'Terrain set ' + (out.length + 1),
      mode: t.mode,
      terrains,
      tiles,
    };
    if (t.flips === true) set.flips = true;
    if (t.turns === true) set.turns = true;
    out.push(set);
  }
  return out;
}
/** Colors for new terrains, distinct on light and dark tiles. */
export const TERRAIN_COLORS = [
  '#4CC46A',
  '#C8873A',
  '#3E8EE8',
  '#E8D33E',
  '#B45CE0',
  '#E85A5A',
  '#3ED7D0',
  '#F08DC0',
  '#8A9A5B',
  '#7A5230',
  '#2B4FA8',
  '#F5F5F5',
  '#5A5A5A',
  '#FF9F1C',
  '#6BE84F',
  '#A61E4D',
];
/** Adds an override read from a file when it fits a cell that shows a tile. */
export function readOverride(tm: Tilemap, key: string, p?: Uint8Array, m?: Uint8Array) {
  const i = Number(key),
    n = tm.size * tm.size;
  if (!whole(i, 0, tm.cells.length - 1) || !(tm.cells[i] >= 0) || p?.length !== n * 4 || m?.length !== n)
    return false;
  tm.overrides = { ...tm.overrides, [i]: { p: new Uint32Array(p.slice().buffer), m: m.slice() } };
  return true;
}

/** Whether a map needs PIXA version 4: terrain sets, or a cell or stamp flipped or turned. */
export const needsV4 = (tm?: Tilemap) =>
  !!tm &&
  (!!tm.terrains?.length ||
    tm.cells.some((c) => orientOf(c)) ||
    !!tm.stamps?.some((s) => s.cells.some((c) => orientOf(c))));
