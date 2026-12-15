import test from 'node:test';
import assert from 'node:assert/strict';
import { clampWindow, cleanLayout, imageType, windowKey } from '../src/windows.ts';

test('saved windows are clamped into a smaller viewport', () => {
  // Placed on a 2560 × 1440 monitor, restored on a 1024 × 768 iPad.
  const big = { x: 2200, y: 1300, w: 500, h: 400 };
  assert.deepEqual(clampWindow(big, 1024, 768), { x: 524, y: 368, w: 500, h: 400 });
  // A window larger than the screen shrinks to fit and sits at the origin.
  assert.deepEqual(clampWindow({ x: 50, y: 50, w: 3000, h: 2000 }, 1024, 768), {
    x: 0,
    y: 0,
    w: 1024,
    h: 768,
  });
  // Without a chosen size, the measured footprint keeps the whole window reachable.
  assert.deepEqual(clampWindow({ x: 2000, y: 900, fw: 268, fh: 500 }, 1024, 768), { x: 756, y: 268 });
  // Negative or missing values fall back to defaults inside the viewport.
  assert.deepEqual(clampWindow({ x: -40, y: Number.NaN }, 1024, 768, { x: 90, y: 130 }), { x: 0, y: 130 });
  assert.deepEqual(clampWindow({}, 1024, 768, { x: 90, y: 130 }), { x: 90, y: 130 });
  // Tiny sizes grow to the minimum.
  assert.deepEqual(clampWindow({ x: 10, y: 10, w: 20, h: 20 }, 1024, 768), { x: 10, y: 10, w: 160, h: 120 });
  assert.equal(windowKey('Canvas', 'Preview'), 'Canvas:Preview');
});

test('reference images are recognized by content and layouts are sanitized', () => {
  assert.equal(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10])), 'image/png');
  assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(
    imageType(new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP')])),
    'image/webp',
  );
  assert.equal(imageType(new Uint8Array([...Buffer.from('GIF89a')])), 'image/gif');
  assert.equal(imageType(new Uint8Array([...Buffer.from('BM')])), '');
  assert.equal(cleanLayout({ id: '../../etc' }), null);
  assert.deepEqual(
    cleanLayout({ id: 'a'.repeat(24), x: 5, w: 'x', zoom: 99, opacity: 0, visible: 0, extra: 1 }),
    {
      id: 'a'.repeat(24),
      x: 5,
      zoom: 32,
      opacity: 5,
      visible: true,
    },
  );
});
