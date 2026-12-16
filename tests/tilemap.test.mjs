import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8, strToU8, zipSync } from 'fflate';
import { blank, single, pack, unpack, rgb } from '../src/engine.ts';
import { addFrame, materialize, showFrame, syncFrame } from '../src/animation.ts';
import { decodeHistory, encodeHistory, sameDoc } from '../src/history.ts';
import { flatten } from '../src/flatten.ts';
import {
  EMPTY,
  ref,
  refX,
  refY,
  grid,
  enableTileset,
  disableTileset,
  setTileSize,
  regenerate,
  starterCells,
  drawnTiles,
  extendCanvas,
  freeTiles,
  claimTile,
  growRows,
  stamp,
  fillCells,
  copyCells,
  clearCells,
  moveCells,
  relink,
  cellsIn,
  resizeMap,
  swapTiles,
  insertTile,
  deleteTile,
  makeTiles,
  usage,
  renderMap,
  strokeOverrides,
  applyOverride,
  tilePixels,
  tiledMap,
  repairTilemap,
  maxCells,
} from '../src/tilemap.ts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const R = rgb(255, 0, 0),
  G = rgb(0, 255, 0),
  B = rgb(0, 0, 255),
  Y = rgb(255, 255, 0);

// A w × h canvas with tile t (of size s) filled with color c, for each [t, c].
function sheetDoc(w, h, s, fills = []) {
  // Pixels go in before materialize: an empty layer shows the shared transparent array.
  const d = blank('Tiles', single(w, h)),
    p = d.layers[0].p;
  for (const [[tx, ty], c] of fills)
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) p[(ty * s + y) * w + tx * s + x] = c;
  return materialize(d);
}
const tileColor = (d, r) => {
  const s = d.tilemap.size;
  return d.layers[0].p[refY(r) * s * d.w + refX(r) * s];
};

test('tile references keep column and row', () => {
  const r = ref(3, 7);
  assert.equal(refX(r), 3);
  assert.equal(refY(r), 7);
  assert.equal(maxCells(16), 256);
  assert.equal(maxCells(32), 128);
  assert.equal(maxCells(256), 16);
});

test('turning the tileset on extends the canvas, never crops, and builds a starter map', () => {
  const d = sheetDoc(20, 12, 4, [
    [[0, 0], R],
    [[2, 0], G],
    [[4, 1], B],
  ]);
  const t = enableTileset(d, 8);
  assert.equal(t.w, 24);
  assert.equal(t.h, 16);
  assert.deepEqual(t.sheet, { cw: 8, ch: 8, cols: 3, rows: 2, gap: 0, pad: 0 });
  // Every original pixel stays where it was.
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 20; x++) assert.equal(t.layers[0].p[y * 24 + x], d.layers[0].p[y * 20 + x]);
  assert.equal(t.tilemap.on, true);
  assert.equal(t.tilemap.cols, 20);
  assert.equal(t.tilemap.rows, 15);
  // In 8 px tiles the red, green and blue squares land in tiles 0, 1 and 2 of the top row.
  assert.deepEqual(drawnTiles(t), [ref(0, 0), ref(1, 0), ref(2, 0)]);
  assert.equal(t.tilemap.cells[0], ref(0, 0));
  assert.equal(t.tilemap.cells[1], ref(1, 0));
  assert.equal(t.tilemap.cells[20], ref(1, 0));
  // The third drawn tile sits in the middle row.
  assert.equal(t.tilemap.cells[7 * 20 + 1], ref(2, 0));
  assert.throws(() => enableTileset(d, 1), /2 to 256/);
});

test('the starter map is a checkerboard of the first two drawn tiles with the rest across the middle', () => {
  const a = ref(0, 0),
    b = ref(1, 0),
    c = ref(2, 0),
    e = ref(3, 0);
  const cells = starterCells(5, 3, [a, b, c, e], []);
  assert.deepEqual(cells.slice(0, 5), [a, b, a, b, a]);
  assert.deepEqual(cells.slice(5, 10), [b, c, e, a, b]);
  // With nothing drawn, the first two tiles still make a checkerboard to paint into.
  assert.deepEqual(starterCells(2, 1, [], [a, b]), [a, b]);
  assert.deepEqual(starterCells(2, 1, [], []), [EMPTY, EMPTY]);
});

test('turning the tileset off keeps the map hidden, and on again restores it', () => {
  let t = enableTileset(sheetDoc(16, 16, 8, [[[1, 1], R]]), 8);
  t = { ...t, tilemap: stamp(t.tilemap, 0, 0, { w: 1, h: 1, cells: [ref(1, 1)] }) };
  const off = disableTileset(t);
  assert.equal(off.tilemap.on, false);
  assert.deepEqual(off.tilemap.cells, t.tilemap.cells);
  const on = enableTileset(off, 8);
  assert.equal(on.tilemap.on, true);
  assert.deepEqual(on.tilemap.cells, t.tilemap.cells);
});

test('a new tile size keeps cell columns and rows and clears overrides', () => {
  let t = enableTileset(sheetDoc(16, 16, 8, [[[1, 0], R]]), 8);
  const o = { p: new Uint32Array(64).fill(B), m: new Uint8Array(64).fill(1) };
  t = { ...t, tilemap: { ...t.tilemap, cells: t.tilemap.cells.map(() => ref(1, 0)), overrides: { 3: o } } };
  const n = setTileSize(t, 4);
  assert.equal(n.tilemap.size, 4);
  assert.equal(n.tilemap.overrides, undefined);
  assert.equal(n.tilemap.cells[0], ref(1, 0));
  assert.deepEqual(n.sheet, { cw: 4, ch: 4, cols: 4, rows: 4, gap: 0, pad: 0 });
  // 256 px tiles allow at most 16 cells per side, so the map shrinks to fit.
  const big = setTileSize(t, 256);
  assert.equal(big.tilemap.cols, 16);
  assert.equal(big.w, 256);
});

test('extending the canvas keeps every frame and saved selection in place', () => {
  let d = sheetDoc(4, 4, 2, [[[1, 1], R]]);
  d = syncFrame(addFrame(d, true));
  d.layers[0].p[0] = G;
  d = syncFrame({ ...d, layers: d.layers.map((l) => ({ ...l, p: l.p.slice() })) });
  d.selections = [{ name: 'corner', rle: [0, 1, 15] }];
  const e = extendCanvas(d, 6, 5);
  assert.equal(e.w, 6);
  assert.equal(e.h, 5);
  assert.equal(e.layers[0].p.length, 30);
  assert.equal(
    e.selections[0].rle.reduce((a, b) => a + b),
    30,
  );
  const first = showFrame(e, 0, 0);
  assert.equal(first.layers[0].p[3 * 6 + 3], R);
  assert.equal(first.layers[0].p[0], 0);
  const second = showFrame(e, 0, 1);
  assert.equal(second.layers[0].p[0], G);
});

test('free tiles are empty in every frame and unused, and the tileset grows when none is left', () => {
  let t = enableTileset(sheetDoc(16, 8, 8, [[[0, 0], R]]), 8);
  t = { ...t, tilemap: { ...t.tilemap, cells: t.tilemap.cells.map(() => EMPTY) } };
  assert.deepEqual(freeTiles(t), [ref(1, 0)]);
  t = { ...t, tilemap: stamp(t.tilemap, 0, 0, { w: 1, h: 1, cells: [ref(1, 0)] }) };
  assert.deepEqual(freeTiles(t), []);
  const c = claimTile(t);
  assert.equal(c.ref, ref(0, 1));
  assert.equal(c.d.h, 16);
  assert.equal(grid(c.d).rows, 2);
  assert.equal(growRows(t, 2).h, 24);
});

test('stamp, fill, copy, move, clear and relink work on cells', () => {
  let tm = { on: true, size: 4, cols: 4, rows: 3, cells: new Array(12).fill(EMPTY) };
  const a = ref(0, 0),
    b = ref(1, 0);
  tm = stamp(tm, 1, 1, { w: 2, h: 1, cells: [a, b] });
  assert.deepEqual(tm.cells.slice(4, 8), [EMPTY, a, b, EMPTY]);
  // Off the edge is skipped.
  tm = stamp(tm, 3, 2, { w: 2, h: 2, cells: [a, a, a, a] });
  assert.equal(tm.cells[11], a);
  // Fill replaces the joined empty area with a pattern anchored at the start.
  const filled = fillCells(tm, 0, 0, { w: 1, h: 1, cells: [b] });
  assert.equal(filled.cells.filter((r) => r === b).length, 1 + 9);
  assert.equal(filled.cells[5], a);
  const clip = copyCells(tm, [1, 1, 2, 1]);
  assert.deepEqual(clip.cells, [a, b]);
  const moved = moveCells(tm, [1, 1, 2, 1], -1, -1);
  assert.deepEqual(moved.cells.slice(0, 2), [a, b]);
  assert.deepEqual(moved.cells.slice(5, 7), [EMPTY, EMPTY]);
  assert.deepEqual(clearCells(tm, [0, 0, 4, 3]).cells, new Array(12).fill(EMPTY));
  const o = { p: new Uint32Array(16), m: new Uint8Array(16) };
  tm = { ...tm, overrides: { 5: o } };
  assert.equal(stamp(tm, 1, 1, { w: 1, h: 1, cells: [b] }).overrides, undefined);
  assert.equal(relink(tm, cellsIn(tm, [0, 0, 4, 3])).overrides, undefined);
  assert.equal(relink(tm, [0]), tm);
  assert.deepEqual(
    [...usage(tm)],
    [
      [a, 2],
      [b, 1],
    ],
  );
  const smaller = resizeMap(tm, 2, 2);
  assert.deepEqual(smaller.cells, [EMPTY, EMPTY, EMPTY, a]);
  assert.equal(smaller.overrides[3], o);
  assert.throws(() => resizeMap(tm, 0, 2), /1 to/);
});

test('swap, insert and delete move tile pixels on every frame and keep the map showing the same pictures', () => {
  let t = enableTileset(
    sheetDoc(24, 8, 8, [
      [[0, 0], R],
      [[1, 0], G],
    ]),
    8,
  );
  t = { ...t, tilemap: { ...t.tilemap, cols: 3, rows: 1, cells: [ref(0, 0), ref(1, 0), EMPTY] } };
  const s = swapTiles(t, ref(0, 0), ref(1, 0));
  assert.equal(tileColor(s, ref(0, 0)), G);
  assert.equal(tileColor(s, ref(1, 0)), R);
  assert.deepEqual(s.tilemap.cells, [ref(1, 0), ref(0, 0), EMPTY]);
  // Insert at tile 0: the last tile is free, so no growth.
  const ins = insertTile(t, ref(0, 0));
  assert.equal(ins.h, 8);
  assert.equal(tileColor(ins, ref(0, 0)), 0);
  assert.equal(tileColor(ins, ref(1, 0)), R);
  assert.equal(tileColor(ins, ref(2, 0)), G);
  assert.deepEqual(ins.tilemap.cells, [ref(1, 0), ref(2, 0), EMPTY]);
  // Inserting again needs room: the tileset grows a row.
  const twice = insertTile(ins, ref(0, 0));
  assert.equal(twice.h, 16);
  assert.equal(tileColor(twice, ref(0, 1)), G);
  assert.deepEqual(twice.tilemap.cells, [ref(2, 0), ref(0, 1), EMPTY]);
  // Delete tile 0: cells showing it are emptied and the rest move back.
  const del = deleteTile(t, ref(0, 0));
  assert.equal(tileColor(del, ref(0, 0)), G);
  assert.equal(tileColor(del, ref(1, 0)), 0);
  assert.deepEqual(del.tilemap.cells, [EMPTY, ref(0, 0), EMPTY]);
});

test('overrides replace tile pixels, transparency included, and come from changed map pixels', () => {
  const tm = { on: true, size: 2, cols: 2, rows: 1, cells: [ref(0, 0), ref(0, 0)] };
  const sheet = new Uint32Array([R, R, R, R]);
  const before = renderMap(sheet, 2, 2, tm);
  assert.deepEqual([...before], [R, R, R, R, R, R, R, R]);
  const after = before.slice();
  after[2] = B; // first pixel of the second cell
  after[3] = 0; // a hole
  const o = strokeOverrides(tm, before, after);
  assert.deepEqual(Object.keys(o.overrides), ['1']);
  assert.deepEqual([...o.overrides[1].m], [1, 1, 0, 0]);
  const shown = renderMap(sheet, 2, 2, o);
  assert.deepEqual([...shown], [R, R, B, 0, R, R, R, R]);
  // Untouched pixels keep following the tile.
  const repainted = renderMap(new Uint32Array([G, G, G, G]), 2, 2, o);
  assert.deepEqual([...repainted], [G, G, B, 0, G, G, G, G]);
  assert.deepEqual([...applyOverride(tilePixels(sheet, 2, 2, ref(0, 0)), o.overrides[1])], [B, 0, R, R]);
  // Empty cells take no override.
  const empty = strokeOverrides(
    { ...tm, cells: [EMPTY, ref(0, 0)] },
    before,
    after.map((v, i) => (i < 2 ? G : v)),
  );
  assert.deepEqual(Object.keys(empty.overrides), ['1']);
});

test('make into new tiles copies the tile and paints the override on a free tile', () => {
  let t = enableTileset(sheetDoc(16, 8, 8, [[[0, 0], R]]), 8);
  const m = new Uint8Array(64);
  m[0] = 1;
  const o = { p: new Uint32Array(64).fill(B), m };
  t = {
    ...t,
    tilemap: { ...t.tilemap, cols: 2, rows: 1, cells: [ref(0, 0), ref(0, 0)], overrides: { 1: o } },
  };
  const n = makeTiles(t, [1], t.active);
  assert.equal(n.tilemap.overrides, undefined);
  assert.deepEqual(n.tilemap.cells, [ref(0, 0), ref(1, 0)]);
  const sheet = flatten(n);
  const tile = tilePixels(sheet, n.w, 8, ref(1, 0));
  assert.equal(tile[0], B);
  assert.equal(tile[1], R);
  // The original tile is untouched.
  assert.equal(tilePixels(sheet, n.w, 8, ref(0, 0))[0], R);
});

test('regenerating rebuilds the starter layout and clears overrides', () => {
  let t = enableTileset(sheetDoc(16, 8, 8, [[[1, 0], R]]), 8);
  t = { ...t, tilemap: { ...clearCells(t.tilemap, [0, 0, 20, 15]), overrides: undefined } };
  const r = regenerate(t);
  assert.equal(r.tilemap.cells[0], ref(1, 0));
  assert.equal(r.tilemap.cells[1], ref(0, 0));
});

test('PIXA version 3 keeps the map, stamps and overrides; projects without one stay version 2', () => {
  let t = enableTileset(sheetDoc(16, 8, 8, [[[0, 0], R]]), 8);
  const o = { p: new Uint32Array(64).fill(G), m: new Uint8Array(64).fill(1) };
  t = {
    ...t,
    tilemap: {
      ...t.tilemap,
      overrides: { 4: o },
      stamps: [{ name: 'Pair', w: 2, h: 1, cells: [ref(0, 0), ref(1, 0)] }],
    },
  };
  const bytes = pack(t),
    meta = JSON.parse(strFromU8(unzipSync(bytes)['project.json']));
  assert.equal(meta.format, 3);
  assert.deepEqual(meta.tilemap.overrides, ['4']);
  const back = unpack(bytes);
  assert.equal(back.tilemap.size, 8);
  assert.deepEqual(back.tilemap.cells, t.tilemap.cells);
  assert.deepEqual(back.tilemap.stamps, t.tilemap.stamps);
  assert.deepEqual([...back.tilemap.overrides[4].p], [...o.p]);
  assert.deepEqual([...back.tilemap.overrides[4].m], [...o.m]);
  const plain = JSON.parse(strFromU8(unzipSync(pack(sheetDoc(8, 8, 8)))['project.json']));
  assert.equal(plain.format, 2);
  assert.equal(plain.tilemap, undefined);
  // An older version 2 file with a stray tilemap field opens without it.
  const files = unzipSync(bytes);
  files['project.json'] = strToU8(JSON.stringify({ ...meta, format: 2 }));
  assert.equal(unpack(zipSync(files)).tilemap, undefined);
});

test('damaged tile maps are repaired on opening', () => {
  assert.equal(repairTilemap(null), undefined);
  assert.equal(repairTilemap({ size: 1 }), undefined);
  const tm = repairTilemap({
    size: 16,
    cols: 3,
    rows: 2,
    cells: [0, 'x', -5, 65537, 1.5],
    stamps: [
      { name: 'ok', w: 1, h: 1, cells: [0] },
      { name: 'bad', w: 2, h: 1, cells: [0] },
    ],
  });
  assert.deepEqual(tm.cells, [0, EMPTY, EMPTY, 65537, EMPTY, EMPTY]);
  assert.equal(tm.on, true);
  assert.deepEqual(
    tm.stamps.map((s) => s.name),
    ['ok'],
  );
  assert.equal(repairTilemap({ size: 16, cols: 999, rows: 0 }).cols, 20);
  // Overrides that do not fit are skipped.
  let t = enableTileset(sheetDoc(8, 8, 8), 8);
  const bytes = pack({
    ...t,
    tilemap: { ...t.tilemap, overrides: { 0: { p: new Uint32Array(64), m: new Uint8Array(64) } } },
  });
  const files = unzipSync(bytes);
  files['tilemap/0.set'] = new Uint8Array(3);
  assert.equal(unpack(zipSync(files)).tilemap.overrides, undefined);
});

test('undo history keeps tile maps and overrides, shared between steps', () => {
  let t = enableTileset(sheetDoc(16, 8, 8, [[[0, 0], R]]), 8);
  const o = { p: new Uint32Array(64).fill(B), m: new Uint8Array(64).fill(1) },
    a = { ...t, tilemap: { ...t.tilemap, overrides: { 2: o } } },
    b = { ...a, tilemap: { ...a.tilemap, cells: a.tilemap.cells.map(() => ref(0, 0)) } };
  const h = decodeHistory(
    encodeHistory({
      head: b,
      undo: [{ label: 'Place tiles', d: a, s: null }],
      redo: [],
      snapshots: [],
      time: 1,
    }),
  );
  assert.ok(sameDoc(h.head, b));
  assert.ok(sameDoc(h.undo[0].d, a));
  assert.ok(!sameDoc(h.undo[0].d, b));
  assert.equal(h.head.tilemap.overrides[2].p, h.undo[0].d.tilemap.overrides[2].p);
  const changed = { ...b, tilemap: { ...b.tilemap, overrides: { 2: { p: o.p.map(() => G), m: o.m } } } };
  assert.ok(!sameDoc(changed, b));
});

test('Tiled export numbers tiles from 1 and adds each distinct overridden cell once', () => {
  const sheet = new Uint32Array([R, R, G, G, R, R, G, G]),
    tm = {
      on: true,
      size: 2,
      cols: 3,
      rows: 1,
      cells: [ref(0, 0), ref(1, 0), EMPTY],
      overrides: { 0: { p: new Uint32Array([B, 0, 0, 0]), m: new Uint8Array([1, 0, 0, 0]) } },
    };
  const two = { ...tm, cols: 4, cells: [ref(0, 0), ref(1, 0), EMPTY, ref(0, 0)] };
  two.overrides = { ...tm.overrides, 3: tm.overrides[0] };
  const t = tiledMap(sheet, 4, 2, two, 'Level', 'Level_tileset.png');
  assert.deepEqual(t.map.layers[0].data, [3, 2, 0, 3]);
  assert.equal(t.extra, 1);
  assert.equal(t.map.tilesets[0].tilecount, 3);
  assert.equal(t.map.tilesets[0].columns, 2);
  assert.equal(t.map.tilesets[0].image, 'Level_tileset.png');
  assert.equal(t.w, 4);
  assert.equal(t.h, 4);
  assert.deepEqual([...t.pixels.slice(8, 12)], [B, R, 0, 0]);
  assert.equal(t.map.width, 4);
  assert.equal(t.map.tilewidth, 2);
});

test('the command line writes the map PNG and a Tiled map', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-tiles-cli-'));
  try {
    let t = enableTileset(sheetDoc(16, 8, 8, [[[0, 0], R]]), 8);
    t = { ...t, name: 'Level', tilemap: resizeMap(t.tilemap, 3, 2) };
    fs.mkdirSync(path.join(home, 'Projects'));
    fs.writeFileSync(path.join(home, 'Projects', t.id + '.pixa'), pack(t));
    fs.writeFileSync(
      path.join(home, 'Projects', t.id + '.json'),
      JSON.stringify({ id: t.id, name: 'Level' }),
    );
    const run = (...args) =>
      spawnSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], {
        cwd: home,
        env: { ...process.env, PIXA_HOME: home },
        encoding: 'utf8',
      });
    const r = run('Level', '--map', '--tiled', '--scale', '2');
    assert.equal(r.status, 0, r.stderr);
    const out = path.join(home, 'Exports');
    assert.deepEqual(fs.readdirSync(out).sort(), ['Level.tmj', 'Level_map.png', 'Level_tileset.png']);
    const png = fs.readFileSync(path.join(out, 'Level_map.png')),
      v = new DataView(png.buffer, png.byteOffset);
    assert.deepEqual([v.getUint32(16), v.getUint32(20)], [48, 32]);
    const tmj = JSON.parse(fs.readFileSync(path.join(out, 'Level.tmj'), 'utf8'));
    assert.deepEqual(tmj.layers[0].data, [1, 2, 1, 2, 1, 2]);
    const plain = sheetDoc(8, 8, 8);
    fs.writeFileSync(path.join(home, 'plain.pixa'), pack(plain));
    const refused = run(path.join(home, 'plain.pixa'), '--map', '--out', path.join(home, 'x'));
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /no tile map/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
