import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, pack, single, unpack } from '../src/engine.ts';
import { sameDoc } from '../src/history.ts';
import {
  DEFAULT_SYMMETRY,
  angleTo,
  exact,
  matrices,
  mirror,
  rays,
  repairSymmetry,
  snapAngle,
} from '../src/symmetry.ts';

const sym = (o) => ({ ...DEFAULT_SYMMETRY, on: true, ...o });
const sorted = (a) => a.map((p) => p.join(',')).sort();
// Copies of one pixel in a w × h document, dropping those outside it.
const copies = (s, w, h, x, y) => mirror(s, [0, 0, w, h])(x, y, [0, 0, w, h]);

test('vertical mirror with the center on a pixel edge and on a pixel center, even and odd widths', () => {
  // Even width, default center on the edge between pixels 3 and 4.
  const even = sym({ type: 'Vertical' });
  assert.deepEqual(copies(even, 8, 4, 0, 1), [
    [0, 1],
    [7, 1],
  ]);
  assert.deepEqual(copies(even, 8, 4, 3, 2), [
    [3, 2],
    [4, 2],
  ]);
  // Even width, center on the middle of pixel 3: pixel 3 is its own mirror and 7 has none.
  const onPixel = sym({ type: 'Vertical', x: 3.5, y: 2 });
  assert.deepEqual(copies(onPixel, 8, 4, 3, 0), [[3, 0]]);
  assert.deepEqual(copies(onPixel, 8, 4, 2, 0), [
    [2, 0],
    [4, 0],
  ]);
  assert.deepEqual(copies(onPixel, 8, 4, 0, 0), [
    [0, 0],
    [6, 0],
  ]);
  assert.deepEqual(copies(onPixel, 8, 4, 7, 0), [[7, 0]]);
  // Odd width, default center on the middle pixel.
  const odd = sym({ type: 'Vertical' });
  assert.deepEqual(copies(odd, 7, 3, 3, 1), [[3, 1]]);
  assert.deepEqual(copies(odd, 7, 3, 0, 1), [
    [0, 1],
    [6, 1],
  ]);
  // Odd width, center on the edge between pixels 2 and 3.
  const oddEdge = sym({ type: 'Vertical', x: 3, y: 1.5 });
  assert.deepEqual(copies(oddEdge, 7, 3, 2, 1), [
    [2, 1],
    [3, 1],
  ]);
  assert.deepEqual(copies(oddEdge, 7, 3, 6, 1), [[6, 1]], 'mirror at -1 is outside');
  assert.ok(exact(even, [0, 0, 8, 4]) && exact(odd, [0, 0, 7, 3]));
});

test('horizontal mirror with the center on a pixel edge and on a pixel center', () => {
  const edge = sym({ type: 'Horizontal' });
  assert.deepEqual(copies(edge, 4, 6, 1, 0), [
    [1, 0],
    [1, 5],
  ]);
  assert.deepEqual(copies(edge, 4, 6, 1, 2), [
    [1, 2],
    [1, 3],
  ]);
  const odd = sym({ type: 'Horizontal' });
  assert.deepEqual(copies(odd, 4, 5, 2, 2), [[2, 2]]);
  assert.deepEqual(copies(odd, 4, 5, 2, 0), [
    [2, 0],
    [2, 4],
  ]);
  const center = sym({ type: 'Horizontal', x: 2, y: 2.5 });
  assert.deepEqual(copies(center, 4, 6, 0, 0), [
    [0, 0],
    [0, 4],
  ]);
});

test('every pixel of a vertical mirror maps exactly and back again', () => {
  for (const w of [6, 7])
    for (const x of [w / 2, (w - 1) / 2]) {
      const s = sym({ type: 'Vertical', x, y: 2 }),
        f = mirror(s, [0, 0, w, 4]);
      for (let i = 0; i < w; i++) {
        const out = f(i, 1);
        const j = 2 * x - i - 1;
        if (j === i) assert.equal(out.length, 1);
        else assert.deepEqual(out[1], [j, 1]);
        if (out[1]) assert.deepEqual(f(out[1][0], 1)[1], [i, 1], 'mirroring twice returns');
      }
    }
});

test('quadrant gives four copies, mirrored or rotated', () => {
  const s = sym({ type: 'Quadrant' });
  assert.deepEqual(
    sorted(copies(s, 8, 8, 1, 2)),
    sorted([
      [1, 2],
      [6, 2],
      [1, 5],
      [6, 5],
    ]),
  );
  const r = sym({ type: 'Quadrant', rotational: true });
  assert.deepEqual(
    sorted(copies(r, 8, 8, 1, 2)),
    sorted([
      [1, 2],
      [5, 1],
      [6, 5],
      [2, 6],
    ]),
  );
  assert.equal(matrices(s).length, 4);
  assert.ok(exact(s, [0, 0, 8, 8]) && exact(r, [0, 0, 8, 8]));
  // Quarter turns need both center coordinates on edges or both on pixel centers.
  assert.equal(exact(r, [0, 0, 7, 8]), false);
});

test('radial 8 gives 8 distinct points off center and de-duplicates near the center', () => {
  for (const rotational of [false, true]) {
    const s = sym({ type: 'Radial', segments: 8, rotational }),
      far = copies(s, 32, 32, 20, 5);
    assert.equal(far.length, 8, 'eight copies, rotational ' + rotational);
    assert.equal(new Set(far.map(String)).size, 8);
    const near = copies(s, 32, 32, 16, 16);
    assert.ok(near.length < 8, 'copies near the center merge');
    assert.equal(new Set(near.map(String)).size, near.length, 'no duplicates');
  }
  // On an odd-sized document the center pixel is its own only copy.
  assert.deepEqual(copies(sym({ type: 'Radial', segments: 8 }), 9, 9, 4, 4), [[4, 4]]);
  assert.equal(rays(sym({ type: 'Radial', segments: 8 })).length, 8);
  assert.equal(rays(sym({ type: 'Radial', segments: 5 })).length, 10, 'odd mirrored segments');
  assert.equal(rays(sym({ type: 'Radial', segments: 5, rotational: true })).length, 5);
});

test('rotational and mirrored copies differ for an asymmetric point', () => {
  const mirrored = sorted(copies(sym({ type: 'Quadrant' }), 16, 16, 3, 1)),
    turned = sorted(copies(sym({ type: 'Quadrant', rotational: true }), 16, 16, 3, 1));
  assert.notDeepEqual(mirrored, turned);
  // Vertical with rotational symmetry turns the copy 180° instead of mirroring it.
  assert.deepEqual(copies(sym({ type: 'Vertical', rotational: true }), 8, 8, 1, 2), [
    [1, 2],
    [6, 5],
  ]);
  assert.deepEqual(copies(sym({ type: 'Vertical' }), 8, 8, 1, 2), [
    [1, 2],
    [6, 2],
  ]);
});

test('points outside the document are dropped, unless no bounds are given', () => {
  const s = sym({ type: 'Vertical', x: 2, y: 4 }),
    f = mirror(s, [0, 0, 8, 8]);
  assert.deepEqual(f(5, 1, [0, 0, 8, 8]), [[5, 1]]);
  assert.deepEqual(f(5, 1), [
    [5, 1],
    [-2, 1],
  ]);
  assert.deepEqual(f(-1, 0, [0, 0, 8, 8]), [[4, 0]], 'the original outside is dropped too');
});

test('turned axes, angle snapping and the default center of an isolated cell', () => {
  // A vertical axis turned 90° mirrors top and bottom, exactly.
  const turned = sym({ type: 'Vertical', angle: 90 });
  assert.ok(exact(turned, [0, 0, 8, 8]));
  assert.deepEqual(copies(turned, 8, 8, 2, 1), [
    [2, 1],
    [2, 6],
  ]);
  // A 45° axis reflects across the rising diagonal, exactly: (dx, dy) becomes (-dy, -dx).
  assert.deepEqual(copies(sym({ type: 'Vertical', angle: 45 }), 8, 8, 1, 3), [
    [1, 3],
    [4, 6],
  ]);
  // Arbitrary angles round each copy to the nearest pixel.
  const odd = copies(sym({ type: 'Vertical', angle: 30 }), 16, 16, 2, 8);
  assert.equal(odd.length, 2);
  assert.ok(odd[1].every(Number.isInteger));
  assert.equal(snapAngle(52), 45);
  assert.equal(snapAngle(353), 0);
  assert.equal(Math.round(angleTo(1, 0)), 90);
  // The default center follows the isolated cell rectangle.
  const cell = mirror(sym({ type: 'Vertical' }), [8, 0, 8, 8]);
  assert.deepEqual(cell(8, 0), [
    [8, 0],
    [15, 0],
  ]);
});

test('symmetry settings and drawing assist round-trip through pack and unpack', () => {
  const d = blank('Sym', single(9, 6));
  d.symmetry = sym({
    type: 'Radial',
    segments: 6,
    rotational: true,
    visible: false,
    angle: 30,
    x: 4.5,
    y: 3,
  });
  d.layers[0].assist = true;
  const back = unpack(pack(d));
  assert.deepEqual(back.symmetry, d.symmetry);
  assert.equal(back.layers[0].assist, true);
  back.id = d.id;
  assert.ok(sameDoc(d, back));
  assert.equal(sameDoc(d, { ...d, symmetry: { ...d.symmetry, angle: 45 } }), false, 'guide is compared');
  assert.equal(
    sameDoc(d, { ...d, layers: [{ ...d.layers[0], assist: false }] }),
    false,
    'layer assist is compared',
  );
  // Files without the fields stay valid.
  const plain = unpack(pack(blank('Plain', single(4, 4))));
  assert.equal(plain.symmetry, undefined);
  assert.equal(plain.layers[0].assist, undefined);
});

test('bad symmetry values are repaired on open', () => {
  assert.equal(repairSymmetry(null, 8, 8), undefined);
  assert.equal(repairSymmetry('Vertical', 8, 8), undefined);
  assert.equal(repairSymmetry([1], 8, 8), undefined);
  assert.deepEqual(
    repairSymmetry(
      { on: 'yes', type: 'Spiral', segments: 99, rotational: 1, visible: false, angle: -90, x: 3.3, y: 2.8 },
      8,
      8,
    ),
    { ...DEFAULT_SYMMETRY, segments: 16, visible: false, angle: 270, x: 3.5, y: 3 },
  );
  assert.equal(repairSymmetry({ segments: 1 }, 8, 8).segments, 2);
  assert.equal(repairSymmetry({ segments: 'x' }, 8, 8).segments, 8);
  const outside = repairSymmetry({ on: true, x: 20, y: 2 }, 8, 8);
  assert.equal(outside.x, undefined, 'a center outside the document is dropped');
  assert.equal(outside.on, true);
  assert.equal(repairSymmetry({ angle: Infinity, x: NaN, y: 1 }, 8, 8).angle, 0);
  // A damaged project opens with repaired settings and layer flags.
  const d = blank('Bad', single(8, 8));
  d.symmetry = { type: 'Quadrant', segments: 'many', x: -4, y: 4, on: true };
  d.layers[0].assist = 'on';
  const back = unpack(pack(d));
  assert.deepEqual(back.symmetry, { ...DEFAULT_SYMMETRY, on: true, type: 'Quadrant' });
  assert.equal('assist' in back.layers[0], false);
  const gone = blank('Gone', single(8, 8));
  gone.symmetry = 42;
  assert.equal('symmetry' in unpack(pack(gone)), false);
});
