// Edits across frames. With several frames selected in the timeline, Move, Offset, Flip
// and Recolor change the active layer's cel (and other selected layers' cels) in every
// selected frame as one undo step. Drawing tools always change the current frame only.
// The pixel work is mapFrames() in animation.ts; this module only decides the frames.
import { at, mapFrames, type Cel } from './animation';
import type { Doc, Layer } from './engine';
import { doc, ui } from './session';
import { selectedFrames } from './timeline';

/** False when the user turned range editing off in the timeline. */
export const rangeEditing = () => ui.opts.rangeEdits !== false;

/** The frames edits apply to when there are several, or null for the current frame only. */
export function rangeFrames(): number[] | null {
  if (!doc?.animations || !rangeEditing()) return null;
  const list = selectedFrames();
  return list.length > 1 ? list : null;
}

/**
 * Applies fn to the listed layers' cels in the selected frames of the current animation,
 * or returns null when edits apply to the current frame only. Locked layers are skipped.
 */
export function acrossRange(d: Doc, layerIds: string[], fn: (c: Cel, layer: Layer) => Cel): Doc | null {
  const list = rangeFrames();
  return list ? mapFrames(d, at(d).a, list, layerIds, fn) : null;
}
