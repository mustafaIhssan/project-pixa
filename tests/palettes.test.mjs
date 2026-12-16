import test from 'node:test';
import assert from 'node:assert/strict';
import { unzlibSync } from 'fflate';
import { crc32, encodeIndexedPNG, encodeRGBA, indexPixels } from '../src/png.ts';
import { exportFormats, isImage, paletteFromPixels, readPalette, writePalette } from '../src/palettes.ts';

const px = (r, g, b, a = 255) => (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
const palette = ['#000000', '#FF0000', '#00FF80', '#123456', '#FFFFFF'];

// Minimal PNG reader for tests: checks CRCs, inflates IDAT and removes filter-0 bytes.
function readPNG(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    chunks = {},
    order = [],
    idat = [];
  for (let o = 8; o < bytes.length;) {
    const n = v.getUint32(o),
      type = String.fromCharCode(...bytes.subarray(o + 4, o + 8)),
      data = bytes.subarray(o + 8, o + 8 + n);
    assert.equal(v.getUint32(o + 8 + n), crc32(bytes, o + 4, o + 8 + n), type + ' CRC');
    order.push(type);
    if (type === 'IDAT') idat.push(data);
    else chunks[type] = data;
    o += 12 + n;
  }
  const h = new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset),
    w = h.getUint32(0),
    hh = h.getUint32(4),
    depth = chunks.IHDR[8],
    type = chunks.IHDR[9],
    raw = unzlibSync(Uint8Array.from(idat.flatMap((d) => [...d]))),
    bpp = type === 3 ? 1 : 4,
    rows = new Uint8Array(w * hh * bpp);
  for (let y = 0; y < hh; y++) {
    assert.equal(raw[y * (w * bpp + 1)], 0, 'filter 0');
    rows.set(raw.subarray(y * (w * bpp + 1) + 1, (y + 1) * (w * bpp + 1)), y * w * bpp);
  }
  return { w, h: hh, depth, type, chunks, order, rows };
}

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('palette formats round-trip', () => {
  for (const format of exportFormats.filter((f) => f !== 'PNG strip')) {
    const { data, ext } = writePalette(palette, format, 'Test');
    const back = readPalette(data, 'test.' + ext);
    assert.deepEqual(back.colors, palette, format);
    assert.equal(back.skipped, 0, format);
  }
  const strip = readPNG(writePalette(palette, 'PNG strip').data);
  assert.equal(strip.w, palette.length);
  assert.equal(strip.h, 1);
  assert.equal(strip.type, 6);
  assert.deepEqual(
    paletteFromPixels(new Uint32Array(strip.rows.buffer)).colors,
    palette,
    'PNG strip reads back as a palette image',
  );
  assert.ok(isImage(writePalette(palette, 'PNG strip').data));
  assert.ok(!isImage(writePalette(palette, 'Adobe .ase').data));
});

test('palette readers accept common variants', () => {
  const enc = (s) => new TextEncoder().encode(s);
  const gpl = readPalette(
    enc('GIMP Palette\r\nName: x\r\nColumns: 4\r\n# comment\r\n  0   0   0\tBlack\r\n255 0 0 Red\r\n'),
  );
  assert.deepEqual(gpl.colors, ['#000000', '#FF0000']);
  const pal = readPalette(enc('JASC-PAL\n0100\n2\n1 2 3\n4 5 6\n7 8 9\n'));
  assert.deepEqual(pal.colors, ['#010203', '#040506'], 'JASC respects its count');
  assert.deepEqual(readPalette(enc('#ff0000\n00ff00\n\n')).colors, ['#FF0000', '#00FF00']);
  assert.deepEqual(readPalette(enc('["#a1b2c3", "#000000"]'), 'old.json').colors, ['#A1B2C3', '#000000']);
  // Microsoft RIFF palette.
  const riff = new Uint8Array(24 + 8);
  riff.set(new TextEncoder().encode('RIFF'), 0);
  riff.set(new TextEncoder().encode('PAL data'), 8);
  const rv = new DataView(riff.buffer);
  rv.setUint32(16, 12, true);
  rv.setUint16(20, 0x300, true);
  rv.setUint16(22, 2, true);
  riff.set([10, 20, 30, 0, 40, 50, 60, 0], 24);
  assert.deepEqual(readPalette(riff, 'x.pal').colors, ['#0A141E', '#28323C']);
});

test('ASE keeps RGB and gray entries and counts skipped CMYK and Lab', () => {
  const entry = (model, values) => {
    const name = 'c',
      size = 2 + 4 + 4 + values.length * 4 + 2,
      b = new Uint8Array(6 + size),
      v = new DataView(b.buffer);
    v.setUint16(0, 1);
    v.setUint32(2, size);
    v.setUint16(6, 2);
    v.setUint16(8, name.charCodeAt(0));
    b.set(new TextEncoder().encode(model), 12);
    values.forEach((x, i) => v.setFloat32(16 + i * 4, x));
    v.setUint16(16 + values.length * 4, 2);
    return b;
  };
  const group = new Uint8Array([0xc0, 1, 0, 0, 0, 4, 0, 1, 0, 0]),
    end = new Uint8Array([0xc0, 2, 0, 0, 0, 0]),
    blocks = [
      group,
      entry('RGB ', [1, 0.5, 0]),
      entry('CMYK', [0, 1, 1, 0]),
      entry('Gray', [0.2]),
      entry('LAB ', [50, 0, 0]),
      end,
    ],
    head = new Uint8Array(12);
  head.set(new TextEncoder().encode('ASEF'));
  new DataView(head.buffer).setUint16(4, 1);
  new DataView(head.buffer).setUint32(8, blocks.length);
  const file = Uint8Array.from([head, ...blocks].flatMap((b) => [...b]));
  const r = readPalette(file, 'x.ase');
  assert.deepEqual(r.colors, ['#FF8000', '#333333']);
  assert.equal(r.skipped, 2);
});

test('palette images give unique opaque colors in reading order, capped at 256', () => {
  const p = new Uint32Array([px(1, 2, 3), px(0, 0, 0, 0), px(9, 9, 9, 128), px(4, 5, 6), px(1, 2, 3)]);
  assert.deepEqual(paletteFromPixels(p).colors, ['#010203', '#040506']);
  const many = Uint32Array.from({ length: 300 }, (_, i) => px(i & 255, i >> 8, 7));
  const r = paletteFromPixels(many);
  assert.equal(r.colors.length, 256);
  assert.equal(r.skipped, 44);
  assert.equal(r.colors[0], '#000007');
});

test('indexed PNG keeps palette slots and appends other colors', () => {
  const w = 3,
    h = 2,
    p = new Uint32Array([
      px(0x12, 0x34, 0x56),
      px(0, 0, 0, 0),
      px(255, 0, 0),
      px(7, 7, 7),
      px(255, 0, 0, 128),
      px(0, 0, 0),
    ]);
  const png = readPNG(encodeIndexedPNG(p, w, h, palette));
  assert.equal(png.type, 3);
  assert.equal(png.depth, 8);
  assert.deepEqual(png.order, ['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);
  const plte = [...png.chunks.PLTE];
  // Palette slots first, then transparent, the extra opaque color and the translucent red.
  const expected = [
    [0, 0, 0],
    [255, 0, 0],
    [0, 255, 128],
    [0x12, 0x34, 0x56],
    [255, 255, 255],
    [0, 0, 0],
    [7, 7, 7],
    [255, 0, 0],
  ];
  assert.deepEqual(plte, expected.flat());
  assert.deepEqual([...png.chunks.tRNS], [255, 255, 255, 255, 255, 0, 255, 128]);
  assert.deepEqual([...png.rows], [3, 5, 1, 6, 7, 0]);
});

test('indexed PNG without transparency has no tRNS and a full palette is kept', () => {
  const p = new Uint32Array([px(255, 255, 255), px(255, 0, 0)]);
  const png = readPNG(encodeIndexedPNG(p, 2, 1, palette));
  assert.ok(!png.chunks.tRNS);
  assert.equal(png.chunks.PLTE.length, palette.length * 3, 'unused slots stay in place');
  assert.deepEqual([...png.rows], [4, 1]);
});

test('indexed PNG rejects more than 256 colors', () => {
  const p = Uint32Array.from({ length: 256 }, (_, i) => px(i, 1, 2));
  assert.equal(indexPixels(p, []).colors.length, 256);
  p[0] = 0;
  assert.equal(indexPixels(p, []).colors.length, 256, 'transparency counts as one entry');
  assert.throws(() => encodeIndexedPNG(p, 16, 16, ['#ABCDEF']), /at most 256 colors.*257/);
});

test('RGBA PNG stores exact pixels', () => {
  const p = new Uint32Array([px(1, 2, 3, 4), px(250, 251, 252, 253)]);
  const png = readPNG(encodeRGBA(p, 1, 2));
  assert.equal(png.type, 6);
  assert.deepEqual([...png.rows], [1, 2, 3, 4, 250, 251, 252, 253]);
});
