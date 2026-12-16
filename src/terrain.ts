// Autotiling without the DOM. A terrain set marks the corners, sides and center of tiles
// with terrains, and painting terrain on the map picks, for each cell it touches, the tile
// whose marks fit its neighbors. A cell's terrain is read from the marks of the tile it
// shows, so there is no hidden terrain layer.
//
// Corners sets keep a terrain at every point where four cells meet: painting a cell sets
// its four corners, and every cell around them, empty ones included, takes a matching
// transition tile. Sides and Both sets keep a terrain per cell: a side connects when the
// neighbor across it has the same terrain, and in Both sets a corner fills when all four
// cells around it do, which gives the 47-tile blob. Empty cells and tiles the set does not
// mark stay as they are, except that Corners sets fill empty cells with transitions.
import type { Doc } from './engine.ts';
import {
  EMPTY,
  freeTiles,
  grid,
  growRows,
  MAX_TERRAIN_SETS,
  MAX_TERRAINS,
  oriented,
  ref,
  TERRAIN_COLORS,
  orientOf,
  source,
  tileOf,
  turnOrient,
  type TerrainMode,
  type TerrainSet,
  type TileMarks,
  type Tilemap,
} from './tilemap.ts';

/** Mark positions on a 3 × 3 grid, in TileMarks order: 8 around the tile, then the center. */
export const XY = [
  [1, 0],
  [2, 0],
  [2, 1],
  [2, 2],
  [1, 2],
  [0, 2],
  [0, 1],
  [0, 0],
  [1, 1],
];
export const CORNERS = [1, 3, 5, 7];
export const SIDES = [0, 2, 4, 6];
export const CENTER = 8;
const at3 = (x: number, y: number) => XY.findIndex(([a, b]) => a === x && b === y);
/** The positions a set of this mode matches on. */
export const positions = (mode: TerrainMode) =>
  mode === 'Corners' ? CORNERS : mode === 'Sides' ? [...SIDES, CENTER] : [0, 1, 2, 3, 4, 5, 6, 7, CENTER];
/** The mark position under a point of a tile, from fractions 0 to 1 across and down. */
export const positionAt = (fx: number, fy: number) =>
  at3(Math.min(2, Math.max(0, Math.floor(fx * 3))), Math.min(2, Math.max(0, Math.floor(fy * 3))));

/** Marks as a cell in orientation o shows them. */
export function orientMarks(m: number[], o: number) {
  if (!o) return m;
  return XY.map(([x, y]) => m[at3(...source(o, 3, x, y))]);
}
/** The terrain a tile stands for: its center mark, else its most common mark. */
export function centerOf(m: number[]) {
  if (m[CENTER]) return m[CENTER];
  const n = new Map<number, number>();
  let best = 0,
    most = 0;
  for (let p = 0; p < 8; p++)
    if (m[p]) {
      const k = (n.get(m[p]) || 0) + 1;
      n.set(m[p], k);
      if (k > most) [best, most] = [m[p], k];
    }
  return best;
}
/** The orientations a set may use. */
export function orientations(s: TerrainSet) {
  if (s.flips && s.turns) return [0, 1, 2, 3, 4, 5, 6, 7];
  const out = new Set([0]);
  if (s.flips)
    for (const o of [turnOrient(0, 'h'), turnOrient(0, 'v'), turnOrient(turnOrient(0, 'h'), 'v')]) out.add(o);
  if (s.turns)
    for (const o of [turnOrient(0, 'cw'), turnOrient(turnOrient(0, 'cw'), 'cw'), turnOrient(0, 'ccw')])
      out.add(o);
  return [...out];
}

type Candidate = { cell: number; m: number[]; w: number };
const candidateCache = new WeakMap<TerrainSet, Candidate[]>();
/** Every tile the set may place, in every allowed orientation, with its marks as shown. */
export function candidates(s: TerrainSet): Candidate[] {
  let list = candidateCache.get(s);
  if (list) return list;
  list = [];
  const os = orientations(s);
  for (const [k, v] of Object.entries(s.tiles)) {
    const w = v.w ?? 1;
    if (!(w > 0)) continue;
    const seen = new Set<string>();
    for (const o of os) {
      const m = orientMarks(v.m, o).slice();
      m[CENTER] = centerOf(m);
      // Symmetric tiles look the same in several orientations: keep the first.
      const key = m.join();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ cell: oriented(+k, o), m, w });
    }
  }
  candidateCache.set(s, list);
  return list;
}

/** The marks a cell shows in set s: null when the set does not mark its tile. */
export function cellMarks(s: TerrainSet, c: number): number[] | null {
  if (c < 0) return null;
  const v = s.tiles[tileOf(c)];
  return v ? orientMarks(v.m, orientOf(c)) : null;
}

// A number from 0 to 1 fixed by the cell and set, so a cell keeps its variation.
function cellRandom(x: number, y: number, k: number) {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77) ^ Math.imul(k + 1, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/**
 * The cell value whose marks fit want best on the set's positions, and whether it fits
 * exactly. Among exact fits the choice is random by weight, fixed by the cell.
 */
export function choose(s: TerrainSet, want: number[], x: number, y: number, k = 0) {
  const ps = positions(s.mode);
  let best = Infinity,
    ties: Candidate[] = [];
  for (const c of candidates(s)) {
    let miss = 0;
    for (const p of ps) if (c.m[p] !== want[p]) miss++;
    if (miss < best) [best, ties] = [miss, [c]];
    else if (miss === best) ties.push(c);
  }
  if (!ties.length) return { cell: EMPTY, exact: false };
  let r = cellRandom(x, y, k) * ties.reduce((a, c) => a + c.w, 0);
  for (const c of ties) if ((r -= c.w) < 0) return { cell: c.cell, exact: best === 0 };
  return { cell: ties[ties.length - 1].cell, exact: best === 0 };
}

// ---------------------------------------------------------------------------
// The map as terrain

const neighbors8 = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];
/** For each position 0 to 7, the neighbor offset that lies that way. */
const AWAY = neighbors8;

/** Corners sets: the terrain at the point x, y where up to four cells meet. */
function pointOf(tm: Tilemap, s: TerrainSet, x: number, y: number) {
  // The cells around the point, each with its corner that touches it.
  for (const [cx, cy, p] of [
    [x - 1, y - 1, 3],
    [x, y - 1, 5],
    [x - 1, y, 1],
    [x, y, 7],
  ]) {
    if (cx < 0 || cy < 0 || cx >= tm.cols || cy >= tm.rows) continue;
    const m = cellMarks(s, tm.cells[cy * tm.cols + cx]);
    if (m) return m[p];
  }
  return 0;
}
/** Sides and Both sets: a cell's terrain, 0 when empty and null for a tile the set does not mark. */
function terrainOf(tm: Tilemap, s: TerrainSet, x: number, y: number): number | null {
  if (x < 0 || y < 0 || x >= tm.cols || y >= tm.rows) return 0;
  const c = tm.cells[y * tm.cols + x];
  if (c < 0) return 0;
  const m = cellMarks(s, c);
  return m ? centerOf(m) : null;
}
/** The marks a cell should show, from the points (Corners) or the cell terrains around it. */
function wanted(
  s: TerrainSet,
  x: number,
  y: number,
  point: (x: number, y: number) => number,
  terrain: (x: number, y: number) => number | null,
) {
  const want = new Array(9).fill(0);
  if (s.mode === 'Corners') {
    want[7] = point(x, y);
    want[1] = point(x + 1, y);
    want[3] = point(x + 1, y + 1);
    want[5] = point(x, y + 1);
    want[CENTER] = centerOf(want);
    return want;
  }
  const t = terrain(x, y) || 0;
  want[CENTER] = t;
  if (!t) return want;
  const same = (p: number) => terrain(x + AWAY[p][0], y + AWAY[p][1]) === t;
  for (const p of SIDES) want[p] = same(p) ? t : 0;
  if (s.mode === 'Both')
    for (const p of CORNERS) want[p] = same((p + 7) % 8) && same((p + 1) % 8) && same(p) ? t : 0;
  return want;
}

/**
 * Paints terrain t (0 for no terrain) on the given cells of set k: the cells and their
 * neighbors take tiles that fit. Cells left with no terrain become empty, and cells that
 * get a new tile lose their unlinked overrides.
 */
export function paintTerrain(tm: Tilemap, k: number, indices: number[], t: number): Tilemap {
  const s = tm.terrains?.[k];
  if (!s || !indices.length) return tm;
  const { cols, rows } = tm,
    painted = new Set(indices),
    points = new Map<number, number>(),
    centers = new Map<number, number>(),
    touched = new Set<number>(),
    P = cols + 1;
  const add = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < cols && y < rows) touched.add(y * cols + x);
  };
  for (const i of indices) {
    const x = i % cols,
      y = Math.floor(i / cols);
    if (s.mode === 'Corners')
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ])
        points.set((y + dy) * P + x + dx, t);
    else centers.set(i, t);
    add(x, y);
    for (const [dx, dy] of neighbors8) add(x + dx, y + dy);
  }
  const point = (x: number, y: number) => points.get(y * P + x) ?? pointOf(tm, s, x, y),
    terrain = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < cols && y < rows && centers.has(y * cols + x)
        ? centers.get(y * cols + x)!
        : terrainOf(tm, s, x, y);
  let cells: number[] | null = null;
  const overrides = { ...tm.overrides };
  for (const i of touched) {
    const c = tm.cells[i],
      mine = painted.has(i) || !!cellMarks(s, c) || (c < 0 && s.mode === 'Corners');
    if (!mine) continue;
    const x = i % cols,
      y = Math.floor(i / cols),
      want = wanted(s, x, y, point, terrain),
      blank = s.mode === 'Corners' ? CORNERS.every((p) => !want[p]) : !want[CENTER],
      next = blank ? EMPTY : choose(s, want, x, y, k).cell;
    if (next === c) continue;
    (cells ??= tm.cells.slice())[i] = next;
    delete overrides[i];
  }
  if (!cells) return tm;
  const out: Tilemap = { ...tm, cells, overrides };
  if (!Object.keys(overrides).length) delete out.overrides;
  return out;
}
/** The cells joined to x, y that hold the same terrain, for Terrain fill. */
export function terrainRegion(tm: Tilemap, k: number, x: number, y: number): number[] {
  const s = tm.terrains?.[k];
  if (!s) return [];
  const { cols, rows } = tm,
    key = (i: number) => {
      const c = tm.cells[i];
      if (c < 0) return 'empty';
      const m = cellMarks(s, c);
      if (!m) return null;
      return s.mode === 'Corners' ? CORNERS.map((p) => m[p]).join() : String(centerOf(m));
    },
    start = y * cols + x,
    want = key(start);
  if (want == null) return [];
  const seen = new Uint8Array(cols * rows),
    stack = [start],
    out: number[] = [];
  seen[start] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    out.push(i);
    const cx = i % cols,
      cy = Math.floor(i / cols);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = cx + dx,
        ny = cy + dy,
        j = ny * cols + nx;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen[j]) continue;
      seen[j] = 1;
      if (key(j) === want) stack.push(j);
    }
  }
  return out;
}

const missCache = new WeakMap<Tilemap, Map<number, Set<number>>>();
/**
 * Cells of set k whose tile does not fit its neighbors: a Corners cell that disagrees with
 * a neighbor of the set about a shared corner, or a Sides or Both cell whose marks are not
 * what the cell terrains around it ask for.
 */
export function terrainMisses(tm: Tilemap, k: number): Set<number> {
  let byset = missCache.get(tm);
  if (!byset) missCache.set(tm, (byset = new Map()));
  let out = byset.get(k);
  if (out) return out;
  out = new Set();
  const s = tm.terrains?.[k];
  if (s) {
    const { cols, rows } = tm,
      point = (x: number, y: number) => pointOf(tm, s, x, y),
      terrain = (x: number, y: number) => terrainOf(tm, s, x, y);
    for (let i = 0; i < cols * rows; i++) {
      const m = cellMarks(s, tm.cells[i]);
      if (!m) continue;
      const x = i % cols,
        y = Math.floor(i / cols);
      if (s.mode === 'Corners') {
        // Each corner against the other marked cells at the same point.
        for (const [p, px, py] of [
          [7, x, y],
          [1, x + 1, y],
          [3, x + 1, y + 1],
          [5, x, y + 1],
        ]) {
          let bad = false;
          for (const [cx, cy, q] of [
            [px - 1, py - 1, 3],
            [px, py - 1, 5],
            [px - 1, py, 1],
            [px, py, 7],
          ]) {
            if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || (cx === x && cy === y)) continue;
            const n = cellMarks(s, tm.cells[cy * cols + cx]);
            if (n && n[q] !== m[p]) bad = true;
          }
          if (bad) out.add(i);
        }
        continue;
      }
      const want = wanted(s, x, y, point, terrain),
        have = m.slice();
      have[CENTER] = centerOf(m);
      if (positions(s.mode).some((p) => have[p] !== want[p])) out.add(i);
    }
  }
  byset.set(k, out);
  return out;
}

// ---------------------------------------------------------------------------
// Sets and marks

/**
 * Every combination a set of this mode can ask for between terrain t and terrain against
 * (no terrain by default). Corners sets mix the two at their corners, leaving out four
 * corners of no terrain, which is an empty cell. Sides and Both sets connect t to its
 * neighbors; Both fills a corner only where the two sides beside it connect, 47 in all.
 */
export function combos(mode: TerrainMode, t: number, against = 0): number[][] {
  const out: number[][] = [];
  if (mode === 'Corners') {
    for (let b = 0; b < 16; b++) {
      const m = new Array(9).fill(0);
      CORNERS.forEach((p, j) => (m[p] = (b >> j) & 1 ? t : against));
      if (CORNERS.every((p) => !m[p])) continue;
      m[CENTER] = centerOf(m);
      out.push(m);
    }
    return out;
  }
  const side = (b: number, p: number) => (b >> SIDES.indexOf(p)) & 1;
  for (let b = 0; b < 16; b++) {
    const open = mode === 'Both' ? CORNERS.filter((p) => side(b, (p + 7) % 8) && side(b, (p + 1) % 8)) : [];
    for (let c = 0; c < 1 << open.length; c++) {
      const m = new Array(9).fill(0);
      for (const p of SIDES) m[p] = side(b, p) ? t : 0;
      open.forEach((p, j) => (m[p] = (c >> j) & 1 ? t : 0));
      m[CENTER] = t;
      out.push(m);
    }
  }
  return out;
}
/** How many combinations of terrain t (against another) the set's tiles cover, and the missing ones. */
export function coverage(s: TerrainSet, t: number, against = 0) {
  const all = combos(s.mode, t, against),
    ps = positions(s.mode),
    have = candidates(s),
    missing = all.filter((m) => !have.some((c) => ps.every((p) => c.m[p] === m[p])));
  return { total: all.length, covered: all.length - missing.length, missing };
}
/** A set with tile r's mark at position p set to t, or the mark cleared with 0. */
export function setMark(tm: Tilemap, k: number, r: number, p: number, t: number): Tilemap {
  const s = tm.terrains![k],
    old = s.tiles[r],
    m = old ? old.m.slice() : new Array(9).fill(0);
  if (m[p] === t) return tm;
  m[p] = t;
  const tiles = { ...s.tiles };
  if (m.every((x) => !x) && (old?.w ?? 1) === 1) delete tiles[r];
  else tiles[r] = old?.w != null ? { m, w: old.w } : { m };
  return withSet(tm, k, { ...s, tiles });
}
/** Tile r's weight in set k: 0 never places it, 1 is usual. */
export function setWeight(tm: Tilemap, k: number, r: number, w: number): Tilemap {
  const s = tm.terrains![k],
    old: TileMarks = s.tiles[r] || { m: new Array(9).fill(0) },
    next: TileMarks = { m: old.m };
  if (w !== 1) next.w = w;
  return withSet(tm, k, { ...s, tiles: { ...s.tiles, [r]: next } });
}
export function withSet(tm: Tilemap, k: number, s: TerrainSet): Tilemap {
  const terrains = tm.terrains!.slice();
  terrains[k] = s;
  return { ...tm, terrains };
}
/** A map with a new terrain set of one terrain. */
export function addSet(tm: Tilemap, mode: TerrainMode = 'Corners'): Tilemap {
  const sets = tm.terrains || [];
  if (sets.length >= MAX_TERRAIN_SETS)
    throw Error('A map holds at most ' + MAX_TERRAIN_SETS + ' terrain sets.');
  const set: TerrainSet = {
    name: 'Terrain set ' + (sets.length + 1),
    mode,
    terrains: [{ name: 'Terrain 1', color: TERRAIN_COLORS[0] }],
    tiles: {},
  };
  return { ...tm, terrains: [...sets, set] };
}
export function deleteSet(tm: Tilemap, k: number): Tilemap {
  const terrains = (tm.terrains || []).filter((_, j) => j !== k),
    out = { ...tm, terrains };
  if (!terrains.length) delete out.terrains;
  return out;
}
export function addTerrain(tm: Tilemap, k: number): Tilemap {
  const s = tm.terrains![k];
  if (s.terrains.length >= MAX_TERRAINS) throw Error('A set holds at most ' + MAX_TERRAINS + ' terrains.');
  const n = s.terrains.length;
  return withSet(tm, k, {
    ...s,
    terrains: [
      ...s.terrains,
      { name: 'Terrain ' + (n + 1), color: TERRAIN_COLORS[n % TERRAIN_COLORS.length] },
    ],
  });
}
/** Removes terrain t (from 1) of set k: its marks are cleared and later terrains move down. */
export function deleteTerrain(tm: Tilemap, k: number, t: number): Tilemap {
  const s = tm.terrains![k];
  if (s.terrains.length <= 1) throw Error('A set keeps at least one terrain.');
  const tiles: Record<string, TileMarks> = {};
  for (const [r, v] of Object.entries(s.tiles)) {
    const m = v.m.map((x) => (x === t ? 0 : x > t ? x - 1 : x));
    if (m.some(Boolean) || (v.w ?? 1) !== 1) tiles[r] = v.w != null ? { m, w: v.w } : { m };
  }
  return withSet(tm, k, { ...s, terrains: s.terrains.filter((_, j) => j !== t - 1), tiles });
}
/**
 * Adds empty tiles marked with every combination of terrain t (against another, for
 * Corners sets) after the last row in use, growing the tileset when needed. Returns the
 * document and the new tiles in order.
 */
export function addTemplate(d: Doc, k: number, t: number, against = 0) {
  const s = d.tilemap!.terrains![k],
    all = combos(s.mode, t, against),
    g = grid(d),
    free = new Set(freeTiles(d));
  let start = 0;
  for (let y = 0; y < g.rows; y++) for (let x = 0; x < g.cols; x++) if (!free.has(ref(x, y))) start = y + 1;
  const need = start + Math.ceil(all.length / g.cols) - g.rows;
  if (need > 0) d = growRows(d, need);
  const tiles: Record<string, TileMarks> = { ...s.tiles },
    made: number[] = [];
  all.forEach((m, i) => {
    const r = ref(i % g.cols, start + Math.floor(i / g.cols));
    tiles[r] = { m };
    made.push(r);
  });
  return { d: { ...d, tilemap: withSet(d.tilemap!, k, { ...s, tiles }) }, tiles: made };
}
