import test from 'node:test';
import assert from 'node:assert/strict';
import { rgb, transformPixels } from '../src/engine.ts';
import { enlarge, fits, rightAngle, rotsprite, scale2x, transformWith } from '../src/rotsprite.ts';
import { dragTo, frame, grab, handles, opaque, snapScale } from '../src/freetransform.ts';

let seed = 99;
const rnd = (n) => ((seed = (seed * 16807) % 2147483647), seed % n);
const colors = [rgb(255, 0, 0), rgb(0, 200, 90), rgb(40, 60, 255), rgb(250, 230, 40, 128), rgb(9, 9, 9, 200)];
// A w x h layer with random blobs of color inside box, transparent elsewhere.
function layerWith(w, h, box, noise = false) {
  const [x, y, bw, bh] = box,
    p = new Uint32Array(w * h);
  if (noise) {
    for (let v = 0; v < bh; v++)
      for (let u = 0; u < bw; u++) if (rnd(4)) p[(y + v) * w + x + u] = colors[rnd(colors.length)];
    return p;
  }
  for (let k = 0; k < 9; k++) {
    const cx = rnd(bw),
      cy = rnd(bh),
      rx = 1 + rnd(bw / 3),
      ry = 1 + rnd(bh / 3),
      c = colors[rnd(colors.length)];
    for (let v = 0; v < bh; v++)
      for (let u = 0; u < bw; u++)
        if (((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2 <= 1) p[(y + v) * w + x + u] = c;
  }
  return p;
}
const grid = (s) => s.split('/').map((r) => [...r].map(Number));
test('Scale2x rounds an inside corner', () => {
  const out = scale2x(Uint8Array.from([1, 1, 1, 0]), 2, 2);
  assert.ok(out instanceof Uint8Array);
  assert.deepEqual(Array.from(out), grid('1111/1111/1110/1100').flat());
});
test('Scale2x joins a diagonal and keeps straight lines crisp', () => {
  assert.deepEqual(
    Array.from(scale2x(Uint32Array.from([7, 0, 0, 7]), 2, 2)),
    grid('7700/7070/0707/0077').flat(),
  );
  assert.deepEqual(
    Array.from(scale2x(Uint16Array.from([0, 0, 0, 5, 5, 5, 0, 0, 0]), 3, 3)),
    grid('000000/000000/555555/555555/000000/000000').flat(),
  );
  const flat = new Uint32Array(12).fill(rgb(1, 2, 3));
  assert.deepEqual(Array.from(scale2x(flat, 4, 3)), new Array(48).fill(rgb(1, 2, 3)));
});
test('RotSprite only uses colors from the source', () => {
  const w = 90,
    h = 80,
    box = [20, 15, 41, 37],
    clip = [0, 0, w, h],
    p = layerWith(w, h, box),
    allowed = new Set([0, ...p]);
  for (const [a, sx, sy] of [
    [17, 1, 1],
    [45, 1, 1],
    [-30, 1.5, 0.75],
    [123, -1, 1],
    [200, 2, 2],
  ]) {
    const out = transformWith('RotSprite', p, w, h, box, null, clip, sx, sy, a, 3, -2);
    assert.notDeepEqual(out, transformPixels(p, w, h, box, null, clip, sx, sy, a, 3, -2));
    for (const c of out) assert.ok(allowed.has(c), 'new color at ' + a + '°');
  }
});
test('RotSprite quarter turns equal exact rotations', () => {
  for (const [bw, bh] of [
    [16, 16],
    [15, 9],
    [10, 7],
  ])
    for (const noise of [false, true]) {
      const w = 40,
        h = 40,
        box = [8, 11, bw, bh],
        clip = [0, 0, w, h],
        p = layerWith(w, h, box, noise);
      for (const a of [90, 180, 270, -90]) {
        const exact = transformPixels(p, w, h, box, null, clip, 1, 1, a, 2, 1);
        // The sampler itself is exact at quarter turns, without the right-angle shortcut.
        assert.deepEqual(rotsprite(p, w, h, box, null, clip, 1, 1, a, 2, 1), exact, bw + 'x' + bh + ' ' + a);
        assert.deepEqual(transformWith('RotSprite', p, w, h, box, null, clip, 1, 1, a, 2, 1), exact);
      }
    }
});
test('RotSprite at 0° is the identity', () => {
  const w = 33,
    h = 29,
    box = [4, 3, 21, 19],
    clip = [0, 0, w, h],
    p = layerWith(w, h, box, true);
  assert.deepEqual(rotsprite(p, w, h, box, null, clip), p);
  assert.deepEqual(transformWith('RotSprite', p, w, h, box, null, clip), p);
  // A selection moves only its own pixels and leaves the rest untouched.
  const sel = new Uint8Array(w * h);
  for (let i = 0; i < sel.length; i++) sel[i] = i % 3 ? 1 : 0;
  assert.deepEqual(rotsprite(p, w, h, box, sel, clip), p);
  const turned = rotsprite(p, w, h, box, sel, clip, 1, 1, 33);
  for (let i = 0; i < p.length; i += 3) if (p[i] && !turned[i]) assert.fail('unselected pixel moved');
});
test('Right angles and oversized areas stay exact', () => {
  assert.ok(rightAngle(0) && rightAngle(-270) && rightAngle(450) && !rightAngle(30));
  assert.ok(fits([0, 0, 510, 510]) && !fits([0, 0, 600, 600]));
  const w = 700,
    h = 4,
    box = [0, 0, 700, 4],
    clip = [0, 0, w, h],
    p = layerWith(w, h, box);
  assert.ok(fits(box));
  const tall = [0, 0, 700, 600];
  assert.equal(enlarge(new Uint32Array(700 * 600), 700, 600, tall, null, [0, 0, 700, 600]), null);
  const q = new Uint32Array(700 * 600);
  q.set(p);
  assert.deepEqual(
    transformWith('RotSprite', q, 700, 600, tall, null, [0, 0, 700, 600], 1, 1, 30),
    transformPixels(q, 700, 600, tall, null, [0, 0, 700, 600], 1, 1, 30),
  );
  assert.deepEqual(
    transformWith('Nearest', p, w, h, box, null, clip, 1, 1, 30),
    transformPixels(p, w, h, box, null, clip, 1, 1, 30),
  );
});
test('RotSprite rotates 256 x 256 content quickly', () => {
  const w = 400,
    h = 400,
    box = [70, 70, 256, 256],
    clip = [0, 0, w, h],
    p = layerWith(w, h, box);
  const t = performance.now(),
    big = enlarge(p, w, h, box, null, clip);
  rotsprite(p, w, h, box, null, clip, 1, 1, 30, 0, 0, big);
  rotsprite(p, w, h, box, null, clip, 1, 1, 31, 0, 0, big);
  assert.ok(performance.now() - t < 1500, 'took ' + (performance.now() - t) + ' ms');
});
test('Transform box geometry matches the pixels it produces', () => {
  const box = [10, 20, 7, 4];
  // Unrotated, the box outlines exactly the destination pixels.
  assert.deepEqual(frame(box, 2, 1, 0, 3, 0).corners, [
    [10, 20],
    [24, 20],
    [24, 24],
    [10, 24],
  ]);
  assert.equal(snapScale(1.3, 7), 9 / 7);
  assert.equal(snapScale(0.01, 7), 1 / 7);
  assert.equal(snapScale(-0.01, 7), -1 / 7);
  const h = handles(frame(box, 1, 1, 90, 0, 0), 1);
  assert.equal(h.length, 9);
  assert.equal(h.at(-1).kind, 'rotate');
});
test('Dragging handles scales about the opposite side, rotates and moves', () => {
  const box = [10, 20, 7, 4],
    id = { sx: 1, sy: 1, angle: 0, dx: 0, dy: 0 },
    f = frame(box, 1, 1, 0, 0, 0);
  assert.deepEqual(grab(f, 17, 24, 8), { kind: 'scale', u: 1, v: 1 });
  assert.deepEqual(grab(f, 13, 22, 8), { kind: 'move', u: 0, v: 0 });
  assert.deepEqual(grab(f, 40, 40, 8), { kind: 'rotate', u: 0, v: 0 });
  // Bottom-right corner to double the size: the top-left corner stays at 10, 20.
  const big = dragTo(box, id, { kind: 'scale', u: 1, v: 1 }, 17, 24, 24, 28);
  assert.deepEqual(big, { sx: 2, sy: 2, angle: 0, dx: 3.5, dy: 2 });
  assert.deepEqual(frame(box, 2, 2, 0, 3.5, 2).corners[0], [10, 20]);
  // Shift keeps proportions from a corner.
  const even = dragTo(box, id, { kind: 'scale', u: 1, v: 1 }, 17, 24, 31, 24.5, true);
  assert.deepEqual([even.sx, even.sy], [18 / 7, 10 / 4]);
  // The left edge dragged past the right edge flips horizontally.
  const flip = dragTo(box, id, { kind: 'scale', u: -1, v: 0 }, 10, 22, 21, 22);
  assert.ok(flip.sx < 0 && flip.sy === 1);
  const turn = dragTo(box, id, { kind: 'rotate', u: 0, v: -1 }, 13.5, 10, 25.5, 22);
  assert.equal(turn.angle, 90);
  const step = dragTo(box, id, { kind: 'rotate', u: 0, v: 0 }, 25.5, 22, 25.5 + 10, 22 + 7.5, true);
  assert.equal(step.angle % 15, 0);
  assert.deepEqual(dragTo(box, id, { kind: 'move', u: 0, v: 0 }, 12, 21, 15.4, 18.6).dx, 3);
  assert.deepEqual(
    opaque(
      new Uint32Array(4 * 3).fill(0, 0).map((_, i) => (i === 6 ? rgb(1, 1, 1) : 0)),
      4,
      [0, 0, 4, 3],
    ),
    [2, 1, 1, 1],
  );
  assert.equal(opaque(new Uint32Array(12), 4, [0, 0, 4, 3]), null);
});
