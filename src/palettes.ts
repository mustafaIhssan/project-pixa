// Palette file formats. Pure code without DOM or React: callers decode images to pixels.
// Colors are '#RRGGBB' strings in upper case, like doc.palette.
import { encodeRGBA } from './png.ts';

export type ImportedPalette = { colors: string[]; format: string; skipped: number; reason?: string };
export const MAX_IMAGE_COLORS = 256;

const toHex = (r: number, g: number, b: number) =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();
const rgbOf = (s: string) => {
  const n = parseInt(s.replace('#', '').slice(0, 6), 16) || 0;
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim());
const ints = (l: string) => l.split(/\s+/).slice(0, 3).map(Number);
const valid = (v: number[]) => v.length === 3 && v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255);

// True for image files that should be read as a palette image (PNG, GIF, JPEG, BMP, WebP).
export function isImage(b: Uint8Array) {
  return (
    (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') ||
    ascii(b, 0, 4) === 'GIF8' ||
    (b[0] === 0xff && b[1] === 0xd8) ||
    ascii(b, 0, 2) === 'BM' ||
    (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP')
  );
}
// Unique opaque colors in reading order, capped at 256.
export function paletteFromPixels(p: Uint32Array, cap = MAX_IMAGE_COLORS): ImportedPalette {
  const seen = new Set<number>(),
    colors: string[] = [];
  for (const v of p) {
    if (v >>> 24 !== 255) continue;
    const c = v & 0xffffff;
    if (seen.has(c)) continue;
    seen.add(c);
    if (colors.length < cap) colors.push(toHex(c & 255, (c >> 8) & 255, c >> 16));
  }
  return {
    colors,
    format: 'image',
    skipped: seen.size - colors.length,
    reason: 'colors past ' + cap + ' skipped',
  };
}
function readASE(b: Uint8Array): ImportedPalette {
  if (b.length < 12) return { colors: [], format: 'Adobe swatches', skipped: 0 };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    colors: string[] = [];
  let skipped = 0,
    o = 12;
  const blocks = v.getUint32(8);
  for (let n = 0; n < blocks && o + 6 <= b.length; n++) {
    const type = v.getUint16(o),
      size = v.getUint32(o + 2),
      start = o + 6;
    o = start + size;
    if (type !== 1 || o > b.length) continue;
    const chars = v.getUint16(start),
      at = start + 2 + chars * 2,
      model = ascii(b, at, 4),
      f = (i: number) => v.getFloat32(at + 4 + i * 4) * 255;
    if (model === 'RGB ') colors.push(toHex(f(0), f(1), f(2)));
    else if (model === 'Gray') colors.push(toHex(f(0), f(0), f(0)));
    else skipped++;
  }
  return { colors, format: 'Adobe swatches', skipped, reason: 'CMYK or Lab swatches skipped' };
}
function readRIFF(b: Uint8Array): ImportedPalette {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    colors: string[] = [];
  for (let o = 12; o + 8 <= b.length;) {
    const id = ascii(b, o, 4),
      size = v.getUint32(o + 4, true);
    if (id === 'data') {
      const count = v.getUint16(o + 10, true);
      for (let i = 0, p = o + 12; i < count && p + 4 <= b.length; i++, p += 4)
        colors.push(toHex(b[p], b[p + 1], b[p + 2]));
      break;
    }
    o += 8 + size + (size & 1);
  }
  return { colors, format: 'RIFF palette', skipped: 0 };
}
// Read GIMP .gpl, JASC-PAL or RIFF .pal, .hex, Adobe .ase, or any text with #RRGGBB values
// such as the JSON export. Images are decoded by the caller and passed to paletteFromPixels.
export function readPalette(b: Uint8Array, filename = ''): ImportedPalette {
  if (ascii(b, 0, 4) === 'ASEF') return readASE(b);
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'PAL ') return readRIFF(b);
  const text = new TextDecoder().decode(b).replace(/^﻿/, ''),
    rows = lines(text);
  if (/^GIMP Palette/i.test(rows[0])) {
    const colors = rows
      .slice(1)
      .filter((l) => l && !l.startsWith('#') && !/^(Name|Columns):/i.test(l))
      .map(ints)
      .filter(valid)
      .map((c) => toHex(c[0], c[1], c[2]));
    return { colors, format: 'GIMP palette', skipped: 0 };
  }
  if (/^JASC-PAL/i.test(rows[0])) {
    const count = parseInt(rows[2]) || Infinity,
      colors = rows
        .slice(3)
        .filter(Boolean)
        .map(ints)
        .filter(valid)
        .slice(0, count)
        .map((c) => toHex(c[0], c[1], c[2]));
    return { colors, format: 'JASC palette', skipped: 0 };
  }
  const filled = rows.filter((l) => l && !l.startsWith(';')),
    hexLine = /^#?([\da-f]{6})$/i;
  if (filled.length && (/\.hex$/i.test(filename) || filled.every((l) => hexLine.test(l))))
    return {
      colors: filled.filter((l) => hexLine.test(l)).map((l) => '#' + l.match(hexLine)[1].toUpperCase()),
      format: 'hex list',
      skipped: 0,
    };
  return {
    colors: (text.match(/#[\da-f]{6}/gi) || []).map((c) => c.toUpperCase()),
    format: 'text',
    skipped: 0,
  };
}
export const exportFormats = ['GIMP .gpl', 'JASC .pal', 'Hex .hex', 'Adobe .ase', 'PNG strip', 'JSON'];
function writeASE(colors: string[]) {
  const size = (s: string) => 2 + (s.length + 1) * 2 + 4 + 12 + 2,
    total = 12 + colors.reduce((a, c) => a + 6 + size(c), 0),
    out = new Uint8Array(total),
    v = new DataView(out.buffer);
  out.set([65, 83, 69, 70, 0, 1, 0, 0]);
  v.setUint32(8, colors.length);
  let o = 12;
  for (const c of colors) {
    v.setUint16(o, 1);
    v.setUint32(o + 2, size(c));
    o += 6;
    v.setUint16(o, c.length + 1);
    o += 2;
    for (let i = 0; i < c.length; i++, o += 2) v.setUint16(o, c.charCodeAt(i));
    o += 2;
    out.set([82, 71, 66, 32], o);
    o += 4;
    for (const x of rgbOf(c)) {
      v.setFloat32(o, x / 255);
      o += 4;
    }
    v.setUint16(o, 2);
    o += 2;
  }
  return out;
}
// Write a palette in one of exportFormats. Returns the bytes and file extension.
export function writePalette(colors: string[], format: string, name = 'Pixa') {
  const enc = (s: string) => new TextEncoder().encode(s),
    rgb = colors.map(rgbOf),
    title = name.replace(/[\r\n]+/g, ' ');
  switch (format) {
    case 'GIMP .gpl':
      return {
        ext: 'gpl',
        data: enc(
          'GIMP Palette\nName: ' +
            title +
            '\nColumns: 16\n#\n' +
            rgb
              .map((c, i) => c.map((x) => String(x).padStart(3)).join(' ') + '\t' + colors[i].slice(1) + '\n')
              .join(''),
        ),
      };
    case 'JASC .pal':
      return {
        ext: 'pal',
        data: enc(
          'JASC-PAL\r\n0100\r\n' + colors.length + '\r\n' + rgb.map((c) => c.join(' ') + '\r\n').join(''),
        ),
      };
    case 'Hex .hex':
      return { ext: 'hex', data: enc(colors.map((c) => c.slice(1).toLowerCase() + '\n').join('')) };
    case 'Adobe .ase':
      return { ext: 'ase', data: writeASE(colors) };
    case 'PNG strip':
      if (!colors.length) throw Error('The palette is empty');
      return {
        ext: 'png',
        data: encodeRGBA(
          Uint32Array.from(rgb, ([r, g, b]) => (r | (g << 8) | (b << 16) | 0xff000000) >>> 0),
          colors.length,
          1,
        ),
      };
    default:
      return { ext: 'json', data: enc(JSON.stringify(colors)) };
  }
}
