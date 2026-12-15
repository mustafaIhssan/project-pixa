// Drawing guide interface: the on-canvas symmetry overlay with its handles, the tool
// option controls and the Symmetry options dialog. The geometry lives in symmetry.ts.
import { useState, type PointerEvent } from 'react';
import { cell, clamp, current } from './engine';
import { doc, keep, modal, patchLayer, ui } from './session';
import {
  angleTo,
  center,
  DEFAULT_SYMMETRY,
  direction,
  exact,
  normalizeAngle,
  rays,
  snapAngle,
  snapHalf,
  SYMMETRY_TYPES,
  type Symmetry,
} from './symmetry';
import { B, Check, Choice, Num } from './widgets';

const area = () => (ui.isolated == null ? [0, 0, doc.w, doc.h] : cell(doc.sheet, ui.isolated));
export const symmetry = (): Symmetry => ({ ...DEFAULT_SYMMETRY, ...doc.symmetry });
// Guide settings are saved with the document but are not undo steps.
export function setSymmetry(patch: Partial<Symmetry>) {
  keep({ symmetry: { ...symmetry(), ...patch } });
}
// Turning symmetry on also turns on drawing assist for the active layer, which is an
// undoable layer change. Turning it off leaves each layer's assist as it was.
export function toggleSymmetry() {
  const s = symmetry();
  setSymmetry({ on: !s.on });
  if (!s.on && doc.symmetry?.on && !current(doc).assist) patchLayer({ assist: true }, 'Drawing assist');
}
const resetGuide = () => setSymmetry({ x: undefined, y: undefined, angle: 0 });
const handleAngle = (s: Symmetry) => (s.type === 'Horizontal' ? s.angle + 90 : s.angle);

// The guide lines and handles, drawn over the canvas and excluded from artwork. The
// center snaps to pixel edges and centers. The angle handle turns mirror axes, in whole
// degrees or 15° steps with Shift.
export function SymmetryGuide({ toDoc }: { toDoc: (x: number, y: number) => number[] }) {
  const [live, setLive] = useState<Symmetry>(null),
    [grip, setGrip] = useState('');
  const s = live || symmetry();
  if (!doc || !s.on || !s.visible || ui.hide) return null;
  const [l, t, w, h] = area(),
    z = ui.zoom,
    [cx, cy] = center(s, area()),
    x = (cx - l) * z,
    y = (cy - t) * z,
    far = 2 * (w + h) * z,
    assisted = !!current(doc).assist,
    [ax, ay] = direction(handleAngle(s)),
    reach = Math.max(36, Math.min(72, (Math.min(w, h) * z) / 3)),
    hx = x + ax * reach,
    hy = y + ay * reach;
  // Fingers grab a handle from 24 px away. A mouse or pen needs to be within 10 px, so
  // strokes can still start close to the center.
  const drag = (mode: string, px: number, py: number) => ({
    onPointerDown: (e: PointerEvent) => {
      const [u, v] = toDoc(e.clientX, e.clientY);
      if (e.button !== 0 || ui.viewer) return;
      if (Math.hypot((u - l) * z - px, (v - t) * z - py) > (e.pointerType === 'touch' ? 24 : 10)) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      setGrip(mode);
      setLive(s);
    },
    onPointerMove: (e: PointerEvent) => {
      if (grip !== mode || !live) return;
      e.stopPropagation();
      const [u, v] = toDoc(e.clientX, e.clientY);
      if (mode === 'center')
        setLive({ ...live, x: clamp(snapHalf(u), 0, doc.w), y: clamp(snapHalf(v), 0, doc.h) });
      else {
        const a = angleTo(u - cx, v - cy) - (s.type === 'Horizontal' ? 90 : 0);
        setLive({ ...live, angle: e.shiftKey ? snapAngle(a) : normalizeAngle(Math.round(a)) });
      }
    },
    onPointerUp: (e: PointerEvent) => {
      if (grip !== mode) return;
      e.stopPropagation();
      setGrip('');
      setLive(null);
      if (live && JSON.stringify(live) !== JSON.stringify(symmetry())) setSymmetry(live);
    },
    onPointerCancel: () => {
      setGrip('');
      setLive(null);
    },
  });
  const hit = { fill: 'transparent', style: { pointerEvents: 'all' as const, touchAction: 'none' } };
  return (
    <div
      className="symmetry"
      style={{
        width: w * z,
        height: h * z,
        transform:
          'translate(-50%,-50%) translate(' + ui.ox + 'px,' + ui.oy + 'px) rotate(' + ui.angle + 'deg)',
      }}
    >
      <svg width={w * z} height={h * z}>
        <defs>
          <clipPath id="symmetryClip">
            <rect width={w * z} height={h * z} />
          </clipPath>
        </defs>
        <g
          clipPath="url(#symmetryClip)"
          stroke="cyan"
          opacity={assisted ? 0.95 : 0.45}
          strokeDasharray={assisted ? undefined : '4 4'}
        >
          {rays(s).map((a, i) => {
            const [dx, dy] = direction(a);
            return <line key={i} x1={x} y1={y} x2={x + dx * far} y2={y + dy * far} />;
          })}
        </g>
        {!ui.viewer && (
          <>
            {!s.rotational && (
              <g className={'grip' + (grip === 'angle' ? ' held' : '')} {...drag('angle', hx, hy)}>
                <title>Drag to turn the symmetry axis · Shift snaps to 15°</title>
                <rect
                  className="dot"
                  x={hx - 5}
                  y={hy - 5}
                  width={10}
                  height={10}
                  fill="cyan"
                  stroke="#14141a"
                />
                <circle cx={hx} cy={hy} r={22} {...hit} style={{ ...hit.style, cursor: 'grab' }} />
              </g>
            )}
            <g className={'grip' + (grip === 'center' ? ' held' : '')} {...drag('center', x, y)}>
              <title>Drag to move the symmetry center</title>
              <circle className="dot" cx={x} cy={y} r={7} fill="cyan" stroke="#14141a" strokeWidth={2} />
              <circle cx={x} cy={y} r={24} {...hit} style={{ ...hit.style, cursor: 'move' }} />
            </g>
          </>
        )}
      </svg>
    </div>
  );
}

// Compact controls for the Studio tool options bar.
export function SymmetryControls() {
  const s = symmetry();
  return (
    <>
      <B n="Mirror" active={s.on} tip="Toggle symmetry" on={toggleSymmetry}>
        Symmetry
      </B>
      <Choice
        title="Symmetry type"
        value={s.type}
        items={SYMMETRY_TYPES}
        on={(type) => setSymmetry({ type })}
      />
      {s.type === 'Radial' && (
        <Num
          label="Segments"
          min={2}
          max={16}
          value={s.segments}
          on={(n) => Number.isFinite(n) && setSymmetry({ segments: Math.round(n) })}
        />
      )}
      <B n="More" tip="Symmetry options" on={() => modal('Symmetry options')} />
    </>
  );
}

// Edit → Symmetry options.
export function SymmetryOptions() {
  const s = symmetry(),
    l = current(doc),
    [cx, cy] = center(s, area());
  return (
    <>
      <Check
        label="Symmetry on"
        value={s.on}
        on={(on) => {
          if (on !== s.on) toggleSymmetry();
        }}
      />
      <div className="row">
        <Choice
          title="Symmetry type"
          value={s.type}
          items={SYMMETRY_TYPES}
          on={(type) => setSymmetry({ type })}
        />
        {s.type === 'Radial' && (
          <Num
            label="Segments"
            min={2}
            max={16}
            value={s.segments}
            on={(n) => Number.isFinite(n) && setSymmetry({ segments: Math.round(n) })}
          />
        )}
      </div>
      <Check
        label="Rotational symmetry"
        value={s.rotational}
        on={(rotational) => setSymmetry({ rotational })}
      />
      <Check label="Show guide" value={s.visible} on={(visible) => setSymmetry({ visible })} />
      <Check
        label={'Drawing assist on ' + l.name}
        value={l.assist}
        on={(assist) => patchLayer({ assist }, 'Drawing assist')}
      />
      <div className="row">
        <Num
          label="Center X"
          step={0.5}
          max={doc.w}
          value={cx}
          on={(v) => Number.isFinite(v) && setSymmetry({ x: snapHalf(v), y: cy })}
        />
        <Num
          label="Y"
          step={0.5}
          max={doc.h}
          value={cy}
          on={(v) => Number.isFinite(v) && setSymmetry({ x: cx, y: snapHalf(v) })}
        />
        <Num
          label="Angle"
          max={359}
          value={Math.round(s.angle * 10) / 10}
          on={(v) => Number.isFinite(v) && setSymmetry({ angle: normalizeAngle(v) })}
        />
      </div>
      <B on={resetGuide}>Reset</B>
      {!exact(s, area()) && <small>At this angle or center, copies round to the nearest pixel.</small>}
      <small>
        Symmetry mirrors Pencil, Brush, Eraser, Line, Rectangle, Ellipse, Polygon and Fill on layers with
        drawing assist on. Drag the guide's center or its square handle on the canvas. Reset centers the guide
        on the sheet or isolated cell.
      </small>
    </>
  );
}
