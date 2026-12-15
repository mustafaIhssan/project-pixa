import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, layer, rgb, single } from '../src/engine.ts';
import {
  addFrame,
  blankPixels,
  celId,
  colorsIn,
  ensureAnimation,
  framesIn,
  isBlank,
  linkCels,
  mapCels,
  mapFrames,
  setStill,
  showFrame,
  syncFrame,
} from '../src/animation.ts';
import { offsetPixels } from '../src/tools.ts';

const RED = rgb(255, 0, 0),
  GREEN = rgb(0, 255, 0),
  BLUE = rgb(0, 0, 255);

// A 2 × 2 document with layers base and top, active top.
function make() {
  const d = blank('Range', single(2, 2)),
    top = { ...layer('Top', 4), id: 'top' };
  return ensureAnimation({ ...d, layers: [{ ...d.layers[0], id: 'base' }, top], active: 'top' });
}
function paint(d, id, values) {
  return syncFrame({
    ...d,
    layers: d.layers.map((l) => (l.id === id ? { ...l, p: Uint32Array.from(values) } : l)),
  });
}
// Four frames whose top layer has a red pixel in a different corner each; base is empty.
function four() {
  let d = make();
  d = paint(d, 'top', [RED, 0, 0, 0]);
  for (let i = 1; i < 4; i++) {
    d = addFrame(d, true);
    const v = [0, 0, 0, 0];
    v[i] = RED;
    d = paint(d, 'top', v);
  }
  return showFrame(d, 0, 0);
}
const cel = (d, f, id = 'top', a = 0) => {
  const c = celId(d.animations[a].frames[f], id);
  return c ? [...d.cels[c].p] : null;
};
const px = (d, id) => [...d.layers.find((l) => l.id === id).p];
// Mirrors a 2 × 2 image left to right. A new array, so committed arrays stay as they were.
const flip = (p) => Uint32Array.from(p, (_, i) => p[(i & ~1) | (1 - (i & 1))]);
const flipCel = (c) => ({ ...c, p: flip(c.p) });

test('mapFrames changes only the selected frames, in one new document', () => {
  const d = four(),
    before = [0, 1, 2, 3].map((f) => cel(d, f)),
    out = mapFrames(d, 0, [1, 2], ['top'], flipCel);
  assert.notEqual(out, d);
  assert.deepEqual(cel(out, 0), before[0]);
  assert.deepEqual(cel(out, 1), [RED, 0, 0, 0]);
  assert.deepEqual(cel(out, 2), [0, 0, 0, RED]);
  assert.deepEqual(cel(out, 3), before[3]);
  // The input is untouched, so it is the undo step that restores every frame at once.
  assert.deepEqual(
    [0, 1, 2, 3].map((f) => cel(d, f)),
    before,
  );
  // Only the selected frames' cels differ.
  const changed = Object.keys(out.cels).filter((id) => out.cels[id] !== d.cels[id]);
  const ids = [1, 2].map((f) => celId(d.animations[0].frames[f], 'top'));
  assert.deepEqual(changed.sort(), ids.sort());
  assert.deepEqual(out.animations, d.animations);
  // The current frame stays materialized: frame 1 was not selected, frame 2 is.
  assert.deepEqual(out.at, { a: 0, f: 0 });
  assert.deepEqual(px(out, 'top'), before[0]);
  const shown = mapFrames(showFrame(d, 0, 1), 0, [1, 2], ['top'], flipCel);
  assert.deepEqual(px(shown, 'top'), [RED, 0, 0, 0]);
  assert.equal(shown.layers[1].p, shown.cels[celId(shown.animations[0].frames[1], 'top')].p);
});

test('a cel linked across selected frames changes once', () => {
  let d = linkCels(four(), 'top', 0, [1, 2]);
  assert.equal(celId(d.animations[0].frames[1], 'top'), celId(d.animations[0].frames[2], 'top'));
  let calls = 0;
  const out = mapFrames(d, 0, [1, 2, 3], ['top'], (c) => (calls++, flipCel(c)));
  assert.equal(calls, 2, 'once for the linked cel and once for frame 4');
  // Flipping twice would have restored it.
  assert.deepEqual(cel(out, 1), [RED, 0, 0, 0]);
  assert.deepEqual(cel(out, 2), [RED, 0, 0, 0]);
  // A linked cel is one image, so a frame outside the list that shares it changes too.
  d = linkCels(four(), 'top', 0, [0, 1]);
  const both = mapFrames(d, 0, [1], ['top'], flipCel);
  assert.deepEqual(cel(both, 0), cel(both, 1));
});

test('blank cels stay blank unless the function produces pixels', () => {
  const d = four(),
    out = mapFrames(d, 0, [1, 2], ['base', 'top'], (c) => ({
      ...c,
      p: offsetPixels(c.p, 2, [0, 0, 2, 2], 1, 0),
    }));
  // base was empty in every frame and an offset of nothing is nothing.
  for (const f of [0, 1, 2, 3]) assert.equal(celId(out.animations[0].frames[f], 'base'), null);
  assert(isBlank(out.layers[0].p));
  // A function that draws into an empty cel creates one cel per frame.
  const drawn = mapFrames(d, 0, [1, 2], ['base'], (c) => ({ p: Uint32Array.from(c.p, () => GREEN) }));
  const ids = [1, 2].map((f) => celId(drawn.animations[0].frames[f], 'base'));
  assert(ids[0] && ids[1] && ids[0] !== ids[1]);
  assert.deepEqual(cel(drawn, 1, 'base'), [GREEN, GREEN, GREEN, GREEN]);
  assert.equal(celId(drawn.animations[0].frames[0], 'base'), null);
  assert.equal(celId(drawn.animations[0].frames[3], 'base'), null);
  // The shared transparent array was not written to.
  assert(blankPixels(4).every((v) => v === 0));
  // Nothing changed returns the same document.
  assert.equal(
    mapFrames(d, 0, [1, 2], ['base'], (c) => c),
    d,
  );
});

test('locked layers are skipped', () => {
  const d = four(),
    locked = { ...d, layers: d.layers.map((l) => (l.id === 'top' ? { ...l, locked: true } : l)) };
  assert.equal(mapFrames(locked, 0, [0, 1, 2, 3], ['top'], flipCel), locked);
  // Unlocked layers in the same call still change.
  const both = mapFrames(locked, 0, [0], ['base', 'top'], (c) => ({ p: Uint32Array.from(c.p, () => BLUE) }));
  assert.deepEqual(cel(both, 0, 'base'), [BLUE, BLUE, BLUE, BLUE]);
  assert.deepEqual(cel(both, 0, 'top'), [RED, 0, 0, 0]);
});

test('a Same in every frame layer changes once', () => {
  let d = paint(four(), 'base', [GREEN, 0, 0, 0]);
  d = setStill(d, 'base', true);
  let calls = 0;
  const out = mapFrames(d, 0, [1, 2, 3], ['base'], (c) => (calls++, flipCel(c)));
  assert.equal(calls, 1);
  for (const f of [0, 1, 2, 3]) assert.deepEqual(cel(out, f, 'base'), [0, GREEN, 0, 0]);
  // An empty still layer that gains pixels gets one cel for the whole animation.
  let e = setStill(four(), 'base', true);
  const filled = mapFrames(e, 0, [1, 2], ['base'], (c) => ({ p: Uint32Array.from(c.p, () => BLUE) }));
  const ids = new Set(filled.animations[0].frames.map((fr) => celId(fr, 'base')));
  assert.equal(ids.size, 1);
  assert([...ids][0]);
  assert.deepEqual(px(filled, 'base'), [BLUE, BLUE, BLUE, BLUE]);
});

test('masks can change with the pixels', () => {
  let d = four();
  d = syncFrame({
    ...d,
    layers: d.layers.map((l) => (l.id === 'top' ? { ...l, mask: Uint32Array.from([1, 0, 0, 0]) } : l)),
  });
  const out = mapFrames(d, 0, [0], ['top'], (c) => (c.mask ? { p: flip(c.p), mask: flip(c.mask) } : c));
  const c = out.cels[celId(out.animations[0].frames[0], 'top')];
  assert.deepEqual([...c.mask], [0, 1, 0, 0]);
  assert.equal(out.layers[1].mask, c.mask);
});

test('the Selected frames scope of mapCels and colorsIn', () => {
  const d = four(),
    recolor = (c) => ({ ...c, p: Uint32Array.from(c.p, (v) => (v === RED ? BLUE : v)) });
  assert.deepEqual(framesIn(d, 'Selected frames', [3, 1, 9]), [
    { a: 0, f: 1 },
    { a: 0, f: 3 },
  ]);
  // Without a list it is the current frame.
  assert.deepEqual(framesIn(d, 'Selected frames'), [{ a: 0, f: 0 }]);
  const out = mapCels(d, recolor, 'Selected frames', [1, 3]);
  assert.deepEqual(
    [0, 1, 2, 3].map((f) => cel(out, f).includes(BLUE)),
    [false, true, false, true],
  );
  assert.deepEqual(
    colorsIn(d, () => true, 'Selected frames', null, [2]),
    [{ c: '#FF0000', n: 1 }],
  );
  assert.deepEqual(
    colorsIn(out, () => true, 'Selected frames', null, [0, 1])
      .map((x) => x.c)
      .sort(),
    ['#0000FF', '#FF0000'],
  );
});
