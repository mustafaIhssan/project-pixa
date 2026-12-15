// Playback order for an animation. Pure: no DOM and no React, so Node tests import it.
//
// Forward plays 0 → n-1, Reverse n-1 → 0, and Ping-pong 0 → n-1 → 0 without repeating
// the turning frames. Loop starts over; Play once stops on the last frame it reaches
// (Ping-pong once returns to the first frame and stops there).
import type { Direction } from './animation.ts';

export type Playhead = {
  /** The frame shown. */
  f: number;
  /** Ping-pong's current way through the frames: 1 forward, -1 back. */
  dir: 1 | -1;
  /** Milliseconds already spent on f. */
  t: number;
  /** Set once a Play once animation has finished. */
  done: boolean;
};

const clampIndex = (f: number, n: number) => Math.max(0, Math.min(n - 1, Number.isInteger(f) ? f : 0));

/**
 * Where playback starts when Play is pressed on frame f. Play once restarts from the
 * beginning when it would have nothing left to play.
 */
export function startAt(direction: Direction, loop: boolean, n: number, f = 0): Playhead {
  f = clampIndex(f, n);
  if (direction === 'Reverse') return { f: !loop && f === 0 ? n - 1 : f, dir: -1, t: 0, done: false };
  if (direction === 'Ping-pong') return { f, dir: f === n - 1 && n > 1 ? -1 : 1, t: 0, done: false };
  return { f: !loop && f === n - 1 ? 0 : f, dir: 1, t: 0, done: false };
}

/** The playhead after frame s.f has finished showing. */
export function nextFrame(direction: Direction, loop: boolean, n: number, s: Playhead): Playhead {
  const f = clampIndex(s.f, n),
    done = (at: number): Playhead => ({ f: at, dir: s.dir, t: 0, done: true });
  if (n < 2) return loop ? { ...s, f: 0, t: 0 } : done(0);
  if (direction === 'Forward')
    return f < n - 1 ? { ...s, f: f + 1, t: 0 } : loop ? { ...s, f: 0, t: 0 } : done(f);
  if (direction === 'Reverse')
    return f > 0 ? { ...s, f: f - 1, t: 0 } : loop ? { ...s, f: n - 1, t: 0 } : done(f);
  // Ping-pong turns at both ends. Play once ends where it began, on the first frame.
  if (s.dir === 1) return f < n - 1 ? { ...s, f: f + 1, t: 0 } : { ...s, f: f - 1, dir: -1, t: 0 };
  if (f > 0) return { ...s, f: f - 1, t: 0 };
  return loop ? { ...s, f: 1, dir: 1, t: 0 } : done(0);
}

/**
 * Advances the playhead by ms milliseconds of frame durations. Several frames may pass
 * in one call. A finished Play once playhead stays where it is.
 */
export function advance(
  durations: number[],
  direction: Direction,
  loop: boolean,
  s: Playhead,
  ms: number,
): Playhead {
  const n = durations.length;
  if (!n || s.done) return s;
  let out: Playhead = { ...s, f: clampIndex(s.f, n), t: s.t + Math.max(0, ms) };
  // A long pause (a hidden tab) skips whole cycles instead of looping through them.
  const total = durations.reduce((a, b) => a + Math.max(1, b), 0);
  if (loop && out.t > total * 2) out.t %= total * 2;
  for (let i = 0; i < 100000; i++) {
    const d = Math.max(1, durations[out.f] || 1);
    if (out.t < d) return out;
    const rest = out.t - d,
      next = nextFrame(direction, loop, n, out);
    if (next.done) return next;
    out = { ...next, t: rest };
  }
  return { ...out, t: 0 };
}

/** The first `count` frames played from the start, for tests and previews. */
export function sequence(direction: Direction, loop: boolean, n: number, count: number, from?: number) {
  let s = startAt(direction, loop, n, from ?? (direction === 'Reverse' ? n - 1 : 0));
  const out = [s.f];
  while (out.length < count) {
    s = nextFrame(direction, loop, n, s);
    if (s.done) break;
    out.push(s.f);
  }
  return out;
}
