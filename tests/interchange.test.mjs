import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync, unzlibSync } from 'fflate';
import { blank, layer, pack, rgb, single } from '../src/engine.ts';
import { celId, showFrame } from '../src/animation.ts';
import { flatten } from '../src/flatten.ts';
import { crc32 } from '../src/png.ts';
import { encodeGIF, gifDelay, lzw, medianCut } from '../src/gif.ts';
import { delayFraction, encodeAPNG } from '../src/apng.ts';
import { animationFiles, encodeAnimation, frameFiles, playOrder } from '../src/animexport.ts';
import { decode, decodeFile, encode, encodeAseprite } from '../src/formats.ts';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const compose = (f) => flatten(f);

// A 4 × 3 document with two animations. Idle loops forward over two frames whose Top
// layer shares one linked cel. Walk plays ping-pong once, and its first and last frames
// share a Body cel. Translucent pixels test GIF's 1-bit transparency.
function makeDoc() {
  const d = blank('Hero', single(4, 3)),
    body = { ...d.layers[0], name: 'Body' },
    top = { ...layer('Top', 12), group: 'Fx', opacity: 80, blend: 'multiply' },
    px = (pairs) => {
      const p = new Uint32Array(12);
      for (const [i, c] of pairs) p[i] = c;
      return p;
    };
  d.layers = [body, top];
  d.active = top.id;
  d.cels = {
    red: {
      p: px([
        [0, rgb(255, 0, 0)],
        [1, rgb(10, 20, 30, 100)],
      ]),
    },
    green: {
      p: px([
        [0, rgb(0, 255, 0)],
        [2, rgb(10, 20, 30, 200)],
      ]),
    },
    shade: {
      p: px([
        [0, rgb(128, 128, 255)],
        [5, rgb(0, 0, 255)],
        [6, rgb(255, 255, 0)],
      ]),
    },
    step1: { p: px([[11, rgb(1, 2, 3)]]) },
    step2: {
      p: px([
        [10, rgb(4, 5, 6)],
        [3, rgb(7, 8, 9)],
      ]),
    },
  };
  d.animations = [
    {
      id: 'idle',
      name: 'Idle',
      direction: 'Forward',
      loop: true,
      frames: [
        { id: 'i1', duration: 100, cels: { [body.id]: 'red', [top.id]: 'shade' } },
        { id: 'i2', duration: 150, cels: { [body.id]: 'green', [top.id]: 'shade' } },
      ],
    },
    {
      id: 'walk',
      name: 'Walk',
      direction: 'Ping-pong',
      loop: false,
      frames: [
        { id: 'w1', duration: 80, cels: { [body.id]: 'step1', [top.id]: null } },
        { id: 'w2', duration: 95, cels: { [body.id]: 'step2', [top.id]: null } },
        { id: 'w3', duration: 120, cels: { [body.id]: 'step1', [top.id]: null } },
      ],
    },
  ];
  d.at = { a: 0, f: 0 };
  return showFrame(d, 0, 0);
}
const composed = (d, a, f) => flatten(showFrame(d, a, f));

// ---------------------------------------------------------------------------
// A GIF decoder for the tests, with its own LZW decoder.

let clears = 0;
function lzwDecode(data, min, count) {
  const clear = 1 << min,
    eoi = clear + 1,
    out = [];
  let size = min + 1,
    next = eoi + 1,
    prev = -1,
    pos = 0,
    ended = false,
    table = [];
  const reset = () => {
    table = Array.from({ length: clear }, (_, i) => [i]);
    size = min + 1;
    next = eoi + 1;
    prev = -1;
  };
  reset();
  while (pos + size <= data.length * 8) {
    let code = 0;
    for (let k = 0; k < size; k++, pos++) code |= ((data[pos >> 3] >> (pos & 7)) & 1) << k;
    if (code === clear) {
      clears++;
      reset();
      continue;
    }
    if (code === eoi) {
      ended = true;
      break;
    }
    let entry;
    if (code < next && table[code]) entry = table[code];
    else if (code === next && prev >= 0) entry = [...table[prev], table[prev][0]];
    else throw Error('Invalid LZW code ' + code);
    out.push(...entry);
    if (prev >= 0 && next < 4096) {
      table[next++] = [...table[prev], entry[0]];
      if (next >= 1 << size && size < 12) size++;
    }
    prev = code;
  }
  assert.ok(ended, 'LZW end code');
  assert.equal(out.length, count, 'LZW pixel count');
  return out;
}

function decodeGif(b) {
  let i = 0;
  const u8 = () => b[i++],
    u16 = () => b[i++] | (b[i++] << 8),
    text = (n) => String.fromCharCode(...b.subarray(i, (i += n))),
    blocks = () => {
      const out = [];
      for (let n = u8(); n; n = u8()) for (let k = 0; k < n; k++) out.push(u8());
      return Uint8Array.from(out);
    },
    table = (n) => Array.from({ length: n }, () => (u8() | (u8() << 8) | (u8() << 16) | 0xff000000) >>> 0);
  assert.equal(text(6), 'GIF89a');
  const w = u16(),
    h = u16(),
    packed = u8();
  i += 2;
  const global = packed & 0x80 ? table(2 << (packed & 7)) : null,
    frames = [],
    canvas = new Uint32Array(w * h);
  let loop = null,
    gce = null,
    dispose = 0;
  for (;;) {
    const t = u8();
    if (t === 0x3b) break;
    if (t === 0x21) {
      const label = u8();
      if (label === 0xff) {
        const id = text(u8()),
          data = blocks();
        if (id === 'NETSCAPE2.0') loop = data[1] | (data[2] << 8);
      } else if (label === 0xf9) {
        const data = blocks();
        gce = {
          disposal: (data[0] >> 2) & 7,
          transparent: data[0] & 1 ? data[3] : -1,
          delay: data[1] | (data[2] << 8),
        };
      } else blocks();
    } else if (t === 0x2c) {
      const x = u16(),
        y = u16(),
        fw = u16(),
        fh = u16(),
        p = u8(),
        colors = p & 0x80 ? table(2 << (p & 7)) : global,
        min = u8(),
        idx = lzwDecode(blocks(), min, fw * fh);
      if (dispose === 2) canvas.fill(0);
      for (let k = 0; k < idx.length; k++)
        if (idx[k] !== gce.transparent) canvas[(y + Math.floor(k / fw)) * w + x + (k % fw)] = colors[idx[k]];
      frames.push({ p: canvas.slice(), delay: gce.delay, disposal: gce.disposal, local: !!(p & 0x80) });
      dispose = gce.disposal;
      gce = null;
    } else throw Error('Unexpected GIF block ' + t);
  }
  return { w, h, frames, loop, global: !!global };
}
// What a GIF can show of a pixel: transparent below alpha 128, otherwise opaque.
const oneBit = (p) => Array.from(p, (v) => (v >>> 24 < 128 ? 0 : (v | 0xff000000) >>> 0));

test('GIF export writes each animation with delays, loop, direction and 1-bit transparency', () => {
  const d = makeDoc(),
    idle = encodeAnimation(d, 0, 'GIF', compose),
    gif = decodeGif(idle.bytes);
  assert.deepEqual([gif.w, gif.h], [4, 3]);
  assert.equal(gif.loop, 0, 'loops forever');
  assert.ok(gif.global, 'few colors share a global table');
  assert.deepEqual(
    gif.frames.map((f) => f.delay),
    [10, 15],
  );
  assert.deepEqual(idle.notices, []);
  gif.frames.forEach((f, i) => assert.deepEqual([...f.p], oneBit(composed(d, 0, i)), 'Idle frame ' + i));
  assert.equal(gif.frames[0].p[1], 0, 'alpha 100 is transparent');
  assert.equal(gif.frames[1].p[2], rgb(10, 20, 30), 'alpha 200 is opaque');
  // Frames with transparent pixels clear before the next one.
  assert.deepEqual(
    gif.frames.map((f) => f.disposal),
    [2, 2],
  );

  const walk = encodeAnimation(d, 1, 'GIF', compose),
    w = decodeGif(walk.bytes);
  assert.equal(w.loop, null, 'plays once without a loop extension');
  assert.deepEqual(playOrder(d.animations[1]), [0, 1, 2, 1]);
  assert.deepEqual(
    w.frames.map((f) => f.delay),
    [8, 10, 12, 10],
  );
  [0, 1, 2, 1].forEach((f, i) => assert.deepEqual([...w.frames[i].p], oneBit(composed(d, 1, f))));
  assert.equal(walk.notices.length, 1);
  assert.match(walk.notices[0], /rounded to 10 ms/);
  assert.match(walk.notices[0], /Walk/);

  const reverse = { ...d, animations: [{ ...d.animations[1], direction: 'Reverse' }] };
  assert.deepEqual(playOrder(reverse.animations[0]), [2, 1, 0]);
  assert.deepEqual(
    decodeGif(encodeAnimation(reverse, 0, 'GIF', compose).bytes).frames.map((f) => f.delay),
    [12, 10, 8],
  );
  assert.deepEqual(playOrder({ direction: 'Ping-pong', frames: [1, 2] }), [0, 1]);
  assert.equal(gifDelay(5), 2, 'at least 20 ms');
  assert.equal(gifDelay(104), 10);

  const all = animationFiles(d, 'GIF', compose, { scale: 2 });
  assert.deepEqual(Object.keys(all.files), ['Idle.gif', 'Walk.gif']);
  assert.deepEqual([decodeGif(all.files['Idle.gif']).w, decodeGif(all.files['Idle.gif']).h], [8, 6]);
});

test('GIF LZW handles code growth and table resets, and many colors are reduced', () => {
  // Random pixels fill the 4096-entry table several times.
  let seed = 7;
  const random = () => {
    // xorshift32, whose low bits are as random as its high ones.
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  for (const min of [2, 5, 8]) {
    const indices = Uint8Array.from({ length: 60000 }, (_, i) => (i % 97 < 10 ? 1 : random()) % (1 << min));
    clears = 0;
    assert.deepEqual(lzwDecode(lzw(indices, min), min, indices.length), [...indices], 'min ' + min);
    assert.ok(clears > 1, 'the table filled and restarted with min code size ' + min + ': ' + clears);
  }
  assert.deepEqual(lzwDecode(lzw(new Uint8Array([3]), 2), 2, 1), [3]);

  const w = 120,
    h = 60,
    many = new Uint32Array(w * h).map((_, i) => rgb(i % 120, (i / 120) * 4, (i * 7) % 256)),
    few = new Uint32Array(w * h).map((_, i) => (i % 3 ? rgb(255, 0, 0) : 0)),
    out = encodeGIF(
      [
        { p: many, duration: 100 },
        { p: few, duration: 100 },
      ],
      w,
      h,
      { loop: true },
    ),
    gif = decodeGif(out.bytes);
  assert.ok(!gif.global, 'too many colors for one table');
  assert.ok(gif.frames.every((f) => f.local));
  assert.equal(new Set(gif.frames[0].p).size <= 256, true);
  assert.deepEqual([...gif.frames[1].p], oneBit(few), 'a frame that fits stays exact');
  assert.equal(out.notices.length, 1);
  assert.match(out.notices[0], /median cut/);
  // Reduced colors stay close to the originals.
  let err = 0;
  gif.frames[0].p.forEach((v, i) => {
    for (const k of [0, 8, 16]) err += Math.abs(((v >>> k) & 255) - ((many[i] >>> k) & 255));
  });
  assert.ok(err / many.length < 30, 'mean error ' + err / many.length);
  const counts = new Map([...new Set(many)].map((c) => [c & 0xffffff, 1]));
  assert.deepEqual(medianCut(counts, 255), medianCut(new Map([...counts].reverse()), 255), 'deterministic');

  // A small project palette is preferred for reduction.
  const pal = encodeGIF(
      [
        { p: many, duration: 30 },
        { p: few, duration: 30 },
      ],
      w,
      h,
      {
        loop: false,
        palette: ['#000000', '#FFFFFF', '#FF0000'],
      },
    ),
    g = decodeGif(pal.bytes);
  assert.ok(new Set(g.frames[0].p).size <= 3);
  assert.match(pal.notices.at(-1), /project palette/);
});

// ---------------------------------------------------------------------------
// APNG

function readChunks(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    out = [];
  assert.deepEqual([...b.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  for (let at = 8; at < b.length;) {
    const n = v.getUint32(at),
      type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    assert.equal(v.getUint32(at + 8 + n), crc32(b, at + 4, at + 8 + n), 'CRC of ' + type);
    out.push({ type, data: b.subarray(at + 8, at + 8 + n) });
    at += n + 12;
  }
  return out;
}
function unfilter(zdata, w, h) {
  const raw = unzlibSync(zdata),
    row = w * 4,
    out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    assert.equal(raw[y * (row + 1)], 0, 'filter 0');
    out.set(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)), y * row);
  }
  return new Uint32Array(out.buffer);
}

test('APNG export numbers its chunks and keeps exact delays and alpha', () => {
  const d = makeDoc(),
    walk = encodeAnimation(d, 1, 'APNG', compose),
    chunks = readChunks(walk.bytes),
    view = (c) => new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength);
  assert.deepEqual(walk.notices, []);
  assert.deepEqual(
    chunks.map((c) => c.type),
    ['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'fcTL', 'fdAT', 'IEND'],
  );
  const actl = view(chunks[1]);
  assert.equal(actl.getUint32(0), 4, 'ping-pong frame count');
  assert.equal(actl.getUint32(4), 1, 'plays once');
  const seqs = [],
    delays = [],
    frames = [];
  for (const c of chunks) {
    const v = view(c);
    if (c.type === 'fcTL') {
      seqs.push(v.getUint32(0));
      assert.deepEqual([v.getUint32(4), v.getUint32(8), v.getUint32(12), v.getUint32(16)], [4, 3, 0, 0]);
      delays.push([v.getUint16(20), v.getUint16(22)]);
      assert.deepEqual([c.data[24], c.data[25]], [0, 0]);
    }
    if (c.type === 'fdAT') seqs.push(v.getUint32(0));
    if (c.type === 'IDAT') frames.push(unfilter(c.data, 4, 3));
    if (c.type === 'fdAT') frames.push(unfilter(c.data.subarray(4), 4, 3));
  }
  assert.deepEqual(seqs, [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(delays, [
    [2, 25],
    [19, 200],
    [3, 25],
    [19, 200],
  ]);
  [0, 1, 2, 1].forEach((f, i) => assert.deepEqual([...frames[i]], [...composed(d, 1, f)]));
  const idle = readChunks(encodeAnimation(d, 0, 'APNG', compose).bytes),
    idleFrames = idle.filter((c) => c.type === 'IDAT' || c.type === 'fdAT');
  assert.equal(view(idle[1]).getUint32(4), 0, 'loops forever');
  assert.equal(unfilter(idleFrames[0].data, 4, 3)[1], rgb(10, 20, 30, 100), 'translucent pixels stay exact');
  assert.deepEqual(delayFraction(100), [1, 10]);
  assert.deepEqual(delayFraction(65535), [13107, 200]);
  assert.throws(() => encodeAPNG([], 1, 1, { loop: true }));
});

test('frame ZIP holds one PNG per frame and animation.json', () => {
  const d = makeDoc(),
    out = frameFiles(d, compose, { scale: 2 }),
    files = Object.keys(out.files).sort();
  assert.deepEqual(files, [
    'Idle/Idle_0.png',
    'Idle/Idle_1.png',
    'Walk/Walk_0.png',
    'Walk/Walk_1.png',
    'Walk/Walk_2.png',
    'animation.json',
  ]);
  const json = JSON.parse(strFromU8(out.files['animation.json']));
  assert.deepEqual(json.size, { w: 8, h: 6 });
  assert.deepEqual(
    json.animations.map((a) => [a.name, a.direction, a.loop, a.frames.map((f) => f.duration)]),
    [
      ['Idle', 'forward', true, [100, 150]],
      ['Walk', 'pingpong', false, [80, 95, 120]],
    ],
  );
  assert.deepEqual(json.animations[1].frames[2].pivot, { x: 0.5, y: 0.5 });
  const png = readChunks(out.files['Walk/Walk_1.png']),
    p = unfilter(png.find((c) => c.type === 'IDAT').data, 8, 6);
  assert.equal(p[6 * 0 + 3 * 2], composed(d, 1, 1)[3]);
  const one = frameFiles(d, compose, { animations: [1] });
  assert.equal(Object.keys(one.files).length, 4);
});

// ---------------------------------------------------------------------------
// Aseprite

// Frames sharing a cel id, as first-use positions, so linkage compares across files.
function linkage(d) {
  return d.layers.map((l) => {
    const seen = new Map();
    return d.animations
      .flatMap((an) => an.frames)
      .map((fr) => {
        const id = celId(fr, l.id);
        if (!id) return null;
        if (!seen.has(id)) seen.set(id, seen.size);
        return seen.get(id);
      });
  });
}

test('Aseprite round trip keeps animations, durations, linked cels, layers and pixels', () => {
  const d = makeDoc(),
    { bytes, notices } = encodeAseprite(d),
    v = new DataView(bytes.buffer);
  assert.deepEqual(notices, []);
  assert.equal(v.getUint32(0, true), bytes.length);
  assert.equal(v.getUint16(6, true), 5, 'every frame of every animation');
  const back = decodeFile(bytes, 'Hero.aseprite');
  assert.deepEqual(back.notices, []);
  const e = back.doc;
  assert.deepEqual(
    e.animations.map((a) => [a.name, a.direction, a.loop, a.frames.map((f) => f.duration)]),
    d.animations.map((a) => [a.name, a.direction, a.loop, a.frames.map((f) => f.duration)]),
  );
  assert.deepEqual(linkage(e), linkage(d));
  assert.deepEqual(linkage(e), [
    [0, 1, 2, 3, 2],
    [0, 0, null, null, null],
  ]);
  assert.deepEqual(
    e.layers.map((l) => [l.name, l.opacity, l.blend, l.visible, l.group]),
    [
      ['Body', 100, 'source-over', true, undefined],
      ['Top', 80, 'multiply', true, 'Fx'],
    ],
  );
  d.animations.forEach((an, a) =>
    an.frames.forEach((_, f) => assert.deepEqual(composed(e, a, f), composed(d, a, f), an.name + ' ' + f)),
  );
  assert.deepEqual(e.palette, d.palette);
  // The materialized frame is the first frame, as in the old single-frame reader.
  assert.deepEqual(e.layers[0].p, d.cels.red.p);
  assert.deepEqual(encode(d, 'ASEPRITE'), bytes);

  // Hidden groups, locked layers, masks and pivots.
  const masked = {
    ...d,
    hidden: ['Fx'],
    layers: [{ ...d.layers[0], locked: true, mask: new Uint32Array(12).fill(0x80000000) }, d.layers[1]],
    animations: [{ ...d.animations[0], pivot: [1, 1] }, d.animations[1]],
  };
  const m = encodeAseprite(masked);
  assert.equal(m.notices.length, 2);
  const mb = decode(m.bytes, 'M.ase');
  assert.deepEqual(mb.hidden, ['Fx']);
  assert.equal(mb.layers[0].locked, true);
  assert.equal(mb.layers[0].p[0] >>> 24, 128, 'mask applied');
});

// Little-endian writers for hand-built Aseprite files.
const le = (n, k) => Array.from({ length: k }, (_, i) => (n >>> (8 * i)) & 255);
const str = (s) => [...le(Buffer.byteLength(s), 2), ...Buffer.from(s)];
const chunk = (type, body) => [...le(body.length + 6, 4), ...le(type, 2), ...body];
const aseFrame = (duration, chunks) => {
  const body = chunks.flat();
  return [
    ...le(body.length + 16, 4),
    ...le(0xf1fa, 2),
    ...le(chunks.length, 2),
    ...le(duration, 2),
    0,
    0,
    ...le(chunks.length, 4),
    ...body,
  ];
};
const aseFile = (w, h, depth, frames, transparent = 0) => {
  const body = frames.flat();
  return Uint8Array.from([
    ...le(body.length + 128, 4),
    ...le(0xa5e0, 2),
    ...le(frames.length, 2),
    ...le(w, 2),
    ...le(h, 2),
    ...le(depth, 2),
    ...le(1, 4),
    ...le(100, 2),
    ...le(0, 8),
    transparent,
    0,
    0,
    0,
    ...le(256, 2),
    1,
    1,
    ...le(0, 8),
    ...new Array(84).fill(0),
    ...body,
  ]);
};
const aseLayer = (name, { type = 0, level = 0, flags = 3, opacity = 255 } = {}) =>
  chunk(0x2004, [
    ...le(flags, 2),
    ...le(type, 2),
    ...le(level, 2),
    ...le(0, 4),
    ...le(0, 2),
    opacity,
    0,
    0,
    0,
    ...str(name),
    ...(type === 2 ? le(0, 4) : []),
  ]);
const rawCel = (li, x, y, w, h, pixels) =>
  chunk(0x2005, [
    ...le(li, 2),
    ...le(x, 2),
    ...le(y, 2),
    255,
    ...le(0, 2),
    ...le(0, 7),
    ...le(w, 2),
    ...le(h, 2),
    ...pixels,
  ]);
const linkedCel = (li, frame) =>
  chunk(0x2005, [...le(li, 2), ...le(0, 4), 255, ...le(1, 2), ...le(0, 7), ...le(frame, 2)]);

test('Aseprite import maps groups, linked cels and tags, and names what it drops', () => {
  const red = [255, 0, 0, 255],
    blue = [0, 0, 255, 255],
    file = aseFile(2, 2, 32, [
      aseFrame(70, [
        aseLayer('Base'),
        aseLayer('Tiles', { type: 2 }),
        aseLayer('G', { type: 1, flags: 2 }),
        aseLayer('Inner', { level: 1 }),
        chunk(0x2018, [
          ...le(1, 2),
          ...le(0, 8),
          ...le(0, 2),
          ...le(1, 2),
          3,
          ...le(2, 2),
          ...le(0, 10),
          ...str('Spin'),
        ]),
        chunk(0x2020, [...le(1, 4), ...str('a note')]),
        chunk(0x2020, [...le(2, 4), 1, 2, 3, 255]),
        chunk(0x2022, [
          ...le(1, 4),
          ...le(0, 4),
          ...le(0, 4),
          ...str('Hit'),
          ...le(0, 4),
          ...le(1, 4),
          ...le(0, 4),
          ...le(1, 4),
          ...le(1, 4),
        ]),
        chunk(0x2023, le(0, 12)),
        rawCel(0, 0, 0, 1, 1, red),
        rawCel(3, 1, 1, 1, 1, blue),
      ]),
      aseFrame(0, [linkedCel(0, 0), rawCel(3, 0, 1, 1, 1, blue)]),
      aseFrame(40, [rawCel(0, 1, 0, 1, 1, blue)]),
    ]),
    { doc, notices } = decodeFile(file, 'Spin.aseprite');
  assert.deepEqual(
    doc.layers.map((l) => [l.name, l.group]),
    [
      ['Base', undefined],
      ['Inner', 'G'],
    ],
  );
  assert.deepEqual(doc.hidden, ['G']);
  assert.deepEqual(
    doc.animations.map((a) => [a.name, a.direction, a.loop, a.frames.map((f) => f.duration)]),
    [
      ['Spin', 'Ping-pong', false, [70, 100]],
      ['Untagged', 'Forward', true, [40]],
    ],
  );
  assert.deepEqual(linkage(doc), [
    [0, 0, 1],
    [0, 1, null],
  ]);
  assert.equal(doc.cels[celId(doc.animations[0].frames[0], doc.layers[0].id)].p[0], rgb(255, 0, 0));
  assert.equal(doc.cels[celId(doc.animations[1].frames[0], doc.layers[0].id)].p[1], rgb(0, 0, 255));
  assert.match(notices[0], /^Aseprite import dropped /);
  for (const what of ['tilemap layer "Tiles"', 'slice "Hit"', 'a tileset', 'user data on 1 item'])
    assert.ok(notices[0].includes(what), what);
  assert.ok(notices.some((n) => /"Spin" plays Ping-pong reverse/.test(n)));

  // A nine-slice over the whole canvas becomes the sheet inset, and no tags name the animation after the file.
  const nine = aseFile(5, 5, 32, [
    aseFrame(100, [
      aseLayer('Panel'),
      chunk(0x2022, [
        ...le(1, 4),
        ...le(1, 4),
        ...le(0, 4),
        ...str('Nine'),
        ...le(0, 4),
        ...le(0, 4),
        ...le(0, 4),
        ...le(5, 4),
        ...le(5, 4),
        ...le(2, 4),
        ...le(2, 4),
        ...le(1, 4),
        ...le(1, 4),
      ]),
      rawCel(0, 0, 0, 1, 1, red),
    ]),
  ]);
  const n9 = decodeFile(nine, 'Panel.ase');
  assert.equal(n9.doc.sheet.slice, 2);
  assert.deepEqual(n9.notices, []);
  assert.deepEqual(
    n9.doc.animations.map((a) => a.name),
    ['Panel'],
  );
  // The nine-slice is written back.
  assert.equal(decode(encode(n9.doc, 'ASEPRITE'), 'P.ase').sheet.slice, 2);

  // Indexed and grayscale files convert to RGBA.
  const palette = chunk(0x2019, [
      ...le(3, 4),
      ...le(0, 4),
      ...le(2, 4),
      ...le(0, 8),
      ...[0, 0, 0, 0, 0, 255],
      ...[0, 0, 255, 0, 0, 255],
      ...[0, 0, 0, 255, 0, 255],
    ]),
    gem = decodeFile(
      aseFile(3, 1, 8, [aseFrame(100, [palette, aseLayer('Gem'), rawCel(0, 0, 0, 3, 1, [1, 0, 2])])]),
      'Gem.ase',
    );
  assert.deepEqual([...gem.doc.layers[0].p], [rgb(255, 0, 0), 0, rgb(0, 255, 0)]);
  assert.deepEqual(gem.doc.palette, ['#000000', '#FF0000', '#00FF00']);
  assert.match(gem.notices.join(' '), /Indexed colors were converted to RGBA/);
  const gray = decodeFile(
    aseFile(1, 1, 16, [aseFrame(100, [aseLayer('G'), rawCel(0, 0, 0, 1, 1, [128, 255])])]),
    'G.ase',
  );
  assert.deepEqual([...gray.doc.layers[0].p], [rgb(128, 128, 128)]);
  assert.match(gray.notices.join(' '), /Grayscale/);
  assert.throws(
    () => decode(aseFile(1, 1, 32, [aseFrame(100, [aseLayer('G', { type: 1 })])]), 'E.ase'),
    /Empty/,
  );
});

test('command line writes GIFs, a sprite sheet and frames without overwriting', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pixa-anim-cli-')),
    projects = path.join(home, 'Projects'),
    d = makeDoc();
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
    let r = run('Hero', '--gif', '--sheet', '--apng', '--frames');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Note: GIF durations in "Walk" were rounded/);
    const exports = path.join(home, 'Exports');
    assert.deepEqual(fs.readdirSync(exports).sort(), [
      'Hero_Idle.apng',
      'Hero_Idle.gif',
      'Hero_Walk.apng',
      'Hero_Walk.gif',
      'Hero_frames.zip',
      'Hero_sheet.json',
      'Hero_sheet.png',
    ]);
    const gif = decodeGif(new Uint8Array(fs.readFileSync(path.join(exports, 'Hero_Walk.gif'))));
    assert.equal(gif.frames.length, 4);
    gif.frames.forEach((f, i) => assert.deepEqual([...f.p], oneBit(composed(d, 1, [0, 1, 2, 1][i]))));
    const json = JSON.parse(fs.readFileSync(path.join(exports, 'Hero_sheet.json'), 'utf8'));
    assert.equal(json.meta.image, 'Hero_sheet.png');
    assert.deepEqual(json.meta.size, { w: 12, h: 6 });
    assert.deepEqual(
      json.meta.frameTags.map((t) => [t.name, t.from, t.to, t.direction, t.loop]),
      [
        ['Idle', 0, 1, 'forward', true],
        ['Walk', 2, 4, 'pingpong', false],
      ],
    );
    const sheet = readChunks(new Uint8Array(fs.readFileSync(path.join(exports, 'Hero_sheet.png')))),
      pixels = unfilter(sheet.find((c) => c.type === 'IDAT').data, 12, 6);
    assert.equal(pixels[3 * 12 + 4 + 3], composed(d, 1, 1)[3], 'Walk frame 2 sits in row 2, column 2');
    const zipped = unzipSync(new Uint8Array(fs.readFileSync(path.join(exports, 'Hero_frames.zip'))));
    assert.ok(zipped['Walk/Walk_2.png'] && zipped['animation.json']);

    const before = fs.readFileSync(path.join(exports, 'Hero_Idle.gif'));
    r = run('Hero', '--gif');
    assert.equal(r.status, 1);
    assert.match(r.stderr, /already exists.*--force/);
    assert.deepEqual(fs.readFileSync(path.join(exports, 'Hero_Idle.gif')), before);
    r = run('Hero', '--gif', '--force');
    assert.equal(r.status, 0, r.stderr);
    for (const dir of ['Projects', 'Trash', 'Settings']) {
      r = run('Hero', '--sheet', '--out', path.join(home, dir, 'x'));
      assert.equal(r.status, 1);
      assert.match(r.stderr, new RegExp(dir));
    }
    assert.deepEqual(fs.readdirSync(projects).sort(), [d.id + '.json', d.id + '.pixa'].sort());
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
