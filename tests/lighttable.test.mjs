import test from 'node:test';
import assert from 'node:assert/strict';
import { rgb } from '../src/engine.ts';
import {
  alphaMask,
  centroid,
  composeNeighbors,
  edgePath,
  fade,
  lightNeighbors,
  lightTableSettings,
  midpoint,
  midShift,
  outlineMask,
  shiftMask,
} from '../src/lighttable.ts';

const RED = rgb(255, 0, 0),
  BLUE = rgb(0, 0, 255);
// A w × h image with RED at the listed [x, y] pixels.
function image(w, h, points, c = RED) {
  const p = new Uint32Array(w * h);
  for (const [x, y] of points) p[y * w + x] = c;
  return p;
}
// A size × size square of pixels with its top left corner at x, y.
const square = (x, y, size) =>
  Array.from({ length: size * size }, (_, i) => [x + (i % size), y + Math.floor(i / size)]);
const ones = (m, w) => [...m].flatMap((v, i) => (v ? [[i % w, Math.floor(i / w)]] : []));

test('settings from storage are always valid', () => {
  assert.deepEqual(lightTableSettings(null), { on: false, mode: 'Overlaid', outline: false });
  assert.deepEqual(lightTableSettings({ on: 1, mode: 'Side by side', outline: true }), {
    on: true,
    mode: 'Side by side',
    outline: true,
  });
  assert.equal(lightTableSettings({ mode: 'Sideways' }).mode, 'Overlaid');
});

test('neighbors wrap only in looping animations', () => {
  assert.deepEqual(lightNeighbors(5, 2, 'Forward', true), { prev: 1, next: 3 });
  // The first and last frames use loop neighbors when the animation loops.
  assert.deepEqual(lightNeighbors(5, 0, 'Forward', true), { prev: 4, next: 1 });
  assert.deepEqual(lightNeighbors(5, 4, 'Forward', true), { prev: 3, next: 0 });
  // Otherwise only the existing neighbor shows.
  assert.deepEqual(lightNeighbors(5, 0, 'Forward', false), { prev: null, next: 1 });
  assert.deepEqual(lightNeighbors(5, 4, 'Forward', false), { prev: 3, next: null });
  // Reverse plays higher frames first.
  assert.deepEqual(lightNeighbors(5, 2, 'Reverse', false), { prev: 3, next: 1 });
  assert.deepEqual(lightNeighbors(5, 0, 'Reverse', true), { prev: 1, next: 4 });
  // Ping-pong turns around at its ends instead of wrapping.
  assert.deepEqual(lightNeighbors(5, 4, 'Ping-pong', true), { prev: 3, next: null });
  // One frame has no neighbors; two looping frames show the other one once.
  assert.deepEqual(lightNeighbors(1, 0, 'Forward', true), { prev: null, next: null });
  assert.deepEqual(lightNeighbors(2, 0, 'Forward', true), { prev: 1, next: null });
});

test('neighbors are faded to half opacity without a tint', () => {
  const p = Uint32Array.from([RED, 0, rgb(10, 20, 30, 100)]);
  assert.deepEqual([...fade(p)], [rgb(255, 0, 0, 128), 0, rgb(10, 20, 30, 50)]);
  // The source is not changed.
  assert.equal(p[0], RED);
  // Both neighbors combine, the later on top.
  const out = composeNeighbors(3, [Uint32Array.from([RED, RED, 0]), Uint32Array.from([0, BLUE, BLUE]), null]);
  assert.equal(out[0], rgb(255, 0, 0, 128));
  assert.equal(out[2], rgb(0, 0, 255, 128));
  const mixed = out[1];
  assert.ok(mixed >>> 24 > 128, 'two half-opaque pixels cover more');
  assert.ok((mixed & 255) > 0 && ((mixed >>> 16) & 255) > (mixed & 255), 'blue on top of red');
});

test('centroid of the pixels with any opacity', () => {
  assert.equal(centroid(new Uint8Array(16), 4), null);
  assert.deepEqual(centroid(alphaMask(image(4, 4, [[1, 2]])), 4), [1, 2]);
  assert.deepEqual(centroid(alphaMask(image(4, 4, square(0, 0, 2))), 4), [0.5, 0.5]);
  assert.deepEqual(
    centroid(
      alphaMask(
        image(4, 4, [
          [0, 0],
          [3, 0],
          [3, 3],
        ]),
      ),
      4,
    ),
    [2, 1],
  );
});

test('masks shift by whole pixels and drop what leaves the canvas', () => {
  const m = alphaMask(
    image(4, 4, [
      [0, 0],
      [3, 3],
      [1, 2],
    ]),
  );
  assert.deepEqual(ones(shiftMask(m, 4, 4, 1, 0), 4), [
    [1, 0],
    [2, 2],
  ]);
  assert.deepEqual(ones(shiftMask(m, 4, 4, -1, -2), 4), [
    [0, 0],
    [2, 1],
  ]);
  assert.deepEqual(ones(shiftMask(m, 4, 4, 0, 0), 4), ones(m, 4));
});

test('the outline mask keeps the edge pixels of a shape', () => {
  const m = alphaMask(image(5, 5, square(1, 1, 3)));
  assert.deepEqual(
    ones(outlineMask(m, 5, 5), 5),
    square(1, 1, 3)
      .filter(([x, y]) => !(x === 2 && y === 2))
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]),
  );
  // Pixels on the canvas edge are edges too.
  const full = new Uint8Array(9).fill(1);
  assert.deepEqual(ones(outlineMask(full, 3, 3), 3).length, 8);
  // A single pixel is its own outline.
  assert.deepEqual(ones(outlineMask(alphaMask(image(3, 3, [[1, 1]])), 3, 3), 3), [[1, 1]]);
});

test('the midpoint outline is the previous shape moved half way to the next one', () => {
  const w = 12,
    h = 6,
    prev = image(w, h, square(0, 1, 2)),
    next = image(w, h, square(8, 3, 2));
  // Centers (0.5, 1.5) and (8.5, 3.5): half of (8, 2) is (4, 1).
  assert.deepEqual(midShift(prev, next, w), [4, 1]);
  const mid = midpoint(prev, next, w, h);
  assert.equal(mid.dx, 4);
  assert.equal(mid.dy, 1);
  assert.deepEqual(ones(mid.shape, w), square(4, 2, 2));
  assert.deepEqual(ones(mid.outline, w), square(4, 2, 2));
  // Half pixels round; an empty neighbor gives no midpoint.
  assert.deepEqual(midShift(prev, image(w, h, square(1, 1, 2)), w), [1, 0]);
  assert.equal(midpoint(prev, new Uint32Array(w * h), w, h), null);
  assert.equal(midpoint(new Uint32Array(w * h), next, w, h), null);
});

test('the outline path follows pixel borders in straight runs', () => {
  assert.equal(edgePath(new Uint8Array(9), 3, 3), '');
  assert.equal(edgePath(alphaMask(image(3, 3, [[1, 1]])), 3, 3), 'M1 1H2M1 2H2M1 1V2M2 1V2');
  // A 2 × 2 block is one run per side.
  assert.equal(edgePath(alphaMask(image(4, 4, square(1, 1, 2))), 4, 4), 'M1 1H3M1 3H3M1 1V3M3 1V3');
});
