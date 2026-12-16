import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { blank, pack, single, unpack } from '../src/engine.ts';
import { ensureAnimation } from '../src/animation.ts';
import {
  border,
  bounds,
  combine,
  decode,
  encode,
  fromAlpha,
  grow,
  invert,
  resampleSaved,
  scale,
  shift,
  shrink,
  smooth,
  validSaved,
} from '../src/selection.ts';

// Masks are written as rows of '.' and '#' for readability.
const mask = (...rows) => Uint8Array.from(rows.join(''), (c) => (c === '#' ? 1 : 0));
const show = (m, w) =>
  Array.from({ length: m.length / w }, (_, y) =>
    Array.from(m.subarray(y * w, y * w + w), (v) => (v ? '#' : '.')).join(''),
  );
const dot = mask('.....', '.....', '..#..', '.....', '.....');

test('grow by square and diamond shapes', () => {
  assert.deepEqual(show(grow(dot, 5, 5, 1, 'Square'), 5), ['.....', '.###.', '.###.', '.###.', '.....']);
  assert.deepEqual(show(grow(dot, 5, 5, 1, 'Diamond'), 5), ['.....', '..#..', '.###.', '..#..', '.....']);
  assert.deepEqual(show(grow(dot, 5, 5, 2, 'Diamond'), 5), ['..#..', '.###.', '#####', '.###.', '..#..']);
  // Growth stops at the document edge.
  assert.deepEqual(show(grow(dot, 5, 5, 9, 'Square'), 5), ['#####', '#####', '#####', '#####', '#####']);
  assert.deepEqual(show(grow(new Uint8Array(25), 5, 5, 3), 5), show(new Uint8Array(25), 5));
});

test('shrink by square and diamond shapes, with the document edge as unselected', () => {
  const plus = mask('..#..', '.###.', '#####', '.###.', '..#..');
  assert.deepEqual(show(shrink(plus, 5, 5, 1, 'Diamond'), 5), ['.....', '..#..', '.###.', '..#..', '.....']);
  assert.deepEqual(show(shrink(plus, 5, 5, 1, 'Square'), 5), ['.....', '.....', '..#..', '.....', '.....']);
  const all = new Uint8Array(25).fill(1);
  assert.deepEqual(show(shrink(all, 5, 5, 1), 5), ['.....', '.###.', '.###.', '.###.', '.....']);
  assert.deepEqual(show(shrink(all, 5, 5, 2), 5), ['.....', '.....', '..#..', '.....', '.....']);
  assert.equal(shrink(all, 5, 5, 3).some(Boolean), false);
});

test('shrink undoes grow on a rectangle for both shapes', () => {
  const w = 20,
    h = 16,
    rect = new Uint8Array(w * h);
  for (let y = 5; y < 10; y++) for (let x = 6; x < 13; x++) rect[y * w + x] = 1;
  for (const shape of ['Square', 'Diamond'])
    for (const n of [1, 2, 4]) {
      const grown = grow(rect, w, h, n, shape);
      assert.notDeepEqual(grown, rect);
      assert.deepEqual(shrink(grown, w, h, n, shape), rect, shape + ' ' + n);
    }
});

test('border is a ring inside the edge', () => {
  const all = new Uint8Array(25).fill(1);
  assert.deepEqual(show(border(all, 5, 5, 1), 5), ['#####', '#...#', '#...#', '#...#', '#####']);
  assert.deepEqual(show(border(all, 5, 5, 2), 5), ['#####', '#####', '##.##', '#####', '#####']);
  const rect = mask('......', '.####.', '.####.', '.####.', '......');
  assert.deepEqual(show(border(rect, 6, 5, 1), 6), ['......', '.####.', '.#..#.', '.####.', '......']);
});

test('smooth removes spurs, specks and holes', () => {
  const m = mask(
    '#...........',
    '............',
    '..######....',
    '..##.#######',
    '..######....',
    '..######....',
    '............',
    '.........#..',
    '............',
    '...........#',
  );
  assert.deepEqual(show(smooth(m, 12, 10), 12), [
    '............',
    '............',
    '...####.....',
    '..######....',
    '..######....',
    '...####.....',
    '............',
    '............',
    '............',
    '............',
  ]);
  // A selection touching the document edge keeps that edge.
  const all = new Uint8Array(16).fill(1);
  assert.deepEqual(smooth(all, 4, 4), all);
  const half = mask('##..', '##..', '##..', '##..');
  assert.deepEqual(smooth(half, 4, 4), half);
});

test('invert, alpha, combine, shift, bounds and scale', () => {
  const a = mask('##..'),
    b = mask('.##.');
  assert.deepEqual(show(invert(a, 4), 4), ['..##']);
  assert.deepEqual(show(invert(null, 4), 4), ['####']);
  assert.deepEqual(show(fromAlpha(new Uint32Array([0, 0x01000000, 0x00ffffff, 0xff000000])), 4), ['.#.#']);
  assert.deepEqual(show(combine(a, b, 'Replace'), 4), ['.##.']);
  assert.deepEqual(show(combine(a, b, 'Add'), 4), ['###.']);
  assert.deepEqual(show(combine(a, b, 'Subtract'), 4), ['#...']);
  assert.deepEqual(show(combine(a, b, 'Intersect'), 4), ['.#..']);
  assert.deepEqual(show(combine(null, b, 'Add'), 4), ['.##.']);
  assert.deepEqual(show(combine(null, b, 'Intersect'), 4), ['....']);
  const sq = mask('##...', '##...', '.....');
  assert.deepEqual(show(shift(sq, 5, 3, 2, 1), 5), ['.....', '..##.', '..##.']);
  assert.deepEqual(show(shift(sq, 5, 3, -1, 0), 5), ['#....', '#....', '.....']);
  assert.deepEqual(shift(sq, 5, 3, 0, 9).some(Boolean), false);
  assert.deepEqual(bounds(shift(sq, 5, 3, 2, 1), 5, 3), [2, 1, 2, 2]);
  assert.equal(bounds(new Uint8Array(4), 2, 2), null);
  // Scaling keeps the bounds center and clips to the document.
  const c = mask('......', '......', '..##..', '..##..', '......', '......');
  assert.deepEqual(bounds(scale(c, 6, 6, 2, 2), 6, 6), [1, 1, 4, 4]);
  assert.equal(scale(c, 6, 6, 2, 2).filter(Boolean).length, 16);
  assert.deepEqual(bounds(scale(c, 6, 6, 5, 1), 6, 6), [0, 2, 6, 2]);
  const l = mask('##.', '#..', '...');
  assert.deepEqual(show(scale(l, 3, 3, -1, 1), 3), ['##.', '.#.', '...']);
  assert.equal(c.filter(Boolean).length, 4, 'inputs are never changed');
});

test('run-length encoding round trip and validation', () => {
  for (const m of [mask('##..#'), mask('..###'), mask('.....'), mask('#####'), mask('#.#.#')]) {
    const rle = encode(m);
    assert.equal(
      rle.reduce((a, b) => a + b),
      5,
    );
    assert.deepEqual(decode(rle, 5), m);
  }
  assert.deepEqual(encode(mask('##..#')), [0, 2, 2, 1]);
  assert.deepEqual(encode(mask('..###')), [2, 3]);
  assert.equal(decode([2, 2], 5), null);
  assert.equal(decode([2, 4], 5), null);
  assert.equal(decode([2, -1, 4], 5), null);
  assert.equal(decode([2.5, 2.5], 5), null);
  assert.equal(decode('5', 5), null);
  assert.deepEqual(decode([0, 0, 5], 5), mask('.....'));
  assert.deepEqual(
    validSaved([{ name: 'Ok', rle: [1, 4] }, { name: 'Short', rle: [1, 1] }, { rle: [5] }, 7], 5),
    [{ name: 'Ok', rle: [1, 4] }],
  );
  assert.deepEqual(validSaved(undefined, 5), []);
});

test('saved selections follow resize and crop', () => {
  const m = mask('##..', '##..');
  // Crop to the right half, then double a 2 × 2 crop.
  assert.deepEqual(
    decode(resampleSaved([{ name: 'A', rle: encode(m) }], 4, 2, [2, 0, 2, 2], 2, 2)[0].rle, 4),
    mask('..', '..'),
  );
  assert.deepEqual(
    show(decode(resampleSaved([{ name: 'A', rle: encode(m) }], 4, 2, [0, 0, 2, 2], 4, 4)[0].rle, 16), 4),
    ['####', '####', '####', '####'],
  );
  assert.equal(resampleSaved(undefined, 4, 2, [0, 0, 4, 2], 2, 1), undefined);
});

test('pack and unpack keep valid saved selections', () => {
  const d = blank('Sel', single(4, 2));
  d.selections = [
    { name: 'Left', rle: encode(mask('##..', '##..')) },
    { name: 'Empty', rle: [8] },
  ];
  assert.deepEqual(unpack(pack(d)), ensureAnimation(d));
  // Files without the field stay valid and do not gain it.
  const plain = blank('Plain', single(4, 2));
  assert.equal('selections' in unpack(pack(plain)), false);
  // Entries whose runs do not cover the canvas are dropped on open.
  const files = unzipSync(pack(d)),
    json = JSON.parse(strFromU8(files['project.json']));
  json.selections = [
    { name: 'Bad', rle: [3, 3] },
    { name: 'Good', rle: [0, 8] },
    { name: 5, rle: [8] },
  ];
  files['project.json'] = strToU8(JSON.stringify(json));
  assert.deepEqual(unpack(zipSync(files)).selections, [{ name: 'Good', rle: [0, 8] }]);
  json.selections = 'nonsense';
  files['project.json'] = strToU8(JSON.stringify(json));
  assert.equal('selections' in unpack(zipSync(files)), false);
});
