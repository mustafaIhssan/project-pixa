import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { blank, single, pack, unpack, rgb } from '../src/engine.ts';
import { materialize } from '../src/animation.ts';
import { flatten } from '../src/flatten.ts';
import {
  ORIENT,
  ORIENT_NAMES,
  deleteTile,
  enableTileset,
  makeTiles,
  orientOf,
  orientPixels,
  oriented,
  ref,
  refX,
  refY,
  renderMap,
  repairTilemap,
  source,
  swapTiles,
  tileOf,
  tilePixels,
  tiledMap,
  turnBrush,
  turnOrient,
  turnPixels,
  usage,
} from '../src/tilemap.ts';

const R = rgb(255, 0, 0),
  G = rgb(0, 255, 0),
  B = rgb(0, 0, 255);
const TURNS = ['h', 'v', 'cw', 'ccw'];
// A 3 × 3 picture with nine different pixels, so every orientation tells apart.
const picture = Uint32Array.from({ length: 9 }, (_, k) => k + 1);

test('references carry an orientation in the bits Tiled uses for flips', () => {
  const r = ref(5, 9);
  for (let o = 0; o < 8; o++) {
    const c = oriented(r, o);
    assert.equal(tileOf(c), r);
    assert.equal(orientOf(c), o);
    assert.equal(refX(c), 5);
    assert.equal(refY(c), 9);
  }
  assert.equal(ORIENT, 2 ** 29);
  assert.equal(oriented(-1, 3), -1);
  assert.equal(new Set(ORIENT_NAMES).size, 8);
  assert.equal(ORIENT_NAMES[0], '');
  assert.equal(ORIENT_NAMES[4], 'flipped H');
  assert.equal(ORIENT_NAMES[2], 'flipped V');
});

test('flips and turns compose like turning the picture', () => {
  // Any sequence of turns on the picture matches drawing it with the composed orientation.
  const seqs = [
    [],
    ...TURNS.map((t) => [t]),
    ['h', 'cw'],
    ['cw', 'v', 'ccw'],
    ['cw', 'cw', 'h'],
    ['v', 'ccw', 'ccw'],
  ];
  for (const seq of seqs) {
    let px = picture,
      o = 0;
    for (const t of seq) {
      px = turnPixels(px, 3, t);
      o = turnOrient(o, t);
    }
    assert.deepEqual([...orientPixels(picture, 3, o)], [...px], seq.join());
  }
  for (let o = 0; o < 8; o++) {
    assert.equal(turnOrient(turnOrient(o, 'h'), 'h'), o);
    assert.equal(turnOrient(turnOrient(o, 'cw'), 'ccw'), o);
    assert.equal(
      [1, 2, 3, 4].reduce((a) => turnOrient(a, 'cw'), o),
      o,
    );
  }
  // Turning clockwise moves the top-left pixel to the top right.
  assert.deepEqual([...turnPixels(picture, 3, 'cw')], [7, 4, 1, 8, 5, 2, 9, 6, 3]);
  // source() is where a shown pixel comes from in the tile.
  const o = turnOrient(0, 'cw');
  assert.deepEqual(source(o, 3, 2, 0), [0, 0]);
});

test('a brush turns as a block, with each cell and its override', () => {
  const a = ref(0, 0),
    b = ref(1, 0),
    m = new Uint8Array(4);
  m[0] = 1;
  const over = { p: Uint32Array.of(R, 0, 0, 0), m };
  const log = { w: 2, h: 1, cells: [a, b], over: [over, undefined] };
  const up = turnBrush(log, 'cw');
  assert.equal(up.w, 1);
  assert.equal(up.h, 2);
  const cw = turnOrient(0, 'cw');
  assert.deepEqual(up.cells, [oriented(a, cw), oriented(b, cw)]);
  // The override's top-left pixel is now at the top right of its cell.
  assert.deepEqual([...up.over[0].m], [0, 1, 0, 0]);
  assert.equal(up.over[1], undefined);
  const flipped = turnBrush(log, 'h');
  assert.deepEqual(flipped.cells, [oriented(b, 4), oriented(a, 4)]);
  assert.deepEqual([...flipped.over[1].m], [0, 1, 0, 0]);
  // Four turns come back to the start.
  let x = log;
  for (let i = 0; i < 4; i++) x = turnBrush(x, 'cw');
  assert.deepEqual(x.cells, log.cells);
  assert.deepEqual([...x.over[0].m], [...m]);
  // Empty cells stay empty.
  assert.deepEqual(turnBrush({ w: 1, h: 1, cells: [-1] }, 'h').cells, [-1]);
});

// An 8 × 4 tileset of two 4 × 4 tiles: tile 0 has a red top-left pixel on green, tile 1 is blue.
function tiles() {
  const d = blank('Tiles', single(8, 4)),
    p = d.layers[0].p;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      p[y * 8 + x] = x || y ? G : R;
      p[y * 8 + 4 + x] = B;
    }
  return enableTileset(materialize(d), 4);
}

test('the map, usage, swap and delete treat every orientation as the same tile', () => {
  let t = tiles();
  const cw = turnOrient(0, 'cw');
  t = {
    ...t,
    tilemap: { ...t.tilemap, cols: 3, rows: 1, cells: [ref(0, 0), oriented(ref(0, 0), cw), ref(1, 0)] },
  };
  const map = renderMap(flatten(t), t.w, t.h, t.tilemap);
  // Turned clockwise, the red pixel shows at the top right of the second cell.
  assert.equal(map[0], R);
  assert.equal(map[4], G);
  assert.equal(map[7], R);
  assert.equal(usage(t.tilemap).get(ref(0, 0)), 2);
  const swapped = swapTiles(t, ref(0, 0), ref(1, 0));
  assert.deepEqual(swapped.tilemap.cells, [ref(1, 0), oriented(ref(1, 0), cw), ref(0, 0)]);
  const gone = deleteTile(t, ref(0, 0));
  assert.deepEqual(gone.tilemap.cells, [-1, -1, ref(0, 0)]);
});

test('make into new tiles draws the tile as the cell shows it, upright', () => {
  let t = tiles();
  const h = turnOrient(0, 'h'),
    m = new Uint8Array(16);
  m[15] = 1;
  const over = { p: new Uint32Array(16).fill(B), m };
  t = {
    ...t,
    tilemap: { ...t.tilemap, cols: 1, rows: 1, cells: [oriented(ref(0, 0), h)], overrides: { 0: over } },
  };
  const before = renderMap(flatten(t), t.w, t.h, t.tilemap);
  const n = makeTiles(t, [0], t.active);
  assert.equal(orientOf(n.tilemap.cells[0]), 0);
  assert.notEqual(tileOf(n.tilemap.cells[0]), ref(0, 0));
  assert.deepEqual([...renderMap(flatten(n), n.w, n.h, n.tilemap)], [...before]);
  const tile = tilePixels(flatten(n), n.w, 4, n.tilemap.cells[0]);
  assert.equal(tile[3], R);
  assert.equal(tile[15], B);
});

test('Tiled export sets the flip flags, and an overridden cell is drawn as shown', () => {
  let t = tiles();
  const cw = turnOrient(0, 'cw'),
    m = new Uint8Array(16);
  m[0] = 1;
  t = {
    ...t,
    tilemap: {
      ...t.tilemap,
      cols: 4,
      rows: 1,
      cells: [
        oriented(ref(0, 0), 4),
        oriented(ref(1, 0), 2),
        oriented(ref(0, 0), cw),
        oriented(ref(0, 0), cw),
      ],
      overrides: { 3: { p: new Uint32Array(16).fill(B), m } },
    },
  };
  const { map, pixels, w } = tiledMap(flatten(t), t.w, t.h, t.tilemap, 'Tiles', 'Tiles_tileset.png');
  const data = map.layers[0].data;
  assert.equal(data[0], 1 + 2 ** 31);
  assert.equal(data[1], 2 + 2 ** 30);
  // A clockwise turn in Tiled is a diagonal flip and a horizontal flip.
  assert.equal(data[2], 1 + 2 ** 31 + 2 ** 29);
  assert.equal(data[3], 3);
  // The extra tile goes in a new row below the two tiles, with the override at its top left
  // and the turned red pixel at its top right.
  assert.equal(w, 8);
  assert.equal(pixels[32], B);
  assert.equal(pixels[35], R);
});

test('maps with flipped or turned cells save as PIXA version 4 and keep them', () => {
  let t = tiles();
  const plain = JSON.parse(strFromU8(unzipSync(pack(t))['project.json']));
  assert.equal(plain.format, 3);
  t = {
    ...t,
    tilemap: { ...t.tilemap, cells: t.tilemap.cells.map((c, i) => (i === 3 ? oriented(c, 6) : c)) },
  };
  const bytes = pack(t),
    meta = JSON.parse(strFromU8(unzipSync(bytes)['project.json']));
  assert.equal(meta.format, 4);
  assert.deepEqual(unpack(bytes).tilemap.cells, t.tilemap.cells);
  // A stamp with a turned tile needs version 4 as well.
  const stamped = { ...tiles() };
  stamped.tilemap = {
    ...stamped.tilemap,
    stamps: [{ name: 'Up', w: 1, h: 1, cells: [oriented(ref(1, 0), 3)] }],
  };
  assert.equal(JSON.parse(strFromU8(unzipSync(pack(stamped))['project.json'])).format, 4);
  assert.deepEqual(unpack(pack(stamped)).tilemap.stamps[0].cells, [oriented(ref(1, 0), 3)]);
  // Values past the 8 orientations are not tiles.
  const fixed = repairTilemap({ size: 4, cols: 2, rows: 1, cells: [8 * ORIENT, oriented(ref(1, 0), 7)] });
  assert.deepEqual(fixed.cells, [-1, oriented(ref(1, 0), 7)]);
});
