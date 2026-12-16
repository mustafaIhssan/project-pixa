import { strToU8, zipSync } from 'fflate';
import { useState } from 'react';
import { filePicker, read, resize, run, transform } from './actions';
import { at, colorsIn, frameTotal, mapCels } from './animation';
import { blank, canvas, cell, col, composite, current, hex, nearest, pixels, remap, single } from './engine';
import { encodeIndexedPNG, encodeRGBA } from './png';
import { mapSize, renderMap, tiledMap } from './tilemap';
import { spriteSheet } from './spritesheet';
import {
  api,
  commit,
  doc,
  download,
  imported,
  library,
  linkTo,
  load,
  modal,
  notify,
  openDoc,
  png,
  publish,
  trash,
  ui,
  work,
} from './session';
import { isolate } from './stage';
import { B, Check, Choice, Num, Range } from './widgets';
const presets = [8, 16, 24, 32, 48, 64, 128, 256, 512, 1024, 2048]
  .map((n) => [n, n])
  .concat([
    [320, 180],
    [320, 240],
    [640, 360],
  ]);
const size = ([w, h]) => w + ' × ' + h;
export function NewProject({ sheet = false }) {
  const [s, S] = useState(sheet ? doc.sheet : JSON.parse(localStorage.pixaNew || 'null') || single(64, 64)),
    [name, N] = useState('Untitled'),
    [folder, F] = useState(''),
    [mode, M] = useState('RGBA'),
    [bg, G] = useState('Transparent'),
    [err, E] = useState('');
  const { cw, ch, cols, rows, gap, pad } = s,
    w = cw * cols + gap * (cols - 1) + pad * 2,
    h = ch * rows + gap * (rows - 1) + pad * 2;
  const names = presets.map(size),
    custom = ui.library.presets || {};
  function create() {
    try {
      let d = blank(name, s);
      if (sheet) {
        if (w !== doc.w || h !== doc.h) throw Error('Sheet must match ' + doc.w + ' × ' + doc.h);
        commit('Sheet settings', { ...doc, sheet: s });
        ui.cellGrid = true;
        ui.isolated = null;
        return modal();
      }
      d.folder = folder;
      d.indexed = mode === 'Indexed';
      if (bg !== 'Transparent') current(d).p.fill(col(bg === 'White' ? '#FFFFFF' : ui.bg));
      localStorage.pixaNew = JSON.stringify(s);
      openDoc(d);
    } catch (e) {
      E(e.message);
    }
  }
  return (
    <>
      {!sheet && (
        <>
          <input
            placeholder="Project name"
            aria-label="Project name"
            value={name}
            autoFocus
            onFocus={(e) => e.target.select()}
            onChange={(e) => N(e.target.value)}
          />
          <input value={folder} onChange={(e) => F(e.target.value)} placeholder="Gallery folder (optional)" />
        </>
      )}
      <div className="row">
        <Choice
          title="Preset"
          items={['Custom', ...names, ...Object.keys(custom)]}
          value={names.includes(size([cw, ch])) ? size([cw, ch]) : 'Custom'}
          on={(n) => {
            let v = presets[names.indexOf(n)];
            if (v) S({ ...s, cw: v[0], ch: v[1] });
            else if (custom[n]) S(custom[n]);
          }}
        />
        <B
          on={() => {
            let k = prompt('Preset name');
            if (k) library({ presets: { ...custom, [k]: s } });
          }}
        >
          Save preset
        </B>
      </div>
      {[
        ['cw', 'Width', 'ch', 'Height'],
        ['cols', 'Columns', 'rows', 'Rows'],
        ['gap', 'Spacing', 'pad', 'Padding'],
      ].map(([a, t, b, u], i) => (
        <div className="row" key={a}>
          <Num label={t} min={i === 2 ? 0 : 1} value={s[a]} on={(v) => S({ ...s, [a]: v })} />
          <span />
          <Num label={u} min={i === 2 ? 0 : 1} value={s[b]} on={(v) => S({ ...s, [b]: v })} />
        </div>
      ))}
      <svg viewBox={'0 0 ' + w + ' ' + h} width="100%" height="85" style={{ background: 'var(--bg)' }}>
        {Array.from({ length: Math.min(1024, cols * rows) }, (_, i) => {
          let [x, y, w, h] = cell(s, i);
          return (
            <rect
              key={i}
              x={x}
              y={y}
              width={w}
              height={h}
              fill="var(--tint)"
              stroke="var(--accent)"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <div className="row">
        <strong>
          {w} × {h} px
        </strong>
        <span />
        {rows * cols} sprites
      </div>
      {!sheet && (
        <div className="row">
          <Choice value={mode} items={['RGBA', 'Indexed']} on={M} />
          <Choice value={bg} items={['Transparent', 'White', 'Background color']} on={G} />
        </div>
      )}
      {err && <small>{err}</small>}
      <B cls="primary" on={create}>
        {sheet ? 'Apply boundaries' : 'Create project'}
      </B>
    </>
  );
}
export function Gallery() {
  let [filter, F] = useState(''),
    [dir, D] = useState(''),
    [files, A] = useState([]),
    [folder, G] = useState('All folders');
  return (
    <>
      <div className="row">
        <B n="Plus" cls="primary" on={() => modal('New project')}>
          New project
        </B>
        <B n="Folder" tip="Open file" on={() => filePicker()}>
          Open
        </B>
        <B on={() => run('Moonfall study')}>Moonfall study</B>
        <span />
        <B n="Settings" tip="Devices" on={() => modal('Devices')} />
      </div>
      <div className="row">
        <input placeholder="Search projects" value={filter} onChange={(e) => F(e.target.value)} />
        <Choice
          value={folder}
          items={['All folders', ...new Set(ui.projects.map((p) => p.folder).filter(Boolean))]}
          on={G}
        />
      </div>
      <div className="gallery">
        {ui.projects
          .filter(
            (p) =>
              (folder === 'All folders' || p.folder === folder) &&
              p.name.toLowerCase().includes(filter.toLowerCase()),
          )
          .map((p) => (
            <div key={p.id} className="project">
              <button
                onClick={() => {
                  if (p.id === doc?.id) {
                    if (!ui.tabs.some((t) => t.id === p.id)) ui.tabs.push(p);
                    modal();
                  } else load(p.id);
                }}
              >
                <img src={p.thumb} />
                {p.name}
                <br />
                <small>
                  {p.w} × {p.h} · {new Date(p.time).toLocaleDateString()}
                </small>
              </button>
              {ui.online && p.id !== doc?.id && (
                <B
                  n="Trash"
                  cls="trash"
                  tip={'Move ' + p.name + ' to trash'}
                  on={() => {
                    if (confirm('Move ' + p.name + ' to Pixa/Trash on the PC?')) trash(p.id);
                  }}
                />
              )}
            </div>
          ))}
      </div>
      <h3>PC folders</h3>
      <div className="row">
        {ui.info.folders.map((f) => (
          <B
            key={f.id}
            n="Folder"
            active={dir === f.id}
            on={async () => {
              D(f.id);
              A(await api('assets?dir=' + f.id));
            }}
          >
            {f.name}
          </B>
        ))}
      </div>
      {dir && !files.length && <small>No supported files here</small>}
      {files.map((f) => (
        <B
          key={f}
          on={async () => {
            let r = await api('asset?' + new URLSearchParams({ dir, name: f }), null, true);
            await read(await r.blob(), f);
          }}
        >
          {f}
        </B>
      ))}
    </>
  );
}
export function Sheet() {
  let s = doc.sheet,
    [i, J] = useState(ui.isolated || 0),
    [to, T] = useState(1),
    [name, N] = useState(s.names?.[i] || ''),
    [pivot, P] = useState(s.pivot || [0, 0]),
    [slice, S] = useState(s.slice || 0);
  let total = s.cols * s.rows;
  function copy(swap = false) {
    let [x, y, w, h] = cell(s, i),
      [u, v] = cell(s, to - 1);
    function move(p) {
      let q = p.slice();
      for (let a = 0; a < w; a++)
        for (let b = 0; b < h; b++) {
          let src = (y + b) * doc.w + x + a,
            dst = (v + b) * doc.w + u + a;
          q[dst] = p[src];
          if (swap) q[src] = p[dst];
        }
      return q;
    }
    commit('Copy cells', {
      ...doc,
      layers: doc.layers.map((l) => (l.locked ? l : { ...l, p: move(l.p), mask: l.mask && move(l.mask) })),
    });
    modal();
  }
  return (
    <>
      <B on={() => modal('Sheet layout')}>
        Set sheet layout · {s.cols} × {s.rows}
      </B>
      <Num
        label="Cell"
        min={1}
        max={total}
        value={i + 1}
        on={(v) => {
          J(v - 1);
          N(s.names?.[v - 1] || '');
        }}
      />
      <input placeholder="Cell name" value={name} onChange={(e) => N(e.target.value)} />
      <div className="row">
        <Num label="Pivot X" max={s.cw} value={pivot[0]} on={(x) => P([x, pivot[1]])} />
        <Num label="Pivot Y" max={s.ch} value={pivot[1]} on={(y) => P([pivot[0], y])} />
      </div>
      <Num label="Nine-slice inset" value={slice} max={(Math.min(s.cw, s.ch) / 2) | 0} on={S} />
      <div className="row">
        <B
          on={() => {
            let names = s.names?.slice() || [];
            names[i] = name;
            commit('Sprite settings', { ...doc, sheet: { ...s, names, pivot, slice } });
            modal();
          }}
        >
          Save settings
        </B>
        <B
          cls="primary"
          on={() => {
            modal();
            isolate(i);
          }}
        >
          Isolate cell
        </B>
      </div>
      <div className="row">
        <Num label="To cell" min={1} max={total} value={to} on={T} />
        <B on={() => copy()}>Copy</B>
        <B on={() => copy(true)}>Swap</B>
      </div>
    </>
  );
}
export function Geometry() {
  let [w, W] = useState(doc.w),
    [h, H] = useState(doc.h),
    [sx, X] = useState(100),
    [sy, Y] = useState(100),
    [dx, U] = useState(0),
    [dy, V] = useState(0),
    [a, A] = useState(0);
  return (
    <>
      {ui.modal === 'Resize' ? (
        <>
          <Num label="Width" value={w} min={1} on={W} />
          <Num label="Height" value={h} min={1} on={H} />
          <small>Nearest neighbor · resets sheet layout</small>
          <B cls="primary" on={() => resize(w, h)}>
            Resize
          </B>
        </>
      ) : (
        <>
          <Num label="Horizontal scale %" min={-2000} value={sx} on={X} />
          <Num label="Vertical scale %" min={-2000} value={sy} on={Y} />
          <Num label="Offset X" min={-8192} value={dx} on={U} />
          <Num label="Offset Y" min={-8192} value={dy} on={V} />
          <Range label="Rotation" min={-180} max={180} value={a} on={A} />
          <B
            cls="primary"
            on={() => {
              transform(sx / 100, sy / 100, a, dx, dy);
              modal();
            }}
          >
            Apply
          </B>
        </>
      )}
    </>
  );
}
export function Mode() {
  // Converting to indexed maps the colors of every frame.
  let p = doc.palette.map(col),
    map = Object.fromEntries(colorsIn(doc).map(({ c }) => [c, hex(nearest(col(c), p))])),
    next = {
      ...(doc.indexed ? doc : mapCels(doc, (c) => ({ ...c, p: remap(c.p, map) }))),
      indexed: !doc.indexed,
    };
  return (
    <>
      <div className="row">
        {[doc, next].map((d) => (
          <img key={String(d.indexed)} width="45%" src={composite(d).toDataURL()} />
        ))}
      </div>
      <p>
        {doc.indexed
          ? 'Convert to unrestricted RGBA.'
          : 'Map to ' +
            p.length +
            ' palette entries. ' +
            Object.entries(map).filter(([k, v]) => k !== v).length +
            ' colors will change.'}
      </p>
      <B
        cls="primary"
        on={() => {
          commit('Color mode', next);
          modal();
        }}
      >
        Convert
      </B>
    </>
  );
}
export function Linked() {
  let [name, N] = useState(ui.link?.name || doc.name + '.png'),
    [dir, D] = useState(ui.link?.dir || '0');
  return (
    <>
      <label>
        Destination
        <select value={dir} onChange={(e) => D(e.target.value)}>
          {ui.info.folders
            .filter((f) => f.write)
            .map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
        </select>
      </label>
      <input value={name} onChange={(e) => N(e.target.value)} />
      <small>
        Writes after {ui.opts.export} seconds of inactivity. Existing files require review. Links are specific
        to this device.
      </small>
      {ui.link && (
        <B
          on={() => {
            linkTo(null);
            modal();
          }}
        >
          Unlink
        </B>
      )}
      <B
        cls="primary"
        on={() => {
          if (!/^[^<>:"/\\|?*]+\.png$/i.test(name)) return notify('Choose a valid PNG filename');
          linkTo({ name, dir, rev: ui.link?.dir === dir && ui.link?.name === name ? ui.link.rev : '' });
          modal();
          publish();
        }}
      >
        Link and export
      </B>
    </>
  );
}
export function Conflict() {
  let { canvas: c, rev } = ui.conflict;
  if (ui.conflict.deleted)
    return (
      <>
        <p>The linked file was deleted. Export is paused.</p>
        <B
          on={() => {
            linkTo(null);
            modal();
          }}
        >
          Unlink
        </B>
        <B
          on={() => {
            linkTo({ ...ui.link, rev: '' });
            modal();
            publish();
          }}
        >
          Recreate PNG
        </B>
      </>
    );
  return (
    <>
      <div className="row">
        <img width="45%" src={composite(doc).toDataURL()} />
        <img width="45%" src={c.toDataURL()} />
      </div>
      <p>Current artwork on the left. The linked PNG changed on disk. Automatic export is paused.</p>
      <B
        on={() => {
          linkTo({ ...ui.link, rev });
          modal();
          publish();
        }}
      >
        Keep current and overwrite PNG
      </B>
      <B
        on={() => {
          linkTo({ ...ui.link, rev });
          modal();
          imported(c, 'External PNG');
        }}
      >
        Import as layer
      </B>
      <B
        on={() => {
          linkTo(null);
          modal();
          readBlob();
        }}
      >
        Open external as new project
      </B>
      <B
        on={() => {
          linkTo({ ...ui.link, name: ui.link.name.slice(0, -4) + '-copy.png', rev: '' });
          modal();
          publish();
        }}
      >
        Save both
      </B>
    </>
  );
  async function readBlob() {
    await read(await png(c), 'External.png');
  }
}
export function Export() {
  let [type, T] = useState('PNG'),
    [scale, S] = useState('1'),
    [pattern, P] = useState('{name}_{item}'),
    [from, F] = useState(1),
    [to, U] = useState(doc.sheet.rows * doc.sheet.cols),
    [indexed, X] = useState(false),
    [which, W] = useState('Current animation'),
    [busy, A] = useState(false),
    [pack, K] = useState({ preset: 'JSON Hash', padding: 1, extrude: false, pot: false, dropEmpty: true });
  // Indexed PNGs keep doc.palette slots, recolored by the active variation, so palette-swap
  // shaders see the same indices. Other colors are appended while there is room.
  const slots = (variant = doc.variant) => {
    let map = doc.variants[variant]?.map;
    return map ? doc.palette.map((c) => map[c] || c) : doc.palette;
  };
  const indexedPNG = (c: HTMLCanvasElement, palette = slots()) =>
    encodeIndexedPNG(pixels(c), c.width, c.height, palette);
  async function go() {
    A(true);
    try {
      let name = doc.name.replace(/[^\w -]/g, '_') || 'Pixa',
        notices: string[] = [],
        files = {},
        s = doc.sheet;
      function image(c, r = [0, 0, c.width, c.height], k = 1) {
        let [x, y, w, h] = r;
        if (w * k * h * k > 33554432 || Math.max(w, h) * k > 16384) throw Error('Reduce export scale');
        let a = canvas(w * k, h * k),
          g = a.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(c, x, y, w, h, 0, 0, a.width, a.height);
        return a;
      }
      if (type === 'PIXA') download(new Blob([await work({ d: doc })]), name + '.pixa');
      else if (type === 'Map PNG' || type === 'Tiled map') {
        // The map is drawn from the flattened tileset, so it matches the canvas exactly.
        const tm = doc.tilemap!,
          sheet = pixels(composite(doc));
        if (type === 'Map PNG') {
          const [mw, mh] = mapSize(tm);
          download(
            await png(image(canvas(mw, mh, renderMap(sheet, doc.w, doc.h, tm)), undefined, +scale)),
            name + '_map.png',
          );
        } else {
          const t = tiledMap(sheet, doc.w, doc.h, tm, name, name + '_tileset.png'),
            zip = zipSync(
              {
                [name + '.tmj']: strToU8(JSON.stringify(t.map, null, 2)),
                [name + '_tileset.png']: encodeRGBA(t.pixels, t.w, t.h),
              },
              { level: 0 },
            );
          download(new Blob([zip as any]), name + '_tiled.zip');
          if (t.extra)
            notices.push(
              t.extra +
                (t.extra === 1 ? ' unlinked cell look was' : ' unlinked cell looks were') +
                ' added as extra tiles to the exported tileset.',
            );
        }
      } else if (type === 'PSD') {
        let { encode } = await import('./formats');
        download(new Blob([encode(doc, type)]), name + '.psd');
        if (frameTotal(doc) > 1) notify('PSD export holds the current frame only');
      } else if (type === 'ASEPRITE') {
        // Every frame of every animation, one tag per animation, with linked cels.
        let { encodeAseprite } = await import('./formats'),
          out = encodeAseprite(doc);
        download(new Blob([out.bytes as any]), name + '.aseprite');
        notices = out.notices;
      } else if (['GIF', 'APNG', 'Frames (ZIP)'].includes(type)) {
        // One file per animation, or a ZIP of them for All animations.
        let M = await import('./animexport'),
          compose = (f) => pixels(composite(f)),
          all = doc.animations.length > 1 && which === 'All animations',
          animations = all ? undefined : [at(doc).a],
          options = { scale: +scale, animations, name },
          label = all ? '' : '_' + M.animationNames(doc)[at(doc).a];
        if (type === 'Frames (ZIP)') {
          let out = M.frameFiles(doc, compose, options);
          download(new Blob([M.zip(out.files) as any]), name + label + '_frames.zip');
        } else {
          let out = M.animationFiles(doc, type as 'GIF' | 'APNG', compose, options),
            [only] = Object.values(out.files);
          notices = out.notices;
          if (all) download(new Blob([M.zip(out.files) as any]), name + '_' + type.toLowerCase() + '.zip');
          else download(new Blob([only as any]), name + label + '.' + type.toLowerCase());
        }
      } else if (type === 'Sprite sheet') {
        // One row per animation and one column per frame, with TexturePacker JSON and frame tags.
        let { encodePng } = await import('./atlas'),
          sheet = spriteSheet(doc, (f) => pixels(composite(f)), { name, scale: +scale }),
          zip = zipSync(
            {
              [name + '.png']: encodePng(sheet.pixels, sheet.w, sheet.h),
              [name + '.json']: strToU8(JSON.stringify(sheet.data, null, 2)),
            },
            { level: 0 },
          );
        download(new Blob([zip as any]), name + '_sheet.zip');
      } else if (type === 'Metadata')
        download(
          new Blob([
            JSON.stringify(
              { sheet: s, palette: doc.palette, roles: doc.roles, variants: doc.variants },
              null,
              2,
            ),
          ]),
          name + '.json',
        );
      else if (type === 'Palette texture') {
        let p = doc.palette;
        download(
          await png(
            canvas(
              p.length,
              doc.variants.length + 1,
              new Uint32Array([p, ...doc.variants.map((v) => p.map((c) => v.map[c] || c))].flat().map(col)),
            ),
          ),
          name + '_palettes.png',
        );
      } else if (type === 'PNG (indexed)')
        download(new Blob([indexedPNG(image(composite(doc), undefined, +scale))]), name + '.png');
      else if (type === 'Atlas') {
        let { atlas, encodePng } = await import('./atlas'),
          a = atlas(pixels(composite(doc)), doc.w, s, name, {
            format: pack.preset === 'JSON Array' ? 'array' : 'hash',
            padding: pack.padding,
            extrude: pack.extrude ? 1 : 0,
            pot: pack.pot,
            dropEmpty: pack.dropEmpty,
            scale: +scale,
          });
        let zip = zipSync(
          {
            [name + '.png']: encodePng(a.pixels, a.w, a.h),
            [name + '.json']: strToU8(JSON.stringify(a.data, null, 2)),
          },
          { level: 0 },
        );
        download(new Blob([zip as any]), name + '_atlas.zip');
      } else if (['PNG', 'JPEG', 'WebP'].includes(type)) {
        let out = image(composite(doc), undefined, +scale);
        if (type === 'JPEG') {
          // JPEG has no transparency: flatten onto white instead of black.
          let flat = canvas(out.width, out.height),
            g = flat.getContext('2d');
          g.fillStyle = '#FFFFFF';
          g.fillRect(0, 0, flat.width, flat.height);
          g.drawImage(out, 0, 0);
          out = flat;
        }
        download(await png(out, 'image/' + type.toLowerCase()), name + '.' + type.toLowerCase());
      } else {
        async function add(item, c, palette = slots()) {
          let n = pattern
            .replaceAll('{name}', name)
            .replaceAll('{item}', item)
            .replace(/[^\w -]/g, '_');
          if (!n || files[n + '.png']) n += '_' + Object.keys(files).length;
          files[n + '.png'] = indexed
            ? indexedPNG(c, palette)
            : new Uint8Array(await (await png(c)).arrayBuffer());
        }
        let base = composite(doc);
        if (type === 'Sprites')
          for (let i = from - 1; i < to; i++)
            await add(s.names?.[i] || String(i + 1), image(base, cell(s, i), +scale));
        if (type === 'Layers')
          for (let l of doc.layers)
            await add(l.name, image(canvas(doc.w, doc.h, l.p), undefined, +scale), doc.palette);
        if (type === 'Variants') {
          await add('original', image(composite({ ...doc, variant: -1 }), undefined, +scale), doc.palette);
          for (let [i, v] of doc.variants.entries())
            await add(v.name, image(composite({ ...doc, variant: i }), undefined, +scale), slots(i));
        }
        if (type === 'Resolutions') for (let k of [1, 2, 3, 4]) await add(k + 'x', image(base, undefined, k));
        files['metadata.json'] = strToU8(
          JSON.stringify({ sheet: s, variants: doc.variants, palette: doc.palette }),
        );
        download(new Blob([zipSync(files, { level: 0 }) as any]), name + '.zip');
      }
      modal();
      if (notices.length) notify(notices.join(' '));
    } catch (e) {
      notify(e.message);
    } finally {
      A(false);
    }
  }
  return (
    <>
      <img
        className="checker"
        src={composite(doc).toDataURL()}
        style={{ height: 150, objectFit: 'contain' }}
      />
      <label>
        Format
        <Choice
          value={type}
          items={[
            'PNG',
            'PNG (indexed)',
            'PIXA',
            'WebP',
            'JPEG',
            'PSD',
            'ASEPRITE',
            'Sprites',
            'Layers',
            'Variants',
            'Resolutions',
            'Atlas',
            'Sprite sheet',
            'GIF',
            'APNG',
            'Frames (ZIP)',
            'Palette texture',
            'Metadata',
            ...(doc.tilemap?.on ? ['Map PNG', 'Tiled map'] : []),
          ]}
          on={T}
        />
      </label>
      {['Sprites', 'Variants', 'Layers', 'Resolutions'].includes(type) && (
        <label>
          ZIP pattern
          <input value={pattern} onChange={(e) => P(e.target.value)} />
        </label>
      )}
      {type === 'Sprites' && (
        <div className="row">
          <Num label="From" value={from} min={1} max={to} on={F} />
          <Num label="To" value={to} min={from} max={doc.sheet.rows * doc.sheet.cols} on={U} />
        </div>
      )}
      {['Sprites', 'Layers', 'Variants', 'Resolutions'].includes(type) && (
        <Check label="Indexed PNG files" value={indexed} on={X} />
      )}
      {type === 'PNG (indexed)' && (
        <small>8-bit palette PNG in palette order, for palette-swap shaders. At most 256 colors.</small>
      )}
      {type === 'Atlas' && (
        <>
          <div className="row">
            <Choice
              title="Atlas data"
              value={pack.preset}
              items={['JSON Hash', 'JSON Array']}
              on={(preset) => K({ ...pack, preset })}
            />
            <Num label="Padding" max={64} value={pack.padding} on={(padding) => K({ ...pack, padding })} />
          </div>
          <div className="row">
            <Check label="Extrude 1 px" value={pack.extrude} on={(extrude) => K({ ...pack, extrude })} />
            <Check label="Power of two" value={pack.pot} on={(pot) => K({ ...pack, pot })} />
            <Check label="Skip empty" value={pack.dropEmpty} on={(dropEmpty) => K({ ...pack, dropEmpty })} />
          </div>
          <small>Trims and packs sprites up to 4096 × 4096. ZIP with PNG and TexturePacker JSON.</small>
        </>
      )}
      {type === 'Sprite sheet' && (
        <small>
          One row per animation and one column per frame. ZIP with PNG and TexturePacker JSON with durations
          and frame tags.
        </small>
      )}
      {[
        'Sprites',
        'Layers',
        'Variants',
        'PNG',
        'PNG (indexed)',
        'JPEG',
        'WebP',
        'Map PNG',
        'Atlas',
        'Sprite sheet',
        'GIF',
        'APNG',
        'Frames (ZIP)',
      ].includes(type) && (
        <label>
          Scale ×
          <Choice value={scale} items={['1', '2', '3', '4', '6', '8', '10', '16']} on={S} />
        </label>
      )}
      {['GIF', 'APNG', 'Frames (ZIP)'].includes(type) && doc.animations.length > 1 && (
        <label>
          Animations
          <Choice value={which} items={['Current animation', 'All animations']} on={W} />
        </label>
      )}
      {type === 'GIF' && (
        <small>
          Loops or plays once like the animation, with its direction. 1-bit transparency, at most 256 colors
          per frame, and durations in 10 ms steps.
        </small>
      )}
      {type === 'APNG' && <small>Animated PNG with full alpha and exact durations.</small>}
      {type === 'Map PNG' && <small>The tile map as one image, with unlinked cells as they look.</small>}
      {type === 'Tiled map' && (
        <small>
          ZIP with a Tiled map (.tmj) and its tileset PNG. Each distinct unlinked cell becomes an extra tile
          in the exported tileset; the project keeps its own.
        </small>
      )}
      {type === 'Frames (ZIP)' && (
        <small>
          One PNG per frame in a folder per animation, with durations and pivots in animation.json.
        </small>
      )}
      {type === 'PSD' && (
        <small>
          Basic RGBA layers of the current frame only. Use PIXA to preserve frames, masks, effects and
          variants.
        </small>
      )}
      {type === 'ASEPRITE' && (
        <small>
          Every frame, a tag per animation, durations, linked cels and groups. Pivots, effects and variants
          stay in PIXA.
        </small>
      )}
      <div className="row">
        <B on={() => modal('Linked PNG')}>Link PNG</B>
        <span />
        <B cls="primary" n="Export" disabled={busy} on={go}>
          Download
        </B>
      </div>
    </>
  );
}
