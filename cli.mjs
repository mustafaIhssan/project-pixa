// Command-line export without the server or a browser. Reads a .pixa file or a project
// from the workspace and writes PNG, sprite, texture atlas, sprite sheet, GIF, APNG,
// frame ZIP, tile map PNG and Tiled map files.
import fs from 'node:fs';
import path from 'node:path';
import { strToU8 } from 'fflate';
import { cell, unpack } from './src/engine.ts';
import { flatten } from './src/flatten.ts';
import { atlas, encodePng } from './src/atlas.ts';
import { spriteSheet } from './src/spritesheet.ts';
import { animationFiles, frameFiles, zip } from './src/animexport.ts';
import { mapSize, renderMap, tiledMap } from './src/tilemap.ts';

const usage = `Usage: node cli.mjs <file.pixa | project id | project name> [options]

  --png           Flattened image (default when no other output is chosen)
  --atlas         Packed texture atlas PNG and TexturePacker JSON Hash
  --json-array    Write the atlas JSON as JSON Array (implies --atlas)
  --sprites       One PNG per sheet cell
  --sheet         Sprite sheet PNG (one row per animation) and JSON with durations and tags
  --gif           One GIF per animation
  --apng          One APNG per animation
  --frames        ZIP with one PNG per frame and animation.json
  --map           Tile map PNG (tileset projects)
  --tiled         Tiled map (.tmj) and its tileset PNG (tileset projects)
  --scale N       Whole-number scale from 1 to 16 (default 1)
  --padding N     Atlas padding in pixels (default 1)
  --extrude       Repeat atlas sprite edges by 1 pixel
  --pot           Power-of-two atlas size
  --keep-empty    Keep empty cells in the atlas
  --out DIR       Output directory (default <PIXA_HOME>/Exports)
  --force         Replace existing files

Projects are looked up in PIXA_HOME (default ./Pixa).`;

function fail(message) {
  console.error('pixa export: ' + message);
  process.exit(1);
}
function parse(argv) {
  const o = { formats: new Set(), scale: 1, padding: 1, extrude: 0, pot: false, keep: false, force: false };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i].startsWith('--')) fail(flag + ' needs a value');
    return argv[i];
  };
  const whole = (v, flag, lo, hi) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi)
      fail(flag + ' must be a whole number from ' + lo + ' to ' + hi);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      console.log(usage);
      process.exit(0);
    } else if (
      [
        '--png',
        '--atlas',
        '--sprites',
        '--sheet',
        '--gif',
        '--apng',
        '--frames',
        '--map',
        '--tiled',
      ].includes(a)
    )
      o.formats.add(a.slice(2));
    else if (a === '--json-array') {
      o.array = true;
      o.formats.add('atlas');
    } else if (a === '--scale') o.scale = whole(value(++i, a), a, 1, 16);
    else if (a === '--padding') o.padding = whole(value(++i, a), a, 0, 64);
    else if (a === '--out') o.out = value(++i, a);
    else if (a === '--extrude') o.extrude = 1;
    else if (a === '--pot') o.pot = true;
    else if (a === '--keep-empty') o.keep = true;
    else if (a === '--force') o.force = true;
    else if (a.startsWith('--')) fail('Unknown option ' + a + '\n\n' + usage);
    else if (o.source != null) fail('Give one project, not "' + o.source + '" and "' + a + '"');
    else o.source = a;
  }
  if (o.source == null) fail('Choose a project\n\n' + usage);
  if (!o.formats.size) o.formats.add('png');
  return o;
}
// A .pixa path, a project ID or a project name from the gallery sidecars.
function resolve(source, home) {
  if (/\.pixa$/i.test(source) || (fs.existsSync(source) && fs.statSync(source).isFile())) {
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) fail('No such file ' + source);
    return path.resolve(source);
  }
  const dir = path.join(home, 'Projects');
  if (!fs.existsSync(dir)) fail('No workspace at ' + home + '. Set PIXA_HOME or give a .pixa file.');
  if (/^[a-f0-9]{24}$/.test(source) && fs.existsSync(path.join(dir, source + '.pixa')))
    return path.join(dir, source + '.pixa');
  const projects = [];
  for (const f of fs.readdirSync(dir).filter((f) => /^[a-f0-9]{24}\.json$/.test(f)))
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (fs.existsSync(path.join(dir, f.slice(0, -5) + '.pixa')))
        projects.push({ id: f.slice(0, -5), name: String(meta.name ?? '') });
    } catch {}
  let found = projects.filter((p) => p.name === source);
  if (!found.length) found = projects.filter((p) => p.name.toLowerCase() === source.toLowerCase());
  if (!found.length) fail('No project named or with ID "' + source + '" in ' + dir);
  if (found.length > 1)
    fail('Several projects are named "' + source + '". Use an ID: ' + found.map((p) => p.id).join(', '));
  return path.join(dir, found[0].id + '.pixa');
}
// Resolve links on the existing part of a path, so the workspace check sees real locations.
function real(p) {
  const rest = [];
  let at = path.resolve(p);
  while (!fs.existsSync(at)) {
    rest.unshift(path.basename(at));
    const up = path.dirname(at);
    if (up === at) break;
    at = up;
  }
  return path.join(fs.existsSync(at) ? fs.realpathSync(at) : at, ...rest);
}
const inside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
};
function scaled(p, w, [x, y, cw, ch], k) {
  const out = new Uint32Array(cw * k * ch * k);
  for (let Y = 0; Y < ch * k; Y++)
    for (let X = 0; X < cw * k; X++)
      out[Y * cw * k + X] = p[(y + Math.floor(Y / k)) * w + x + Math.floor(X / k)];
  return out;
}

const o = parse(process.argv.slice(2)),
  home = path.resolve(process.env.PIXA_HOME || 'Pixa');
try {
  const file = resolve(o.source, home),
    out = real(o.out ?? path.join(home, 'Exports'));
  for (const d of ['Projects', 'Backups', 'Trash', 'Settings'])
    if (inside(out, real(path.join(home, d))))
      fail('Refusing to write inside the workspace ' + d + ' folder');
  const doc = unpack(new Uint8Array(fs.readFileSync(file))),
    name = doc.name.replace(/[^\w -]/g, '_') || 'Pixa',
    k = o.scale,
    s = doc.sheet;
  if (doc.w * k * doc.h * k > 33554432 || Math.max(doc.w, doc.h) * k > 16384) fail('Reduce the export scale');
  const warned = new Set(),
    warn = (m) => {
      if (!warned.has(m)) console.warn('Warning: ' + m);
      warned.add(m);
    },
    compose = (frame) => flatten(frame, warn),
    flat = compose(doc),
    files = new Map(),
    notices = [];
  if (o.formats.has('png'))
    files.set(name + '.png', encodePng(scaled(flat, doc.w, [0, 0, doc.w, doc.h], k), doc.w * k, doc.h * k));
  if (o.formats.has('atlas')) {
    const a = atlas(
      flat,
      doc.w,
      s,
      name,
      {
        format: o.array ? 'array' : 'hash',
        padding: o.padding,
        extrude: o.extrude,
        pot: o.pot,
        dropEmpty: !o.keep,
        scale: k,
      },
      name + '_atlas.png',
    );
    files.set(name + '_atlas.png', encodePng(a.pixels, a.w, a.h));
    files.set(name + '_atlas.json', strToU8(JSON.stringify(a.data, null, 2)));
  }
  if (o.formats.has('sprites'))
    for (let i = 0; i < s.cols * s.rows; i++) {
      let n = name + '_' + String(s.names?.[i] || i + 1).replace(/[^\w -]/g, '_');
      while (files.has(n + '.png')) n += '_' + i;
      files.set(n + '.png', encodePng(scaled(flat, doc.w, cell(s, i), k), s.cw * k, s.ch * k));
    }
  if (o.formats.has('sheet')) {
    const sheet = spriteSheet(doc, compose, { name: name + '_sheet', scale: k });
    files.set(name + '_sheet.png', encodePng(sheet.pixels, sheet.w, sheet.h));
    files.set(name + '_sheet.json', strToU8(JSON.stringify(sheet.data, null, 2)));
  }
  for (const format of ['GIF', 'APNG'])
    if (o.formats.has(format.toLowerCase())) {
      const out = animationFiles(doc, format, compose, { scale: k });
      for (const [n, bytes] of Object.entries(out.files)) files.set(name + '_' + n, bytes);
      notices.push(...out.notices);
    }
  if (o.formats.has('frames'))
    files.set(name + '_frames.zip', zip(frameFiles(doc, compose, { scale: k }).files));
  if ((o.formats.has('map') || o.formats.has('tiled')) && !doc.tilemap?.on)
    fail('This project has no tile map. Turn on Tiles → Tileset in Pixa first.');
  if (o.formats.has('map')) {
    const [mw, mh] = mapSize(doc.tilemap),
      px = renderMap(flat, doc.w, doc.h, doc.tilemap);
    if (mw * k * mh * k > 33554432 || Math.max(mw, mh) * k > 16384) fail('Reduce the export scale');
    files.set(name + '_map.png', encodePng(scaled(px, mw, [0, 0, mw, mh], k), mw * k, mh * k));
  }
  if (o.formats.has('tiled')) {
    const t = tiledMap(flat, doc.w, doc.h, doc.tilemap, name, name + '_tileset.png');
    files.set(name + '.tmj', strToU8(JSON.stringify(t.map, null, 2)));
    files.set(name + '_tileset.png', encodePng(t.pixels, t.w, t.h));
    if (t.extra)
      notices.push(t.extra + ' unlinked cell looks were added as extra tiles to the exported tileset.');
  }
  // Check every target before writing anything, so a refusal leaves no partial export.
  for (const n of files.keys()) {
    const target = path.join(out, n);
    if (fs.existsSync(target) && (!o.force || !fs.lstatSync(target).isFile()))
      fail(
        target +
          ' already exists' +
          (o.force ? ' and is not a regular file' : '. Use --force to replace it.'),
      );
  }
  fs.mkdirSync(out, { recursive: true });
  for (const [n, bytes] of files) {
    fs.writeFileSync(path.join(out, n), bytes, { flag: o.force ? 'w' : 'wx' });
    console.log('Wrote ' + path.join(out, n));
  }
  for (const m of notices) console.log('Note: ' + m);
} catch (e) {
  fail(e.message);
}
