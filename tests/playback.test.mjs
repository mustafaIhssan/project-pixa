import test from 'node:test';
import assert from 'node:assert/strict';
import { advance, nextFrame, sequence, startAt } from '../src/playback.ts';

test('forward, reverse and ping-pong orders', () => {
  assert.deepEqual(sequence('Forward', true, 3, 7), [0, 1, 2, 0, 1, 2, 0]);
  assert.deepEqual(sequence('Reverse', true, 3, 7), [2, 1, 0, 2, 1, 0, 2]);
  assert.deepEqual(sequence('Ping-pong', true, 4, 10), [0, 1, 2, 3, 2, 1, 0, 1, 2, 3]);
  assert.deepEqual(sequence('Ping-pong', true, 2, 5), [0, 1, 0, 1, 0]);
  assert.deepEqual(sequence('Forward', true, 1, 3), [0, 0, 0]);
});

test('play once stops at the end', () => {
  assert.deepEqual(sequence('Forward', false, 3, 10), [0, 1, 2]);
  assert.deepEqual(sequence('Reverse', false, 3, 10), [2, 1, 0]);
  assert.deepEqual(sequence('Ping-pong', false, 3, 10), [0, 1, 2, 1, 0]);
  assert.deepEqual(sequence('Forward', false, 1, 10), [0]);
  const end = nextFrame('Forward', false, 3, { f: 2, dir: 1, t: 0, done: false });
  assert.equal(end.done, true);
  assert.equal(end.f, 2, 'stays on the last frame');
});

test('playback starts on the current frame, or over when nothing is left', () => {
  assert.equal(startAt('Forward', true, 4, 2).f, 2);
  assert.equal(startAt('Forward', false, 4, 3).f, 0, 'play once on the last frame starts over');
  assert.equal(startAt('Reverse', false, 4, 0).f, 3);
  assert.equal(startAt('Ping-pong', true, 4, 3).dir, -1, 'ping-pong on the last frame heads back');
  assert.equal(startAt('Forward', true, 4, 9).f, 3, 'clamped');
});

test('advance follows each frame duration', () => {
  const durations = [100, 50, 200],
    at0 = startAt('Forward', true, 3, 0);
  let s = advance(durations, 'Forward', true, at0, 99);
  assert.equal(s.f, 0);
  s = advance(durations, 'Forward', true, s, 1);
  assert.deepEqual([s.f, s.t], [1, 0]);
  s = advance(durations, 'Forward', true, s, 60);
  assert.deepEqual([s.f, s.t], [2, 10]);
  s = advance(durations, 'Forward', true, s, 190);
  assert.deepEqual([s.f, s.t], [0, 0], 'loops back');
  // Several frames can pass in one step.
  assert.equal(advance(durations, 'Forward', true, at0, 160).f, 2);
  // A long pause does not loop for ever and lands inside the cycle.
  const far = advance(durations, 'Forward', true, at0, 1e9);
  assert.ok(far.f >= 0 && far.f < 3 && far.t < 200);
});

test('advance stops a play once animation on its last frame', () => {
  const s = advance([100, 100, 100], 'Ping-pong', false, startAt('Ping-pong', false, 3, 0), 10000);
  assert.deepEqual([s.f, s.done], [0, true]);
  const r = advance([100, 100], 'Reverse', false, startAt('Reverse', false, 2, 1), 150);
  assert.deepEqual([r.f, r.done], [0, false]);
  const r2 = advance([100, 100], 'Reverse', false, r, 50);
  assert.deepEqual([r2.f, r2.done], [0, true]);
  assert.equal(advance([100], 'Forward', false, r2, 500), r2, 'finished playheads stay');
});
