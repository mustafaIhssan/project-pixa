import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, zipSync } from 'fflate';
import { blank, single, pack, unpack } from '../src/engine.ts';
import {
  collect,
  encodeHistory,
  decodeHistory,
  peekHistory,
  sameDoc,
  reconnect,
  OUTSIDE,
} from '../src/history.ts';

// Simulates a few edits the way commit() records them: each step keeps the previous
// document, and unchanged layers stay shared by reference.
function edits() {
  let d0 = blank('History', single(4, 4));
  let second = { ...d0.layers[0], id: 'second', name: 'Layer 2', p: new Uint32Array(16) };
  let d1 = { ...d0, layers: [...d0.layers, second] };
  let p = d1.layers[0].p.slice();
  p[3] = 0xff0000ff;
  let d2 = { ...d1, layers: [{ ...d1.layers[0], p, mask: new Uint32Array(16).fill(0xffffffff) }, second] };
  let s = new Uint8Array(16).fill(1);
  return { d0, d1, d2, s };
}

test('history roundtrip shares unchanged layers and keeps labels, selections and snapshots', () => {
  const { d0, d1, d2, s } = edits();
  const h = {
    head: d2,
    undo: [
      { label: 'Add layer', d: d0, s: null },
      { label: 'Pencil', d: d1, s },
    ],
    redo: [],
    snapshots: [{ label: 'Clean', d: d0, s: null }],
    time: 42,
  };
  const { meta, arrays } = collect(h);
  // d0 layer, d1 second layer, d2 painted layer and mask, plus one selection.
  assert.equal(arrays.length, 5);
  const bytes = encodeHistory(h);
  assert.equal(unzipSync(bytes)['history.json'].length > 0, true);
  assert.deepEqual(peekHistory(bytes), { id: d2.id, time: 42, dropped: 0 });
  const back = decodeHistory(bytes);
  assert.deepEqual(
    back.undo.map((x) => x.label),
    ['Add layer', 'Pencil'],
  );
  assert(sameDoc(back.head, d2));
  assert(sameDoc(back.undo[0].d, d0));
  assert.deepEqual(back.undo[1].s, s);
  assert.equal(back.snapshots[0].label, 'Clean');
  // Sharing survives decoding, so restored history costs no more memory than before.
  assert.equal(back.undo[1].d.layers[1].p, back.head.layers[1].p);
  assert.equal(back.snapshots[0].d.layers[0].p, back.undo[0].d.layers[0].p);
  assert.equal(meta.dropped, 0);
});

test('the budget drops the oldest undo steps first and keeps the head and snapshots', () => {
  const { d0, d1, d2 } = edits();
  const older = { ...d0, layers: [{ ...d0.layers[0], p: new Uint32Array(16).fill(5) }] };
  const h = {
    head: d2,
    undo: [
      { label: 'Old', d: older, s: null },
      { label: 'Recent', d: d1, s: null },
    ],
    redo: [
      {
        label: 'Next',
        d: { ...d2, layers: [{ ...d2.layers[0], p: new Uint32Array(16) }, d2.layers[1]] },
        s: null,
      },
    ],
    snapshots: [{ label: 'Kept', d: older, s: null }],
    time: 1,
  };
  // Snapshots are always kept, so Old costs nothing extra. Recent and Next need 64 bytes each.
  let { meta } = collect(h, 64);
  assert.deepEqual(
    meta.undo.map((x) => x.label),
    ['Old', 'Recent'],
  );
  assert.equal(meta.redo.length, 0);
  assert.equal(meta.dropped, 1);
  h.snapshots = [];
  ({ meta } = collect(h, 64));
  assert.deepEqual(
    meta.undo.map((x) => x.label),
    ['Recent'],
  );
  assert.equal(meta.dropped, 2);
  const back = decodeHistory(encodeHistory(h, 0));
  assert.equal(back.undo.length, 0);
  assert(sameDoc(back.head, d2));
});

test('reopening a matching file restores redo; a different file gets a bridging step', () => {
  const { d0, d1, d2 } = edits();
  const h = decodeHistory(
    encodeHistory({
      head: d1,
      undo: [{ label: 'Add layer', d: d0, s: null }],
      redo: [{ label: 'Pencil', d: d2, s: null }],
      snapshots: [],
      time: 1,
    }),
  );
  // A saved and reopened project adds format and reorders keys but still matches.
  const reopened = unpack(pack(d1));
  let r = reconnect(h, reopened);
  assert.equal(r.bridged, false);
  assert.equal(r.redo.length, 1);
  r = reconnect(h, d2);
  assert.equal(r.bridged, true);
  assert.deepEqual(
    r.undo.map((x) => x.label),
    ['Add layer', OUTSIDE],
  );
  assert(sameDoc(r.undo[1].d, d1));
  assert.equal(r.redo.length, 0);
});

test('corrupt or mismatched history is rejected', () => {
  const { d1 } = edits();
  const good = encodeHistory({ head: d1, undo: [], redo: [], snapshots: [], time: 1 });
  assert.throws(() => decodeHistory(new Uint8Array(8)));
  const files = unzipSync(good);
  const meta = JSON.parse(new TextDecoder().decode(files['history.json']));
  meta.arrays[0].length = 3;
  files['history.json'] = new TextEncoder().encode(JSON.stringify(meta));
  assert.throws(() => decodeHistory(zipSync(files)));
});
