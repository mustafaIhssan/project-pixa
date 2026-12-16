import { useState } from 'react';
import { col, current, nearest } from './engine';
import { commit, doc, modal, notify, patchLayer, sel, ui } from './session';
import { acrossRange, rangeFrames } from './rangeedit';
import { region } from './stage';
import { offsetPixels, outline } from './tools';
import { B, Choice, Num } from './widgets';
// Image → Offset…: shift the active layer, or every selected layer, with wraparound inside
// the sheet or the isolated cell, in every selected frame. Masks move with their layers.
// One undo step.
export function Offset() {
  const r = region(),
    [dx, X] = useState(r[2] >> 1),
    [dy, Y] = useState(r[3] >> 1),
    frames = rangeFrames();
  function apply() {
    const ids = [doc.active, ...(ui.multi || [])],
      chosen = doc.layers.filter((l) => ids.includes(l.id) && !l.locked);
    if (!chosen.length) return notify('Layer locked');
    const move = (p: Uint32Array) => offsetPixels(p, doc.w, r, dx, dy);
    // With several frames selected, each selected frame's cels move the same way.
    const range = acrossRange(
      doc,
      chosen.map((l) => l.id),
      (c) => (c.mask ? { p: move(c.p), mask: move(c.mask) } : { p: move(c.p) }),
    );
    commit(
      'Offset',
      range || {
        ...doc,
        layers: doc.layers.map((l) =>
          chosen.includes(l) ? { ...l, p: move(l.p), mask: l.mask && move(l.mask) } : l,
        ),
      },
    );
    if (chosen.length < ids.length) notify('Locked layers were skipped');
    modal();
  }
  return (
    <>
      <Num label="Horizontal" min={-r[2]} max={r[2]} value={dx} on={X} />
      <Num label="Vertical" min={-r[3]} max={r[3]} value={dy} on={Y} />
      <small>Pixels that leave one edge wrap to the opposite edge.</small>
      {frames && <small>Applies to the {frames.length} selected frames.</small>}
      <div className="row">
        <B
          on={() => {
            X(r[2] >> 1);
            Y(r[3] >> 1);
          }}
        >
          Half
        </B>
        <B cls="primary" on={apply}>
          Offset
        </B>
      </div>
    </>
  );
}
// Layer → Outline…: draw an outline into the active layer's pixels, within the selection
// and the isolated cell. One undo step.
export function Outline() {
  const [side, S] = useState('Outside'),
    [corners, C] = useState('Square'),
    [color, K] = useState(ui.fg);
  function apply() {
    const l = current(doc);
    if (l.locked) return notify('Layer locked');
    let c = col(color);
    if (doc.indexed) c = nearest(c, doc.palette.map(col));
    patchLayer(
      { p: outline(l.p, doc.w, region(), c, side === 'Inside', corners === 'Square', sel) },
      'Outline',
    );
    modal();
  }
  return (
    <>
      <label>
        Position
        <Choice title="Position" value={side} items={['Outside', 'Inside']} on={S} />
      </label>
      <label>
        Corners
        <Choice title="Corners" value={corners} items={['Square', 'Plus']} on={C} />
      </label>
      <small>Square includes diagonal neighbors. Plus uses only the four sides.</small>
      <label>
        Color
        <input type="color" value={color} onChange={(e) => K(e.target.value.toUpperCase())} />
      </label>
      <B cls="primary" on={apply}>
        Outline
      </B>
    </>
  );
}
