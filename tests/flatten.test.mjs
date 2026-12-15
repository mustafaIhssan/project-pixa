import test from 'node:test';
import assert from 'node:assert/strict';
import { unzlibSync } from 'fflate';
import { blank, single, rgb, channels } from '../src/engine.ts';
import { flatten } from '../src/flatten.ts';
import { encodePng } from '../src/atlas.ts';

// Two opaque layers in group G: blue below, red above.
function grouped(groups) {
  const d = blank('Flat', single(1, 1));
  const top = { ...d.layers[0], id: 'top', name: 'Top', p: new Uint32Array([rgb(255, 0, 0)]), group: 'G' };
  d.layers = [{ ...d.layers[0], p: new Uint32Array([rgb(0, 0, 255)]), group: 'G' }, top];
  d.active = 'top';
  d.groups = groups;
  return d;
}

test('flatten blends an isolated group as one image', () => {
  // Pass through keeps per-layer drawing: red covers blue.
  assert.deepEqual(channels(flatten(grouped(undefined))[0]), [255, 0, 0, 255]);
  // At 50% the group's combined image (red) is faded as a whole, so no blue shows through.
  const [r, g, b, a] = channels(flatten(grouped({ G: { opacity: 50, blend: 'Pass through' } }))[0]);
  assert.deepEqual([r, g, b], [255, 0, 0]);
  assert(Math.abs(a - 128) <= 1);
});

test('flatten applies a group blend mode over the layers below it', () => {
  const d = grouped({ G: { opacity: 100, blend: 'multiply' } });
  const white = { ...d.layers[0], id: 'base', name: 'Base', p: new Uint32Array([rgb(255, 255, 255)]) };
  delete white.group;
  d.layers = [white, ...d.layers];
  // Red multiplied over white stays red.
  assert.deepEqual(channels(flatten(d)[0]), [255, 0, 0, 255]);
  const warnings = [];
  flatten(grouped({ G: { opacity: 100, blend: 'overlay' } }), (m) => warnings.push(m));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Group "G"/);
});

test('atlas PNG encoder is the shared RGBA writer', () => {
  const png = encodePng(new Uint32Array([rgb(1, 2, 3, 4), rgb(5, 6, 7, 8)]), 2, 1);
  assert.equal(png[25], 6, 'color type RGBA');
  // IDAT starts after the 8-byte signature and the 25-byte IHDR chunk.
  const len = new DataView(png.buffer).getUint32(33),
    raw = unzlibSync(png.subarray(41, 41 + len));
  assert.deepEqual([...raw], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});
