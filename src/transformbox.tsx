import type { PointerEvent } from 'react';
import { box, cell, current, Doc } from './engine';
import { dragTo, frame, grab, Grip, handles, opaque, Params, snapScale } from './freetransform';
import { editLayers } from './groups';
import { enlarge, Enlarged, fits, methods, rightAngle, transformWith } from './rotsprite';
import { commit, doc, editable, editPixels, notify, opt, preview, render, sel, select, ui } from './session';
import { B, Choice, Num } from './widgets';
// On-canvas transform. The committed document stays untouched while the box is shown:
// every change is a preview of base, and Apply commits one undo step.
type State = Params & {
  base: Doc;
  shown: Doc;
  selection: Uint8Array | null;
  src: Uint32Array;
  box: number[];
  clip: number[];
  method: string;
  big?: Enlarged | null;
  // Other layers of a selected group or multi-selection, transformed with the same box.
  others: string[];
  bigs: Map<string, Enlarged>;
  drag?: { id: number; grip: Grip; x: number; y: number; start: Params };
};
let xf: State | null = null,
  raf = 0,
  cursor: [HTMLElement, string] | null = null;
const params = (s: State): Params => ({ sx: s.sx, sy: s.sy, angle: s.angle, dx: s.dx, dy: s.dy });
const still = (s: State) => s.sx === 1 && s.sy === 1 && !s.angle && !s.dx && !s.dy;
const area = (d: Doc) => (ui.isolated == null ? [0, 0, d.w, d.h] : cell(d.sheet, ui.isolated));
// The document changed underneath (another device, reopening), so the box no longer applies.
const stale = (s: State) => doc !== s.shown && doc !== s.base;
function pixels(s: State, p = s.src, selection = s.selection, big?: Enlarged | null) {
  const { base, box, clip, sx, sy, angle, dx, dy, method } = s;
  return transformWith(method, p, base.w, base.h, box, selection, clip, sx, sy, angle, dx, dy, big);
}
// Transforms the active layer and any other selected layers. Each layer's RotSprite
// enlargement is computed once and reused while the box is shown.
function transformed(s: State) {
  const rot = s.method === 'RotSprite' && !rightAngle(s.angle) && fits(s.box),
    big = (id: string, p: Uint32Array) => {
      if (!rot) return undefined;
      if (!s.bigs.has(id)) s.bigs.set(id, enlarge(p, s.base.w, s.base.h, s.box, s.selection, s.clip));
      return s.bigs.get(id);
    };
  if (rot && s.big === undefined) s.big = enlarge(s.src, s.base.w, s.base.h, s.box, s.selection, s.clip);
  const others = new Map(s.base.layers.filter((l) => s.others.includes(l.id)).map((l) => [l.p, l.id]));
  return editLayers(editPixels(s.base, pixels(s, s.src, s.selection, s.big)), s.others, (p) =>
    pixels(s, p, s.selection, big(others.get(p) || '', p)),
  );
}
function result(s: State) {
  return still(s) ? s.base : transformed(s);
}
function show() {
  raf = 0;
  if (!xf || stale(xf)) return;
  preview((xf.shown = result(xf)));
}
function update(p: Partial<State>) {
  Object.assign(xf, p);
  if (!raf) raf = requestAnimationFrame(show);
  render();
}
function end() {
  cancelAnimationFrame(raf);
  raf = 0;
  xf = ui.xf = null;
  if (ui.cancelPreview === cancelTransform) ui.cancelPreview = null;
  if (cursor) cursor[0].style.cursor = cursor[1];
  cursor = null;
}
export function startTransform() {
  if (xf || !editable()) return;
  const l = current(doc);
  if (l.locked) return notify('Layer locked');
  const src = ui.mask && l.mask ? l.mask : l.p,
    clip = area(doc),
    // A selected group or multi-selection moves together inside one box.
    others = ui.mask
      ? []
      : doc.layers.filter((o) => o.id !== l.id && !o.locked && (ui.multi || []).includes(o.id)),
    b = sel
      ? box(sel, doc.w, doc.h)
      : [src, ...others.map((o) => o.p)]
          .map((p) => opaque(p, doc.w, clip))
          .filter(Boolean)
          .reduce((a, c) => {
            if (!a) return c;
            const x = Math.min(a[0], c[0]),
              y = Math.min(a[1], c[1]);
            return [x, y, Math.max(a[0] + a[2], c[0] + c[2]) - x, Math.max(a[1] + a[3], c[1] + c[3]) - y];
          }, null);
  if (!b) return notify('Nothing to transform on this layer');
  const method = methods.includes(ui.opts.rotation) ? ui.opts.rotation : 'RotSprite';
  xf = {
    base: doc,
    shown: doc,
    selection: sel,
    src,
    box: b,
    clip,
    method,
    others: others.map((o) => o.id),
    bigs: new Map(),
    sx: 1,
    sy: 1,
    angle: 0,
    dx: 0,
    dy: 0,
  };
  ui.xf = hooks;
  // A handoff or a closing dialog cancels the preview instead of keeping it.
  ui.cancelPreview = cancelTransform;
  // The box replaces the selection tint until the transform ends.
  select();
}
export function cancelTransform() {
  const s = xf;
  if (!s) return;
  end();
  if (stale(s)) return render();
  preview(s.base);
  select(s.selection);
}
export function applyTransform() {
  const s = xf;
  if (!s) return;
  if (still(s) || stale(s)) return cancelTransform();
  const next = transformed(s),
    // The selection follows the pixels it holds.
    moved =
      s.selection &&
      Uint8Array.from(
        pixels(
          s,
          Uint32Array.from(s.selection, (v) => (v ? 0xffffffff : 0)),
          s.selection,
        ),
        (v) => (v >>> 24 ? 1 : 0),
      );
  end();
  select(s.selection);
  commit('Transform', next, s.base, moved?.some(Boolean) ? moved : null);
}
const reach = (e: PointerEvent) => (e.pointerType === 'mouse' ? 10 : 22);
const resize = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
// Pointer hooks called by the stage while the box is shown, with document coordinates.
const hooks = {
  down(e: PointerEvent, [x, y]: number[]) {
    if (!xf || stale(xf)) return cancelTransform();
    if (xf.drag) return;
    const f = frame(xf.box, xf.sx, xf.sy, xf.angle, xf.dx, xf.dy);
    xf.drag = { id: e.pointerId, grip: grab(f, x, y, ui.zoom, reach(e)), x, y, start: params(xf) };
  },
  move(e: PointerEvent, [x, y]: number[]) {
    if (!xf) return false;
    const brush = document.getElementById('cursor');
    if (brush) brush.style.display = 'none';
    const d = xf.drag;
    if (!d) {
      const f = frame(xf.box, xf.sx, xf.sy, xf.angle, xf.dx, xf.dy),
        g = grab(f, x, y, ui.zoom, reach(e)),
        // Pick the resize arrow closest to the handle's direction on screen.
        turn = Math.atan2(g.v, g.u) + ((xf.angle + ui.angle) * Math.PI) / 180,
        el = e.currentTarget as HTMLElement;
      if (!cursor) cursor = [el, el.style.cursor];
      el.style.cursor =
        g.kind === 'move'
          ? 'move'
          : g.kind === 'rotate'
            ? 'grab'
            : resize[((Math.round(turn / (Math.PI / 4)) % 4) + 4) % 4];
      return false;
    }
    if (e.pointerId === d.id) update(dragTo(xf.box, d.start, d.grip, d.x, d.y, x, y, e.shiftKey));
    return true;
  },
  up(e: PointerEvent) {
    if (!xf?.drag || e.pointerId !== xf.drag.id) return false;
    xf.drag = null;
    render();
    return true;
  },
  // A second finger starts a view gesture, so the drag in progress is undone.
  abort() {
    if (xf?.drag) update({ ...xf.drag.start, drag: null });
  },
};
// Commands run while the box is shown. Undo and redo discard the transform, a repeated
// Transform keeps it, and anything else applies it first. Returns true when handled.
export function settleTransform(cmd: string) {
  if (!xf) return false;
  if (cmd === 'Undo' || cmd === 'Redo') cancelTransform();
  else if (cmd !== 'Transform') applyTransform();
  return ['Undo', 'Redo', 'Transform'].includes(cmd);
}
window.addEventListener(
  'keydown',
  (e) => {
    if (!xf) return;
    const key = e.key || '',
      arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key],
      typing = /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName),
      undoing = (e.ctrlKey || e.metaKey) && key.toLowerCase() === 'z';
    if (key === 'Escape' || key === 'Enter' || (!typing && (undoing || arrow))) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (key === 'Escape') cancelTransform();
    else if (key === 'Enter') applyTransform();
    else if (typing) return;
    else if (undoing) cancelTransform();
    else if (arrow) {
      const n = e.shiftKey ? 10 : 1;
      update({ dx: xf.dx + arrow[0] * n, dy: xf.dy + arrow[1] * n });
    }
    // Any other shortcut first applies the transform, then runs as usual.
    else if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(key) && e.code !== 'Space')
      applyTransform();
  },
  true,
);
// Pressing anywhere outside the stage and the options bar applies the transform first, so
// panels and menus always act on a committed document.
window.addEventListener(
  'pointerdown',
  (e) => {
    const t = e.target as Element;
    if (xf && !t.closest?.('.xfbar') && !t.classList?.contains('stage')) applyTransform();
  },
  true,
);
// Box outline, handles and options bar. l, t is the shown region's origin and z the zoom.
export function TransformBox({ l, t, z }: { l: number; t: number; z: number }) {
  if (!xf) return null;
  if (stale(xf)) {
    end();
    return null;
  }
  const s = xf,
    f = frame(s.box, s.sx, s.sy, s.angle, s.dx, s.dy),
    at = (x: number, y: number) => [(x - l) * z, (y - t) * z],
    hs = handles(f, z),
    spin = hs.at(-1),
    [rx, ry] = at(spin.x, spin.y),
    [mx, my] = at(hs[1].x, hs[1].y),
    [, , w, h] = area(s.base),
    num = (k: keyof Params, v: number) => Number.isFinite(v) && update({ [k]: v }),
    pct = (k: 'sx' | 'sy', n: number) => (v: number) => v && num(k, snapScale(v / 100, n)),
    round = (v: number) => Math.round(v * 10) / 10;
  return (
    <>
      <div
        className="xfbox"
        style={{
          width: w * z,
          height: h * z,
          transform:
            'translate(-50%,-50%) translate(' + ui.ox + 'px,' + ui.oy + 'px) rotate(' + ui.angle + 'deg)',
        }}
      >
        <svg>
          <polygon points={f.corners.map(([x, y]) => at(x, y).join(',')).join(' ')} />
          <line x1={mx} y1={my} x2={rx} y2={ry} />
          {hs.map((g, i) => {
            const [x, y] = at(g.x, g.y);
            return g.kind === 'rotate' ? (
              <circle key={i} cx={x} cy={y} r={5.5} />
            ) : (
              <rect key={i} x={x - 4.5} y={y - 4.5} width={9} height={9} />
            );
          })}
        </svg>
      </div>
      <div
        className="xfbar"
        style={{ bottom: ui.mode === 'Canvas' && !ui.hide ? 72 : 12 }}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <Num label="W %" min={-1000} max={1000} step={1} value={round(s.sx * 100)} on={pct('sx', s.box[2])} />
        <Num label="H %" min={-1000} max={1000} step={1} value={round(s.sy * 100)} on={pct('sy', s.box[3])} />
        <Num label="Angle" min={-180} max={180} value={s.angle} on={(v) => num('angle', v)} />
        <Num label="X" min={-8192} max={8192} value={s.dx} on={(v) => num('dx', v)} />
        <Num label="Y" min={-8192} max={8192} value={s.dy} on={(v) => num('dy', v)} />
        <Choice
          title="Rotation method"
          value={s.method}
          items={methods}
          on={(method) => {
            opt({ rotation: method });
            update({ method });
          }}
        />
        {s.method === 'RotSprite' && !fits(s.box) && <small>Nearest above 512 × 512 px</small>}
        <B on={cancelTransform}>Cancel</B>
        <B cls="primary" on={applyTransform}>
          Apply
        </B>
      </div>
    </>
  );
}
