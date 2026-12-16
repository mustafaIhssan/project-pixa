// The timeline: a dock panel under the canvas in Studio and a strip along the bottom in
// Canvas mode. Animations are rows and frames columns of thumbnails. Every change goes
// through the commands in frames.ts, so each is one undo step; moving between frames is not.
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { at, budget, celBytes, celId, DIRECTIONS, frameTotal, refCounts } from './animation';
import { current } from './engine';
import { thumbnail } from './framecache';
import {
  addAnimation,
  copyFramesTo,
  deleteAnimation,
  deleteFrames,
  duplicateAnimation,
  goFrame,
  linkCels,
  mirrorAnimation,
  moveAnimation,
  moveFramesTo,
  newFrame,
  renameAnimation,
  reorderFrames,
  setAnimation,
  setStill,
  stepAnimation,
  stepFrame,
  unlinkCels,
} from './frames';
import { LIGHT_MODES, lightTableSettings, type LightTableSettings } from './lighttable';
import { onionSettings, type OnionSettings } from './onion';
import { pausePlayback, togglePlay } from './player';
import { rangeEditing } from './rangeedit';
import { doc, hooks, notify, opt, render, ui } from './session';
import { fit } from './stage';
import { B, Check, Choice, I, Num, Range } from './widgets';

// ---------------------------------------------------------------------------
// Shown or hidden, per layout

type Remembered = { open?: boolean; h?: number; expanded?: boolean; collapsed?: boolean };
const remembered = (): Remembered => ui.opts.timeline?.[ui.mode] || {};
function remember(p: Remembered) {
  const all = ui.opts.timeline || {};
  opt({ timeline: { ...all, [ui.mode]: { ...all[ui.mode], ...p } } });
}
/** The timeline shows when the project has several frames, unless closed, or when opened. */
export function timelineShown() {
  if (!doc) return false;
  const r = remembered();
  return r.open ?? frameTotal(doc) > 1;
}
// A frame selection belongs to its document.
hooks.open.push(() => {
  ui.frames = ui.rowMenu = ui.renaming = null;
});
/** Window → Timeline. */
export function toggleTimeline() {
  remember({ open: !timelineShown(), collapsed: false });
}

// ---------------------------------------------------------------------------
// Onion skin and the light table take turns: turning one on turns the other off.

export function setOnion(patch: Partial<OnionSettings>) {
  const o = { ...onionSettings(ui.opts.onion), ...patch },
    lt = lightTableSettings(ui.opts.lightTable);
  opt(o.on && lt.on ? { onion: o, lightTable: { ...lt, on: false } } : { onion: o });
}
export function setLightTable(patch: Partial<LightTableSettings>) {
  const lt = { ...lightTableSettings(ui.opts.lightTable), ...patch },
    o = onionSettings(ui.opts.onion);
  opt(lt.on && o.on ? { lightTable: lt, onion: { ...o, on: false } } : { lightTable: lt });
}

// ---------------------------------------------------------------------------
// Frame selection. It belongs to one animation; without one, it is the current frame.

type Picked = { a: number; list: number[]; anchor: number };
/** Selected frame indices of the current animation, always including the current frame. */
export function selectedFrames(): number[] {
  const { a, f } = at(doc),
    n = doc.animations![a].frames.length,
    s: Picked = ui.frames;
  if (s && s.a === a && s.list.includes(f)) return s.list.filter((i) => i < n).sort((x, y) => x - y);
  return [f];
}
const range = (x: number, y: number) =>
  Array.from({ length: Math.abs(y - x) + 1 }, (_, i) => Math.min(x, y) + i);

function choose(a: number, f: number, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
  pausePlayback();
  const here = at(doc),
    s: Picked =
      ui.frames?.a === a && ui.frames.list.includes(here.f)
        ? ui.frames
        : { a, list: [here.a === a ? here.f : f], anchor: here.a === a ? here.f : f };
  let list = [f],
    anchor = f;
  if (e.shiftKey) {
    list = range(s.anchor, f);
    anchor = s.anchor;
  } else if (e.ctrlKey || e.metaKey) {
    list = s.list.includes(f) ? s.list.filter((i) => i !== f) : [...s.list, f];
    anchor = s.anchor;
    if (!list.length) list = [f];
  }
  ui.frames = { a, list, anchor };
  goFrame(a, list.includes(f) ? f : list[list.length - 1]);
  render();
}

/** Ctrl+C in the timeline: remembers the selected frames by id. */
function copyFrames() {
  const { a } = at(doc),
    list = selectedFrames();
  ui.frameClip = { id: doc.id, frames: list.map((i) => doc.animations![a].frames[i].id) };
  notify(list.length === 1 ? 'Frame copied' : list.length + ' frames copied');
}
/** Ctrl+V in the timeline: copies them after the current frame with unlinked cels. */
function pasteFrames() {
  const clip = ui.frameClip;
  if (!clip || clip.id !== doc.id) return notify('Copy frames in the timeline first');
  let from = -1;
  const indices: number[] = [];
  doc.animations!.forEach((an, a) =>
    an.frames.forEach((fr, f) => {
      if (clip.frames.includes(fr.id) && (from < 0 || from === a)) {
        from = a;
        indices.push(f);
      }
    }),
  );
  if (!indices.length) return notify('The copied frames were deleted');
  const here = at(doc);
  if (copyFramesTo(indices, here.a, here.f + 1, from))
    ui.frames = { a: here.a, list: range(here.f + 1, here.f + indices.length), anchor: here.f + 1 };
}

/** Keys while the timeline has focus. Anything else reaches the usual shortcuts. */
function keys(e: KeyboardEvent) {
  if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName) || !doc) return;
  const mod = e.ctrlKey || e.metaKey,
    k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let done = true;
  if (mod && !e.altKey && k === 'c') copyFrames();
  else if (mod && !e.altKey && k === 'v') pasteFrames();
  else if (!mod && !e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
    pausePlayback();
    const { a, f } = at(doc),
      to = stepFrame(k === 'ArrowLeft' ? -1 : 1, true).f,
      s = ui.frames?.a === a && ui.frames.list.includes(f) ? ui.frames : { anchor: f };
    ui.frames = e.shiftKey ? { a, list: range(s.anchor, to), anchor: s.anchor } : null;
    render();
  } else if (!mod && !e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) {
    pausePlayback();
    stepAnimation(k === 'ArrowUp' ? -1 : 1);
  } else if (!mod && (k === 'Delete' || k === 'Backspace')) {
    if (deleteFrames(selectedFrames())) ui.frames = null;
  } else done = false;
  if (done) {
    e.preventDefault();
    e.stopPropagation();
  }
}

// ---------------------------------------------------------------------------
// Dragging frames and rows. Pointer events work for mouse and pen; touch scrolls.

type Drag = {
  kind: 'frames' | 'row';
  a: number;
  f: number;
  x: number;
  y: number;
  on: boolean;
  target?: { a: number; to: number } | null;
};
let drag: Drag | null = null;

function dropTarget(x: number, y: number, kind: Drag['kind']) {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (kind === 'row') {
    const row = el?.closest<HTMLElement>('[data-row]');
    if (!row) return null;
    const r = row.getBoundingClientRect();
    return { a: +row.dataset.row!, to: +row.dataset.row! + (y > r.top + r.height / 2 ? 1 : 0) };
  }
  const cell = el?.closest<HTMLElement>('[data-f]');
  if (cell) {
    const r = cell.getBoundingClientRect();
    return { a: +cell.dataset.a!, to: +cell.dataset.f! + (x > r.left + r.width / 2 ? 1 : 0) };
  }
  const row = el?.closest<HTMLElement>('[data-row]');
  return row ? { a: +row.dataset.row!, to: doc.animations![+row.dataset.row!].frames.length } : null;
}

let lastPointer = '';
function startDrag(e: PointerEvent, kind: Drag['kind'], a: number, f = 0) {
  lastPointer = e.pointerType;
  if (e.button !== 0 || e.pointerType === 'touch') return;
  drag = { kind, a, f, x: e.clientX, y: e.clientY, on: false };
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
}
function moveDrag(e: PointerEvent) {
  if (!drag) return;
  if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
  if (!drag.on) pausePlayback();
  drag.on = true;
  const t = dropTarget(e.clientX, e.clientY, drag.kind);
  if (t?.a !== drag.target?.a || t?.to !== drag.target?.to) {
    drag.target = t;
    ui.drop = t && { ...t, kind: drag.kind };
    render();
  }
}
function endDrag(e: PointerEvent) {
  const d = drag;
  drag = null;
  if (!d) return;
  ui.drop = null;
  if (!d.on) {
    if (d.kind === 'frames') choose(d.a, d.f, e);
    else render();
    return;
  }
  const t = d.target;
  if (!t) return render();
  if (d.kind === 'row') {
    const to = t.to > d.a ? t.to - 1 : t.to;
    if (to !== d.a) moveAnimation(d.a, to);
    return render();
  }
  // Dragging a selected frame takes the whole selection, otherwise just that frame.
  const list = at(doc).a === d.a && selectedFrames().includes(d.f) ? selectedFrames() : [d.f],
    n = list.length;
  if (e.altKey) {
    if (copyFramesTo(list, t.a, t.to, d.a))
      ui.frames = { a: t.a, list: range(t.to, t.to + n - 1), anchor: t.to };
  } else if (t.a === d.a) {
    // Where the moved frames start once the others close up.
    const k = list.filter((i) => i < t.to).length,
      at0 = t.to - k;
    if (list.every((i, j) => i === at0 + j)) return render();
    if (reorderFrames(list, t.to, d.a)) ui.frames = { a: d.a, list: range(at0, at0 + n - 1), anchor: at0 };
  } else if (moveFramesTo(list, t.a, t.to, d.a))
    ui.frames = { a: t.a, list: range(t.to, t.to + n - 1), anchor: t.to };
  render();
}

// ---------------------------------------------------------------------------
// Pieces

// Menus open upwards from the button that shows them, above the panel's scrolling area.
const popAt = (e: { currentTarget: Element }) => {
  const r = e.currentTarget.getBoundingClientRect();
  return { x: Math.max(4, Math.min(innerWidth - 250, r.left)), y: r.top };
};
const popStyle = (p: { x: number; y: number }) => ({ left: p.x, bottom: Math.max(4, innerHeight - p.y + 4) });
// Keys inside a menu stay there, except Escape, which closes it.
const menuKeys = (close: () => void) => (e: KeyboardEvent) => {
  e.stopPropagation();
  if (e.key === 'Escape') close();
};
// Pressing elsewhere or Escape closes a menu.
function useAway(selector: string, close: () => void) {
  useEffect(() => {
    const away = (e: globalThis.PointerEvent) => {
        if (!(e.target as Element).closest?.(selector)) close();
      },
      key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', away, true);
    addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', key);
    };
  }, []);
}

function RowMenu({ a, x: left, y: top, close }: { a: number; x: number; y: number; close: () => void }) {
  const an = doc.animations![a],
    [x, setX] = useState(an.pivot ? String(an.pivot[0]) : ''),
    [y, setY] = useState(an.pivot ? String(an.pivot[1]) : '');
  useAway('.tlmenu, .rowmore', close);
  const pivot = () => {
    if (x.trim() === '' && y.trim() === '') return;
    const p: [number, number] = [+x, +y];
    if (p.every(Number.isFinite)) setAnimation(a, { pivot: p });
  };
  const act = (fn: () => any) => () => {
    fn();
    close();
  };
  return (
    <div
      className="tlmenu"
      style={popStyle({ x: left, y: top })}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={menuKeys(close)}
    >
      <B on={act(() => (ui.renaming = a))}>Rename</B>
      <B on={act(() => duplicateAnimation(a))}>Duplicate</B>
      <B on={act(() => mirrorAnimation(a))}>Mirror animation</B>
      <B on={act(() => deleteAnimation(a))}>Delete</B>
      <label>
        Direction
        <Choice
          title="Direction"
          value={an.direction}
          items={DIRECTIONS}
          on={(direction: any) => setAnimation(a, { direction })}
        />
      </label>
      <Check label="Loop" value={an.loop} on={(loop) => setAnimation(a, { loop })} />
      <label>
        Pivot
        <input
          aria-label="Pivot X"
          placeholder="X"
          value={x}
          onChange={(e) => setX(e.target.value)}
          onBlur={pivot}
          onKeyDown={(e) => e.key === 'Enter' && pivot()}
        />
        <input
          aria-label="Pivot Y"
          placeholder="Y"
          value={y}
          onChange={(e) => setY(e.target.value)}
          onBlur={pivot}
          onKeyDown={(e) => e.key === 'Enter' && pivot()}
        />
      </label>
      {an.pivot && (
        <B
          on={() => {
            setX('');
            setY('');
            setAnimation(a, { pivot: null });
          }}
        >
          Clear pivot (use the canvas center)
        </B>
      )}
    </div>
  );
}

function RowName({ a }: { a: number }) {
  const an = doc.animations![a],
    here = at(doc);
  if (ui.renaming === a) {
    const done = (v?: string) => {
      ui.renaming = null;
      if (v != null && v.trim() && v.trim() !== an.name) renameAnimation(a, v);
      else render();
    };
    return (
      <div className="rowname editing">
        <input
          autoFocus
          aria-label="Animation name"
          defaultValue={an.name}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => done(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') done(e.currentTarget.value);
            if (e.key === 'Escape') done();
          }}
        />
      </div>
    );
  }
  return (
    <div
      className={
        'rowname' +
        (here.a === a ? ' now' : '') +
        (ui.drop?.kind === 'row' && ui.drop.to === a ? ' before' : '')
      }
      data-row={a}
      title={
        an.name +
        ' · ' +
        an.direction +
        (an.loop ? '' : ' · once') +
        ' · double-click to rename, drag to reorder'
      }
      onPointerDown={(e) => startDrag(e, 'row', a)}
      onPointerMove={moveDrag}
      onPointerUp={(e) => {
        const clicked = drag && !drag.on;
        endDrag(e);
        if (clicked && here.a !== a) {
          pausePlayback();
          goFrame(a, here.f);
        }
      }}
      onDoubleClick={() => {
        ui.renaming = a;
        render();
      }}
    >
      <span>{an.name}</span>
      {an.direction !== 'Forward' && <small>{an.direction === 'Reverse' ? '◀' : '⇄'}</small>}
      {!an.loop && <small>1×</small>}
      <B
        n="More"
        cls="rowmore"
        tip={'Animation options for ' + an.name}
        onPointerDown={(e) => e.stopPropagation()}
        on={(e) => {
          ui.rowMenu = ui.rowMenu?.a === a ? null : { a, ...popAt(e) };
          render();
        }}
      />
    </div>
  );
}

function Row({ a, refs, size }: { a: number; refs: Map<string, number>; size: number }) {
  const an = doc.animations![a],
    here = at(doc),
    picked = here.a === a ? selectedFrames() : [],
    active = current(doc).id,
    drop = ui.drop?.kind === 'frames' && ui.drop.a === a ? ui.drop.to : -1;
  return (
    <div className="frames" data-row={a}>
      {an.frames.map((fr, f) => {
        const id = celId(fr, active),
          linked = !!id && (refs.get(id) || 0) > 1;
        return (
          <div
            key={fr.id}
            className={
              'cel' +
              (here.a === a && here.f === f ? ' now' : '') +
              (picked.includes(f) ? ' picked' : '') +
              (drop === f ? ' before' : drop === f + 1 && f === an.frames.length - 1 ? ' after' : '')
            }
            data-a={a}
            data-f={f}
            title={
              an.name + ' · frame ' + (f + 1) + ' · ' + fr.duration + ' ms' + (linked ? ' · linked cel' : '')
            }
            onPointerDown={(e) => startDrag(e, 'frames', a, f)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onClick={(e) => {
              // Touch taps: touch scrolls the strip instead of dragging frames.
              if (lastPointer === 'touch' || !e.detail) choose(a, f, e);
            }}
          >
            <img
              src={thumbnail(doc, a, f, size * 2)}
              alt={'Frame ' + (f + 1)}
              draggable={false}
              style={{ width: size, height: size }}
            />
            <small>
              {linked && (
                <i className="chain" title="Linked cel on the active layer">
                  <I n="Link" size={11} />
                </i>
              )}
              {fr.duration}
            </small>
          </div>
        );
      })}
    </div>
  );
}

function OnionMenu({ at: p }: { at: { x: number; y: number } }) {
  const o = onionSettings(ui.opts.onion),
    set = setOnion;
  const close = () => {
    ui.onionMenu = null;
    render();
  };
  useAway('.onionmenu, .onionmore', close);
  return (
    <div className="tlmenu onionmenu" style={popStyle(p)} onKeyDown={menuKeys(close)}>
      <Check label="Onion skin (O)" value={o.on} on={(on) => set({ on })} />
      <Num label="Frames each side" min={1} max={5} value={o.n} on={(n) => set({ n })} />
      <Range label="Opacity" min={5} max={100} value={o.opacity} on={(opacity) => set({ opacity })} />
      <Check label="Show the loop's first frame on the last" value={o.loop} on={(loop) => set({ loop })} />
      <small>Red: frames before · Blue: frames after</small>
    </div>
  );
}

function LightMenu({ at: p }: { at: { x: number; y: number } }) {
  const lt = lightTableSettings(ui.opts.lightTable);
  const close = () => {
    ui.lightMenu = null;
    render();
  };
  useAway('.lightmenu, .lightmore', close);
  return (
    <div className="tlmenu lightmenu" style={popStyle(p)} onKeyDown={menuKeys(close)}>
      <Check label="Light table (Shift+O)" value={lt.on} on={(on) => setLightTable({ on })} />
      <label>
        Show
        <Choice
          title="Light table view"
          value={lt.mode}
          items={LIGHT_MODES}
          on={(mode) => setLightTable({ mode })}
        />
      </label>
      <Check label="Midpoint outline" value={lt.outline} on={(outline) => setLightTable({ outline })} />
      <small>
        The frames before and after at 50%, as a guide that never changes pixels. It turns onion skin off.
      </small>
    </div>
  );
}

/** The controls. compact (the slim Canvas strip) leaves out the cel and layer buttons. */
function Bar({ compact = false }) {
  const { a, f } = at(doc),
    an = doc.animations![a],
    l = current(doc),
    picked = selectedFrames(),
    o = onionSettings(ui.opts.onion),
    lt = lightTableSettings(ui.opts.lightTable),
    ranged = rangeEditing(),
    full = budget(doc) !== 'ok';
  return (
    <div className="tlbar">
      <B
        n={ui.playing ? 'Pause' : 'Play'}
        tip={ui.playing ? 'Pause (Enter)' : 'Play (Enter)'}
        active={ui.playing}
        on={togglePlay}
      />
      <B n="Prev" tip="Previous frame (,)" on={() => (pausePlayback(), stepFrame(-1, true))} />
      <B n="Next" tip="Next frame (.)" on={() => (pausePlayback(), stepFrame(1, true))} />
      <code className="where">
        {f + 1}/{an.frames.length}
      </code>
      <div className="divider" />
      <B n="Copy" tip="New frame (Alt+F)" on={() => newFrame(false) && (ui.frames = null)} />
      <B n="Blank" tip="New blank frame (Alt+Shift+F)" on={() => newFrame(true) && (ui.frames = null)} />
      <B
        n="Trash"
        tip={picked.length > 1 ? 'Delete ' + picked.length + ' frames' : 'Delete frame (Alt+Delete)'}
        disabled={an.frames.length < 2}
        on={() => deleteFrames(picked) && (ui.frames = null)}
      />
      {!compact && (
        <>
          <div className="divider" />
          <B
            n="Link"
            tip={'Link cels of ' + l.name + ' in the selected frames'}
            disabled={picked.length < 2}
            on={() => linkCels(l.id, picked)}
          />
          <B
            n="Unlink"
            tip={'Unlink cels of ' + l.name + ' in the selected frames'}
            on={() => unlinkCels(l.id, picked)}
          />
          <B
            n="Pin"
            tip={'Same in every frame: ' + l.name}
            active={!!l.still}
            on={() => setStill(l.id, !l.still)}
          />
        </>
      )}
      <div className="divider" />
      <B n="Onion" tip="Onion skin (O)" active={o.on} on={() => setOnion({ on: !o.on })} />
      <B
        n="Down"
        cls="onionmore"
        tip="Onion skin settings"
        active={!!ui.onionMenu}
        on={(e) => {
          ui.onionMenu = ui.onionMenu ? null : popAt(e);
          render();
        }}
      />
      {ui.onionMenu && <OnionMenu at={ui.onionMenu} />}
      <B n="Light" tip="Light table (Shift+O)" active={lt.on} on={() => setLightTable({ on: !lt.on })} />
      <B
        n="Down"
        cls="lightmore"
        tip="Light table settings"
        active={!!ui.lightMenu}
        on={(e) => {
          ui.lightMenu = ui.lightMenu ? null : popAt(e);
          render();
        }}
      />
      {ui.lightMenu && <LightMenu at={ui.lightMenu} />}
      {picked.length > 1 && (
        <B
          cls="rangeedits"
          tip={
            ranged
              ? 'Move, Offset, Flip and Replace colors change all ' +
                picked.length +
                ' selected frames. Drawing changes only the current frame. Click to edit one frame.'
              : 'Edits change only the current frame. Click to apply Move, Offset, Flip and Replace colors to every selected frame.'
          }
          active={ranged}
          on={() => opt({ rangeEdits: !ranged })}
        >
          <small>
            {ranged ? 'Edits apply to ' + picked.length + ' frames' : 'Edits apply to this frame'}
          </small>
        </B>
      )}
      {!compact && <span />}
      {full && (
        <small className="budget" title="Unique frame pixels. Linked cels count once.">
          {Math.round(celBytes(doc) / 1048576)} MB
        </small>
      )}
      {!compact && (
        <small className="name">{an.name + ' · ' + doc.animations![a].frames[f].duration + ' ms'}</small>
      )}
    </div>
  );
}

function Rows({ size }: { size: number }) {
  const refs = refCounts(doc),
    menu = ui.rowMenu && doc.animations![ui.rowMenu.a] ? ui.rowMenu : null;
  return (
    <div className="rows">
      {doc.animations!.map((an, a) => (
        <div key={an.id} className={'trow' + (at(doc).a === a ? ' now' : '')}>
          <RowName a={a} />
          <Row a={a} refs={refs} size={size} />
        </div>
      ))}
      <div className="trow">
        <B n="Plus" cls="addrow" tip="New animation" on={() => addAnimation()}>
          New animation
        </B>
      </div>
      {menu && (
        <RowMenu
          key={menu.a}
          {...menu}
          close={() => {
            ui.rowMenu = null;
            render();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Studio: the dock panel under the canvas

// When the panel appears or changes height and the canvas no longer fits, fit it again.
function useRefit(height: number, shown: boolean) {
  useEffect(() => {
    if (!shown) return;
    const s = document.querySelector('.stage'),
      paper = document.querySelector('.paper');
    if (!s || !paper) return;
    const a = s.getBoundingClientRect(),
      b = paper.getBoundingClientRect();
    if (b.top < a.top - 1 || b.bottom > a.bottom + 1) fit();
  }, [height, shown]);
}

export function Timeline() {
  const shown = timelineShown(),
    r = remembered(),
    h = Math.max(90, Math.min(innerHeight * 0.6, r.h || 196)),
    collapsed = !!r.collapsed;
  useRefit(collapsed ? 0 : h, shown);
  if (!shown) return null;
  return (
    <div
      className={'timeline' + (collapsed ? ' collapsed' : '')}
      style={collapsed ? undefined : { height: h }}
      tabIndex={0}
      aria-label="Timeline"
      onKeyDown={keys}
    >
      {!collapsed && (
        <div
          className="tlresize"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!e.buttons) return;
            const b = e.currentTarget.parentElement!.getBoundingClientRect();
            e.currentTarget.parentElement!.style.height =
              Math.max(90, Math.min(innerHeight * 0.6, b.bottom - e.clientY)) + 'px';
          }}
          onPointerUp={(e) => remember({ h: e.currentTarget.parentElement!.offsetHeight })}
        />
      )}
      <div className="tlhead">
        <Bar />
        <B
          n="Down"
          cls={collapsed ? 'flip' : ''}
          tip={collapsed ? 'Expand timeline' : 'Collapse timeline'}
          on={() => remember({ collapsed: !collapsed })}
        />
        <B n="Close" tip="Close timeline" on={() => remember({ open: false })} />
      </div>
      {!collapsed && <Rows size={48} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Canvas: a slim strip along the bottom that a swipe up expands to every row

export function Strip() {
  if (!timelineShown()) return null;
  const r = remembered(),
    expanded = !!r.expanded,
    { a } = at(doc),
    // A swipe up shows every animation, a swipe down one row again. Taps still reach frames.
    swipe = (e: PointerEvent) => {
      const on = e.target as Element;
      // Expanded, the rows below the controls scroll instead.
      if (on.closest('button, input, select') || (expanded && !on.closest('.tlhead'))) return;
      const y0 = e.clientY,
        id = e.pointerId,
        move = (m: globalThis.PointerEvent) => {
          if (m.pointerId !== id || Math.abs(m.clientY - y0) < 28) return;
          end();
          if (m.clientY < y0 !== expanded) remember({ expanded: m.clientY < y0 });
        },
        end = () => {
          removeEventListener('pointermove', move);
          removeEventListener('pointerup', end);
          removeEventListener('pointercancel', end);
        };
      addEventListener('pointermove', move);
      addEventListener('pointerup', end);
      addEventListener('pointercancel', end);
    };
  return (
    <div
      className={'tstrip' + (expanded ? ' expanded' : '')}
      tabIndex={0}
      aria-label="Timeline"
      onKeyDown={keys}
      onPointerDown={swipe}
    >
      <div className="tlhead">
        <i className="grab" />
        <Bar compact={!expanded} />
        {expanded ? (
          <span />
        ) : (
          <div className="rows">
            <div className="trow now">
              <Row a={a} refs={refCounts(doc)} size={40} />
            </div>
          </div>
        )}
        <B
          n="Down"
          cls={expanded ? '' : 'flip'}
          tip={expanded ? 'Show one row' : 'Show every animation'}
          on={() => remember({ expanded: !expanded })}
        />
      </div>
      {expanded && <Rows size={48} />}
    </div>
  );
}
