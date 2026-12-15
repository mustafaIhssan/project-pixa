import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate';
import { blank, composite, layer, pixels, rgb, single, type Doc, type Layer } from './engine.ts';
class Writer {
  le: boolean;
  parts: Uint8Array[] = [];
  size = 0;
  constructor(le = false) {
    this.le = le;
  }
  bytes(b: Uint8Array) {
    this.parts.push(b);
    this.size += b.length;
    return this;
  }
  num(v: number, n = 2) {
    let a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[this.le ? i : n - 1 - i] = v >>> (8 * i);
    return this.bytes(a);
  }
  pad(n) {
    return this.bytes(new Uint8Array(n));
  }
  word(v) {
    return this.num(v, 4);
  }
  text(s) {
    return this.bytes(strToU8(s));
  }
  done() {
    let b = new Uint8Array(this.size),
      p = 0;
    for (let a of this.parts) {
      b.set(a, p);
      p += a.length;
    }
    return b;
  }
}
class Reader {
  b: Uint8Array;
  le: boolean;
  i = 0;
  constructor(b: Uint8Array, le = false) {
    this.b = b;
    this.le = le;
  }
  bytes(n) {
    if (n < 0 || this.i + n > this.b.length) throw Error('Truncated file');
    let b = this.b.subarray(this.i, this.i + n);
    this.i += n;
    return b;
  }
  n(n = 2, sign = false) {
    let b = this.bytes(n),
      x = 0;
    for (let i = 0; i < n; i++) x = x * 256 + b[this.le ? n - 1 - i : i];
    return sign && x >= 2 ** (n * 8 - 1) ? x - 2 ** (n * 8) : x;
  }
  w(sign = false) {
    return this.n(4, sign);
  }
  text(n) {
    return strFromU8(this.bytes(n));
  }
  skip(n = 4) {
    this.bytes(this.n(n));
  }
}
const blends = [
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
];
const psd = [
  'norm',
  'mul ',
  'scrn',
  'over',
  'dark',
  'lite',
  'div ',
  'idiv',
  'hLit',
  'sLit',
  'diff',
  'smud',
  'hue ',
  'sat ',
  'colr',
  'lum ',
];
function encodePSD(d: Doc, merged?: Uint32Array) {
  let header = new Writer().text('8BPS').num(1).pad(6).num(4).word(d.h).word(d.w).num(8).num(3).pad(8);
  let info = new Writer().num(-d.layers.length),
    data = new Writer();
  function planes(p: Uint32Array, out, compression = false) {
    for (let k = 0; k < 4; k++) {
      if (compression) out.num(0);
      out.bytes(Uint8Array.from(p, (v) => v >>> (k * 8)));
    }
  }
  // Photoshop stores layer records bottom to top, the same order as Pixa.
  for (const l of d.layers) {
    info.pad(8).word(d.h).word(d.w).num(4);
    for (let i of [-1, 0, 1, 2]) info.num(i).word(2 + l.p.length);
    let title = strToU8(l.name).slice(0, 255),
      extra = new Writer()
        .pad(8)
        .num(title.length, 1)
        .bytes(title)
        .pad(3 - (title.length % 4));
    info
      .text('8BIM')
      .text(psd[blends.indexOf(l.blend)] || 'norm')
      .num(Math.round(l.opacity * 2.55), 1)
      .num(l.clip ? 1 : 0, 1)
      .num(l.visible ? 0 : 2, 1)
      .pad(1)
      .word(extra.size)
      .bytes(extra.done());
    for (let k of [3, 0, 1, 2]) data.num(0).bytes(Uint8Array.from(l.p, (v) => v >>> (k * 8)));
  }
  info.bytes(data.done());
  if (info.size % 2) info.pad(1);
  header
    .word(info.size + 8)
    .word(info.size)
    .bytes(info.done())
    .pad(4)
    .num(0);
  planes(merged || pixels(composite(d)), header);
  return header.done();
}
function decodePSD(b: Uint8Array, name: string) {
  let r = new Reader(b);
  if (r.text(4) !== '8BPS' || r.n() !== 1) throw Error('Expected PSD version 1');
  r.bytes(6);
  let channels = r.n(),
    h = r.w(),
    w = r.w();
  if (r.n() !== 8 || r.n() !== 3) throw Error('Only 8-bit RGB Photoshop files are supported');
  let d = blank(name, single(w, h));
  r.skip();
  r.skip();
  let len = r.w(),
    end = r.i + len,
    info = len ? r.w() : 0,
    n = info ? Math.abs(r.n(2, true)) : 0;
  if (n * w * h > 64000000) throw Error('Layer memory limit');
  function readPlanes(l: Layer, ids: number[], x, y, cw, ch, lengths?: number[]) {
    if (cw * ch > 33554432 || cw < 0 || ch < 0) throw Error('Unsupported PSD layer bounds');
    let type = lengths ? 0 : r.n(),
      rows = type === 1 ? Array.from({ length: ch * ids.length }, () => r.n()) : null;
    for (let a = 0; a < ids.length; a++) {
      let end = lengths ? r.i + lengths[a] : 0,
        k = ids[a],
        compression = lengths ? r.n() : type;
      if (k < -1 || k > 2) {
        if (end) r.i = end;
        continue;
      }
      let lines = compression === 1 && lengths ? Array.from({ length: ch }, () => r.n()) : rows;
      let values: Uint8Array;
      if (compression === 0) values = r.bytes(cw * ch);
      else if (compression === 1) {
        values = new Uint8Array(cw * ch);
        for (let j = 0; j < ch; j++) {
          let size = lines[lengths ? j : a * ch + j],
            stop = r.i + size,
            i = j * cw;
          while (r.i < stop) {
            let count = r.n(1, true);
            if (count >= 0) {
              values.set(r.bytes(count + 1), i);
              i += count + 1;
            } else if (count !== -128) {
              values.fill(r.n(1), i, i + 1 - count);
              i += 1 - count;
            }
          }
          if (r.i !== stop || i !== (j + 1) * cw) throw Error('Invalid RLE row');
        }
      } else if (compression === 2 && end)
        values = unzlibSync(r.bytes(end - r.i), { out: new Uint8Array(cw * ch) });
      else throw Error('Unsupported PSD compression');
      for (let j = 0; j < ch; j++)
        for (let i = 0; i < cw; i++) {
          let u = i + x,
            v = j + y;
          if (u >= 0 && u < w && v >= 0 && v < h)
            l.p[v * w + u] |= values[j * cw + i] << ((k < 0 ? 3 : k) * 8);
        }
      if (end) r.i = end;
    }
    if (!ids.includes(-1))
      for (let j = Math.max(0, y); j < Math.min(h, y + ch); j++)
        for (let i = Math.max(0, x); i < Math.min(w, x + cw); i++) l.p[j * w + i] |= 0xff000000;
  }
  if (n) {
    let meta = [];
    d.layers = [];
    for (let a = 0; a < n; a++) {
      let y = r.w(true),
        x = r.w(true),
        bottom = r.w(true),
        right = r.w(true),
        nc = r.n(),
        ids = [],
        lengths = [];
      for (let i = 0; i < nc; i++) {
        ids.push(r.n(2, true));
        lengths.push(r.w());
      }
      r.bytes(4);
      let l = layer('', w * h);
      l.blend = blends[psd.indexOf(r.text(4))] || 'source-over';
      l.opacity = Math.round(r.n(1) / 2.55);
      l.clip = !!r.n(1);
      l.visible = !(r.n(1) & 2);
      r.bytes(1);
      let extra = r.w(),
        stop = r.i + extra;
      r.skip();
      r.skip();
      l.name = r.text(r.n(1)) || 'Layer';
      r.i = stop;
      meta.push({ x, y, cw: right - x, ch: bottom - y, ids, lengths, l });
    }
    for (let m of meta) {
      readPlanes(m.l, m.ids, m.x, m.y, m.cw, m.ch, m.lengths);
      d.layers.push(m.l);
    }
    d.active = d.layers.at(-1).id;
  } else {
    r.i = end;
    readPlanes(d.layers[0], [0, 1, 2, -1].slice(0, channels), 0, 0, w, h);
  }
  return d;
}
function encodeASE(d: Doc) {
  const body = new Writer(true),
    chunk = (id, p) =>
      body
        .word(p.size + 6)
        .num(id)
        .bytes(p.done());
  for (let l of d.layers) {
    let n = strToU8(l.name);
    chunk(
      0x2004,
      new Writer(true)
        .num(l.visible ? 3 : 2)
        .num(0)
        .pad(6)
        .num(Math.max(0, blends.indexOf(l.blend)))
        .num(Math.round(l.opacity * 2.55), 1)
        .pad(3)
        .num(n.length)
        .bytes(n),
    );
  }
  d.layers.forEach((l, i) =>
    chunk(
      0x2005,
      new Writer(true)
        .num(i)
        .pad(4)
        .num(255, 1)
        .num(2)
        .pad(7)
        .num(d.w)
        .num(d.h)
        .bytes(zlibSync(new Uint8Array(l.p.buffer))),
    ),
  );
  let n = d.layers.length * 2;
  return new Writer(true)
    .word(body.size + 144)
    .num(0xa5e0)
    .num(1)
    .num(d.w)
    .num(d.h)
    .num(32)
    .word(1)
    .num(100)
    .pad(12)
    .num(256)
    .num(1, 1)
    .num(1, 1)
    .pad(4)
    .num(16)
    .num(16)
    .pad(84)
    .word(body.size + 16)
    .num(0xf1fa)
    .num(n)
    .num(100)
    .pad(2)
    .word(n)
    .bytes(body.done())
    .done();
}
function decodeASE(b: Uint8Array, name: string) {
  let r = new Reader(b, true);
  r.w();
  if (r.n() !== 0xa5e0) throw Error('Invalid Aseprite header');
  r.n();
  let w = r.n(),
    h = r.n(),
    depth = r.n(),
    flags = r.w();
  if (depth !== 32) throw Error('Convert to RGB in Aseprite before importing');
  let d = blank(name, single(w, h));
  d.layers = [];
  r.i = 132;
  if (r.n() !== 0xf1fa) throw Error('Missing frame');
  let n = r.n();
  r.bytes(4);
  n = r.w() || n;
  while (n--) {
    let len = r.w(),
      end = r.i + len - 4,
      id = r.n();
    if (len < 6 || end > b.length) throw Error('Invalid chunk');
    if (id === 0x2004) {
      if ((d.layers.length + 1) * w * h > 64000000) throw Error('Layer memory limit');
      let visible = !!(r.n() & 1);
      if (r.n() === 2) throw Error('Tilemap layers are unsupported');
      r.bytes(6);
      let blend = blends[r.n()] || 'source-over',
        opacity = r.n(1);
      r.bytes(3);
      let l = layer(r.text(r.n()), w * h);
      d.layers.push({ ...l, visible, blend, opacity: flags & 1 ? Math.round(opacity / 2.55) : 100 });
    }
    if (id === 0x2005) {
      let l = d.layers[r.n()],
        x = r.n(2, true),
        y = r.n(2, true),
        opacity = r.n(1),
        type = r.n();
      r.bytes(7);
      let cw = r.n(),
        ch = r.n();
      if (!l || cw * ch > 16777216 || ![0, 2].includes(type)) throw Error('Unsupported cel');
      let p =
        type === 2
          ? unzlibSync(r.bytes(end - r.i), { out: new Uint8Array(cw * ch * 4) })
          : r.bytes(cw * ch * 4);
      for (let j = 0; j < ch; j++)
        for (let i = 0; i < cw; i++) {
          let u = x + i,
            v = y + j,
            k = 4 * (j * cw + i);
          if (u >= 0 && v >= 0 && u < w && v < h)
            l.p[v * w + u] = rgb(p[k], p[k + 1], p[k + 2], (p[k + 3] * opacity) / 255);
        }
    }
    r.i = end;
  }
  if (!d.layers.length) throw Error('Empty Aseprite file');
  d.active = d.layers.at(-1).id;
  return d;
}
export const decode = (b: Uint8Array, name: string) =>
  /\.psd$/i.test(name) ? decodePSD(b, name) : decodeASE(b, name);
// merged lets callers without a DOM supply the flattened image for PSD output.
export const encode = (d: Doc, type: string, merged?: Uint32Array) =>
  type === 'PSD' ? encodePSD(d, merged) : encodeASE(d);
