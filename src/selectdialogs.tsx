import { useState } from 'react';
import { current, type Layer } from './engine';
import * as S from './selection';
import { commit, doc, modal, notify, sel, select, ui } from './session';
import { B, Choice, Num } from './widgets';

export const selectionTools = ['Marquee', 'Oval select', 'Lasso', 'Polygon select', 'Wand', 'Select color'];
// Saved selections live in project.json and in every history step, so very detailed
// masks are refused instead of bloating the project.
const MAX_RUNS = 65536;

/** A selection change is its own undo step. The document itself stays the same. */
export function selectStep(label: string, mask: Uint8Array | null, key = '') {
  const next = mask && mask.some(Boolean) ? mask : null;
  if (!next && !sel) return;
  // Someone watching another device's edits keeps a local selection without history.
  if (ui.viewer) return select(next);
  commit(label, doc, doc, next, key);
}

export function layerSelection(l: Layer = current(doc), mode: S.Combine = 'Replace') {
  const alpha = S.fromAlpha(l.p);
  if (mode === 'Replace' && !alpha.some(Boolean)) notify('The layer has no pixels');
  selectStep('Select layer pixels', S.combine(sel, alpha, mode));
}

/** Arrow keys move the outline, not the pixels, while a selection tool is active. */
export function nudgeSelection(key: string, big: boolean) {
  if (!sel || !selectionTools.includes(ui.tool)) return false;
  const n = big ? 10 : 1,
    [dx, dy] = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }[key] || [0, 0];
  if (!dx && !dy) return false;
  // Consecutive nudges merge into one undo step.
  selectStep('Move selection', S.shift(sel, doc.w, doc.h, dx, dy), 'nudge');
  return true;
}

/** Handles Select menu commands. Returns false for commands it does not own. */
export function selectionCommand(cmd: string) {
  const { w, h } = doc;
  switch (cmd) {
    case 'Select all':
      selectStep(cmd, new Uint8Array(w * h).fill(1));
      return true;
    case 'Deselect':
      selectStep(cmd, null);
      return true;
    case 'Invert selection':
      selectStep(cmd, S.invert(sel, w * h));
      return true;
    case 'Select layer pixels':
      layerSelection();
      return true;
    case 'Smooth selection':
      if (sel) selectStep(cmd, S.smooth(sel, w, h));
      else notify('Select an area first');
      return true;
    case 'Grow selection':
    case 'Shrink selection':
    case 'Border selection':
    case 'Transform selection':
    case 'Save selection':
      if (sel) modal(cmd);
      else notify('Select an area first');
      return true;
    case 'Load selection':
      if (doc.selections?.length) modal(cmd);
      else notify('No saved selections');
      return true;
  }
  return false;
}

// Forms use display: contents so their fields keep the dialog layout, and Enter applies.
function Form({ apply, children, label = 'Apply' }) {
  return (
    <form
      style={{ display: 'contents' }}
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
    >
      {children}
      <button className="primary">{label}</button>
    </form>
  );
}

function Amount({ t }: { t: string }) {
  const [n, N] = useState(ui.selAmount || 1),
    [shape, P] = useState<S.Shape>(ui.selShape || 'Square');
  return (
    <Form
      apply={() => {
        if (!sel) return notify('Select an area first');
        const k = Math.max(1, Math.min(64, Math.round(n) || 1)),
          f = { Grow: S.grow, Shrink: S.shrink, Border: S.border }[t.split(' ')[0]];
        Object.assign(ui, { selAmount: k, selShape: shape });
        selectStep(t, f(sel, doc.w, doc.h, k, shape));
        modal();
      }}
    >
      <Num
        label={t === 'Border selection' ? 'Width in pixels' : 'Pixels'}
        min={1}
        max={64}
        value={n}
        on={N}
      />
      <label>
        Shape
        <Choice title="Shape" value={shape} items={['Square', 'Diamond']} on={P} />
      </label>
      <small>Square includes diagonal neighbors. Diamond reaches only through edges.</small>
    </Form>
  );
}

function Scale() {
  const [sx, X] = useState(100),
    [sy, Y] = useState(100);
  return (
    <Form
      apply={() => {
        if (!sel) return notify('Select an area first');
        if (!sx || !sy) return notify('Scale cannot be zero');
        selectStep('Transform selection', S.scale(sel, doc.w, doc.h, sx / 100, sy / 100));
        modal();
      }}
    >
      <Num label="Horizontal scale %" min={-1000} max={1000} value={sx} on={X} />
      <Num label="Vertical scale %" min={-1000} max={1000} value={sy} on={Y} />
      <small>Scales the outline about its center. Negative values flip it. Pixels stay in place.</small>
    </Form>
  );
}

function Save() {
  const list = doc.selections || [],
    [name, N] = useState('Selection ' + (list.length + 1)),
    taken = list.some((s) => s.name === name.trim());
  return (
    <Form
      label={taken ? 'Replace' : 'Save'}
      apply={() => {
        const n = name.trim();
        if (!n) return notify('Enter a name');
        if (!sel) return notify('Select an area first');
        const rle = S.encode(sel);
        if (rle.length > MAX_RUNS) return notify('This selection is too detailed to save');
        commit('Save selection', {
          ...doc,
          selections: [...list.filter((s) => s.name !== n), { name: n, rle }],
        });
        modal();
      }}
    >
      <label>
        Name
        <input aria-label="Selection name" value={name} maxLength={80} onChange={(e) => N(e.target.value)} />
      </label>
      {taken && <small>A saved selection with this name will be replaced.</small>}
    </Form>
  );
}

function Load() {
  const [mode, M] = useState<S.Combine>(ui.selCombine || 'Replace'),
    list = doc.selections || [];
  return (
    <>
      <label>
        Mode
        <Choice
          title="Combine mode"
          value={mode}
          items={['Replace', 'Add', 'Subtract', 'Intersect']}
          on={(v) => {
            ui.selCombine = v;
            M(v);
          }}
        />
      </label>
      {!list.length && <p>No saved selections.</p>}
      {list.map((s, i) => (
        <div className="row" key={s.name + i}>
          <span style={{ flex: 1 }}>{s.name}</span>
          <B
            on={() => {
              const m = S.decode(s.rle, doc.w * doc.h);
              if (!m) return notify('This saved selection does not fit the canvas');
              selectStep('Load selection', S.combine(sel, m, mode));
              modal();
            }}
          >
            Load
          </B>
          <B
            n="Trash"
            tip={'Delete ' + s.name}
            on={() => {
              const rest = list.filter((x) => x !== s),
                next = { ...doc, selections: rest };
              if (!rest.length) delete next.selections;
              commit('Delete saved selection', next);
            }}
          />
        </div>
      ))}
    </>
  );
}

export function SelectDialog({ t }: { t: string }) {
  if (t === 'Transform selection') return <Scale />;
  if (t === 'Save selection') return <Save />;
  if (t === 'Load selection') return <Load />;
  return <Amount t={t} />;
}
