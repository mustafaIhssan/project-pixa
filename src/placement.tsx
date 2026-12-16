import { useEffect } from 'react';
import { opt, render, ui } from './session';
import { clampWindow, windowKey } from './windows';

// Floating windows remember their position, size and whether they are open, per browser and
// per layout, in ui.opts.floats. Restored placements are clamped to the current viewport.
export function place(name: string, x = 80, y = 160) {
  const key = windowKey(ui.mode, name),
    saved = ui.opts.floats?.[key] || {};
  return {
    ...clampWindow(saved, innerWidth, innerHeight, { x, y }),
    onPlace: (p: any) => {
      const floats = ui.opts.floats || {};
      opt({ floats: { ...floats, [key]: { ...floats[key], ...p } } });
    },
  };
}
// Which windows are open. The Canvas layout also keeps its Layers or Color popover.
function openWindows() {
  const open: Record<string, any> = { Preview: !!ui.mini, References: ui.references !== false };
  if (ui.mode === 'Canvas') open.Pop = ui.pop || '';
  return open;
}
let layout = '';
// Renders nothing. After each render it records open windows, and on start or a layout
// switch it reopens the windows that layout had.
export function WindowMemory() {
  useEffect(() => {
    const saved = ui.opts.floats || {};
    if (ui.mode !== layout) {
      layout = ui.mode;
      const open = (n: string) => saved[windowKey(layout, n)]?.open;
      ui.mini = !!open('Preview');
      ui.references = open('References') ?? true;
      if (layout === 'Canvas') ui.pop = open('Pop') || null;
      render();
      return;
    }
    let next = saved;
    for (const [n, v] of Object.entries(openWindows())) {
      const k = windowKey(layout, n);
      if (next[k]?.open !== v) next = { ...next, [k]: { ...next[k], open: v } };
    }
    if (next !== saved) {
      // Saved quietly: the interface already shows this state.
      ui.opts.floats = next;
      localStorage.pixaSettings = JSON.stringify(ui.opts);
    }
  });
  return null;
}
