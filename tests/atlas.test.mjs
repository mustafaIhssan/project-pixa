import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unzlibSync } from 'fflate';
import { blank, single, pack, rgb, cell, layer } from '../src/engine.ts';
import { atlas, encodePng, maxRects, packSizes, trim } from '../src/atlas.ts';
import { blendPixel, flatten } from '../src/flatten.ts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Decodes 8-bit RGBA PNGs, enough to verify what Pixa writes.
function decodePng(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    idat = [];
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8,
    w,
    h;
  while (at < bytes.length) {
    const n = v.getUint32(at),
      type = String.fromCharCode(...bytes.subarray(at + 4, at + 8)),
      data = bytes.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') {
      w = v.getUint32(at + 8);
      h = v.getUint32(at + 12);
      assert.deepEqual([...data.subarray(8, 13)], [8, 6, 0, 0, 0]);
    }
    if (type === 'IDAT') idat.push(...data);
    at += n + 12;
  }
  const raw = unzlibSync(new Uint8Array(idat)),
    row = w * 4,
    out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const r = raw[y * (row + 1) + 1 + x],
        a = x >= 4 ? out[y * row + x - 4] : 0,
        b = y ? out[(y - 1) * row + x] : 0,
        c = x >= 4 && y ? out[(y - 1) * row + x - 4] : 0,
        p = a + b - c,
        pa = Math.abs(p - a),
        pb = Math.abs(p - b),
        pc = Math.abs(p - c);
      out[y * row + x] = (r + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { w, h, p: new Uint32Array(out.buffer) };
}

// A 3 x 2 sheet of 8 x 8 cells with gaps and padding, three cells drawn.
function sheetDoc() {
  const d = blank('Hero', { cw: 8, ch: 8, cols: 3, rows: 2, gap: 2, pad: 1 }),
    p = d.layers[0].p,
    put = (i, x, y, c) => {
      const [cx, cy] = cell(d.sheet, i);
      p[(cy + y) * d.w + cx + x] = c;
    };
  for (let y = 2; y < 6; y++) for (let x = 3; x < 5; x++) put(0, x, y, rgb(200, 10, 10));
  put(0, 3, 2, rgb(10, 200, 10));
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) put(2, x, y, rgb(10, 10, 200, 128));
  put(4, 7, 7, rgb(255, 255, 0));
  d.sheet.names = ['idle', '', 'full'];
  d.sheet.pivot = [4, 8];
  d.sheet.slice = 2;
  return d;
}

const random = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

test('trim finds the opaque box of a cell', () => {
  const d = sheetDoc();
  assert.deepEqual(trim(d.layers[0].p, d.w, cell(d.sheet, 0)), [3, 2, 2, 4]);
  assert.deepEqual(trim(d.layers[0].p, d.w, cell(d.sheet, 2)), [0, 0, 8, 8]);
  assert.deepEqual(trim(d.layers[0].p, d.w, cell(d.sheet, 4)), [7, 7, 1, 1]);
  assert.equal(trim(d.layers[0].p, d.w, cell(d.sheet, 1)), null);
});

test('MaxRects packing has no overlaps, stays in bounds and is deterministic', () => {
  const next = random(7),
    sizes = Array.from({ length: 60 }, () => [1 + Math.floor(next() * 40), 1 + Math.floor(next() * 30)]);
  for (const [padding, pot] of [
    [0, false],
    [1, false],
    [3, true],
  ]) {
    const a = packSizes(sizes, padding, pot, 4096);
    assert.deepEqual(packSizes(sizes, padding, pot, 4096), a, 'same input, same layout');
    if (pot) assert(Number.isInteger(Math.log2(a.w)) && Number.isInteger(Math.log2(a.h)));
    const boxes = sizes.map(([w, h], i) => [...a.at[i], w, h]);
    let area = 0;
    for (const [i, [x, y, w, h]] of boxes.entries()) {
      assert(x >= 0 && y >= 0 && x + w <= a.w && y + h <= a.h, 'inside the atlas');
      area += w * h;
      for (const [u, v, s, t] of boxes.slice(i + 1))
        assert(
          x >= u + s + padding || u >= x + w + padding || y >= v + t + padding || v >= y + h + padding,
          'padding between sprites',
        );
    }
    assert(area / (a.w * a.h) > (pot ? 0.35 : 0.6), 'reasonably tight');
  }
  assert.equal(maxRects([[5, 5]], 4, 4), null);
  assert.throws(() => packSizes([[50, 50]], 0, false, 32), /do not fit/);
});

test('atlas trims, extrudes and writes TexturePacker JSON Hash and Array', () => {
  const d = sheetDoc(),
    p = d.layers[0].p,
    a = atlas(p, d.w, d.sheet, 'Hero', { extrude: 1, padding: 2 });
  assert.deepEqual(
    a.frames.map((f) => f.name),
    ['idle', 'full', 'Hero_4'],
    'empty cells dropped, names from the sheet or project and index',
  );
  assert.deepEqual(Object.keys(a.data.frames), ['idle', 'full', 'Hero_4']);
  const idle = a.data.frames.idle;
  assert.deepEqual(idle.spriteSourceSize, { x: 3, y: 2, w: 2, h: 4 });
  assert.deepEqual(idle.sourceSize, { w: 8, h: 8 });
  assert.equal(idle.trimmed, true);
  assert.equal(idle.rotated, false);
  assert.deepEqual(idle.pivot, { x: 0.5, y: 1 });
  assert.deepEqual(idle.scale9Borders, { x: 2, y: 2, w: 4, h: 4 });
  assert.equal(a.data.frames.full.trimmed, false);
  assert.deepEqual(a.data.meta, {
    app: 'Pixa',
    version: '1.0',
    image: 'Hero.png',
    format: 'RGBA8888',
    size: { w: a.w, h: a.h },
    scale: '1',
  });
  // Frame pixels match the source cell at the trim offset, and extrusion repeats edges.
  for (const f of a.frames) {
    const [cx, cy] = cell(d.sheet, f.index),
      { x, y, w, h } = a.data.frames[f.name].frame,
      { x: ox, y: oy } = a.data.frames[f.name].spriteSourceSize;
    for (let v = -1; v <= h; v++)
      for (let u = -1; u <= w; u++) {
        const su = Math.min(w - 1, Math.max(0, u)),
          sv = Math.min(h - 1, Math.max(0, v));
        assert.equal(a.pixels[(y + v) * a.w + x + u], p[(cy + oy + sv) * d.w + cx + ox + su]);
      }
  }
  assert.deepEqual(atlas(p, d.w, d.sheet, 'Hero', { extrude: 1, padding: 2 }).pixels, a.pixels);
  const arr = atlas(p, d.w, d.sheet, 'Hero', { format: 'array', dropEmpty: false, scale: 2 });
  assert(Array.isArray(arr.data.frames));
  assert.equal(arr.data.frames.length, 6);
  assert.equal(arr.data.frames[1].filename, 'Hero_1');
  assert.deepEqual(arr.data.frames[1].frame.w, 2, 'kept empty cell is one scaled transparent pixel');
  assert.deepEqual(arr.data.frames[0].spriteSourceSize, { x: 6, y: 4, w: 4, h: 8 });
  assert.deepEqual(arr.data.frames[0].sourceSize, { w: 16, h: 16 });
  const pot = atlas(p, d.w, d.sheet, 'Hero', { pot: true });
  assert.deepEqual([pot.w, pot.h].map(Math.log2).every(Number.isInteger), true);
  assert.throws(() => atlas(new Uint32Array(p.length), d.w, d.sheet, 'Hero'), /empty/);
  assert.throws(() => atlas(p, d.w, d.sheet, 'Hero', { extrude: 2 }));
  const png = decodePng(encodePng(a.pixels, a.w, a.h));
  assert.deepEqual([png.w, png.h], [a.w, a.h]);
  assert.deepEqual(png.p, a.pixels);
});

test('flatten matches canvas compositing for supported modes', () => {
  const red = rgb(255, 0, 0),
    grey = rgb(128, 128, 128);
  assert.equal(blendPixel(0, red, 1, 'source-over'), red);
  assert.equal(blendPixel(grey, red, 1, 'multiply'), rgb(128, 0, 0));
  assert.equal(blendPixel(grey, red, 1, 'screen'), rgb(255, 128, 128));
  assert.equal(blendPixel(grey, red, 1, 'darken'), rgb(128, 0, 0));
  assert.equal(blendPixel(grey, red, 1, 'lighten'), rgb(255, 128, 128));
  assert.equal(blendPixel(grey, red, 1, 'lighter'), rgb(255, 128, 128));
  assert.equal(blendPixel(rgb(0, 0, 255), red, 0.5, 'source-over'), rgb(127.5, 0, 127.5));
  assert.equal(blendPixel(0, red, 0.5, 'multiply'), rgb(255, 0, 0, 127.5));

  const d = blank('Flat', single(4, 1)),
    add = (props, px) => {
      const l = { ...layer('L', 4), ...props };
      l.p.set(px);
      d.layers.push(l);
      return l;
    };
  d.layers[0].p.set([grey, grey, grey, 0]);
  add({ blend: 'multiply' }, [red, red, red, red]);
  add({ group: 'fx/hidden' }, [red, red, red, red]);
  d.hidden = ['fx'];
  add({ opacity: 0 }, [red, red, red, red]);
  const mask = add({}, [rgb(0, 0, 255), rgb(0, 0, 255), 0, 0]);
  mask.mask = new Uint32Array([0xffffffff, 0, 0, 0]);
  add({ clip: true }, [rgb(0, 255, 0), rgb(0, 255, 0), rgb(0, 255, 0), rgb(0, 255, 0)]);
  const warnings = [];
  add({ blend: 'overlay' }, [0, 0, 0, 0]);
  const out = flatten(d, (m) => warnings.push(m));
  assert.deepEqual([...out], [rgb(0, 255, 0), rgb(128, 0, 0), rgb(128, 0, 0), red]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /overlay/);
});

test('command-line export writes PNG and atlas files without overwriting', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-cli-')),
    projects = path.join(home, 'Projects'),
    d = sheetDoc();
  try {
    fs.mkdirSync(projects);
    fs.writeFileSync(path.join(projects, d.id + '.pixa'), pack(d));
    fs.writeFileSync(path.join(projects, d.id + '.json'), JSON.stringify({ id: d.id, name: d.name }));
    const run = (...args) =>
      spawnSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], {
        cwd: home,
        env: { ...process.env, PIXA_HOME: home },
        encoding: 'utf8',
      });
    let r = run('hero', '--png', '--atlas', '--json-array', '--scale', '2');
    assert.equal(r.status, 0, r.stderr);
    const exports = path.join(home, 'Exports');
    assert.deepEqual(fs.readdirSync(exports).sort(), ['Hero.png', 'Hero_atlas.json', 'Hero_atlas.png']);
    const flat = decodePng(fs.readFileSync(path.join(exports, 'Hero.png')));
    assert.deepEqual([flat.w, flat.h], [d.w * 2, d.h * 2]);
    const [cx, cy] = cell(d.sheet, 0);
    assert.equal(flat.p[(cy + 2) * 2 * flat.w + (cx + 3) * 2], rgb(10, 200, 10));
    const json = JSON.parse(fs.readFileSync(path.join(exports, 'Hero_atlas.json'), 'utf8')),
      img = decodePng(fs.readFileSync(path.join(exports, 'Hero_atlas.png')));
    assert.deepEqual(json.meta.size, { w: img.w, h: img.h });
    assert.equal(json.meta.image, 'Hero_atlas.png');
    assert.deepEqual(
      json.frames.map((f) => f.filename),
      ['idle', 'full', 'Hero_4'],
    );
    const idle = json.frames[0];
    assert.deepEqual(idle.spriteSourceSize, { x: 6, y: 4, w: 4, h: 8 });
    assert.equal(img.p[idle.frame.y * img.w + idle.frame.x], rgb(10, 200, 10));
    assert.equal(img.p[(idle.frame.y + 7) * img.w + idle.frame.x + 3], rgb(200, 10, 10));
    const half = json.frames[1].frame;
    assert.equal(img.p[half.y * img.w + half.x], rgb(10, 10, 200, 128), 'exact translucent color');

    const before = fs.readFileSync(path.join(exports, 'Hero.png'));
    r = run(d.id, '--png');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /already exists.*--force/);
    assert.deepEqual(fs.readFileSync(path.join(exports, 'Hero.png')), before, 'unchanged without --force');
    r = run(d.id, '--png', '--force');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(decodePng(fs.readFileSync(path.join(exports, 'Hero.png'))).w, d.w);

    r = run(path.join(projects, d.id + '.pixa'), '--sprites', '--out', path.join(home, 'out'));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readdirSync(path.join(home, 'out')).length, 6);
    assert(fs.existsSync(path.join(home, 'out', 'Hero_idle.png')));
    assert(fs.existsSync(path.join(home, 'out', 'Hero_2.png')));

    for (const [args, message] of [
      [['Hero', '--out', path.join(projects, 'x')], /Projects/],
      [['Hero', '--out', path.join(home, 'Backups')], /Backups/],
      [['Nobody'], /No project/],
      [['Hero', '--scale', '0'], /scale/],
      [['Hero', '--wat'], /Unknown option/],
      [[path.join(home, 'missing.pixa')], /No such file/],
    ]) {
      r = run(...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, message);
    }
    assert.deepEqual(fs.readdirSync(projects).sort(), [d.id + '.json', d.id + '.pixa'].sort());
    assert(!fs.existsSync(path.join(home, 'Backups')));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
