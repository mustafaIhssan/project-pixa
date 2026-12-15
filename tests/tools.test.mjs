import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, cell, col, flood, hex, line, rgb } from '../src/engine.ts';
import { offsetPixels, outline, ramps, shade, shadeSteps, wrap, wrapFlood } from '../src/tools.ts';

const A = rgb(200, 40, 40),
  B = rgb(20, 20, 160),
  O = rgb(255, 255, 0);
// Build pixels from rows of text: '#' is A, 'o' is O, '.' is transparent.
const grid = (rows) =>
  Uint32Array.from(rows.join(''), (ch) => (ch === '#' ? A : ch === 'o' ? O : ch === 'B' ? B : 0));
const show = (p, w) =>
  Array.from({ length: p.length / w }, (_, y) =>
    Array.from(p.slice(y * w, y * w + w), (v) => (v === A ? '#' : v === O ? 'o' : v === B ? 'B' : '.')).join(
      '',
    ),
  );
// Paint a line the way the stage does with tiling on: every point wraps into the region.
function wrappedLine(p, w, r, a, b, u, v, c = A) {
  line(a, b, u, v, (x, y) => {
    [x, y] = wrap(x, y, r);
    p[y * w + x] = c;
  });
}

test('lines wrap across the document edges when tiling', () => {
  const p = new Uint32Array(16);
  wrappedLine(p, 4, [0, 0, 4, 4], 2, 1, 5, 1);
  assert.deepEqual(show(p, 4), ['....', '####', '....', '....']);
  const q = new Uint32Array(16);
  wrappedLine(q, 4, [0, 0, 4, 4], 0, 0, -2, -2);
  assert.deepEqual(show(q, 4), ['#...', '....', '..#.', '...#']);
  assert.deepEqual(wrap(-1, 4, [0, 0, 4, 4]), [3, 0]);
});

test('fill is connected across edges when tiling', () => {
  const p = grid(['.B..', '.B..', '.B..', '.B..']);
  // Without wrapping the wall at column 1 traps the fill in column 0.
  const plain = flood(p, 4, 0);
  assert.deepEqual(
    show(
      p.map((v, i) => (plain[i] ? A : v)),
      4,
    ),
    ['#B..', '#B..', '#B..', '#B..'],
  );
  const m = wrapFlood(p, 4, [0, 0, 4, 4], 0);
  assert.deepEqual(
    show(
      p.map((v, i) => (m[i] ? A : v)),
      4,
    ),
    ['#B##', '#B##', '#B##', '#B##'],
  );
  // A horizontal wall is crossed through the top and bottom edges too.
  const q = grid(['....', 'BBBB', '....', '....']);
  const n = wrapFlood(q, 4, [0, 0, 4, 4], 0);
  assert.equal(
    n.reduce((s, v) => s + v, 0),
    12,
  );
  // Fill respects the selection.
  const sel = Uint8Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 1 : 0));
  assert.equal(
    wrapFlood(p, 4, [0, 0, 4, 4], 0, 0, sel).reduce((s, v) => s + v, 0),
    4,
  );
});

test('wrapping stays inside an isolated sprite cell', () => {
  const d = blank('Cells', { cw: 4, ch: 4, cols: 2, rows: 1, gap: 0, pad: 0 }),
    r = cell(d.sheet, 1),
    p = new Uint32Array(d.w * d.h);
  assert.deepEqual(r, [4, 0, 4, 4]);
  wrappedLine(p, d.w, r, 6, 1, 9, 1);
  assert.deepEqual(show(p, d.w), ['........', '....####', '........', '........']);
  // The fill wraps around the cell and never leaks into the neighboring cell.
  const q = grid(['.....B..', '.....B..', '.....B..', '.....B..']);
  const m = wrapFlood(q, 8, r, 4);
  assert.deepEqual(
    show(
      q.map((v, i) => (m[i] ? A : v)),
      8,
    ),
    ['....#B##', '....#B##', '....#B##', '....#B##'],
  );
});

test('offset wraps pixels and twice by half is the identity', () => {
  const w = 6,
    h = 4,
    p = Uint32Array.from({ length: w * h }, (_, i) => rgb(i * 9, 255 - i, i * 3, 50 + i));
  const once = offsetPixels(p, w, [0, 0, w, h], 1, 0);
  assert.equal(once[1], p[0]);
  assert.equal(once[0], p[w - 1]);
  const half = offsetPixels(p, w, [0, 0, w, h], w / 2, h / 2);
  assert.notDeepEqual(half, p);
  assert.deepEqual(offsetPixels(half, w, [0, 0, w, h], w / 2, h / 2), p);
  assert.deepEqual(offsetPixels(p, w, [0, 0, w, h], -2, 5), offsetPixels(p, w, [0, 0, w, h], 4, 1));
  // Inside a cell only that cell moves, and the input array is never changed.
  const copy = p.slice(),
    cellOnly = offsetPixels(p, w, [3, 0, 3, 4], 1, 1);
  assert.deepEqual(p, copy);
  for (let y = 0; y < h; y++) for (let x = 0; x < 3; x++) assert.equal(cellOnly[y * w + x], p[y * w + x]);
  assert.equal(cellOnly[1 * w + 4], p[3]);
  assert.equal(cellOnly[0 * w + 3], p[3 * w + 5]);
});

test('palette ramps follow consecutive similar hues sorted by value', () => {
  const palette = ['#E00000', '#200000', '#A00000', '#600000', '#202020', '#E0E0E0', '#0000A0', '#0000E0'];
  assert.deepEqual(
    ramps(palette).map((r) => r.map((c) => hex(c))),
    [
      ['#200000', '#600000', '#A00000', '#E00000'],
      ['#202020', '#E0E0E0'],
      ['#0000A0', '#0000E0'],
    ],
  );
});

test('shading moves exactly one step and only once per stroke', () => {
  const palette = ['#200000', '#600000', '#A00000', '#E00000', '#808080', '#C0C0C0'],
    light = shadeSteps(palette, 1),
    dark = shadeSteps(palette, -1),
    half = (s) => ((col(s) & 0xffffff) | (128 << 24)) >>> 0,
    original = Uint32Array.from([half('#600000'), col('#E00000'), col('#123456'), 0, col('#200000')]),
    p = original.slice();
  // A stroke can pass over the same pixel many times. Each pass shades the original color.
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < p.length; i++) p[i] = shade(original[i], light);
  assert.equal(p[0], half('#A00000'), 'one step lighter, alpha kept');
  assert.equal(p[1], col('#E00000'), 'lightest stays');
  assert.equal(p[2], col('#123456'), 'off-ramp untouched');
  assert.equal(p[3], 0, 'transparent untouched');
  assert.equal(p[4], col('#600000'));
  // Shading the shaded result would have moved a second step.
  assert.equal(shade(p[0], light), half('#E00000'));
  assert.equal(shade(original[0], dark), half('#200000'));
  assert.equal(shade(col('#200000'), dark), col('#200000'), 'darkest stays');
  assert.equal(shade(col('#808080'), light), col('#C0C0C0'), 'neutral ramp');
  // Results are always palette entries, so indexed documents stay in-palette.
  const entries = new Set(palette.map((s) => col(s) & 0xffffff));
  for (const m of [light, dark]) for (const v of m.values()) assert(entries.has(v));
});

const shape = ['......', '.##...', '.###..', '.###..', '......', '......'];
test('outline outside with plus and square corners', () => {
  const p = grid(shape);
  assert.deepEqual(show(outline(p, 6, [0, 0, 6, 6], O, false, false), 6), [
    '.oo...',
    'o##o..',
    'o###o.',
    'o###o.',
    '.ooo..',
    '......',
  ]);
  assert.deepEqual(show(outline(p, 6, [0, 0, 6, 6], O, false, true), 6), [
    'oooo..',
    'o##oo.',
    'o###o.',
    'o###o.',
    'ooooo.',
    '......',
  ]);
  assert.deepEqual(show(p, 6), shape, 'input unchanged');
});

test('outline inside with plus and square corners, selection and region', () => {
  const p = grid(shape);
  assert.deepEqual(show(outline(p, 6, [0, 0, 6, 6], O, true, false), 6), [
    '......',
    '.oo...',
    '.o#o..',
    '.ooo..',
    '......',
    '......',
  ]);
  assert.deepEqual(show(outline(p, 6, [0, 0, 6, 6], O, true, true), 6), [
    '......',
    '.oo...',
    '.ooo..',
    '.ooo..',
    '......',
    '......',
  ]);
  // Only selected pixels change.
  const sel = Uint8Array.from({ length: 36 }, (_, i) => (i % 6 < 2 ? 1 : 0));
  assert.deepEqual(show(outline(p, 6, [0, 0, 6, 6], O, false, false, sel), 6), [
    '.o....',
    'o##...',
    'o###..',
    'o###..',
    '.o....',
    '......',
  ]);
  // Neighbors outside the region (an isolated cell) do not count as empty.
  assert.deepEqual(show(outline(p, 6, [1, 1, 3, 3], O, true, false), 6), [
    '......',
    '.#o...',
    '.##o..',
    '.###..',
    '......',
    '......',
  ]);
});
