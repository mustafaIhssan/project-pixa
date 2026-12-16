import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { blank, single, pack, unpack, rgb } from '../src/engine.ts';
import { materialize } from '../src/animation.ts';
import { flatten } from '../src/flatten.ts';
import {
  EMPTY,
  deleteTile,
  enableTileset,
  freeTiles,
  insertTile,
  oriented,
  orientOf,
  ref,
  repairTilemap,
  swapTiles,
  tileOf,
  tiledMap,
  turnOrient,
} from '../src/tilemap.ts';
import {
  CENTER,
  cellMarks,
  centerOf,
  choose,
  combos,
  coverage,
  orientMarks,
  paintTerrain,
  positionAt,
  setMark,
  setWeight,
  terrainMisses,
  terrainRegion,
} from '../src/terrain.ts';

// A map of cols × rows empty cells with one terrain set whose tile i (in row 0) has marks[i].
function mapWith(mode, marks, opts = {}, cols = 5, rows = 5) {
  const tiles = {};
  marks.forEach((m, i) => (tiles[ref(i, 0)] = { m }));
  return {
    on: true,
    size: 4,
    cols,
    rows,
    cells: new Array(cols * rows).fill(EMPTY),
    terrains: [{ name: 'Ground', mode, terrains: [{ name: 'Grass', color: '#4CC46A' }], tiles, ...opts }],
  };
}
// The marks each cell shows on the positions that matter, as rows of strings for reading.
const at = (tm, x, y) => tm.cells[y * tm.cols + x];
const marksAt = (tm, x, y) => {
  const m = cellMarks(tm.terrains[0], at(tm, x, y));
  return m && m.slice(0, 8).join('');
};

test('there are 15 corner mixes against no terrain, 16 between two terrains, 16 side and 47 blob tiles', () => {
  assert.equal(combos('Corners', 1).length, 15);
  assert.equal(combos('Corners', 1, 2).length, 16);
  assert.equal(combos('Sides', 1).length, 16);
  assert.equal(combos('Both', 1).length, 47);
  assert.equal(new Set(combos('Both', 1).map((m) => m.join())).size, 47);
  // A blob corner is filled only between two connected sides.
  for (const m of combos('Both', 1))
    for (const p of [1, 3, 5, 7]) if (m[p]) assert.ok(m[(p + 7) % 8] && m[(p + 1) % 8]);
});

test('marks turn with the cell, and a tile stands for its center or its most common mark', () => {
  const right = [0, 0, 1, 0, 0, 0, 0, 0, 0];
  // Turned clockwise, a mark on the right side moves to the bottom.
  assert.deepEqual(orientMarks(right, turnOrient(0, 'cw')), [0, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(orientMarks(right, turnOrient(0, 'h')), [0, 0, 0, 0, 0, 0, 1, 0, 0]);
  assert.equal(centerOf([2, 1, 2, 0, 0, 0, 0, 0, 0]), 2);
  assert.equal(centerOf([2, 1, 2, 0, 0, 0, 0, 0, 3]), 3);
  assert.equal(positionAt(0.1, 0.1), 7);
  assert.equal(positionAt(0.5, 0.5), CENTER);
  assert.equal(positionAt(0.9, 0.5), 2);
});

test('Corners: a painted cell is full and every cell around it, empty ones too, takes a transition', () => {
  let tm = mapWith('Corners', combos('Corners', 1));
  tm = paintTerrain(tm, 0, [12], 1);
  assert.equal(marksAt(tm, 2, 2), '01010101');
  // The cell up and left of it has grass at its bottom right corner only.
  assert.equal(marksAt(tm, 1, 1), '00010000');
  assert.equal(marksAt(tm, 2, 1), '00010100');
  assert.equal(marksAt(tm, 3, 3), '00000001');
  assert.equal(tm.cells.filter((c) => c >= 0).length, 9);
  assert.equal(terrainMisses(tm, 0).size, 0);
  // Painting no terrain empties the cells again.
  const back = paintTerrain(tm, 0, [12], 0);
  assert.ok(back.cells.every((c) => c === EMPTY));
  // A second cell next to it joins: the shared edge becomes full grass.
  const two = paintTerrain(tm, 0, [13], 1);
  assert.equal(marksAt(two, 2, 1), '00010100');
  assert.equal(marksAt(two, 3, 1), '00010100');
  assert.equal(terrainMisses(two, 0).size, 0);
});

test('Sides: cells connect to painted neighbors and empty cells stay empty', () => {
  let tm = mapWith('Sides', combos('Sides', 1));
  tm = paintTerrain(tm, 0, [11, 12, 13], 1);
  assert.equal(marksAt(tm, 1, 2), '00100000');
  assert.equal(marksAt(tm, 2, 2), '00100010');
  assert.equal(marksAt(tm, 3, 2), '00000010');
  assert.equal(tm.cells.filter((c) => c >= 0).length, 3);
  // A cell painted below the middle turns it into a T.
  tm = paintTerrain(tm, 0, [17], 1);
  assert.equal(marksAt(tm, 2, 2), '00101010');
  assert.equal(marksAt(tm, 2, 3), '10000000');
  // Erasing the middle disconnects both ends.
  tm = paintTerrain(tm, 0, [12], 0);
  assert.equal(at(tm, 2, 2), EMPTY);
  assert.equal(marksAt(tm, 1, 2), '00000000');
  assert.equal(marksAt(tm, 2, 3), '00000000');
});

test('Both: a 3 × 3 block gets a full middle, edges and outer corners', () => {
  let tm = mapWith('Both', combos('Both', 1));
  tm = paintTerrain(tm, 0, [6, 7, 8, 11, 12, 13, 16, 17, 18], 1);
  assert.equal(marksAt(tm, 2, 2), '11111111');
  assert.equal(marksAt(tm, 1, 1), '00111000');
  assert.equal(marksAt(tm, 2, 1), '00111110');
  assert.equal(marksAt(tm, 3, 3), '10000011');
  assert.equal(terrainMisses(tm, 0).size, 0);
});

test('without an exact tile the closest is placed and the cell is flagged', () => {
  // A Sides set without the horizontal middle piece.
  const marks = combos('Sides', 1).filter((m) => m.slice(0, 8).join('') !== '00100010');
  let tm = mapWith('Sides', marks);
  tm = paintTerrain(tm, 0, [11, 12, 13], 1);
  assert.ok(at(tm, 2, 2) >= 0);
  assert.deepEqual([...terrainMisses(tm, 0)], [12]);
  const c = coverage(tm.terrains[0], 1);
  assert.equal(c.total, 16);
  assert.equal(c.covered, 15);
  assert.equal(c.missing[0].slice(0, 8).join(''), '00100010');
});

test('allowed turns let one end piece serve all four ends', () => {
  const end = [0, 0, 1, 0, 0, 0, 0, 0, 1],
    line = [0, 0, 1, 0, 0, 0, 1, 0, 1];
  let tm = mapWith('Sides', [end, line], { turns: true });
  tm = paintTerrain(tm, 0, [11, 12, 13], 1);
  assert.equal(tileOf(at(tm, 1, 2)), ref(0, 0));
  assert.equal(orientOf(at(tm, 1, 2)), 0);
  assert.equal(tileOf(at(tm, 3, 2)), ref(0, 0));
  assert.equal(orientOf(at(tm, 3, 2)), turnOrient(turnOrient(0, 'cw'), 'cw'));
  assert.equal(marksAt(tm, 3, 2), '00000010');
  assert.equal(terrainMisses(tm, 0).size, 0);
  // Without turns there is no left end.
  const plain = paintTerrain(mapWith('Sides', [end, line]), 0, [11, 12, 13], 1);
  assert.ok(terrainMisses(plain, 0).has(13));
});

test('variations are chosen by weight and stay put when repainted', () => {
  const full = combos('Sides', 1).find((m) => m.slice(0, 8).join('') === '10101010');
  let tm = mapWith('Sides', [...combos('Sides', 1), full, full]);
  const block = [];
  for (let i = 0; i < 25; i++) block.push(i);
  const a = paintTerrain(tm, 0, block, 1),
    b = paintTerrain(paintTerrain(a, 0, [12], 0), 0, [12], 1);
  assert.deepEqual(a.cells, b.cells);
  // Three tiles share the full marks; the 3 × 3 middle shows more than one of them.
  const middles = new Set([6, 7, 8, 11, 12, 13, 16, 17, 18].map((i) => a.cells[i]));
  assert.ok(middles.size > 1);
  // Weight 0 keeps a tile out.
  const n = combos('Sides', 1).length;
  tm = setWeight(setWeight(tm, 0, ref(n, 0), 0), 0, ref(n + 1, 0), 0);
  const c = paintTerrain(tm, 0, block, 1);
  assert.ok(![ref(n, 0), ref(n + 1, 0)].some((r) => c.cells.includes(r)));
  // The choice is fixed by the cell.
  assert.equal(choose(tm.terrains[0], full, 3, 4).cell, choose(tm.terrains[0], full, 3, 4).cell);
});

test('terrain fill paints the joined cells of the same terrain; overrides of replaced cells go', () => {
  let tm = mapWith('Sides', combos('Sides', 1));
  tm = paintTerrain(tm, 0, [0, 1, 2], 1);
  // Empty cells around are one region of no terrain.
  assert.equal(terrainRegion(tm, 0, 4, 4).length, 22);
  assert.deepEqual(terrainRegion(tm, 0, 0, 0).sort(), [0, 1, 2]);
  const o = { p: new Uint32Array(16), m: new Uint8Array(16).fill(1) };
  tm = { ...tm, overrides: { 1: o, 24: o } };
  const filled = paintTerrain(tm, 0, terrainRegion(tm, 0, 4, 4), 1);
  assert.ok(filled.cells.every((c) => c >= 0));
  assert.equal(filled.overrides, undefined);
  // A tile the set does not mark is not terrain: fill does not start there.
  const foreign = { ...tm, cells: tm.cells.map((c, i) => (i === 24 ? ref(9, 9) : c)) };
  assert.deepEqual(terrainRegion(foreign, 0, 4, 4), []);
  // Painting next to it leaves it in place.
  assert.equal(paintTerrain(foreign, 0, [23], 1).cells[24], ref(9, 9));
});

test('marking sets and clears positions; a tile without marks leaves the set', () => {
  let tm = mapWith('Corners', []);
  tm = setMark(tm, 0, ref(2, 1), 3, 1);
  assert.deepEqual(tm.terrains[0].tiles[ref(2, 1)].m, [0, 0, 0, 1, 0, 0, 0, 0, 0]);
  assert.equal(setMark(tm, 0, ref(2, 1), 3, 1), tm);
  tm = setMark(tm, 0, ref(2, 1), 3, 0);
  assert.equal(tm.terrains[0].tiles[ref(2, 1)], undefined);
  tm = setWeight(tm, 0, ref(1, 1), 5);
  assert.equal(tm.terrains[0].tiles[ref(1, 1)].w, 5);
});

// A 16 × 8 tileset of 4 × 4 tiles with tile 0, 0 drawn.
function project() {
  const d = blank('Ground', single(16, 8));
  for (let i = 0; i < 16; i++) d.layers[0].p[(i >> 2) * 16 + (i & 3)] = rgb(0, 200, 0);
  return enableTileset(materialize(d), 4);
}

test('marks follow swap, insert and delete; marked empty tiles are not free', () => {
  let d = project();
  d = {
    ...d,
    tilemap: {
      ...d.tilemap,
      terrains: [
        {
          name: 'G',
          mode: 'Corners',
          terrains: [{ name: 'Grass', color: '#4CC46A' }],
          tiles: { [ref(1, 0)]: { m: [0, 1, 0, 1, 0, 1, 0, 1, 0] } },
        },
      ],
    },
  };
  assert.ok(!freeTiles(d).includes(ref(1, 0)));
  const swapped = swapTiles(d, ref(1, 0), ref(3, 0));
  assert.deepEqual(Object.keys(swapped.tilemap.terrains[0].tiles), [String(ref(3, 0))]);
  const inserted = insertTile(d, ref(0, 0));
  assert.deepEqual(Object.keys(inserted.tilemap.terrains[0].tiles), [String(ref(2, 0))]);
  const deleted = deleteTile(d, ref(1, 0));
  assert.deepEqual(deleted.tilemap.terrains[0].tiles, {});
  const before = deleteTile(d, ref(0, 0));
  assert.deepEqual(Object.keys(before.tilemap.terrains[0].tiles), [String(ref(0, 0))]);
});

test('terrain sets save in PIXA version 4, are repaired on opening and export as Tiled Wang sets', () => {
  let d = project();
  const set = {
    name: 'Ground',
    mode: 'Corners',
    terrains: [{ name: 'Grass', color: '#4CC46A' }],
    turns: true,
    tiles: {
      [ref(0, 0)]: { m: [0, 1, 0, 1, 0, 1, 0, 1, 1], w: 3 },
      [ref(1, 0)]: { m: [0, 0, 0, 1, 0, 0, 0, 0, 0] },
    },
  };
  d = { ...d, tilemap: { ...d.tilemap, terrains: [set] } };
  const bytes = pack(d);
  assert.equal(JSON.parse(strFromU8(unzipSync(bytes)['project.json'])).format, 4);
  assert.deepEqual(unpack(bytes).tilemap.terrains, [set]);
  const fixed = repairTilemap({
    size: 4,
    cols: 1,
    rows: 1,
    cells: [0],
    terrains: [
      { name: 'Bad mode', mode: 'Hex', terrains: [{ name: 'A', color: '#000000' }], tiles: {} },
      { name: 'No terrains', mode: 'Sides', terrains: [], tiles: {} },
      {
        name: 'Kept',
        mode: 'Sides',
        terrains: [{ name: 'A', color: 'red' }],
        tiles: { 0: { m: [1, 9, 1, 0, 0, 0, 0, 0, 1], w: 500 }, x: { m: [] }, 1: { m: [1] } },
      },
    ],
  });
  assert.equal(fixed.terrains.length, 1);
  assert.equal(fixed.terrains[0].name, 'Kept');
  assert.match(fixed.terrains[0].terrains[0].color, /^#[0-9A-F]{6}$/i);
  assert.deepEqual(fixed.terrains[0].tiles, { 0: { m: [1, 0, 1, 0, 0, 0, 0, 0, 1] } });
  const { map } = tiledMap(flatten(d), d.w, d.h, d.tilemap, 'Ground', 'Ground_tileset.png'),
    ts = map.tilesets[0];
  assert.equal(ts.wangsets[0].type, 'corner');
  assert.equal(ts.wangsets[0].colors[0].name, 'Grass');
  assert.deepEqual(ts.wangsets[0].wangtiles, [
    { tileid: 0, wangid: [0, 1, 0, 1, 0, 1, 0, 1] },
    { tileid: 1, wangid: [0, 0, 0, 1, 0, 0, 0, 0] },
  ]);
  assert.deepEqual(ts.tiles, [{ id: 0, probability: 3 }]);
  assert.equal(ts.transformations.rotate, true);
  assert.equal(ts.transformations.hflip, false);
  void oriented;
});
