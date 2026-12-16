// Pure helpers for floating windows and reference images. No DOM or React, so Node tests import them.

export type Placement = {
  x: number;
  y: number;
  // A size the user chose with the resize grip.
  w?: number;
  h?: number;
  // The measured footprint when last placed, used only to keep the window on screen.
  fw?: number;
  fh?: number;
};

export const MIN_W = 160,
  MIN_H = 120;

// Saved windows are keyed by layout as well as name, since Studio and Canvas arrange them differently.
export const windowKey = (layout: string, name: string) => layout + ':' + name;

const finite = (v: any, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const within = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Fit a saved placement into the current viewport, so a window placed on a large monitor
// still opens fully reachable on a smaller screen such as an iPad.
export function clampWindow(r: Partial<Placement>, vw: number, vh: number, fallback = { x: 80, y: 160 }) {
  const out: Placement = { x: 0, y: 0 };
  if (r.w != null && Number.isFinite(r.w)) out.w = Math.round(within(r.w, Math.min(MIN_W, vw), vw));
  if (r.h != null && Number.isFinite(r.h)) out.h = Math.round(within(r.h, Math.min(MIN_H, vh), vh));
  const fw = Math.min(out.w ?? finite(r.fw, 80), vw),
    fh = Math.min(out.h ?? finite(r.fh, 40), vh);
  out.x = Math.round(within(finite(r.x, fallback.x), 0, Math.max(0, vw - fw)));
  out.y = Math.round(within(finite(r.y, fallback.y), 0, Math.max(0, vh - fh)));
  return out;
}

export const REFERENCE_LIMIT = 32 * 1024 * 1024,
  MAX_REFERENCES = 64;

// The image type from its leading bytes. An empty string means the bytes need re-encoding.
export function imageType(b: Uint8Array) {
  const at = (i: number, s: number[]) => s.every((v, j) => b[i + j] === v);
  if (at(0, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return '';
}

export type ReferenceLayout = {
  id: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  zoom: number;
  opacity: number;
  visible: boolean;
};

// Keep only known fields with sane values. Used for manifests from storage or the host.
export function cleanLayout(r: any): ReferenceLayout | null {
  if (!r || typeof r.id !== 'string' || !/^[a-f0-9]{24}$/.test(r.id)) return null;
  const out: ReferenceLayout = {
    id: r.id,
    zoom: within(finite(r.zoom, 1), 0.25, 32),
    opacity: within(finite(r.opacity, 100), 5, 100),
    visible: r.visible !== false,
  };
  for (const k of ['x', 'y', 'w', 'h']) if (Number.isFinite(r[k])) out[k] = within(r[k], -1e5, 1e5);
  return out;
}
/** Dock panels that start hidden until shown in Preferences. */
export const HIDDEN_PANELS = ['Brushes'];
/** Whether a dock panel is hidden: by choice, or by default for optional panels. */
export const panelClosed = (o: { closed?: Record<string, boolean> }, k: string) =>
  o.closed?.[k] ?? HIDDEN_PANELS.includes(k);
