// Brush library, picker and editor. Brush settings live in ui (see brushes.ts); ui.brush
// names the library brush they came from. Library changes stay outside the undo history.
import { useLayoutEffect, useRef, useState } from 'react';
import {
  BUILTIN_BRUSHES,
  BUILTIN_FOLDER,
  LIBRARY_LIMIT,
  LIBRARY_WARN,
  MAX_SCALE,
  MAX_TIP,
  PATTERNS,
  TIP_TOOLS,
  anchorOf,
  builtinCoverage,
  freeName,
  fromEntry,
  libraryBytes,
  packBrushSet,
  patternFromPixels,
  previewStroke,
  sameSettings,
  settingsOf,
  tipFromPixels,
  tipsFromImage,
  toEntry,
  unpackBrushSet,
  type BrushSettings,
  type Tip,
} from './brushes';
import { box, canvas, col, current, pixels } from './engine';
import { bitmap, doc, download, library, modal, notify, opt, sel, set, ui } from './session';
import { ramps } from './tools';
import { B, Check, Choice, I, Num, Range } from './widgets';

const PAINT_TOOLS = ['Pencil', 'Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon'];

// ---------------------------------------------------------------------------
// Library

const decoded = new WeakMap<object, BrushSettings>();
/** Library brushes, decoded once per entry. */
function libraryBrushes(): Record<string, BrushSettings> {
  const out: Record<string, BrushSettings> = {};
  for (const [k, e] of Object.entries<any>(ui.library.brushes || {})) {
    if (!e || typeof e !== 'object') continue;
    let s = decoded.get(e);
    if (!s) decoded.set(e, (s = fromEntry(e)));
    out[k] = s;
  }
  return out;
}
/** Every brush by name: the Pixa folder (unless hidden), then the library. */
export function allBrushes(withHidden = false): Record<string, BrushSettings> {
  return { ...(ui.opts.hidePixaBrushes && !withHidden ? {} : BUILTIN_BRUSHES), ...libraryBrushes() };
}
export const builtin = (name: string | null) => !!name && name in BUILTIN_BRUSHES;
const folderOf = (name: string) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');
const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);
/** Whether the settings differ from the brush they came from. */
export function modified() {
  const b = ui.brush && allBrushes(true)[ui.brush];
  return !!b && !sameSettings(settingsOf(ui), b);
}
/** Use a brush. Tools that do not paint switch to the Brush. */
export function chooseBrush(name: string) {
  const b = allBrushes(true)[name];
  if (!b) return;
  set({ ...b, brush: name, tool: PAINT_TOOLS.includes(ui.tool) ? ui.tool : 'Brush', pop: ui.pop });
}
/** Writes brushes to the library unless that passes the browser's storage limit. */
function writeBrushes(brushes: Record<string, any>) {
  const next = { ...ui.library, brushes },
    size = libraryBytes(next);
  if (size > LIBRARY_LIMIT) {
    const left = Math.max(0, LIBRARY_LIMIT - libraryBytes(ui.library));
    notify('The brush library is full · ' + kb(left) + ' left · delete brushes or use smaller tips');
    return false;
  }
  library({ brushes });
  if (size > LIBRARY_WARN) notify('The brush library uses ' + kb(size) + ' of about 5 MB');
  return true;
}
const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB');
function saveBrush() {
  if (!ui.brush || builtin(ui.brush)) return saveAsNew();
  if (writeBrushes({ ...(ui.library.brushes || {}), [ui.brush]: toEntry(settingsOf(ui)) }))
    notify('Brush saved');
}
function saveAsNew(suggest?: string) {
  const brushes = ui.library.brushes || {},
    from = ui.brush && !builtin(ui.brush) ? ui.brush : baseName(ui.brush || 'Brush'),
    name = prompt('Brush name (folder/name puts it in a folder)', suggest || freeName(brushes, from));
  if (!name?.trim()) return;
  const key = name.trim();
  if (key.split('/')[0] === BUILTIN_FOLDER)
    return notify('The Pixa folder is read-only · choose another folder');
  if (brushes[key] && !confirm('Replace the brush ' + key + '?')) return;
  if (writeBrushes({ ...brushes, [key]: toEntry(settingsOf(ui)) })) set({ brush: key });
}
function revert() {
  if (ui.brush) chooseBrush(ui.brush);
}
function deleteBrush(name: string) {
  if (builtin(name)) return notify('Pixa brushes are read-only · hide the folder in the picker instead');
  if (!confirm('Delete the brush ' + name + '?')) return;
  const { [name]: _, ...rest } = ui.library.brushes || {};
  library({ brushes: rest });
  if (ui.brush === name) set({ brush: null });
}
/** Selection bounds on the active layer, or a notice and null. */
function selectedArea() {
  if (!sel) {
    notify('Select the brush area first');
    return null;
  }
  return box(sel, doc.w, doc.h);
}
/** Tip commands; false when cmd is not one. */
export function brushCommand(cmd: string) {
  switch (cmd) {
    case 'Brushes':
      // In Studio the picker opens under the brush button, which paint tools show.
      if (ui.mode === 'Canvas') set({ pop: 'brushes' });
      else set({ brushPick: true, tool: TIP_TOOLS.includes(ui.tool) ? ui.tool : 'Brush' });
      return true;
    case 'Previous brush':
    case 'Next brush': {
      const names = Object.keys(allBrushes()),
        folder = folderOf(ui.brush || ''),
        list = names.filter((n) => folderOf(n) === folder),
        all = list.length ? list : names,
        i = all.indexOf(ui.brush),
        next = all[(i + (cmd === 'Next brush' ? 1 : -1) + all.length) % all.length];
      if (next) {
        chooseBrush(next);
        notify(next);
      }
      return true;
    }
    case 'New brush from selection':
    case 'Replace tip from selection': {
      const a = selectedArea();
      if (!a) return true;
      try {
        const tip = tipFromPixels(current(doc).p, doc.w, a, sel);
        if (!tip) return (notify('The selection has no pixels on this layer'), true);
        if (cmd === 'Replace tip from selection') {
          set({ tip, anchor: null });
          notify('Tip replaced · Save to keep it');
        } else {
          set({ tip, anchor: null, colors: 'Shape', scale: 1, gap: 100, brush: null, tool: 'Brush' });
          saveAsNew('Brush');
        }
      } catch (e) {
        notify(e.message);
      }
      return true;
    }
    case 'Pattern from selection': {
      const a = selectedArea();
      if (!a) return true;
      try {
        set({ patternTile: patternFromPixels(current(doc).p, doc.w, a, sel), pattern: 'Custom' });
        notify('Pattern ready');
      } catch (e) {
        notify(e.message);
      }
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Thumbnails

/** Draws a brush's tip into c, fitted and centered. */
function drawThumb(c: HTMLCanvasElement, s: BrushSettings) {
  const n = c.width,
    g = c.getContext('2d')!;
  g.clearRect(0, 0, n, n);
  let w: number, h: number, p: Uint32Array;
  if (s.tip) ({ w, h, p } = s.tip);
  else {
    w = h = Math.min(s.size, n);
    const cov = builtinCoverage(s.stroke, w);
    p = Uint32Array.from(cov, (k) => (k > 0 ? (Math.round(k * 255) << 24) | 0xffffff : 0) >>> 0);
  }
  const shape = !s.tip || s.colors === 'Shape',
    img = g.createImageData(w, h),
    px = new Uint32Array(img.data.buffer);
  for (let i = 0; i < p.length; i++)
    px[i] = shape && p[i] >>> 24 ? ((p[i] & 0xff000000) | 0xe8e4f0) >>> 0 : p[i];
  const tmp = canvas(w, h);
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  // At most 4× so thumbnails also show how big tips are.
  const k = Math.max(1, Math.min(4, Math.floor(Math.min(n / w, n / h))));
  g.imageSmoothingEnabled = false;
  g.drawImage(tmp, (n - w * k) >> 1, (n - h * k) >> 1, w * k, h * k);
}
function Thumb({ s, size = 32 }: { s: BrushSettings; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (ref.current) drawThumb(ref.current, s);
  });
  return <canvas ref={ref} width={size} height={size} />;
}

// ---------------------------------------------------------------------------
// Picker

/** Thumbnail grid of every brush, by folder. */
export function BrushPicker({ onPick }: { onPick?: () => void }) {
  const all = allBrushes(),
    folders = new Map<string, string[]>();
  for (const n of Object.keys(all)) {
    const f = folderOf(n);
    folders.set(f, [...(folders.get(f) || []), n]);
  }
  const size = libraryBytes(ui.library);
  return (
    <div className="brushpicker">
      {[...folders].map(([f, names]) => (
        <div key={f}>
          <h4>{f || 'Library'}</h4>
          <div className="brushgrid">
            {names.map((n) => (
              <button
                key={n}
                type="button"
                title={n}
                aria-label={'Brush ' + n}
                className={ui.brush === n ? 'active' : ''}
                onClick={() => {
                  chooseBrush(n);
                  onPick?.();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  deleteBrush(n);
                }}
              >
                <Thumb s={all[n]} />
                <small>{baseName(n)}</small>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="row brushfoot">
        <Check
          label="Pixa brushes"
          value={!ui.opts.hidePixaBrushes}
          on={(v) => opt({ hidePixaBrushes: !v })}
        />
        <span />
        <small
          className={size > LIBRARY_WARN ? 'warn' : ''}
          title="Brush and palette library in browser storage"
        >
          {kb(size)}
        </small>
        <B n="Settings" tip="Brush settings" on={() => modal('Brush settings')} />
      </div>
    </div>
  );
}
/** Tool options button showing the brush, with the picker as a popover. */
export function BrushButton() {
  const s = settingsOf(ui);
  return (
    <div className="brushbutton">
      <B
        tip={'Brush · ' + (ui.brush || 'custom') + (modified() ? ' (modified)' : '')}
        active={!!ui.brushPick}
        on={() => set({ brushPick: !ui.brushPick })}
      >
        <Thumb s={s} size={22} />
        <I n="Down" size={12} />
      </B>
      {ui.brushPick && (
        <>
          <div className="cover clear" onPointerDown={() => set({ brushPick: false })} />
          <div
            className="brushpop"
            ref={(el) => {
              // Fixed under the button, so the tool options bar does not clip it.
              const r = el?.parentElement?.getBoundingClientRect();
              if (el && r) {
                el.style.left = Math.min(r.left, innerWidth - 340) + 'px';
                el.style.top = r.bottom + 6 + 'px';
              }
            }}
          >
            <BrushPicker onPick={() => set({ brushPick: false })} />
          </div>
        </>
      )}
    </div>
  );
}
/** The Brushes dock panel. */
export function BrushesPanel() {
  return (
    <div className="brushespanel">
      <div className="head">
        <b>Brushes</b>
        <span />
        {modified() && <small>modified</small>}
      </div>
      <BrushPicker />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor

function Preview({ s }: { s: BrushSettings }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const fg = col(ui.fg),
      ramp = ramps(doc?.palette || []).find((r) => r.includes(fg & 0xffffff)) || null,
      p = previewStroke(s, c.width, c.height, fg, col(ui.bg), ramp),
      g = c.getContext('2d')!,
      img = g.createImageData(c.width, c.height);
    new Uint32Array(img.data.buffer).set(p);
    g.putImageData(img, 0, 0);
  });
  return <canvas ref={ref} className="brushpreview checker" width={320} height={56} />;
}
/** The tip enlarged; clicking a pixel makes it the anchor. */
function TipView({ s }: { s: BrushSettings }) {
  const ref = useRef<HTMLCanvasElement>(null),
    t = s.tip!,
    [ax, ay] = anchorOf(s, t),
    k = Math.max(1, Math.floor(112 / Math.max(t.w, t.h)));
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!,
      img = g.createImageData(t.w, t.h),
      tmp = canvas(t.w, t.h);
    new Uint32Array(img.data.buffer).set(
      s.colors === 'Shape' ? t.p.map((v) => (v >>> 24 ? (v & 0xff000000) | 0xe8e4f0 : 0)) : t.p,
    );
    tmp.getContext('2d')!.putImageData(img, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = false;
    g.drawImage(tmp, 0, 0, t.w * k, t.h * k);
    g.strokeStyle = '#ffee7b';
    g.lineWidth = 2;
    g.strokeRect(ax * k + 1, ay * k + 1, k - 2 || 1, k - 2 || 1);
  });
  return (
    <canvas
      ref={ref}
      className="tipview checker"
      width={t.w * k}
      height={t.h * k}
      title="Click a pixel to make it the anchor"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect(),
          x = Math.floor(((e.clientX - r.left) / r.width) * t.w),
          y = Math.floor(((e.clientY - r.top) / r.height) * t.h);
        if (x >= 0 && y >= 0 && x < t.w && y < t.h) set({ anchor: [x, y] });
      }}
    />
  );
}
/** Import brushes from PNG files, cut into cells. */
function ImportPNG() {
  const [files, F] = useState<{ name: string; w: number; h: number; p: Uint32Array }[]>([]),
    [cw, CW] = useState(0),
    [ch, CH] = useState(0);
  if (!files.length)
    return (
      <label className="file">
        <I n="Plus" />
        Import PNG…
        <input
          type="file"
          accept="image/png,image/*"
          multiple
          hidden
          onChange={async (e) => {
            const list = [];
            for (const f of Array.from(e.target.files || [])) {
              try {
                const c = await bitmap(f);
                list.push({ name: f.name.replace(/\.[^.]+$/, ''), w: c.width, h: c.height, p: pixels(c) });
              } catch {
                notify('Could not read ' + f.name);
              }
            }
            e.target.value = '';
            if (!list.length) return;
            F(list);
            CW(Math.min(list[0].w, MAX_TIP));
            CH(Math.min(list[0].h, MAX_TIP));
          }}
        />
      </label>
    );
  const one = files.length === 1;
  return (
    <div className="importbrushes">
      <small>
        {one ? files[0].name + ' · ' + files[0].w + ' × ' + files[0].h + ' px' : files.length + ' images'} ·
        each cell becomes a Shape brush
      </small>
      {one && (
        <div className="row">
          <Num label="Cell width" min={1} max={MAX_TIP} value={cw} on={CW} />
          <Num label="Height" min={1} max={MAX_TIP} value={ch} on={CH} />
        </div>
      )}
      <div className="row">
        <B
          cls="primary"
          on={() => {
            const brushes = { ...(ui.library.brushes || {}) };
            let n = 0,
              big = 0;
            for (const f of files) {
              const tips: Tip[] = (() => {
                try {
                  return one ? tipsFromImage(f.p, f.w, f.h, cw, ch) : tipsFromImage(f.p, f.w, f.h);
                } catch {
                  big++;
                  return [];
                }
              })();
              tips.forEach((tip, i) => {
                const name = freeName(brushes, 'Imported/' + f.name + (tips.length > 1 ? ' ' + (i + 1) : ''));
                brushes[name] = toEntry({ ...settingsOf({}), tip, colors: 'Shape' });
                n++;
              });
            }
            F([]);
            if (n && writeBrushes(brushes))
              notify(n + ' brush' + (n === 1 ? '' : 'es') + ' added to Imported');
            else if (!n)
              notify(big ? 'Tips can be at most ' + MAX_TIP + ' × ' + MAX_TIP : 'The image is empty');
          }}
        >
          Add brushes
        </B>
        <B on={() => F([])}>Cancel</B>
      </div>
    </div>
  );
}
/** The Brush settings dialog: the current brush, its tip and dynamics. */
export function BrushEditor() {
  const s = settingsOf(ui),
    custom = !!s.tip,
    name = ui.brush,
    dirty = modified(),
    lastTip = useRef<Tip | null>(s.tip);
  if (s.tip) lastTip.current = s.tip;
  return (
    <div className="brusheditor">
      <div className="row brushname">
        <b>{name || 'Unsaved brush'}</b>
        {dirty && <small>modified</small>}
        <span />
        <B
          on={saveBrush}
          tip={builtin(name) ? 'Pixa brushes are read-only' : 'Save'}
          disabled={!dirty && !!name}
        >
          Save
        </B>
        <B on={() => saveAsNew()}>Save as new</B>
        {name && (
          <B on={revert} disabled={!dirty}>
            Revert
          </B>
        )}
        {name && !builtin(name) && <B n="Trash" tip="Delete brush" on={() => deleteBrush(name)} />}
      </div>
      <Preview s={s} />
      <div className="brushcols">
        <div>
          <h3>Tip</h3>
          <div className="row">
            <Choice
              title="Tip"
              value={custom ? 'Custom' : s.stroke}
              items={lastTip.current ? ['Square', 'Circle', 'Soft', 'Custom'] : ['Square', 'Circle', 'Soft']}
              on={(v) => (v === 'Custom' ? set({ tip: lastTip.current }) : set({ stroke: v, tip: null }))}
            />
            {custom && (
              <Choice
                title="Colors"
                value={s.colors === 'Own' ? 'Own colors' : 'Shape'}
                items={['Shape', 'Own colors']}
                on={(v) => set({ colors: v === 'Shape' ? 'Shape' : 'Own' })}
              />
            )}
          </div>
          {custom && <TipView s={s} />}
          {custom ? (
            <Range label="Scale" min={1} max={MAX_SCALE} value={s.scale} on={(scale) => set({ scale })} />
          ) : (
            <Range label="Size" min={1} max={128} value={s.size} on={(size) => set({ size })} />
          )}
          <Range label="Opacity" min={1} value={s.opacity} on={(opacity) => set({ opacity })} />
          {custom ? (
            <Range label="Spacing %" min={1} max={400} value={s.gap} on={(gap) => set({ gap })} />
          ) : (
            <Range label="Spacing" min={1} max={40} value={s.spacing} on={(spacing) => set({ spacing })} />
          )}
          <Range label="Stabilization" max={8} value={s.smooth} on={(smooth) => set({ smooth })} />
          <h3>Pattern</h3>
          <div className="row">
            <Choice
              title="Pattern"
              value={s.pattern}
              items={s.patternTile ? PATTERNS : PATTERNS.filter((p) => p !== 'Custom')}
              on={(pattern) => set({ pattern })}
            />
            <B on={() => brushCommand('Pattern from selection')}>From selection</B>
          </div>
          <div className="row">
            <Check
              label="Fill gaps with background color"
              value={s.patternGaps}
              on={(patternGaps) => set({ patternGaps })}
            />
          </div>
        </div>
        <div>
          {custom && (
            <>
              <h3>Angle</h3>
              <div className="row">
                <Choice
                  title="Angle"
                  value={s.angleMode}
                  items={['Fixed', 'Follow', 'Random']}
                  on={(angleMode) => set({ angleMode })}
                />
                <Choice
                  title="Angle steps"
                  value={s.angleSteps === 24 ? '15°' : s.angleSteps + ' directions'}
                  items={['8 directions', '16 directions', '15°']}
                  on={(v) => set({ angleSteps: v === '15°' ? 24 : parseInt(v) })}
                />
              </div>
              {s.angleMode !== 'Random' && (
                <Range label="Angle" max={359} value={s.angle} on={(angle) => set({ angle })} />
              )}
              <div className="row">
                <Check label="Flip H" value={s.flipX} on={(flipX) => set({ flipX })} />
                <Check label="Flip V" value={s.flipY} on={(flipY) => set({ flipY })} />
                <Check label="Random flips" value={s.randomFlip} on={(randomFlip) => set({ randomFlip })} />
              </div>
            </>
          )}
          <h3>Dynamics</h3>
          <Range label="Scatter" max={64} value={s.scatter} on={(scatter) => set({ scatter })} />
          <Range label="Size jitter" value={s.sizeJitter} on={(sizeJitter) => set({ sizeJitter })} />
          <Range
            label="Opacity jitter"
            value={s.opacityJitter}
            on={(opacityJitter) => set({ opacityJitter })}
          />
          {!(custom && s.colors === 'Own') && (
            <Range
              label="Color variation"
              max={4}
              value={s.colorJitter}
              on={(colorJitter) => set({ colorJitter })}
            />
          )}
          <h3>Pressure</h3>
          <div className="row">
            <Check label="Size" value={s.pressureSize} on={(pressureSize) => set({ pressureSize })} />
            <Check
              label="Opacity"
              value={s.pressureOpacity}
              on={(pressureOpacity) => set({ pressureOpacity })}
            />
            <Choice
              title="Pressure curve"
              value={s.curve}
              items={['Linear', 'Soft', 'Firm']}
              on={(curve) => set({ curve })}
            />
          </div>
          {s.pressureSize && (
            <Range label="Minimum size %" value={s.minSize} on={(minSize) => set({ minSize })} />
          )}
        </div>
      </div>
      <div className="row wrap">
        <B on={() => brushCommand('New brush from selection')}>New brush from selection</B>
        {custom && <B on={() => brushCommand('Replace tip from selection')}>Replace tip from selection</B>}
        <ImportPNG />
      </div>
      <div className="row wrap">
        <B
          on={() => {
            const mine = libraryBrushes();
            if (!Object.keys(mine).length)
              return notify('Save a brush first · Pixa brushes are always included');
            download(new Blob([packBrushSet(mine) as BlobPart]), 'Pixa brushes.zip');
          }}
        >
          Export brush set
        </B>
        <label className="file">
          Import brush set…
          <input
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const set = unpackBrushSet(new Uint8Array(await f.arrayBuffer())),
                  brushes = { ...(ui.library.brushes || {}) };
                let n = 0;
                for (const [k, v] of Object.entries(set)) {
                  if (k.split('/')[0] === BUILTIN_FOLDER) continue;
                  brushes[freeName(brushes, k)] = toEntry(v);
                  n++;
                }
                if (n && writeBrushes(brushes)) notify(n + ' brush' + (n === 1 ? '' : 'es') + ' imported');
              } catch (err) {
                notify(err.message);
              }
            }}
          />
        </label>
        <span />
        <B n="Mirror" on={() => modal('Symmetry options')}>
          Symmetry options
        </B>
      </div>
    </div>
  );
}
