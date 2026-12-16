import { useEffect, useRef, useState } from 'react';
import {
  at,
  celId,
  celOf,
  colorsIn,
  EDIT_SCOPES,
  framesIn,
  frameTotal,
  mapCels,
  SCOPES,
  type Scope,
} from './animation';
import {
  channels,
  clamp,
  col,
  color,
  counts,
  current,
  dist,
  hex,
  hsv,
  nearest,
  pixels,
  remap,
  retarget,
  rgb,
  shift,
  visible,
} from './engine';
import { exportFormats, isImage, paletteFromPixels, readPalette, writePalette } from './palettes';
import {
  bitmap,
  commit,
  doc,
  download,
  library,
  modal,
  notify,
  preview,
  sel,
  select,
  set,
  ui,
  work,
} from './session';
import { rangeFrames } from './rangeedit';
import { selectedFrames } from './timeline';
import { B, Check, Choice, I, Num, Range } from './widgets';
export const scopes = ['Document', 'Visible', 'Layer', 'Selected layers', 'Selection'];
const inScope = (d, l, scope) =>
  scope === 'Visible'
    ? visible(d, l)
    : scope === 'Layer'
      ? l.id === d.active
      : scope === 'Selected layers'
        ? [...(ui.multi || []), d.active].includes(l.id)
        : true;
/** Which frames Used Colors counts: This frame, This animation or All frames. */
export const colorFrames = (): Scope => ui.colorFrames || 'All frames';
/**
 * The pixel arrays Used Colors counts: the layers in scope as shown (including a preview
 * in progress) and, beyond this frame, each other cel in the frame scope once.
 */
function sources(d, scope, frames: Scope) {
  const shown = d.layers.filter((l) => inScope(d, l, scope));
  if (frames === 'This frame' || !d.animations || frameTotal(d) < 2) return shown;
  const cur = at(d),
    here = d.animations[cur.a].frames[cur.f],
    seen = new Set(shown.map((l) => celId(here, l.id))),
    out = shown.map((l) => ({ p: l.p }));
  for (const { a, f } of framesIn(d, frames)) {
    if (a === cur.a && f === cur.f) continue;
    const fr = d.animations[a].frames[f];
    for (const l of shown) {
      const id = celId(fr, l.id),
        c = celOf(d, id);
      if (c && !seen.has(id)) {
        seen.add(id);
        out.push({ p: c.p });
      }
    }
  }
  return out;
}
export function used(d = doc, scope = ui.scope, frames = colorFrames()) {
  return counts(sources(d, scope, frames) as any, scope === 'Selection' ? sel : null);
}
function choose(c: string, multi = false) {
  set({
    fg: c,
    chosen: multi ? (ui.chosen.includes(c) ? ui.chosen.filter((v) => v !== c) : [...ui.chosen, c]) : [c],
  });
}
export function Picker() {
  let [h, s, v] = hsv(col(ui.fg));
  if (!s) h = ui.hue || 0;
  function pointer(e, bar = false) {
    let r = e.currentTarget.getBoundingClientRect(),
      x = clamp((e.clientX - r.x) / r.width),
      y = clamp((e.clientY - r.y) / r.height);
    if (bar) h = x * 359;
    else if (ui.wheel) {
      h = ((Math.atan2(y - 0.5, x - 0.5) * 180) / Math.PI + 360) % 360;
      s = clamp(Math.hypot(x - 0.5, y - 0.5) * 2);
    } else {
      s = x;
      v = 1 - y;
    }
    set({ fg: hex(color(h, s, v)), hue: h, chosen: [] });
  }
  const handlers = (bar) => ({
    onPointerDown: (e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      pointer(e, bar);
    },
    onPointerMove: (e) => {
      if (e.buttons) pointer(e, bar);
    },
  });
  return (
    <div className="picker">
      <div className="head">
        <strong>Color</strong>
        <span />
        <B n="Eyedropper" on={() => set({ tool: 'Eyedropper' })} />
        <B n="More" tip="Color settings" on={() => modal('Color values')} />
      </div>
      <div className="pickbody">
        <div
          className={ui.wheel ? 'wheel' : 'sv'}
          style={{ backgroundColor: hex(color(h, 1, 1)) }}
          {...handlers(false)}
        >
          <i
            style={{
              left: (ui.wheel ? 0.5 + 0.5 * s * Math.cos((h * Math.PI) / 180) : s) * 100 + '%',
              top: (ui.wheel ? 0.5 + 0.5 * s * Math.sin((h * Math.PI) / 180) : 1 - v) * 100 + '%',
            }}
          />
        </div>
        <div className="hue" {...handlers(true)}>
          <i style={{ left: h / 3.6 + '%' }} />
        </div>
        <div className="row">
          <input type="color" value={ui.fg} onChange={(e) => choose(e.target.value.toUpperCase())} />
          <input
            className="hex"
            key={ui.fg}
            defaultValue={ui.fg}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              let v = e.target.value.trim().replace('#', '');
              if (/^[\da-f]{6}$/i.test(v)) choose('#' + v.toUpperCase());
              else e.target.value = ui.fg;
            }}
          />
          <B
            tip="Copy hex"
            n="Copy"
            on={() => navigator.clipboard.writeText(ui.fg).then(() => notify('Hex copied'))}
          />
          <B
            n="Plus"
            tip="Add to palette"
            on={() => commit('Add palette color', { ...doc, palette: [...new Set([...doc.palette, ui.fg])] })}
          />
        </div>
      </div>
    </div>
  );
}
export function Swatches({ quick = false }) {
  let [list, update] = useState<any[]>([]),
    [limit, more] = useState(100),
    timer = useRef(null);
  useEffect(() => {
    let live = true,
      layers = sources(doc, ui.scope, colorFrames()) as any[],
      s = ui.scope === 'Selection' ? sel : null;
    if (doc.w * doc.h * layers.length < 180000) update(counts(layers, s));
    else
      work({ layers: layers.map((l) => ({ p: l.p })), sel: s }).then((a) => {
        if (live) update(a);
      });
    return () => {
      live = false;
    };
  }, [doc, sel, ui.scope, ui.colorFrames]);
  if (quick && list.length === 0) list = doc.palette.map((c) => ({ c, n: 0 }));
  let total = list.reduce((a, x) => a + x.n, 0),
    colors =
      ui.swatches === 'Palette'
        ? doc.palette.map((c) => ({ c, n: 0 }))
        : list
            .slice()
            .sort((a, b) =>
              ui.sort === 'Frequency'
                ? b.n - a.n
                : ui.sort === 'First'
                  ? 0
                  : hsv(col(a.c))[ui.sort === 'Hue' ? 0 : 2] - hsv(col(b.c))[ui.sort === 'Hue' ? 0 : 2],
            );
  return (
    <div className={quick ? 'quick' : 'swpanel'}>
      {!quick && (
        <div className="head tabs">
          {['Used Colors', 'Palette'].map((t) => (
            <B key={t} active={ui.swatches === t} on={() => set({ swatches: t })}>
              {t}
            </B>
          ))}
          <span />
          <small>{colors.length}</small>
          <B n="More" tip="Palette Studio" on={() => modal('Palette Studio')} />
        </div>
      )}
      <div className="swatches">
        {colors.slice(0, limit).map(({ c, n }, i) => (
          <button
            key={i}
            aria-label={c}
            draggable
            style={{ backgroundColor: c }}
            className={ui.chosen.includes(c) || ui.fg === c ? 'picked' : ''}
            title={c + (n ? ' · ' + n + ' px · ' + ((n * 100) / total).toFixed(1) + '%' : '')}
            onClick={(e) => choose(c, e.shiftKey)}
            onMouseEnter={() => {
              if (!quick && !ui.modal)
                timer.current = setTimeout(() => {
                  if (!ui.modal) set({ hover: c });
                }, 420);
            }}
            onMouseLeave={() => {
              clearTimeout(timer.current);
              if (ui.hover) set({ hover: null });
            }}
            onDoubleClick={() => {
              choose(c);
              modal('Replace colors');
            }}
            onDragStart={(e) => e.dataTransfer.setData('text/plain', c)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              let s = e.dataTransfer.getData('text/plain');
              if (/^#[A-F0-9]{6}$/i.test(s)) {
                choose(s);
                ui.replace = c;
                modal('Replace colors');
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!ui.chosen.includes(c)) choose(c);
              modal('Replace colors');
            }}
          />
        ))}
        {colors.length > limit && <B on={() => more(limit + 100)}>…</B>}
        {!colors.length && <small>Paint to collect colors</small>}
      </div>
      {!quick && (
        <div className="row swfoot">
          <B on={() => modal('Replace colors')}>Replace</B>
          <B n="Swap" on={() => modal('Palette swap')}>
            Swap
          </B>
          <B n="Settings" tip="Color scope and sorting" on={() => modal('Palette Studio')} />
        </div>
      )}
    </div>
  );
}
export function Replace() {
  const [base] = useState(doc),
    [scope, S] = useState(ui.scope),
    // Which frames change: All frames, This animation, This frame or Selected frames. With
    // several frames selected and range editing on, the selection is the default.
    [picked] = useState(() => rangeFrames()),
    [frames, F] = useState<Scope>(picked ? 'Selected frames' : 'All frames'),
    [tol, T] = useState(0),
    [h, H] = useState(0),
    [sat, A] = useState(0),
    [v, V] = useState(0),
    [abs, X] = useState(false),
    [mode, M] = useState('Replace'),
    [to, C] = useState(ui.replace || ui.fg),
    [from] = useState<string[]>(ui.chosen.length ? ui.chosen : [ui.fg]);
  let src = from.map(col),
    match = (c: number) => src.some((v) => dist(c, v) <= tol);
  useEffect(() => {
    ui.cancelPreview = () => preview(base);
    ui.replace = null;
    ui.hover = null;
    return () => {
      ui.cancelPreview = null;
    };
  }, []);
  useEffect(() => {
    let map = {},
      only = scope === 'Selection' ? sel : null,
      chosen = (l) => !l.locked && inScope(base, l, scope);
    const list = picked || selectedFrames();
    for (let { c } of colorsIn(base, (l) => inScope(base, l, scope), frames, only, list))
      if (match(col(c))) map[c] = mode === 'Replace' ? to : hex(shift(col(c), h, sat / 100, v / 100, abs));
    const next = mapCels(base, (c, l) => (chosen(l) ? { ...c, p: remap(c.p, map, only) } : c), frames, list);
    preview({
      ...next,
      palette: base.indexed
        ? [...new Set([...base.palette, ...(Object.values(map) as string[])])]
        : base.palette,
    });
  }, [scope, frames, tol, h, sat, v, abs, mode, to]);
  return (
    <>
      <div className="row">
        {from.map((c) => (
          <i key={c} className="chip" style={{ background: c }} />
        ))}
        <Choice value={scope} items={scopes} on={S} />
        <Choice title="Frames" value={frames} items={EDIT_SCOPES} on={F} />
      </div>
      <Choice value={mode} items={['Replace', 'Hue shift']} on={M} />
      {mode === 'Replace' ? (
        <label>
          New color
          <input type="color" value={to} onChange={(e) => C(e.target.value.toUpperCase())} />
          {to}
        </label>
      ) : (
        <>
          <Check label="Absolute hue" value={abs} on={X} />
          <Range label="Hue" min={abs ? 0 : -180} max={abs ? 359 : 180} value={h} on={H} />
          <Range label="Saturation" min={-100} value={sat} on={A} />
          <Range label="Brightness" min={-100} value={v} on={V} />
        </>
      )}
      <Range label="Tolerance" max={255} value={tol} on={T} />
      <small>Transparency preserved · locked layers skipped</small>
      <div className="row">
        <B
          on={() => {
            preview(base);
            select(
              Uint8Array.from(current(base).p, (_, i) =>
                base.layers.some(
                  (l) =>
                    inScope(base, l, scope) &&
                    l.p[i] >>> 24 &&
                    match(l.p[i]) &&
                    (scope !== 'Selection' || !sel || sel[i]),
                )
                  ? 1
                  : 0,
              ),
            );
            modal();
          }}
        >
          Select pixels
        </B>
        <span />
        <B
          cls="primary"
          on={() => {
            commit(mode, doc, base);
            modal();
          }}
        >
          Apply
        </B>
      </div>
    </>
  );
}
export function Values() {
  let c = col(ui.fg),
    ch = channels(c),
    a = hsv(c);
  return (
    <>
      <Check label="Color wheel" value={ui.wheel} on={(wheel) => set({ wheel })} />
      {['Red', 'Green', 'Blue', 'Hue', 'Saturation', 'Brightness'].map((s, i) => (
        <Range
          key={s}
          label={s}
          value={i < 3 ? ch[i] : a[i - 3] * (i === 3 ? 1 : 100)}
          max={i < 3 ? 255 : i === 3 ? 359 : 100}
          on={(n) => {
            if (i < 3) {
              ch[i] = n;
              choose(hex(rgb(ch[0], ch[1], ch[2])));
            } else {
              a[i - 3] = n / (i === 3 ? 1 : 100);
              choose(hex(color(a[0], a[1], a[2])));
            }
          }}
        />
      ))}
      <div className="row">
        <i className="chip" style={{ background: ui.fg }} />
        {ui.fg}
      </div>
    </>
  );
}
export function Palette() {
  let [n, N] = useState(5),
    [h, H] = useState(8),
    [s, S] = useState(-5),
    [v, V] = useState(14),
    [locked, L] = useState({}),
    [reduce, R] = useState(16),
    [format, Fm] = useState(exportFormats[0]);
  let items = used(),
    ramp = Array.from({ length: n }, (_, i) => {
      let k = i - Math.floor(n / 2);
      return locked[i] || hex(shift(col(ui.fg), h * k, (s * k) / 100, (v * k) / 100));
    }),
    lib = ui.library.palettes || {};
  // Indexed art follows the palette. Slot edits and equal-length swaps map by index;
  // other changes keep colors that remain and move the rest to their nearest entry.
  function change(p: string[], byIndex = false, key = '', label = 'Palette') {
    if (p.length) {
      let palette = byIndex ? p : [...new Set(p)],
        map = retarget(
          colorsIn(doc).map((x) => x.c),
          doc.palette,
          palette,
          byIndex && palette.length === doc.palette.length,
        );
      // Indexed art in every frame follows the palette.
      commit(
        label,
        { ...(doc.indexed ? mapCels(doc, (c) => ({ ...c, p: remap(c.p, map) })) : doc), palette },
        doc,
        sel,
        key,
      );
    }
    set({ swatches: 'Palette' });
  }
  function save(p: string[]) {
    let name = prompt('Palette name', doc.master || doc.name);
    if (!name) return;
    const affected = ui.list.filter((a) => a.master === name).map((a) => a.name);
    if (
      lib[name] &&
      !confirm('Update ' + name + '? Linked projects will see the update when opened. ' + affected.join(', '))
    )
      return;
    library({ palettes: { ...lib, [name]: { p, roles: doc.roles } } });
  }
  // Palette files and images go through change(), so importing is one undo step and
  // indexed art keeps colors that remain and moves the rest to their nearest entry.
  async function importPalette(f: File) {
    let r;
    try {
      let b = new Uint8Array(await f.arrayBuffer());
      r = isImage(b) ? paletteFromPixels(pixels(await bitmap(f))) : readPalette(b, f.name);
    } catch {
      return notify('Could not read ' + f.name);
    }
    if (!r.colors.length) return notify('No colors found in ' + f.name);
    change(r.colors, false, '', 'Import palette');
    notify(
      'Imported ' +
        new Set(r.colors).size +
        ' colors from ' +
        r.format +
        (r.skipped ? ' · ' + r.skipped + ' ' + r.reason : ''),
    );
  }
  function exportPalette() {
    try {
      let { data, ext } = writePalette(doc.palette, format, doc.master || doc.name);
      download(
        new Blob([data]),
        ((doc.master || doc.name).replace(/[^\w -]/g, '_') || 'palette') + '.' + ext,
      );
    } catch (e) {
      notify(e.message);
    }
  }
  let sorted = items.sort((a, b) => b.n - a.n).map((x) => x.c),
    p = sorted.slice(0, reduce);
  return (
    <>
      <div className="row">
        <Choice items={scopes} value={ui.scope} on={(scope) => set({ scope })} />
        {frameTotal(doc) > 1 && (
          <Choice
            title="Frames"
            items={SCOPES}
            value={colorFrames()}
            on={(colorFrames) => set({ colorFrames })}
          />
        )}
        <Choice
          items={['Frequency', 'Hue', 'Brightness', 'First']}
          value={ui.sort}
          on={(sort) => set({ sort })}
        />
      </div>
      {ui.opts.recent.length > 0 && (
        <>
          <h3>Recent colors</h3>
          <div className="row">
            {ui.opts.recent.map((c) => (
              <button key={c} className="chip" style={{ background: c }} onClick={() => choose(c)} />
            ))}
          </div>
        </>
      )}
      <div className="row">
        <B on={() => change(sorted)}>Extract colors</B>
        <B on={() => save(doc.palette)}>Save palette</B>
        <B on={() => modal('Palette swap')}>Swap</B>
      </div>
      <div className="row">
        <Choice title="Palette file format" value={format} items={exportFormats} on={Fm} />
        <B on={exportPalette}>Export palette</B>
        <label className="file">
          Import palette
          <input
            type="file"
            accept=".gpl,.pal,.hex,.ase,.json,.txt,image/*"
            onChange={(e) => {
              let f = e.target.files[0];
              e.target.value = '';
              if (f) importPalette(f);
            }}
          />
        </label>
      </div>
      {Object.keys(lib).map((k) => (
        <div key={k} className="row">
          {k}
          <span />
          <B on={() => change(lib[k].p, true)}>Use copy</B>
          <B
            on={() => {
              change(lib[k].p, true);
              commit('Link palette', { ...doc, master: k });
            }}
          >
            Link
          </B>
        </div>
      ))}
      {doc.master && (
        <div className="row">
          Linked to {doc.master}
          <B on={() => commit('Unlink', { ...doc, master: null })}>Unlink</B>
        </div>
      )}
      <h3>Edit palette entries</h3>
      <div className="row">
        {doc.palette.slice(0, 256).map((c, i) => (
          <input
            key={i}
            title={c}
            type="color"
            value={c}
            onChange={(e) => {
              let p = doc.palette.slice();
              p[i] = e.target.value.toUpperCase();
              change(p, true, 'palette-entry:' + i, 'Edit palette entry');
            }}
          />
        ))}
      </div>
      <h3>Color ramp</h3>
      <div className="row">
        {ramp.map((c, i) => (
          <button
            key={i}
            className="chip"
            style={{ background: c }}
            title="Lock or unlock"
            onClick={() => L({ ...locked, [i]: locked[i] ? null : c })}
          >
            {locked[i] && <I n="Lock" />}
          </button>
        ))}
      </div>
      <Range label="Shades" value={n} min={2} max={12} on={N} />
      <Range label="Hue step" value={h} min={-45} max={45} on={H} />
      <Range label="Saturation" value={s} min={-25} max={25} on={S} />
      <Range label="Brightness" value={v} min={-25} max={25} on={V} />
      <B on={() => change(doc.palette.concat(ramp))}>Add ramp to palette</B>
      {ui.chosen.length > 0 && (
        <B
          on={() => {
            let picks = ui.chosen.slice().sort((a, b) => hsv(col(a))[2] - hsv(col(b))[2]);
            let map = Object.fromEntries(
              picks.map((c, i) => [c, ramp[Math.round((i * (ramp.length - 1)) / (picks.length - 1 || 1))]]),
            );
            ui.newVariation = { name: 'Ramp ' + (doc.variants.length + 1), map };
            modal('Palette swap');
          }}
        >
          Preview ramp on {ui.chosen.length} selected colors
        </B>
      )}
      <h3>Color analysis</h3>
      <Choice
        value={ui.filter || 'Normal'}
        items={['Normal', 'Grayscale', 'Protanopia', 'Deuteranopia', 'Tritanopia']}
        on={(filter) => set({ filter })}
      />
      <div className="row">
        {['Semi-transparent', 'Isolated', 'Near matches'].map((t, i) => (
          <B
            key={t}
            on={() => {
              let p = current(doc).p,
                w = doc.w;
              select(
                Uint8Array.from(p, (v, j) =>
                  !!(v >>> 24) &&
                  (i === 0
                    ? v >>> 24 < 255
                    : i === 1
                      ? ![p[j - 1], p[j + 1], p[j - w], p[j + w]].some(Boolean)
                      : sorted.slice(0, 256).some((c) => {
                          let a = dist(col(c), v);
                          return a > 0 && a < 18;
                        }))
                    ? 1
                    : 0,
                ),
              );
              modal();
              if (!sel) notify('No matches');
            }}
          >
            {t}
          </B>
        ))}
      </div>
      <Num label="Keep most frequent" value={reduce} min={1} max={256} on={R} />
      <B
        on={() => {
          if (!p.length) return;
          // Colors of every frame move to the nearest kept color.
          let map = Object.fromEntries(colorsIn(doc).map(({ c }) => [c, hex(nearest(col(c), p.map(col)))]));
          commit('Reduce colors', {
            ...mapCels(doc, (c, l) => (l.locked ? c : { ...c, p: remap(c.p, map) })),
            palette: p,
          });
          modal();
        }}
      >
        Reduce to {p.length} colors
      </B>
    </>
  );
}
export function Swap() {
  const [base] = useState(doc),
    [idx, J] = useState(ui.newVariation ? -1 : doc.variant),
    [method, M] = useState('By index'),
    [variant, W] = useState(
      ui.newVariation ||
        doc.variants[doc.variant] || { name: 'Variation ' + (doc.variants.length + 1), map: {} },
    ),
    [roles, R] = useState(doc.roles);
  const colors = used(base, 'Document', 'All frames').map((v) => v.c),
    map = variant.map;
  useEffect(() => {
    ui.newVariation = null;
    ui.cancelPreview = () => preview(base);
    return () => {
      ui.cancelPreview = null;
    };
  }, []);
  useEffect(() => {
    preview({ ...base, variants: [...base.variants, variant], variant: base.variants.length });
  }, [variant]);
  function save(bake = false) {
    let variants = base.variants.slice(),
      i = idx < 0 ? variants.length : idx;
    variants[i] = variant;
    // Baking recolors every frame.
    commit(
      'Palette variation',
      {
        ...(bake ? mapCels(base, (c, l) => (l.locked ? c : { ...c, p: remap(c.p, map) })) : base),
        roles,
        variants,
        variant: bake ? -1 : i,
        palette: bake ? base.palette.map((c) => map[c] || c) : base.palette,
      },
      base,
    );
    modal();
  }
  return (
    <>
      <div className="row">
        <B
          on={() => {
            commit('Original colors', { ...base, variant: -1 }, base);
            modal();
          }}
        >
          Original
        </B>
        {base.variants.map((v, i) => (
          <B
            key={i}
            active={i === idx}
            on={() => {
              J(i);
              W(v);
            }}
          >
            {v.name}
          </B>
        ))}
        <B
          n="Plus"
          on={() => {
            J(-1);
            W({ ...variant, name: variant.name + ' copy' });
          }}
        />
      </div>
      <input value={variant.name} onChange={(e) => W({ ...variant, name: e.target.value })} />
      <div className="row">
        <Choice value={method} items={['By index', 'Brightness', 'Nearest', 'Role']} on={M} />
        <B
          on={() => {
            let p = base.palette.slice(),
              q = colors.slice(),
              light = (a, b) => hsv(col(a))[2] - hsv(col(b))[2];
            if (method === 'Brightness') {
              q.sort(light);
              p.sort(light);
            }
            let roles2 = ui.library.palettes?.[base.master]?.roles || roles;
            W({
              ...variant,
              map: Object.fromEntries(
                q.map((c, i) => [
                  c,
                  method === 'Nearest'
                    ? hex(nearest(col(c), p.map(col)))
                    : method === 'Role'
                      ? p.find((x) => roles[c] && roles[c] === roles2[x]) || c
                      : p[i % p.length],
                ]),
              ),
            });
          }}
        >
          Map to palette
        </B>
      </div>
      <div className="mapping">
        {colors.map((c) => (
          <div className="row" key={c}>
            <i className="chip" style={{ background: c }} />
            <code>{c}</code>
            <input
              placeholder="Role"
              value={roles[c] || ''}
              onChange={(e) => R({ ...roles, [c]: e.target.value })}
            />
            →
            <input
              type="color"
              value={map[c] || c}
              onChange={(e) => W({ ...variant, map: { ...map, [c]: e.target.value.toUpperCase() } })}
            />
          </div>
        ))}
      </div>
      <div className="row">
        {idx > 0 && (
          <B
            on={() => {
              let a = base.variants.slice();
              a.splice(idx - 1, 0, ...a.splice(idx, 1));
              commit('Reorder variations', { ...base, variants: a, variant: idx - 1 }, base);
              modal();
            }}
          >
            Move earlier
          </B>
        )}
        {idx >= 0 && (
          <B
            n="Trash"
            on={() => {
              commit(
                'Delete variation',
                { ...base, variant: -1, variants: base.variants.filter((_, i) => i !== idx) },
                base,
              );
              modal();
            }}
          />
        )}
        <B on={() => save(true)}>Apply permanently</B>
        <B cls="primary" on={() => save()}>
          Save variation
        </B>
      </div>
    </>
  );
}
