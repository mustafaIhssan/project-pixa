import test from 'node:test';
import assert from 'node:assert/strict';
import { rgb } from '../src/engine.ts';
import {
  AFTER_TINT,
  BEFORE_TINT,
  composeGhosts,
  ghostAlpha,
  ghostFrames,
  onionSettings,
  tint,
  tintPixel,
} from '../src/onion.ts';

const frames = (ghosts) => ghosts.map((g) => [g.f, g.side, g.k]);
const alpha = (c) => c >>> 24;
const channel = (c, i) => (c >>> (i * 8)) & 255;

test('forward animations ghost lower frames before and higher frames after', () => {
  assert.deepEqual(frames(ghostFrames(6, 2, 2, 'Forward')), [
    [1, -1, 1],
    [3, 1, 1],
    [0, -1, 2],
    [4, 1, 2],
  ]);
  // Without wrapping, the ends have ghosts on one side only.
  assert.deepEqual(frames(ghostFrames(6, 0, 2, 'Forward')), [
    [1, 1, 1],
    [2, 1, 2],
  ]);
  assert.deepEqual(frames(ghostFrames(6, 5, 1, 'Forward')), [[4, -1, 1]]);
});

test('reverse animations ghost in playing order', () => {
  assert.deepEqual(frames(ghostFrames(6, 2, 1, 'Reverse')), [
    [3, -1, 1],
    [1, 1, 1],
  ]);
  assert.deepEqual(frames(ghostFrames(6, 0, 1, 'Reverse')), [[1, -1, 1]]);
});

test('the loop option shows the first frame after the last one', () => {
  assert.deepEqual(frames(ghostFrames(4, 3, 1, 'Forward', true)), [
    [2, -1, 1],
    [0, 1, 1],
  ]);
  assert.deepEqual(frames(ghostFrames(4, 0, 1, 'Forward', true)), [
    [3, -1, 1],
    [1, 1, 1],
  ]);
  // Reverse plays 3, 2, 1, 0 and loops to 3: on frame 0 the next frame is 3.
  assert.deepEqual(frames(ghostFrames(4, 0, 1, 'Reverse', true)), [
    [1, -1, 1],
    [3, 1, 1],
  ]);
  // Ping-pong turns around instead of jumping, so it never wraps.
  assert.deepEqual(frames(ghostFrames(4, 3, 1, 'Ping-pong', true)), [[2, -1, 1]]);
});

test('ghosts never repeat a frame or include the current one', () => {
  const g = ghostFrames(3, 1, 5, 'Forward', true);
  assert.deepEqual(g.map((x) => x.f).sort(), [0, 2]);
  assert.deepEqual(ghostFrames(1, 0, 3, 'Forward', true), []);
  assert.equal(ghostFrames(20, 10, 9, 'Forward').length, 10, 'at most five on each side');
});

test('tinting keeps transparency and leans toward the tint', () => {
  assert.equal(tintPixel(0, BEFORE_TINT, 1), 0);
  const c = tintPixel(rgb(0, 255, 0, 200), BEFORE_TINT, 0.5);
  assert.equal(alpha(c), 100);
  assert.ok(channel(c, 0) > channel(c, 1), 'red wins over the original green');
  const b = tint(Uint32Array.of(0, rgb(255, 255, 255)), AFTER_TINT, 1);
  assert.equal(b[0], 0);
  assert.ok(channel(b[1], 2) > channel(b[1], 0), 'blue tint');
  assert.equal(alpha(b[1]), 255);
});

test('nearer ghosts are more opaque and drawn on top', () => {
  assert.equal(ghostAlpha(1, 3, 60), 0.6);
  assert.ok(ghostAlpha(3, 3, 60) < ghostAlpha(2, 3, 60));
  const red = Uint32Array.of(rgb(200, 0, 0), 0),
    far = Uint32Array.of(rgb(0, 0, 200), rgb(0, 0, 200));
  const out = composeGhosts(2, [
    { p: far, ghost: { f: 3, side: 1, k: 2 }, count: 2, opacity: 100 },
    { p: red, ghost: { f: 1, side: -1, k: 1 }, count: 2, opacity: 100 },
  ]);
  assert.equal(alpha(out[0]), 255, 'the nearest ghost at full opacity covers the pixel');
  assert.ok(channel(out[0], 0) > channel(out[0], 2), 'the near red ghost is on top');
  assert.equal(alpha(out[1]), 128, 'the far ghost alone at half opacity');
  assert.ok(channel(out[1], 2) > channel(out[1], 0));
});

test('settings from storage are kept in range', () => {
  assert.deepEqual(onionSettings(undefined), { on: false, n: 2, opacity: 45, loop: false });
  assert.deepEqual(onionSettings({ on: 1, n: 9, opacity: -4, loop: 'yes' }), {
    on: true,
    n: 5,
    opacity: 5,
    loop: true,
  });
});
