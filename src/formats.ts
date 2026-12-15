import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate';
import {
  blankPixels,
  celId,
  celOf,
  clampDuration,
  DEFAULT_DURATION,
  MAX_BYTES,
  showFrame,
  syncFrame,
  type Animation,
  type Cel,
  type Direction,
  type Frame,
} from './animation.ts';
import {
  blank,
  col,
  composite,
  hex,
  layer,
  pixels,
  rgb,
  single,
  uid,
  type Doc,
  type Layer,
} from './engine.ts';
import { ancestors, groupProps, isolated, PASS } from './groups.ts';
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
// Aseprite (.ase, .aseprite). Frames are written in row order, animation after animation,
// with one tag per animation. Pixa groups become Aseprite group layers. See FILE_FORMAT.md.
const ASE_DIRECTIONS: Direction[] = ['Forward', 'Reverse', 'Ping-pong'];
// Aseprite blend modes after the 16 shared with Photoshop.
const ASE_EXTRA_BLENDS = ['Addition', 'Subtract', 'Divide'];
const aseString = (w: Writer, s: string) => {
  const b = strToU8(s).slice(0, 65535);
  return w.num(b.length).bytes(b);
};
/** Pixels with the mask applied, as Aseprite has no layer masks. */
function baked(c: Cel) {
  if (!c.mask) return c.p;
  const m = c.mask;
  return c.p.map((v, i) => {
    const a = Math.round(((v >>> 24) * (m[i] >>> 24)) / 255);
    return a ? ((v & 0xffffff) | (a << 24)) >>> 0 : 0;
  });
}
/** Bounds [x, y, w, h] of the non-transparent pixels, or null when there are none. */
function bounds(p: Uint32Array, w: number, h: number) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (p[y * w + x] >>> 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

/**
 * Writes every frame of every animation, one tag per animation (name, range, direction
 * and repeat 0 to loop, or 1 to play once, 2 for a ping-pong pass there and back) with frame durations. Frames that share a cel
 * are written as Aseprite linked cels. Layers keep opacity, blend mode, visibility and
 * lock; groups become group layers. Masks are applied to the pixels. Returns notices for
 * what Aseprite cannot hold.
 */
export function encodeAseprite(d: Doc) {
  d = syncFrame(d);
  const anims = d.animations!,
    seq = anims.flatMap((an) => an.frames),
    notices: string[] = [],
    { w, h } = d;
  if (seq.length > 65535) throw Error('Aseprite files hold at most 65535 frames');
  if (w > 65535 || h > 65535) throw Error('Aseprite files are at most 65535 pixels wide');
  const isolatedGroups = !!d.groups && Object.values(d.groups).some(isolated);
  const chunk = (body: Writer, id: number, p: Writer) =>
    body
      .word(p.size + 6)
      .num(id)
      .bytes(p.done());
  // Layers: a group's chunk comes before its children, each with its nesting level.
  const layerChunks: Writer[] = [],
    index = new Map<string, number>();
  let open: string[] = [];
  for (const l of d.layers) {
    const chain = ancestors(l.group);
    let k = 0;
    while (k < open.length && k < chain.length && open[k] === chain[k]) k++;
    open = open.slice(0, k);
    for (; k < chain.length; k++) {
      const path = chain[k],
        g = groupProps(d.groups, path),
        pass = !isolatedGroups || g.blend === PASS;
      layerChunks.push(
        aseString(
          new Writer(true)
            .num((d.hidden.includes(path) ? 0 : 1) | 2)
            .num(1)
            .num(k)
            .pad(4)
            .num(pass ? 0 : Math.max(0, blends.indexOf(g.blend)))
            .num(pass ? 255 : Math.round(g.opacity * 2.55), 1)
            .pad(3),
          path.split('/').at(-1) || 'Group',
        ),
      );
      open.push(path);
    }
    index.set(l.id, layerChunks.length);
    layerChunks.push(
      aseString(
        new Writer(true)
          .num((l.visible ? 1 : 0) | (l.locked ? 0 : 2))
          .num(0)
          .num(chain.length)
          .pad(4)
          .num(Math.max(0, blends.indexOf(l.blend)))
          .num(Math.round(l.opacity * 2.55), 1)
          .pad(3),
        l.name,
      ),
    );
  }
  const tags = new Writer(true).num(anims.length).pad(8);
  let from = 0;
  for (const an of anims) {
    tags
      .num(from)
      .num(from + an.frames.length - 1)
      .num(Math.max(0, ASE_DIRECTIONS.indexOf(an.direction)), 1)
      // Aseprite counts a ping-pong pass each way, so playing once there and back is 2.
      .num(an.loop ? 0 : an.direction === 'Ping-pong' ? 2 : 1)
      .pad(6)
      .pad(4);
    aseString(tags, an.name);
    from += an.frames.length;
  }
  const palette = new Writer(true)
    .word(d.palette.length)
    .word(0)
    .word(d.palette.length - 1)
    .pad(8);
  for (const c of d.palette) {
    const v = col(c);
    palette
      .num(0)
      .num(v & 255, 1)
      .num((v >> 8) & 255, 1)
      .num((v >> 16) & 255, 1)
      .num(255, 1);
  }
  // Nine-slice inset of a single-cell sheet, as a nine-slice slice over the canvas.
  const s = d.sheet,
    inset = s.slice && s.cols * s.rows === 1 && s.cw === w && s.ch === h && 2 * s.slice < Math.min(w, h);
  // Cels: the first frame using a cel holds its pixels, later frames link to it.
  const first = new Map<string, number>(),
    frames: Writer[] = [];
  seq.forEach((fr, g) => {
    const body = new Writer(true);
    let n = 0;
    const add = (id: number, p: Writer) => {
      chunk(body, id, p);
      n++;
    };
    if (!g) {
      if (d.palette.length) add(0x2019, palette);
      for (const l of layerChunks) add(0x2004, l);
      add(0x2018, tags);
      if (inset) {
        const slice = new Writer(true).word(1).word(1).word(0);
        aseString(slice, 'Nine-slice')
          .word(0)
          .word(0)
          .word(0)
          .word(w)
          .word(h)
          .word(s.slice)
          .word(s.slice)
          .word(w - 2 * s.slice)
          .word(h - 2 * s.slice);
        add(0x2022, slice);
      }
    }
    for (const l of d.layers) {
      const id = celId(fr, l.id),
        c = celOf(d, id);
      if (!c) continue;
      const key = l.id + '\n' + id,
        head = new Writer(true).num(index.get(l.id)!).num(0).num(0).num(255, 1);
      if (first.has(key)) {
        const j = first.get(key)!;
        if (j >= 0) add(0x2005, head.num(1).pad(7).num(j));
        continue;
      }
      const p = baked(c),
        box = bounds(p, w, h);
      first.set(key, box ? g : -1);
      if (!box) continue;
      const [x, y, cw, ch] = box,
        crop = new Uint32Array(cw * ch);
      for (let j = 0; j < ch; j++) crop.set(p.subarray((y + j) * w + x, (y + j) * w + x + cw), j * cw);
      add(
        0x2005,
        new Writer(true)
          .num(index.get(l.id)!)
          .num(x)
          .num(y)
          .num(255, 1)
          .num(2)
          .pad(7)
          .num(cw)
          .num(ch)
          .bytes(zlibSync(new Uint8Array(crop.buffer))),
      );
    }
    frames.push(
      new Writer(true)
        .word(body.size + 16)
        .num(0xf1fa)
        .num(Math.min(n, 0xffff))
        .num(fr.duration)
        .pad(2)
        .word(n)
        .bytes(body.done()),
    );
  });
  const size = frames.reduce((a, f) => a + f.size, 128),
    grid = s.cols * s.rows > 1,
    out = new Writer(true)
      .word(size)
      .num(0xa5e0)
      .num(seq.length)
      .num(w)
      .num(h)
      .num(32)
      .word(isolatedGroups ? 3 : 1)
      .num(100)
      .pad(12)
      .num(Math.min(d.palette.length, 65535))
      .num(1, 1)
      .num(1, 1)
      .num(grid ? s.pad : 0)
      .num(grid ? s.pad : 0)
      .num(grid ? s.cw + s.gap : 16)
      .num(grid ? s.ch + s.gap : 16)
      .pad(84);
  for (const f of frames) out.bytes(f.done());
  if (anims.some((an) => an.pivot || an.frames.some((f) => f.pivot)))
    notices.push('Aseprite has no pivots, so animation and frame pivots are not kept.');
  if (d.layers.some((l) => l.mask)) notices.push('Layer masks are applied to the pixels.');
  if (d.layers.some((l) => l.clip)) notices.push('Clipping is not kept.');
  if (d.layers.some((l) => l.fx)) notices.push('Layer effects are not kept.');
  return { bytes: out.done(), notices };
}

type AseLayer = {
  type: number;
  name: string;
  layer?: Layer;
  group?: string;
  background: boolean;
};
type RawCel = {
  layer: number;
  x: number;
  y: number;
  opacity: number;
  w: number;
  h: number;
  data: Uint8Array;
};

/**
 * Reads every frame of an Aseprite file in RGBA, grayscale or indexed color (converted to
 * RGBA). Normal and group layers, raw, compressed and linked cels, frame durations and
 * tags are kept: each tag becomes an animation, frames outside every tag go into
 * "Untagged", and without tags all frames form one animation named after the file.
 * Linked cels share one Pixa cel. Tilemap layers, tilesets, user data and slices other
 * than a nine-slice over the canvas are dropped, and the notices name them.
 */
export function decodeAseprite(b: Uint8Array, name: string) {
  const r = new Reader(b, true),
    notices: string[] = [],
    dropped: string[] = [];
  r.w();
  if (r.n() !== 0xa5e0) throw Error('Invalid Aseprite header');
  const count = r.n(),
    w = r.n(),
    h = r.n(),
    depth = r.n(),
    flags = r.w(),
    speed = r.n();
  r.bytes(8);
  const clearIndex = r.n(1);
  if (![8, 16, 32].includes(depth)) throw Error('Unsupported Aseprite color depth ' + depth);
  if (depth !== 32) notices.push((depth === 8 ? 'Indexed' : 'Grayscale') + ' colors were converted to RGBA.');
  const d = blank(name, single(w, h)),
    n = w * h,
    bpp = depth / 8,
    layers: AseLayer[] = [],
    groups: (string | undefined)[] = [],
    hidden = new Set<string>(),
    settings: Record<string, { opacity: number; blend: string }> = {},
    frames: { duration: number; cels: Map<number, RawCel | number> }[] = [],
    tags: { from: number; to: number; dir: number; repeat: number; name: string }[] = [];
  let palette: number[] | null = null,
    oldPalette: number[] | null = null,
    userData = 0,
    tilesets = 0,
    zIndex = false,
    extraBlends = new Set<string>();
  r.i = 128;
  for (let f = 0; f < count; f++) {
    const start = r.i,
      size = r.w();
    if (r.n() !== 0xf1fa) throw Error('Missing frame');
    let chunks = r.n();
    const duration = r.n();
    r.bytes(2);
    chunks = r.w() || chunks;
    const frame = { duration: clampDuration(duration || speed || DEFAULT_DURATION), cels: new Map() };
    frames.push(frame);
    while (chunks--) {
      const len = r.w(),
        end = r.i + len - 4,
        id = r.n();
      if (len < 6 || end > b.length) throw Error('Invalid chunk');
      if (id === 0x2004) {
        const lf = r.n(),
          type = r.n(),
          level = r.n();
        r.bytes(4);
        const mode = r.n(),
          opacity = flags & 1 ? Math.round(r.n(1) / 2.55) : (r.n(1), 100);
        r.bytes(3);
        const title = r.text(r.n()),
          parent = level > 0 ? groups[level - 1] : undefined,
          entry: AseLayer = { type, name: title, background: !!(lf & 8), group: parent };
        groups.length = level;
        if (type === 1) {
          const path = (parent ? parent + '/' : '') + (title.replace(/\//g, '-') || 'Group');
          groups[level] = path;
          entry.group = path;
          if (!(lf & 1)) hidden.add(path);
          if (flags & 2 && (mode || opacity < 100))
            settings[path] = { opacity, blend: blends[mode] || 'source-over' };
        } else if (type === 2) dropped.push('tilemap layer "' + title + '"');
        else {
          if (mode >= blends.length)
            extraBlends.add(ASE_EXTRA_BLENDS[mode - blends.length] || 'mode ' + mode);
          const l: Layer = {
            id: uid(),
            name: title || 'Layer',
            p: blankPixels(n),
            blend: blends[mode] || 'source-over',
            opacity,
            visible: !!(lf & 1),
          };
          if (!(lf & 2)) l.locked = true;
          if (parent) l.group = parent;
          entry.layer = l;
        }
        layers.push(entry);
      } else if (id === 0x2005) {
        const li = r.n(),
          x = r.n(2, true),
          y = r.n(2, true),
          opacity = r.n(1),
          type = r.n();
        if (r.n(2, true)) zIndex = true;
        r.bytes(5);
        if (type === 1) frame.cels.set(li, r.n());
        else if (type === 0 || type === 2) {
          const cw = r.n(),
            ch = r.n();
          if (cw * ch > 16777216) throw Error('Unsupported cel');
          const data =
            type === 2
              ? unzlibSync(r.bytes(end - r.i), { out: new Uint8Array(cw * ch * bpp) })
              : r.bytes(cw * ch * bpp);
          if (data.length < cw * ch * bpp) throw Error('Truncated cel');
          frame.cels.set(li, { layer: li, x, y, opacity, w: cw, h: ch, data });
        }
      } else if (id === 0x2018) {
        let k = r.n();
        r.bytes(8);
        while (k--) {
          const from = r.n(),
            to = r.n(),
            dir = r.n(1),
            repeat = r.n();
          r.bytes(10);
          tags.push({ from, to, dir, repeat, name: r.text(r.n()) });
        }
      } else if (id === 0x2019) {
        const total = r.w(),
          lo = r.w(),
          hi = r.w();
        r.bytes(8);
        palette ??= [];
        palette.length = Math.max(palette.length, Math.min(total, 65536));
        for (let i = lo; i <= hi && i < 65536; i++) {
          const ef = r.n(),
            [R, G, B, A] = r.bytes(4);
          palette[i] = rgb(R, G, B, A);
          if (ef & 1) r.skip(2);
        }
      } else if (id === 0x0004 || id === 0x0011) {
        let packets = r.n(),
          i = 0;
        oldPalette ??= [];
        while (packets--) {
          i += r.n(1);
          let k = r.n(1) || 256;
          while (k--) {
            const [R, G, B] = r.bytes(3),
              s = id === 0x0011 ? 255 / 63 : 1;
            oldPalette[i++] = rgb(R * s, G * s, B * s);
          }
        }
      } else if (id === 0x2020) {
        const uf = r.w();
        if (uf & 5) userData++;
      } else if (id === 0x2022) {
        const keys = r.w(),
          sf = r.w();
        r.bytes(4);
        const title = r.text(r.n()),
          values: number[][] = [];
        for (let k = 0; k < keys; k++) {
          const v = [r.w(), r.w(true), r.w(true), r.w(), r.w()];
          if (sf & 1) v.push(r.w(true), r.w(true), r.w(), r.w());
          if (sf & 2) v.push(r.w(true), r.w(true));
          values.push(v.slice(1));
        }
        const [x, y, sw, sh, cx, cy, cw, ch] = values[0] || [],
          same = values.every((v) => v.join() === values[0].join()),
          fits =
            sf & 1 &&
            !d.sheet.slice &&
            same &&
            x === 0 &&
            y === 0 &&
            sw === w &&
            sh === h &&
            cx > 0 &&
            cx === cy &&
            cw === w - 2 * cx &&
            ch === h - 2 * cx;
        if (fits) {
          d.sheet = { ...d.sheet, slice: cx };
          if (sf & 2) dropped.push('the pivot of slice "' + title + '"');
        } else dropped.push('slice "' + title + '"');
      } else if (id === 0x2023) tilesets++;
      // Color profiles, external files, cel extras, masks and paths do not affect pixels.
      r.i = end;
    }
    r.i = start + size;
    if (size < 16 || r.i > b.length) throw Error('Invalid frame');
  }
  const colors = palette || oldPalette || [];
  const image = layers.filter((l) => l.layer);
  if (!image.length) throw Error('Empty Aseprite file');
  // Pixels of each cel, decoded once; linked cels share the cel id of their source.
  const cels: Record<string, Cel> = {},
    ids = new Map<string, string | null>();
  let bytes = 0;
  const pixel = (data: Uint8Array, i: number, background: boolean) => {
    if (depth === 32) return rgb(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]);
    if (depth === 16) return rgb(data[i * 2], data[i * 2], data[i * 2], data[i * 2 + 1]);
    const k = data[i];
    return k === clearIndex && !background ? 0 : (colors[k] ?? 0);
  };
  const resolve = (f: number, li: number, seen = 0): string | null => {
    const key = f + ':' + li;
    if (ids.has(key)) return ids.get(key)!;
    const c = frames[f]?.cels.get(li);
    let out: string | null = null;
    if (typeof c === 'number') out = seen < frames.length && c !== f ? resolve(c, li, seen + 1) : null;
    else if (c && layers[li]?.layer) {
      const p = new Uint32Array(n),
        bg = layers[li].background;
      let any = false;
      for (let j = 0; j < c.h; j++)
        for (let i = 0; i < c.w; i++) {
          const u = c.x + i,
            v = c.y + j;
          if (u < 0 || v < 0 || u >= w || v >= h) continue;
          const px = pixel(c.data, j * c.w + i, bg),
            a = Math.round(((px >>> 24) * c.opacity) / 255);
          if (a) {
            p[v * w + u] = ((px & 0xffffff) | (a << 24)) >>> 0;
            any = true;
          }
        }
      if (any) {
        bytes += p.byteLength;
        if (bytes > MAX_BYTES) throw Error('This Aseprite file needs more than 512 MB of frame pixels');
        out = uid();
        cels[out] = { p };
      }
    }
    ids.set(key, out);
    return out;
  };
  const refs = frames.map((_, f) => {
    const out: Record<string, string | null> = {};
    layers.forEach((l, li) => {
      if (l.layer) out[l.layer.id] = resolve(f, li);
    });
    return out;
  });
  const frameOf = (f: number): Frame => ({ id: uid(), duration: frames[f].duration, cels: { ...refs[f] } });
  const animations: Animation[] = [],
    tagged = new Set<number>();
  for (const t of tags) {
    const from = Math.min(t.from, t.to),
      to = Math.min(Math.max(t.from, t.to), frames.length - 1);
    if (from >= frames.length) continue;
    let direction = ASE_DIRECTIONS[t.dir] || 'Forward';
    if (t.dir === 3) {
      direction = 'Ping-pong';
      notices.push('Tag "' + t.name + '" plays Ping-pong reverse in Aseprite and Ping-pong here.');
    }
    const list: Frame[] = [];
    for (let f = from; f <= to; f++) {
      list.push(frameOf(f));
      tagged.add(f);
    }
    animations.push({
      id: uid(),
      name: t.name.trim() || 'Tag',
      direction,
      loop: t.repeat === 0,
      frames: list,
    });
  }
  const rest = frames.map((_, f) => f).filter((f) => !tagged.has(f));
  if (rest.length)
    animations.push({
      id: uid(),
      name: animations.length ? 'Untagged' : name.replace(/\.[^.]+$/, '') || 'Animation 1',
      direction: 'Forward',
      loop: true,
      frames: rest.map(frameOf),
    });
  if (tilesets) dropped.push(tilesets === 1 ? 'a tileset' : tilesets + ' tilesets');
  if (userData) dropped.push('user data on ' + userData + (userData === 1 ? ' item' : ' items'));
  if (dropped.length) notices.unshift('Aseprite import dropped ' + dropped.join(', ') + '.');
  if (extraBlends.size) notices.push([...extraBlends].join(', ') + ' blending is drawn as Normal.');
  if (zIndex) notices.push('Cel z-index ordering is not kept.');
  if (palette || oldPalette) {
    const hexes = colors.filter((c) => c != null).map((c) => hex(c));
    if (hexes.length) d.palette = hexes;
  }
  d.layers = image.map((l) => l.layer!);
  d.active = d.layers.at(-1)!.id;
  if (hidden.size) d.hidden = [...hidden];
  if (Object.keys(settings).length) d.groups = settings;
  d.cels = cels;
  d.animations = animations;
  d.at = { a: 0, f: 0 };
  return { doc: showFrame(d, 0, 0), notices };
}
/** Decodes a PSD or Aseprite file, with notices about anything that was not kept. */
export function decodeFile(b: Uint8Array, name: string): { doc: Doc; notices: string[] } {
  return /\.psd$/i.test(name) ? { doc: decodePSD(b, name), notices: [] } : decodeAseprite(b, name);
}
export const decode = (b: Uint8Array, name: string) => decodeFile(b, name).doc;
// merged lets callers without a DOM supply the flattened image for PSD output.
export const encode = (d: Doc, type: string, merged?: Uint32Array) =>
  type === 'PSD' ? encodePSD(d, merged) : encodeAseprite(d).bytes;
