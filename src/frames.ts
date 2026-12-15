// Animation commands for menus and the timeline. Each one wraps a pure operation from
// animation.ts and commits it as a single undo step. Moving between frames (goFrame,
// stepFrame, stepAnimation) is not an undo step. Commands return true when they changed
// the document; refusals and errors are reported with notify().
import * as A from './animation';
import type { Doc, Layer } from './engine';
import { commit, doc, editable, goFrame, notify, roomFor, sel } from './session';

export { goFrame };

/** Commits fn(doc) under label. grow refuses the change above the memory budget. */
export function edit(label: string, fn: (d: Doc) => Doc, grow = false, key = '', keepSelection = true) {
  if (!doc || !editable()) return false;
  let next: Doc;
  try {
    next = fn(doc);
  } catch (e) {
    notify(e.message || String(e));
    return false;
  }
  if (next === doc || (grow && !roomFor(next))) return false;
  commit(label, next, doc, keepSelection && next.w === doc.w && next.h === doc.h ? sel : null, key);
  return true;
}

const here = () => A.at(doc);
const current = () => [here().f];

// Navigation ----------------------------------------------------------------

/** Moves delta frames within the current animation, clamped unless wrap is set. */
export function stepFrame(delta: number, wrap = false) {
  const { a, f } = A.neighbor(doc, delta, wrap);
  goFrame(a, f);
  return { a, f };
}
/** Moves delta animations, keeping the frame index where the row is long enough. */
export function stepAnimation(delta: number) {
  const n = doc.animations.length,
    a = Math.max(0, Math.min(n - 1, here().a + delta));
  goFrame(a, here().f);
}

// Frames --------------------------------------------------------------------

/** New frame after the current one: a copy with unlinked cels, or empty when empty is set. */
export const newFrame = (empty = false) =>
  edit(empty ? 'New blank frame' : 'New frame', (d) => A.addFrame(d, empty), true);
/** Deletes frames of animation a (default: the current frame). */
export const deleteFrames = (indices = current(), a = here().a) =>
  edit(indices.length > 1 ? 'Delete frames' : 'Delete frame', (d) => A.deleteFrames(d, a, indices));
/** Moves frames of animation a before the frame at index to. */
export const reorderFrames = (indices: number[], to: number, a = here().a) =>
  edit('Reorder frames', (d) => A.reorderFrames(d, a, indices, to));
/** Moves frames of animation a into animation b, before index to (default: the end). */
export const moveFramesTo = (indices: number[], b: number, to?: number, a = here().a) =>
  edit('Move frames', (d) => A.moveFramesTo(d, a, indices, b, to));
/** Copies frames of animation a into animation b with unlinked cels. */
export const copyFramesTo = (indices: number[], b: number, to?: number, a = here().a) =>
  edit('Copy frames', (d) => A.copyFramesTo(d, a, indices, b, to), true);
/** Sets frame durations in milliseconds. Typing or dragging merges into one undo step. */
export const setDuration = (indices: number[], ms: number, a = here().a) =>
  edit('Frame duration', (d) => A.setDuration(d, a, indices, ms), false, 'duration:' + a);
/** Sets frame durations from frames per second. */
export const setFps = (indices: number[], fps: number, a = here().a) =>
  setDuration(indices, A.fpsToDuration(fps), a);
/** Sets or (with null) clears the pivot override of a frame. */
export const setFramePivot = (f: number, pivot: [number, number] | null, a = here().a) =>
  edit('Frame pivot', (d) => A.setFramePivot(d, a, f, pivot));

// Animations ----------------------------------------------------------------

export const addAnimation = (name = '') => edit('New animation', (d) => A.addAnimation(d, name), true);
export const renameAnimation = (a: number, name: string) =>
  edit('Rename animation', (d) => A.renameAnimation(d, a, name));
export const duplicateAnimation = (a = here().a) =>
  edit('Duplicate animation', (d) => A.duplicateAnimation(d, a), true);
export const deleteAnimation = (a = here().a) => edit('Delete animation', (d) => A.deleteAnimation(d, a));
export const moveAnimation = (from: number, to: number) =>
  edit('Reorder animations', (d) => A.moveAnimation(d, from, to));
/** Direction, loop, pivot (null clears) or name of an animation. */
export const setAnimation = (a: number, patch: Parameters<typeof A.setAnimation>[2]) =>
  edit('Animation settings', (d) => A.setAnimation(d, a, patch));
export const mirrorAnimation = (a = here().a) =>
  edit('Mirror animation', (d) => A.mirrorAnimation(d, a), true);

// Linked cels ---------------------------------------------------------------

/** Links the layer's cels in frames of animation a to the first selected frame's cel. */
export const linkCels = (layer: string, indices: number[], a = here().a) =>
  edit('Link cels', (d) => A.linkCels(d, layer, a, indices));
/** Gives the layer's cels in frames of animation a their own copies. */
export const unlinkCels = (layer: string, indices: number[], a = here().a) =>
  edit('Unlink cels', (d) => A.unlinkCels(d, layer, a, indices));
/** "Same in every frame" for a layer. */
export const setStill = (layer: Layer['id'], on: boolean) =>
  edit('Same in every frame', (d) => A.setStill(d, layer, on));

// Sheet conversion ----------------------------------------------------------

export const convertSheetToAnimation = () =>
  edit('Convert sheet to animation', (d) => A.sheetToAnimation(d), true, '', false);
export const convertAnimationToSheet = () =>
  edit('Convert animation to sheet', (d) => A.animationToSheet(d), false, '', false);
