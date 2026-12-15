import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, single, pack, unpack, rgb, channels, composite } from '../src/engine.ts';
import {
  PASS,
  plan,
  members,
  withGroup,
  repairGroups,
  editLayers,
  shiftPixels,
  isGroup,
} from '../src/groups.ts';

// A minimal 2D canvas for Node, so the real composite() runs without a browser. Pixels are
// premultiplied floats. It supports the operations composite() uses, following the W3C
// compositing formulas for source-over, multiply and screen, plus destination-in and
// source-in for clipping and effects.
class FakeImageData {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
}
const blends = {
  'source-over': (b, s) => s,
  multiply: (b, s) => b * s,
  screen: (b, s) => b + s - b * s,
};
class FakeContext {
  constructor(canvas) {
    this.canvas = canvas;
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
    this.fillStyle = '#000000';
    this.area = null;
    this.stack = [];
  }
  save() {
    this.stack.push([this.globalAlpha, this.globalCompositeOperation, this.fillStyle, this.area]);
  }
  restore() {
    [this.globalAlpha, this.globalCompositeOperation, this.fillStyle, this.area] = this.stack.pop();
  }
  beginPath() {
    this.path = null;
  }
  rect(x, y, w, h) {
    this.path = [x, y, x + w, y + h];
  }
  clip() {
    const [x, y, r, b] = this.path,
      a = this.area || [0, 0, this.canvas.width, this.canvas.height];
    this.area = [Math.max(x, a[0]), Math.max(y, a[1]), Math.min(r, a[2]), Math.min(b, a[3])];
  }
  each(f) {
    const { width: w, height: h } = this.canvas,
      [x, y, r, b] = this.area || [0, 0, w, h];
    for (let v = Math.max(0, y); v < Math.min(h, b); v++)
      for (let u = Math.max(0, x); u < Math.min(w, r); u++) f(u, v, (v * w + u) * 4);
  }
  clearRect(x, y, w, h) {
    this.each((u, v, i) => {
      if (u >= x && v >= y && u < x + w && v < y + h) this.canvas.px.fill(0, i, i + 4);
    });
  }
  // Composites one premultiplied source pixel onto the destination at index i.
  put(i, s) {
    const d = this.canvas.px,
      op = this.globalCompositeOperation,
      sa = s[3] * this.globalAlpha,
      da = d[i + 3];
    if (op === 'destination-in') {
      for (let k = 0; k < 4; k++) d[i + k] *= sa;
      return;
    }
    if (op === 'source-in') {
      for (let k = 0; k < 4; k++) d[i + k] = s[k] * this.globalAlpha * da;
      return;
    }
    const B = blends[op];
    if (!B) throw Error('Unsupported test blend ' + op);
    for (let k = 0; k < 3; k++) {
      const cs = s[3] ? s[k] / s[3] : 0,
        cb = da ? d[i + k] / da : 0,
        mixed = (1 - da) * cs + da * B(cb, cs);
      d[i + k] = sa * mixed + d[i + k] * (1 - sa);
    }
    d[i + 3] = sa + da * (1 - sa);
  }
  drawImage(src, dx, dy) {
    const { width: w } = src;
    this.each((u, v, i) => {
      const x = u - dx,
        y = v - dy,
        inside = x >= 0 && y >= 0 && x < w && y < src.height,
        j = (y * w + x) * 4;
      this.put(i, inside ? src.px.subarray(j, j + 4) : [0, 0, 0, 0]);
    });
  }
  fillRect(x, y, w, h) {
    const n = parseInt(this.fillStyle.slice(1), 16),
      s = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
    this.each((u, v, i) => {
      if (u >= x && v >= y && u < x + w && v < y + h) this.put(i, s);
    });
  }
  // Like the real API, putImageData ignores clipping and compositing.
  putImageData(img, dx, dy, sx = 0, sy = 0, sw = img.width, sh = img.height) {
    const d = this.canvas.px;
    for (let y = Math.max(0, sy); y < Math.min(img.height, sy + sh); y++)
      for (let x = Math.max(0, sx); x < Math.min(img.width, sx + sw); x++) {
        const j = (y * img.width + x) * 4,
          i = ((y + dy) * this.canvas.width + x + dx) * 4,
          a = img.data[j + 3] / 255;
        for (let k = 0; k < 3; k++) d[i + k] = (img.data[j + k] / 255) * a;
        d[i + 3] = a;
      }
  }
  getImageData(x, y, w, h) {
    const out = new Uint8ClampedArray(w * h * 4),
      d = this.canvas.px;
    for (let v = 0; v < h; v++)
      for (let u = 0; u < w; u++) {
        const i = ((y + v) * this.canvas.width + x + u) * 4,
          o = (v * w + u) * 4,
          a = d[i + 3];
        for (let k = 0; k < 3; k++) out[o + k] = Math.round(a ? (d[i + k] / a) * 255 : 0);
        out[o + 3] = Math.round(a * 255);
      }
    return new FakeImageData(out, w, h);
  }
}
class FakeCanvas {
  #w = 300;
  #h = 150;
  px = new Float64Array(300 * 150 * 4);
  ctx = new FakeContext(this);
  get width() {
    return this.#w;
  }
  set width(v) {
    this.#w = v;
    this.px = new Float64Array(this.#w * this.#h * 4);
  }
  get height() {
    return this.#h;
  }
  set height(v) {
    this.#h = v;
    this.px = new Float64Array(this.#w * this.#h * 4);
  }
  getContext() {
    return this.ctx;
  }
}
// Node runs every test file in one process, so the fake DOM exists only during a call.
function draw(...args) {
  Object.assign(globalThis, {
    ImageData: FakeImageData,
    document: { createElement: () => new FakeCanvas() },
  });
  try {
    return composite(...args);
  } finally {
    delete globalThis.ImageData;
    delete globalThis.document;
  }
}

const render = (d, target, damage) => {
  const c = draw(d, target, damage);
  return new Uint32Array(c.getContext('2d').getImageData(0, 0, d.w, d.h).data.buffer);
};
const px = (d, i = 0, target, damage) => channels(render(d, target, damage)[i]);
const fill = (n, c) => new Uint32Array(n).fill(c);
// Builds a document from bottom-to-top layer specs.
function make(w, specs, groups) {
  const d = blank('Groups', single(w, 1));
  d.layers = specs.map((s, i) => ({ ...d.layers[0], id: 'L' + i, name: 'Layer ' + i, ...s }));
  d.active = d.layers.at(-1).id;
  if (groups) d.groups = groups;
  return d;
}
const RED = rgb(255, 0, 0),
  BLUE = rgb(0, 0, 255),
  WHITE = rgb(255, 255, 255);

test('pass-through groups render exactly like ungrouped layers', () => {
  const specs = [
    { p: fill(2, rgb(40, 80, 120)) },
    { p: fill(2, rgb(200, 100, 50, 180)), group: 'a', opacity: 70 },
    { p: fill(2, rgb(90, 200, 160)), group: 'a/b', blend: 'multiply' },
    { p: new Uint32Array([RED, 0]), group: 'a/b', clip: true },
    { p: fill(2, rgb(250, 250, 10, 90)), group: 'a', blend: 'screen', opacity: 55 },
  ];
  const flat = make(
      2,
      specs.map(({ group, ...s }) => s),
    ),
    grouped = make(2, specs, { a: { opacity: 100, blend: PASS }, 'a/b': { opacity: 100, blend: PASS } });
  assert.equal(plan(grouped.layers, grouped.groups), grouped.layers, 'no isolation means the flat path');
  assert.deepEqual(render(grouped), render(flat));
  assert.deepEqual(render(make(2, specs)), render(flat), 'files without groups');
});

test('group opacity fades the group as one image, unlike per-layer opacity', () => {
  const bg = { p: fill(1, WHITE) };
  const group = make(1, [bg, { p: fill(1, RED), group: 'g' }, { p: fill(1, BLUE), group: 'g' }], {
    g: { opacity: 50, blend: PASS },
  });
  const layers = make(1, [bg, { p: fill(1, RED), opacity: 50 }, { p: fill(1, BLUE), opacity: 50 }]);
  // The blue layer hides the red one inside the group, then the group fades over white.
  assert.deepEqual(px(group), [128, 128, 255, 255]);
  // Per-layer opacity lets red show through blue.
  assert.deepEqual(px(layers), [128, 64, 191, 255]);
  // Without a background the faded group stays translucent.
  group.layers.shift();
  layers.layers.shift();
  assert.deepEqual(px(group), [0, 0, 255, 128]);
  assert.deepEqual(px(layers), [85, 0, 170, 191]);
});

test('a multiply group combines its layers normally, then multiplies the result', () => {
  const bg = { p: fill(1, rgb(128, 128, 128)) },
    a = { p: fill(1, rgb(255, 255, 0)), blend: 'multiply' },
    b = { p: fill(1, rgb(255, 0, 255)) };
  const group = make(1, [bg, { ...a, blend: 'source-over', group: 'm' }, { ...b, group: 'm' }], {
    m: { opacity: 100, blend: 'multiply' },
  });
  assert.deepEqual(px(group), [128, 0, 128, 255]);
  const each = make(1, [bg, a, { ...b, blend: 'multiply' }]);
  assert.deepEqual(px(each), [128, 0, 0, 255]);
});

test('nested groups composite inside out', () => {
  const d = make(
    1,
    [
      { p: fill(1, WHITE) },
      { p: fill(1, rgb(255, 128, 0)), group: 'outer' },
      { p: fill(1, rgb(128, 255, 255)), group: 'outer/inner' },
    ],
    { outer: { opacity: 50, blend: PASS }, 'outer/inner': { opacity: 100, blend: 'multiply' } },
  );
  const tree = plan(d.layers, d.groups);
  assert.equal(tree.length, 2);
  assert.ok(isGroup(tree[1]) && tree[1].path === 'outer');
  assert.ok(isGroup(tree[1].children[1]) && tree[1].children[1].path === 'outer/inner');
  // Inner multiplies onto orange inside outer: (128, 128, 0). Outer then fades over white.
  assert.deepEqual(px(d), [192, 192, 128, 255]);
  // An isolated parent does not isolate a pass-through child, and separate runs stay separate.
  const runs = plan([{ group: 'a' }, { group: 'a/b' }, { group: 'c' }, { group: 'a' }], {
    a: { opacity: 40, blend: PASS },
  });
  assert.deepEqual(
    runs.map((n) => (isGroup(n) ? n.children.length : 'layer')),
    [2, 'layer', 1],
  );
  // Hiding the outer group hides everything inside it.
  assert.deepEqual(px({ ...d, hidden: ['outer'] }), [255, 255, 255, 255]);
});

test('clipping inside an isolated group clips to layers of that group', () => {
  const groups = { g: { opacity: 100, blend: 'source-over' } };
  const below = make(2, [{ p: fill(2, WHITE) }, { p: fill(2, RED), group: 'g', clip: true }], groups);
  assert.deepEqual(render(below), new Uint32Array([WHITE, WHITE]), 'no base inside the group');
  const based = make(
    2,
    [
      { p: fill(2, WHITE) },
      { p: new Uint32Array([BLUE, 0]), group: 'g' },
      { p: fill(2, RED), group: 'g', clip: true },
    ],
    groups,
  );
  assert.deepEqual(render(based), new Uint32Array([RED, WHITE]));
});

test('damage updates match a full render with isolated groups', () => {
  const groups = { g: { opacity: 60, blend: 'screen' } };
  const d = make(4, [{ p: fill(4, rgb(20, 40, 60)) }, { p: fill(4, rgb(200, 10, 90)), group: 'g' }], groups);
  d.active = 'L0';
  const target = draw(d);
  const p = d.layers[1].p.slice();
  p[2] = rgb(0, 255, 0);
  const next = { ...d, layers: [d.layers[0], { ...d.layers[1], p }] };
  assert.deepEqual(render(next, target, [2, 0, 3, 1]), render(next));
});

test('group properties survive saving and are repaired on open', () => {
  const d = make(
    1,
    [
      { p: fill(1, RED), group: 'a' },
      { p: fill(1, BLUE), group: 'a/b' },
    ],
    {
      a: { opacity: 35, blend: 'multiply' },
      'a/b': { opacity: 100, blend: 'screen' },
    },
  );
  assert.deepEqual(unpack(pack(d)).groups, d.groups);
  assert.equal('groups' in unpack(pack(make(1, [{ p: fill(1, RED) }]))), false);
  assert.deepEqual(
    repairGroups({
      a: { opacity: 'x', blend: 'bogus' },
      b: null,
      c: { opacity: 150, blend: 'multiply' },
      d: { opacity: -5, blend: PASS },
    }),
    {
      a: { opacity: 100, blend: PASS },
      c: { opacity: 100, blend: 'multiply' },
      d: { opacity: 0, blend: PASS },
    },
  );
  for (const bad of [[], 'x', 7, null]) {
    const broken = unpack(pack({ ...d, groups: bad }));
    assert.equal('groups' in broken, false);
    assert.doesNotThrow(() => render(broken));
  }
  // Group paths that name Object properties are ordinary groups.
  assert.deepEqual(plan([{ group: 'constructor' }], { x: { opacity: 50, blend: PASS } }), [
    { group: 'constructor' },
  ]);
  const proto = repairGroups(JSON.parse('{"__proto__": {"opacity": 50, "blend": "multiply"}}'));
  assert.equal(Object.getPrototypeOf(proto), Object.prototype);
  assert.ok(isGroup(plan([{ group: '__proto__' }], proto)[0]));
  const named = withGroup(d, '__proto__', { blend: 'screen' });
  assert.deepEqual(Object.keys(named.groups), ['a', 'a/b', '__proto__']);
  assert.equal(Object.getPrototypeOf(named.groups), Object.prototype);
});

test('group edits, selection and multi-layer moves', () => {
  const d = make(3, [
    { p: new Uint32Array([RED, 0, 0]), group: 'a' },
    { p: new Uint32Array([BLUE, 0, 0]), group: 'a/b' },
    { p: new Uint32Array([WHITE, 0, 0]), group: 'ab', locked: true },
  ]);
  assert.deepEqual(
    members(d.layers, 'a').map((l) => l.id),
    ['L0', 'L1'],
  );
  const g = withGroup(d, 'a', { opacity: 40 });
  assert.deepEqual(g.groups, { a: { opacity: 40, blend: PASS } });
  assert.equal('groups' in withGroup(g, 'a', { opacity: 100 }), false, 'defaults are dropped');
  assert.equal(d.groups, undefined);
  const before = d.layers.map((l) => l.p);
  const moved = editLayers(d, ['L0', 'L1', 'L2'], (p) => {
    const out = p.slice();
    shiftPixels(out, p, 3, 2, 0, null, (x, y) => x >= 0 && y >= 0 && x < 3 && y < 1);
    return out;
  });
  assert.deepEqual([...moved.layers[0].p], [0, 0, RED]);
  assert.deepEqual([...moved.layers[1].p], [0, 0, BLUE]);
  assert.equal(moved.layers[2].p, before[2], 'locked layers stay');
  assert.deepEqual(
    d.layers.map((l) => l.p),
    before,
  );
  assert.deepEqual([...before[0]], [RED, 0, 0], 'committed arrays are never changed in place');
});
