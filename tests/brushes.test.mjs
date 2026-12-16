import test from 'node:test';
import assert from 'node:assert/strict';
import { zlibSync } from 'fflate';
import {
  BUILTIN_BRUSHES,
  DEFAULT_BRUSH,
  dabColor,
  dabOf,
  freeName,
  fromEntry,
  migrateBrushes,
  packBrushSet,
  paintDab,
  patternFromPixels,
  patternOf,
  patternOn,
  placeTip,
  previewStroke,
  random,
  sameSettings,
  snapAngle,
  spacingOf,
  tipFromPixels,
  tipFromRows,
  tipsFromImage,
  toEntry,
  unpackBrushSet,
} from '../src/brushes.ts';
import { SIGNATURE, chunk, concat, decodeRGBA, encodeRGBA, header } from '../src/png.ts';

const R = 0xff0000ff,
  G = 0xff00ff00,
  B = 0xffff0000;
const brush = (o) => ({ ...DEFAULT_BRUSH, ...o });
// Rows of a tip, '#' for opaque and '.' for empty.
const rows = (t) =>
  Array.from({ length: t.h }, (_, y) =>
    Array.from({ length: t.w }, (_, x) => (t.p[y * t.w + x] >>> 24 ? '#' : '.')).join(''),
  );

test('the PNG decoder reads every row filter', () => {
  const w = 3,
    h = 4,
    p = Uint32Array.from({ length: w * h }, (_, i) => (0x80000000 + i * 0x010305) >>> 0);
  assert.deepEqual(decodeRGBA(encodeRGBA(p, w, h)).p, p);
  // Rows filtered with Sub, Up, Average and Paeth.
  const bytes = new Uint8Array(p.buffer),
    stride = w * 4,
    raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const f = y + 1;
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const c = bytes[y * stride + x],
        a = x >= 4 ? bytes[y * stride + x - 4] : 0,
        up = y ? bytes[(y - 1) * stride + x] : 0,
        ul = y && x >= 4 ? bytes[(y - 1) * stride + x - 4] : 0,
        pp = a + up - ul,
        paeth =
          Math.abs(pp - a) <= Math.abs(pp - up) && Math.abs(pp - a) <= Math.abs(pp - ul)
            ? a
            : Math.abs(pp - up) <= Math.abs(pp - ul)
              ? up
              : ul,
        pred = [0, a, up, (a + up) >> 1, paeth][f];
      raw[y * (stride + 1) + 1 + x] = (c - pred) & 255;
    }
  }
  const png = concat([
    SIGNATURE,
    header(w, h, 6),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array()),
  ]);
  assert.deepEqual(decodeRGBA(png).p, p);
  assert.throws(() => decodeRGBA(new Uint8Array(40)), /Not a PNG/);
});

test('tips turn by quarter turns exactly, flip and scale, and keep their anchor', () => {
  const L = tipFromRows(['#.', '#.', '##']);
  // Anchor on the corner pixel at the bottom left.
  let t = placeTip(L, [0, 2], 1, 90);
  assert.deepEqual(rows(t), ['###', '#..']);
  assert.deepEqual([t.ax, t.ay], [0, 0]);
  t = placeTip(L, [0, 2], 1, 180);
  assert.deepEqual(rows(t), ['##', '.#', '.#']);
  assert.deepEqual([t.ax, t.ay], [1, 0]);
  t = placeTip(L, [0, 2], 1, 0, true, false);
  assert.deepEqual(rows(t), ['.#', '.#', '##']);
  assert.deepEqual([t.ax, t.ay], [1, 2]);
  t = placeTip(L, [1, 2], 2);
  assert.equal(t.w, 4);
  assert.equal(t.h, 6);
  assert.deepEqual([t.ax, t.ay], [3, 5]);
  // Other angles use RotSprite: no new colors, and the anchor stays on the tip.
  const two = { w: 4, h: 2, p: Uint32Array.of(R, R, G, G, R, R, G, G) },
    r = placeTip(two, [0, 0], 2, 45);
  assert.ok([...r.p].every((v) => v === 0 || v === R || v === G));
  assert.ok(r.ax >= 0 && r.ay >= 0 && r.ax < r.w && r.ay < r.h);
  assert.equal(snapAngle(50, 8), 45);
  assert.equal(snapAngle(-10, 24), 345);
  assert.equal(snapAngle(361, 16), 0);
});

test('dabs follow pressure, the curve and the minimum size, and repeat from a seed', () => {
  const s = brush({ size: 10, pressureSize: true, minSize: 20, curve: 'Linear' });
  assert.equal(dabOf(s, random(1), 0, 0).size, 2);
  assert.equal(dabOf(s, random(1), 0, 1).size, 10);
  assert.equal(dabOf({ ...s, curve: 'Firm' }, random(1), 0, 0.5).size, 4);
  assert.equal(dabOf({ ...s, curve: 'Soft' }, random(1), 0, 0.25).size, 6);
  const tip = tipFromRows(['##', '#.']),
    j = brush({ tip, scale: 4, sizeJitter: 50, scatter: 3, angleMode: 'Random', randomFlip: true }),
    a = Array.from(
      { length: 20 },
      (
        (r) => () =>
          dabOf(j, r, 0, 1)
      )(random(9)),
    ),
    b = Array.from(
      { length: 20 },
      (
        (r) => () =>
          dabOf(j, r, 0, 1)
      )(random(9)),
    );
  assert.deepEqual(a, b);
  assert.ok(a.every((d) => d.size >= 2 && d.size <= 4 && Math.abs(d.dx) <= 3 && d.angle % 45 === 0));
  assert.ok(new Set(a.map((d) => d.angle)).size > 1);
  // Follow adds the stroke direction; the Pencil's plain dabs ignore every dynamic.
  assert.equal(dabOf(brush({ tip, angleMode: 'Follow', angle: 0 }), random(1), 92, 1).angle, 90);
  const plain = dabOf(j, random(9), 0, 1, true);
  assert.deepEqual([plain.dx, plain.dy, plain.angle, plain.size], [0, 0, 0, 1]);
  // Spacing: pixels for built-in tips, percent of the scaled tip width for custom ones.
  assert.equal(spacingOf(brush({ spacing: 3 })), 3);
  assert.equal(spacingOf(brush({ tip, scale: 3, gap: 150 })), 9);
});

test('color variation steps along the palette ramp, or toward the other color', () => {
  const ramp = [0x101010, 0x404040, 0x808080, 0xc0c0c0],
    c = 0xff808080;
  assert.equal(dabColor(c, 0, 1, ramp), 0xffc0c0c0);
  assert.equal(dabColor(c, 0, -5, ramp), 0xff101010);
  assert.equal(dabColor(c, 0, 0, ramp), c);
  assert.equal(dabColor(0xff000000, 0xffffffff, 4, null) >>> 0, 0xffffffff);
  // Own colors tips never vary.
  const own = brush({ tip: tipFromRows(['#']), colors: 'Own', colorJitter: 3 });
  assert.ok(
    Array.from(
      { length: 10 },
      (
        (r) => () =>
          dabOf(own, r, 0, 1).step
      )(random(3)),
    ).every((v) => v === 0),
  );
});

test('dabs paint the tip around its anchor with its own colors or alpha', () => {
  const tip = { w: 2, h: 1, p: Uint32Array.of(R, 0x80ff0000) },
    s = brush({ tip, anchor: [1, 0] }),
    got = [];
  paintDab(s, dabOf(s, random(1), 0, 1), 10, 5, new Map(), (x, y, c, a) => got.push([x, y, c >>> 0, a]));
  assert.deepEqual(got, [
    [9, 5, R, 1],
    [10, 5, 0x80ff0000, 128 / 255],
  ]);
  // Built-in tips keep their exact coverage, as before tips existed.
  const soft = [];
  paintDab(
    brush({ stroke: 'Soft', size: 3 }),
    dabOf(brush({ stroke: 'Soft', size: 3 }), random(1), 0, 1),
    0,
    0,
    new Map(),
    (x, y, c, a) => soft.push(a),
  );
  // Soft fades from the center: the corners are only just inside the circle.
  assert.equal(soft.length, 9);
  assert.ok(soft[0] < 0.1 && soft[4] > 0.9);
});

test('patterns line up with the canvas origin, also left of and above it', () => {
  const p = patternOf(brush({ pattern: '50%' }));
  assert.equal(patternOn(p, 0, 0), true);
  assert.equal(patternOn(p, 1, 0), false);
  assert.equal(patternOn(p, -1, -1), true);
  assert.equal(patternOn(p, -1, 0), false);
  assert.equal(patternOf(brush({ pattern: 'None' })), null);
  assert.equal(patternOf(brush({ pattern: 'Custom' })), null);
  const px = Uint32Array.of(R, 0, 0, 0, R, 0, 0, 0, 0),
    t = patternFromPixels(px, 3, [0, 0, 3, 3]);
  assert.deepEqual([...t.m], [1, 0, 0, 0, 1, 0, 0, 0, 0]);
  assert.throws(() => patternFromPixels(new Uint32Array(4), 2, [0, 0, 2, 2]), /no pixels/);
  assert.throws(() => patternFromPixels(new Uint32Array(33 * 33), 33, [0, 0, 33, 33]), /at most 32/);
});

test('tips come from selections and images, trimmed, and at most 128 × 128', () => {
  const w = 6,
    p = new Uint32Array(w * 4);
  p[1 * w + 2] = R;
  p[2 * w + 3] = G;
  p[3 * w + 5] = B;
  const sel = new Uint8Array(w * 4).fill(1);
  sel[3 * w + 5] = 0;
  const t = tipFromPixels(p, w, [0, 0, w, 4], sel);
  assert.deepEqual([t.w, t.h, ...t.p], [2, 2, R, 0, 0, G]);
  assert.equal(tipFromPixels(new Uint32Array(4), 2, [0, 0, 2, 2]), null);
  assert.throws(() => tipFromPixels(new Uint32Array(129).fill(R), 129, [0, 0, 129, 1]), /at most 128/);
  // A sheet of 3 × 2 cells of 2 × 2 with one empty cell gives five tips.
  const sheet = new Uint32Array(6 * 4).fill(R);
  for (const i of [4, 5, 10, 11]) sheet[i] = 0;
  assert.equal(tipsFromImage(sheet, 6, 4, 2, 2).length, 5);
});

test('brushes round trip through library entries and old presets convert', () => {
  const tip = { w: 2, h: 2, p: Uint32Array.of(R, 0, G, B) },
    s = brush({
      tip,
      colors: 'Own',
      anchor: [1, 1],
      scale: 3,
      angleMode: 'Follow',
      angleSteps: 16,
      angle: 30,
      randomFlip: true,
      scatter: 2,
      colorJitter: 2,
      pressureSize: true,
      minSize: 40,
      curve: 'Firm',
      pattern: 'Custom',
      patternTile: { w: 2, h: 1, m: Uint8Array.of(1, 0) },
      patternGaps: true,
    }),
    e = JSON.parse(JSON.stringify(toEntry(s)));
  assert.equal(e.v, 2);
  assert.equal(typeof e.tip.png, 'string');
  assert.ok(sameSettings(fromEntry(e), s));
  // Damaged values fall back to defaults.
  const bad = fromEntry({
    v: 2,
    size: -4,
    angleSteps: 7,
    curve: 'Wobbly',
    pattern: 'Custom',
    tip: { png: '!!' },
  });
  assert.deepEqual(
    [bad.size, bad.angleSteps, bad.curve, bad.pattern, bad.tip],
    [1, 8, 'Linear', 'None', null],
  );
  // A preset from before tips: the stamp becomes an Own colors tip, Dither the 50% pattern.
  const old = { size: 3, spacing: 4, dither: true, stroke: 'Circle', stamp: { w: 2, h: 1, data: [R, G] } },
    { brushes, changed } = migrateBrushes({ Old: old, New: e });
  assert.equal(changed, true);
  assert.equal(brushes.New, e);
  const m = fromEntry(brushes.Old);
  assert.deepEqual([m.colors, m.pattern, m.stroke, m.gap, ...m.tip.p], ['Own', '50%', 'Circle', 200, R, G]);
  assert.equal(migrateBrushes({ New: e }).changed, false);
  assert.equal(freeName({ A: 1, 'A 2': 1 }, 'A'), 'A 3');
});

test('brush sets pack every brush with its tip PNG and unpack again', () => {
  const set = { 'Mine/Leaf': BUILTIN_BRUSHES['Pixa/Leaf'], Plain: brush({ size: 4, stroke: 'Circle' }) },
    back = unpackBrushSet(packBrushSet(set));
  assert.deepEqual(Object.keys(back), ['Mine/Leaf', 'Plain']);
  assert.ok(sameSettings(back['Mine/Leaf'], set['Mine/Leaf']));
  assert.ok(sameSettings(back.Plain, set.Plain));
  assert.throws(() => unpackBrushSet(new Uint8Array([1, 2, 3])), /Not a brush set/);
});

test('every starter brush is valid and the preview draws its stroke', () => {
  for (const [name, s] of Object.entries(BUILTIN_BRUSHES)) {
    assert.ok(name.startsWith('Pixa/'));
    assert.ok(sameSettings(fromEntry(JSON.parse(JSON.stringify(toEntry(s)))), s), name);
    const p = previewStroke(s, 80, 28, R, 0xffffffff, null);
    assert.ok(
      p.some((v) => v >>> 24),
      name + ' draws',
    );
  }
  assert.deepEqual(BUILTIN_BRUSHES['Pixa/Grass'].anchor, [2, 3]);
  // With the 50% pattern only every other pixel is painted.
  const p = previewStroke(brush({ size: 6, pattern: '50%' }), 60, 30, R, 0xffffffff, null);
  assert.ok(p.every((v, i) => !(v >>> 24) || ((i % 60) + ((i / 60) | 0)) % 2 === 0));
});
