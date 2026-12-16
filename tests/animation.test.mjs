import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { blank, layer, pack, remap, rgb, single, unpack } from '../src/engine.ts';
import {
  acrossFrames,
  addAnimation,
  addFrame,
  animationToSheet,
  blankPixels,
  budget,
  celBytes,
  celId,
  colorsIn,
  copyFramesTo,
  deleteAnimation,
  deleteFrames,
  duplicateAnimation,
  duplicateLayer,
  ensureAnimation,
  fpsToDuration,
  isBlank,
  isLinked,
  linkCels,
  mapCels,
  MAX_BYTES,
  mirrorAnimation,
  moveAnimation,
  moveFramesTo,
  refCounts,
  renameAnimation,
  reorderFrames,
  setAnimation,
  setDuration,
  setFramePivot,
  setStill,
  sheetToAnimation,
  showFrame,
  syncFrame,
  unlinkCels,
  WARN_BYTES,
} from '../src/animation.ts';
import { collect, decodeHistory, encodeHistory, reconnect, sameDoc } from '../src/history.ts';
import { flatten } from '../src/flatten.ts';
import { spriteSheet } from '../src/spritesheet.ts';

const RED = rgb(255, 0, 0),
  GREEN = rgb(0, 255, 0),
  BLUE = rgb(0, 0, 255);

// A 2 × 2 document with two layers, shown as one animation with one frame.
function make() {
  const d = blank('Anim', single(2, 2)),
    top = { ...layer('Top', 4), id: 'top' };
  return ensureAnimation({ ...d, layers: [{ ...d.layers[0], id: 'base' }, top], active: 'top' });
}
// Paints like a tool: the layer gets a new array and the commit syncs the frame.
function paint(d, id, values) {
  return syncFrame({
    ...d,
    layers: d.layers.map((l) => (l.id === id ? { ...l, p: Uint32Array.from(values) } : l)),
  });
}
const px = (d, id) => [...d.layers.find((l) => l.id === id).p];
const frames = (d, a = d.at.a) => d.animations[a].frames;

test('a document without animations gets one frame whose cels are its layers', () => {
  const d = make();
  assert.equal(d.animations.length, 1);
  assert.equal(d.animations[0].name, 'Animation 1');
  assert.deepEqual(d.at, { a: 0, f: 0 });
  assert.equal(frames(d)[0].duration, 100);
  // Layers without pixels have empty cels and show the shared blank array.
  assert.deepEqual(frames(d)[0].cels, { base: null, top: null });
  assert(isBlank(d.layers[0].p));
  assert.equal(d.layers[0].p, d.layers[1].p);
  // Unchanged documents pass through syncFrame untouched.
  assert.equal(syncFrame(d), d);
});

test('syncFrame writes edits into cels, linked frames and Same in every frame layers', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  const id = celId(frames(d)[0], 'base');
  assert(id);
  assert.equal(d.cels[id].p, d.layers[0].p);
  assert.equal(syncFrame(d), d);
  d = addFrame(d);
  d = addFrame(d);
  assert.deepEqual(d.at, { a: 0, f: 2 });
  // Copies are unlinked but share pixels until edited.
  const ids = frames(d).map((f) => celId(f, 'base'));
  assert.equal(new Set(ids).size, 3);
  assert.equal(d.cels[ids[2]].p, d.cels[ids[0]].p);
  // Link frames 1 and 3, then paint frame 3: frame 1 changes too, frame 2 does not.
  d = linkCels(d, 'base', 0, [0, 2]);
  assert(isLinked(d, 0, 0, 'base'));
  assert(!isLinked(d, 0, 1, 'base'));
  d = paint(d, 'base', [BLUE, 0, 0, 0]);
  assert.deepEqual(px(showFrame(d, 0, 0), 'base'), [BLUE, 0, 0, 0]);
  assert.deepEqual(px(showFrame(d, 0, 1), 'base'), [RED, 0, 0, 0]);
  // The cel left without a frame is dropped.
  assert.equal(Object.keys(d.cels).length, 2);
  // An empty Same in every frame layer: painting creates one cel for every frame.
  d = setStill(d, 'top', true);
  d = paint(d, 'top', [0, GREEN, 0, 0]);
  const tops = frames(d).map((f) => celId(f, 'top'));
  assert.equal(new Set(tops).size, 1);
  assert(tops[0]);
  assert.deepEqual(px(showFrame(d, 0, 0), 'top'), [0, GREEN, 0, 0]);
  // New frames keep the still cel, turning it off unlinks.
  d = addFrame(d, true);
  assert.equal(celId(frames(d)[3], 'top'), tops[0]);
  assert.equal(celId(frames(d)[3], 'base'), null);
  d = setStill(d, 'top', false);
  assert.equal(new Set(frames(d).map((f) => celId(f, 'top'))).size, 4);
  assert.equal(d.layers[1].still, undefined);
  // Painting an empty cel with nothing leaves it empty.
  d = paint(d, 'base', [0, 0, 0, 0]);
  assert.equal(celId(frames(d)[3], 'base'), null);
  assert(isBlank(d.layers[0].p));
});

test('showFrame swaps layer arrays and returns to the same arrays', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = paint(addFrame(d), 'base', [0, RED, 0, 0]);
  const second = d.layers[0].p,
    first = showFrame(d, 0, 0);
  assert.deepEqual(first.at, { a: 0, f: 0 });
  assert.deepEqual(px(first, 'base'), [RED, 0, 0, 0]);
  const back = showFrame(first, 0, 1);
  assert.equal(back.layers[0].p, second);
  assert.equal(syncFrame(back), back);
  // Indices are clamped and the same position returns the same document.
  assert.deepEqual(showFrame(d, 5, 9).at, { a: 0, f: 1 });
  assert.equal(showFrame(d, 0, 1), d);
});

test('frame operations: add, delete, reorder, move, copy, durations and pivots', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = addFrame(d, true);
  assert.equal(frames(d).length, 2);
  assert.equal(celId(frames(d)[1], 'base'), null);
  d = paint(d, 'base', [0, GREEN, 0, 0]);
  d = addFrame(d);
  d = paint(d, 'base', [0, 0, BLUE, 0]);
  const order = () => frames(d).map((f) => d.cels[celId(f, 'base')].p.findIndex(Boolean));
  assert.deepEqual(order(), [0, 1, 2]);
  // Reorder: the last frame moves first and stays selected.
  d = reorderFrames(d, 0, [2], 0);
  assert.deepEqual(order(), [2, 0, 1]);
  assert.deepEqual(d.at, { a: 0, f: 0 });
  assert.deepEqual(px(d, 'base'), [0, 0, BLUE, 0]);
  d = reorderFrames(d, 0, [0], 3);
  assert.deepEqual(order(), [0, 1, 2]);
  // Durations and FPS.
  d = setDuration(d, 0, [0, 1], fpsToDuration(12));
  assert.deepEqual(
    frames(d).map((f) => f.duration),
    [83, 83, 100],
  );
  assert.equal(setDuration(d, 0, [2], -5).animations[0].frames[2].duration, 100);
  d = setFramePivot(d, 0, 1, [1, 2]);
  assert.deepEqual(frames(d)[1].pivot, [1, 2]);
  assert.equal('pivot' in setFramePivot(d, 0, 1, null).animations[0].frames[1], false);
  // Delete: the selection moves to the frame taking its place. The last frame stays.
  d = showFrame(d, 0, 1);
  const gone = deleteFrames(d, 0, [1]);
  assert.equal(frames(gone).length, 2);
  assert.deepEqual(gone.at, { a: 0, f: 1 });
  assert.deepEqual(px(gone, 'base'), [0, 0, BLUE, 0]);
  assert.equal(Object.keys(gone.cels).length, 2);
  assert.throws(() => deleteFrames(d, 0, [0, 1, 2]), /at least one frame/);
  // Move and copy between animations.
  d = addAnimation(d, 'Walk');
  assert.equal(d.animations[1].name, 'Walk');
  assert.deepEqual(d.at, { a: 1, f: 0 });
  assert.equal(celId(frames(d, 1)[0], 'base'), null);
  const moved = moveFramesTo(d, 0, [0, 1], 1, 0);
  assert.equal(frames(moved, 0).length, 1);
  assert.equal(frames(moved, 1).length, 3);
  assert.deepEqual(moved.at, { a: 1, f: 0 });
  assert.equal(celId(frames(moved, 1)[0], 'base'), celId(frames(d, 0)[0], 'base'));
  assert.throws(() => moveFramesTo(d, 0, [0, 1, 2], 1), /at least one frame/);
  const copied = copyFramesTo(d, 0, [0, 2], 1);
  assert.equal(frames(copied, 0).length, 3);
  assert.equal(frames(copied, 1).length, 3);
  assert.notEqual(celId(frames(copied, 1)[1], 'base'), celId(frames(copied, 0)[0], 'base'));
  assert.deepEqual(px(showFrame(copied, 1, 1), 'base'), [RED, 0, 0, 0]);
});

test('animation operations: add, rename, duplicate, delete, reorder, settings and mirror', () => {
  let d = paint(make(), 'base', [RED, 0, GREEN, 0]);
  d = addFrame(d);
  d = linkCels(d, 'base', 0, [0, 1]);
  d = renameAnimation(d, 0, '  Idle ');
  assert.equal(d.animations[0].name, 'Idle');
  assert.equal(renameAnimation(d, 0, ' '), d);
  d = setAnimation(d, 0, { direction: 'Ping-pong', loop: false, pivot: [1, 1] });
  assert.deepEqual(
    [d.animations[0].direction, d.animations[0].loop, d.animations[0].pivot],
    ['Ping-pong', false, [1, 1]],
  );
  assert.equal(setAnimation(d, 0, { direction: 'Sideways' }).animations[0].direction, 'Ping-pong');
  // Duplicates are unlinked from the source but keep their own links.
  d = duplicateAnimation(d, 0);
  assert.equal(d.animations[1].name, 'Idle copy');
  assert.equal(d.at.a, 1);
  const [x, y] = frames(d, 1).map((f) => celId(f, 'base'));
  assert.equal(x, y);
  assert.notEqual(x, celId(frames(d, 0)[0], 'base'));
  // Mirror flips every cel horizontally and the pivots too.
  d = mirrorAnimation(d, 0);
  assert.equal(d.animations[1].name, 'Idle mirrored');
  assert.deepEqual(px(showFrame(d, 1, 0), 'base'), [0, RED, 0, GREEN]);
  assert.deepEqual(d.animations[1].pivot, [1, 1]);
  assert.deepEqual(px(showFrame(d, 0, 0), 'base'), [RED, 0, GREEN, 0]);
  assert.deepEqual(
    d.animations.map((a) => a.name),
    ['Idle', 'Idle mirrored', 'Idle copy'],
  );
  // Reorder keeps the selection on its animation.
  d = showFrame(d, 2, 0);
  d = moveAnimation(d, 2, 0);
  assert.deepEqual(
    d.animations.map((a) => a.name),
    ['Idle copy', 'Idle', 'Idle mirrored'],
  );
  assert.equal(d.at.a, 0);
  d = deleteAnimation(d, 0);
  assert.equal(d.animations.length, 2);
  assert.deepEqual(d.at, { a: 0, f: 0 });
  assert.throws(() => deleteAnimation(deleteAnimation(d, 0), 0), /at least one animation/);
  // Unlink gives each frame its own cel.
  d = unlinkCels(d, 'base', 0, [0, 1]);
  assert.equal(refCounts(d).get(celId(frames(d, 0)[0], 'base')), 1);
});

test('layer commands work across frames', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = paint(d, 'top', [0, GREEN, 0, 0]);
  d = addFrame(d, true);
  d = paint(d, 'base', [0, 0, BLUE, 0]);
  // A new layer gets empty cels in every frame.
  const added = syncFrame({ ...d, layers: [...d.layers, { ...layer('New', 4), id: 'new' }] });
  for (const f of frames(added)) assert.equal(f.cels.new, null);
  // Deleting a layer removes its cels.
  const removed = syncFrame({ ...d, layers: d.layers.filter((l) => l.id !== 'top') });
  assert.deepEqual(
    frames(removed).map((f) => Object.keys(f.cels)),
    [['base'], ['base']],
  );
  assert.equal(Object.keys(removed.cels).length, 2);
  // Duplicating copies every frame's cel under new ids.
  const dup = duplicateLayer(d, 'base');
  const copy = dup.layers[1];
  assert.equal(copy.name, 'Layer 1 copy');
  assert.equal(dup.active, copy.id);
  assert.deepEqual(px(showFrame(dup, 0, 0), copy.id), [RED, 0, 0, 0]);
  assert.deepEqual(px(dup, copy.id), [0, 0, BLUE, 0]);
  assert.notEqual(celId(frames(dup)[0], copy.id), celId(frames(dup)[0], 'base'));
  // Merge down, cel by cel, with the existing per-frame logic (here flatten()).
  const merge = (f) => {
    const l = { ...layer('Merged', 0), id: 'merged', p: flatten({ ...f, variant: -1 }) };
    return { ...f, layers: [l], active: 'merged' };
  };
  const merged = acrossFrames(d, merge);
  assert.deepEqual(
    merged.layers.map((l) => l.id),
    ['merged'],
  );
  assert.deepEqual(px(showFrame(merged, 0, 0), 'merged'), [RED, GREEN, 0, 0]);
  assert.deepEqual(px(showFrame(merged, 0, 1), 'merged'), [0, 0, BLUE, 0]);
  assert.deepEqual(merged.at, d.at);
  // Frames with the same cels merge once and stay linked; untouched layers keep their cels.
  let linked = linkCels(addFrame(showFrame(d, 0, 0)), 'base', 0, [0, 1]);
  linked = linkCels(linked, 'top', 0, [0, 1]);
  const both = acrossFrames(linked, merge);
  assert.equal(celId(frames(both)[0], 'merged'), celId(frames(both)[1], 'merged'));
  const keep = acrossFrames(d, (f) => ({ ...f, layers: f.layers.map((l) => ({ ...l, name: 'x' })) }));
  assert.equal(celId(frames(keep)[0], 'base'), celId(frames(d)[0], 'base'));
});

test('mapCels and colorsIn follow the frame scope', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = paint(addFrame(d, true), 'base', [RED, RED, 0, 0]);
  d = paint(addAnimation(d), 'base', [RED, 0, 0, RED]);
  d = showFrame(d, 0, 1);
  const recolor = (c) => ({ ...c, p: remap(c.p, { '#FF0000': '#0000FF' }) });
  const reds = (x) =>
    x.animations.flatMap((an, a) =>
      an.frames.map((_, f) => px(showFrame(x, a, f), 'base').filter((v) => v === RED).length),
    );
  assert.deepEqual(reds(d), [1, 2, 2]);
  assert.deepEqual(reds(mapCels(d, recolor, 'This frame')), [1, 0, 2]);
  assert.deepEqual(reds(mapCels(d, recolor, 'This animation')), [0, 0, 2]);
  assert.deepEqual(reds(mapCels(d, recolor)), [0, 0, 0]);
  assert.deepEqual(px(mapCels(d, recolor), 'base'), [BLUE, BLUE, 0, 0]);
  // Layers can be skipped, for example locked ones.
  assert.deepEqual(reds(mapCels(d, (c, l) => (l.id === 'top' ? recolor(c) : c))), [1, 2, 2]);
  assert.deepEqual(colorsIn(d), [{ c: '#FF0000', n: 5 }]);
  assert.deepEqual(
    colorsIn(d, () => true, 'This frame'),
    [{ c: '#FF0000', n: 2 }],
  );
  assert.deepEqual(
    colorsIn(d, (l) => l.id === 'top'),
    [],
  );
});

test('PIXA version 2 stores each cel once and reads version 1 files', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = paint(d, 'top', [0, GREEN, 0, 0]);
  d = addFrame(d);
  d = addFrame(d);
  d = linkCels(d, 'base', 0, [0, 1, 2]);
  d = paint(d, 'top', [0, 0, BLUE, 0]);
  d = setDuration(d, 0, [1], 250);
  const files = unzipSync(pack(d)),
    json = JSON.parse(strFromU8(files['project.json']));
  assert.equal(json.format, 2);
  assert.equal('p' in json.layers[0], false);
  // One base cel linked into three frames, and three unlinked top cels.
  assert.deepEqual(Object.keys(files).sort(), [
    ...Object.keys(d.cels)
      .map((id) => 'cels/' + id + '.rgba')
      .sort(),
    'project.json',
  ]);
  assert.equal(Object.keys(files).length, 5);
  const back = unpack(pack(d));
  assert.deepEqual(back, d);
  assert(sameDoc(back, d));
  assert.equal(back.cels[celId(frames(back)[0], 'base')].p, back.cels[celId(frames(back)[2], 'base')].p);
  // Indexed files store palette indices per cel.
  const indexed = unpack(pack({ ...d, indexed: true, palette: ['#FF0000', '#00FF00', '#0000FF'] }));
  assert.deepEqual(px(indexed, 'top'), [0, 0, BLUE, 0]);
  // Version 1: layer pixels at the top level become one animation with one frame.
  const v1 = blank('Old', single(2, 1));
  const { p, ...meta } = v1.layers[0];
  const old = unpack(
    zipSync({
      'project.json': strToU8(JSON.stringify({ ...v1, layers: [meta], format: 1 })),
      '0.rgba': new Uint8Array(Uint32Array.from([RED, 0]).buffer),
    }),
  );
  assert.equal(old.animations.length, 1);
  assert.deepEqual(px(old, meta.id), [RED, 0]);
  assert.equal(old.cels[celId(old.animations[0].frames[0], meta.id)].p, old.layers[0].p);
});

test('damaged version 2 files are repaired on open', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = addFrame(d);
  const files = unzipSync(pack(d)),
    json = JSON.parse(strFromU8(files['project.json'])),
    good = celId(d.animations[0].frames[0], 'base');
  json.animations[0].frames[0].duration = 'slow';
  json.animations[0].frames[1].duration = -4;
  json.animations[0].frames[1].cels = { base: 'missing', top: '../../x', ghost: good };
  json.animations[0].direction = 'Sideways';
  json.animations[0].loop = 'yes';
  json.animations.push({ id: json.animations[0].id, name: 5, frames: [] }, null);
  json.at = { a: 7, f: -3 };
  files['project.json'] = strToU8(JSON.stringify(json));
  // A truncated cel becomes empty instead of failing the whole project.
  files['cels/' + good + '.rgba'] = files['cels/' + good + '.rgba'].slice(0, 6);
  const back = unpack(zipSync(files));
  assert.equal(back.animations.length, 2);
  const [a, b] = back.animations;
  assert.deepEqual(
    a.frames.map((f) => f.duration),
    [100, 100],
  );
  assert.deepEqual(a.frames[1].cels, { base: null, top: null });
  assert.deepEqual(a.frames[0].cels, { base: null, top: null });
  assert.equal(a.direction, 'Forward');
  assert.equal(a.loop, true);
  assert.notEqual(b.id, a.id);
  assert.equal(b.name, 'Animation 2');
  assert.equal(b.frames.length, 1);
  assert.deepEqual(back.at, { a: 1, f: 0 });
  assert.deepEqual(back.cels, {});
  // A file without animations still opens with one empty frame.
  delete json.animations;
  files['project.json'] = strToU8(JSON.stringify(json));
  assert.equal(unpack(zipSync(files)).animations[0].frames.length, 1);
});

test('history stores cels once and restores frames', () => {
  let d0 = paint(make(), 'base', [RED, 0, 0, 0]);
  let d1 = addFrame(d0);
  let d2 = paint(d1, 'base', [0, GREEN, 0, 0]);
  const h = {
    head: d2,
    undo: [
      { label: 'Pencil', d: d0, s: null },
      { label: 'New frame', d: d1, s: null },
    ],
    redo: [],
    snapshots: [],
    time: 3,
  };
  // The red array is shared by the cels of all three documents; green is new.
  assert.equal(collect(h).arrays.filter((a) => !isBlank(a)).length, 2);
  const back = decodeHistory(encodeHistory(h));
  assert(sameDoc(back.head, d2));
  assert(sameDoc(back.undo[1].d, d1));
  assert(!sameDoc(back.undo[1].d, d2));
  assert.deepEqual(back.head.at, { a: 0, f: 1 });
  assert.deepEqual(px(showFrame(back.head, 0, 0), 'base'), [RED, 0, 0, 0]);
  const r = reconnect(back, unpack(pack(d2)));
  assert.equal(r.bridged, false);
  assert(isBlank(r.undo[0].d.layers[1].p));
  // Moving to another frame is a different document for the stored head.
  assert(!sameDoc(back.head, showFrame(d2, 0, 0)));
  // Histories written before animation decode with one frame.
  const plain = blank('Plain', single(2, 2));
  const files = unzipSync(encodeHistory({ head: plain, undo: [], redo: [], snapshots: [], time: 1 }));
  const meta = JSON.parse(strFromU8(files['history.json']));
  delete meta.head.animations;
  delete meta.head.cels;
  delete meta.head.at;
  files['history.json'] = strToU8(JSON.stringify(meta));
  const older = decodeHistory(zipSync(files));
  assert.equal(older.head.animations.length, 1);
  assert(sameDoc(older.head, plain));
});

test('sheets convert to animations and back', () => {
  const s = {
    cw: 2,
    ch: 1,
    cols: 3,
    rows: 2,
    gap: 1,
    pad: 1,
    names: ['walk_0', '', '', ''],
    pivot: [1, 1],
    slice: 1,
  };
  let d = blank('Sheet', s);
  assert.deepEqual([d.w, d.h], [10, 5]);
  const p = new Uint32Array(50);
  p[1 * 10 + 1] = RED; // row 1, cell 1
  p[1 * 10 + 4] = GREEN; // row 1, cell 2
  p[3 * 10 + 1] = BLUE; // row 2, cell 1
  d = ensureAnimation({
    ...d,
    layers: [
      { ...d.layers[0], p },
      { ...layer('Empty', 50), still: true },
    ],
  });
  const anim = sheetToAnimation(d);
  assert.deepEqual([anim.w, anim.h], [2, 1]);
  assert.deepEqual(anim.sheet, { cw: 2, ch: 1, cols: 1, rows: 1, gap: 0, pad: 0, slice: 1 });
  assert.deepEqual(
    anim.animations.map((a) => [a.name, a.frames.length]),
    [
      ['walk', 2],
      ['Row 2', 1],
    ],
  );
  assert.deepEqual(anim.animations[0].frames[1].pivot, [1, 1]);
  const base = anim.layers[0].id;
  assert.deepEqual(px(showFrame(anim, 0, 1), base), [GREEN, 0]);
  assert.deepEqual(px(showFrame(anim, 1, 0), base), [BLUE, 0]);
  assert.equal(anim.layers[1].still, undefined);
  assert.throws(() => sheetToAnimation(anim), /frames/);
  assert.throws(() => sheetToAnimation(make()), /more than one cell/);
  // Back to a sheet: columns from the longest row, rows from the animations, no gaps.
  const sheet = animationToSheet(anim);
  assert.deepEqual([sheet.w, sheet.h], [4, 2]);
  assert.deepEqual(
    { ...sheet.sheet, names: undefined },
    { cw: 2, ch: 1, cols: 2, rows: 2, gap: 0, pad: 0, names: undefined, pivot: [1, 1], slice: 1 },
  );
  assert.deepEqual(sheet.sheet.names, ['walk_0', 'walk_1', 'Row 2_0', '']);
  assert.deepEqual(px(sheet, base), [RED, 0, GREEN, 0, BLUE, 0, 0, 0]);
  assert.equal(sheet.animations[0].frames.length, 1);
  assert.throws(() => animationToSheet(sheet), /one frame/);
});

test('sprite sheet export places frames by row and writes frame tags', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  d = paint(addFrame(d), 'base', [0, GREEN, 0, 0]);
  d = setDuration(d, 0, [1], 40);
  d = renameAnimation(d, 0, 'idle');
  d = paint(addAnimation(d, 'run'), 'top', [0, 0, 0, BLUE]);
  d = setAnimation(d, 1, { direction: 'Ping-pong', loop: false, pivot: [1, 2] });
  d = setFramePivot(d, 0, 1, [0, 0]);
  let composed = 0;
  const s = spriteSheet(d, (f) => (composed++, flatten(f)), { name: 'hero' });
  assert.equal(composed, 3);
  assert.deepEqual([s.w, s.h], [4, 4]);
  const at = (x, y) => s.pixels[y * s.w + x];
  assert.equal(at(0, 0), RED);
  assert.equal(at(3, 0), GREEN);
  assert.equal(at(1, 3), BLUE);
  assert.equal(s.pixels.filter(Boolean).length, 3);
  assert.deepEqual(Object.keys(s.data.frames), ['idle_0', 'idle_1', 'run_0']);
  assert.deepEqual(s.data.frames.idle_1, {
    frame: { x: 2, y: 0, w: 2, h: 2 },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: 2, h: 2 },
    sourceSize: { w: 2, h: 2 },
    pivot: { x: 0, y: 0 },
    duration: 40,
  });
  assert.deepEqual(s.data.frames.idle_0.pivot, { x: 0.5, y: 0.5 });
  assert.deepEqual(s.data.frames.run_0.pivot, { x: 0.5, y: 1 });
  assert.deepEqual(s.data.meta.frameTags, [
    { name: 'idle', from: 0, to: 1, direction: 'forward', loop: true },
    { name: 'run', from: 2, to: 2, direction: 'pingpong', loop: false, pivot: { x: 0.5, y: 1 } },
  ]);
  assert.deepEqual(
    { ...s.data.meta, frameTags: undefined },
    {
      app: 'Pixa',
      image: 'hero.png',
      format: 'RGBA8888',
      size: { w: 4, h: 4 },
      scale: '1',
      frameTags: undefined,
    },
  );
  const big = spriteSheet(d, flatten, { scale: 2 });
  assert.deepEqual([big.w, big.h], [8, 8]);
  assert.equal(big.pixels[1 * 8 + 1], RED);
  assert.deepEqual(big.data.frames.idle_1.frame, { x: 4, y: 0, w: 4, h: 4 });
});

test('the memory budget counts unique cel pixels once', () => {
  let d = paint(make(), 'base', [RED, 0, 0, 0]);
  assert.equal(celBytes(d), 16);
  // Copies and links share arrays, so they cost nothing until edited.
  d = addFrame(addFrame(d));
  assert.equal(celBytes(d), 16);
  d = paint(d, 'base', [GREEN, 0, 0, 0]);
  assert.equal(celBytes(d), 32);
  assert.equal(budget(d), 'ok');
  // Many unique 4 MB cels cross the warning and refusal thresholds. Views of one buffer
  // are distinct arrays to the budget, which keeps the test light.
  const side = 1024,
    buffer = new ArrayBuffer(side * side * 4),
    one = ensureAnimation(blank('Big', single(side, side))),
    id = one.layers[0].id,
    many = (k) => {
      const cels = {},
        frames = [];
      for (let i = 0; i < k; i++) {
        cels['c' + i] = { p: new Uint32Array(buffer) };
        frames.push({ id: 'f' + i, duration: 100, cels: { [id]: 'c' + i } });
      }
      return { ...one, cels, animations: [{ ...one.animations[0], frames }] };
    };
  assert.equal(budget(many(64)), 'ok');
  assert(celBytes(many(65)) > WARN_BYTES);
  assert.equal(budget(many(65)), 'warn');
  assert(celBytes(many(129)) > MAX_BYTES);
  assert.equal(budget(many(129)), 'full');
  // Linked cels count once.
  const linked = many(129);
  for (const f of linked.animations[0].frames) f.cels[id] = 'c0';
  assert.equal(budget(syncFrame(showFrame(linked, 0, 0))), 'ok');
  assert.equal(blankPixels(4).length, 4);
});
