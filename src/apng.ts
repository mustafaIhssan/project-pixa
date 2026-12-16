// Animated PNG encoder. Pure: no DOM. Frames are full-canvas 8-bit RGBA with exact
// durations, written with the chunk writer and CRC from png.ts.
import { chunk, concat, header, imageData, SIGNATURE } from './png.ts';

export type ApngFrame = { p: Uint32Array; duration: number };

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** A duration in milliseconds as the fraction num / den seconds, in lowest terms. */
export function delayFraction(ms: number): [number, number] {
  const n = Math.max(0, Math.min(65535, Math.round(ms))),
    k = gcd(n, 1000) || 1;
  return [n / k, 1000 / k];
}

/**
 * Encodes frames, in play order, as APNG: acTL, then fcTL and IDAT for the first frame and
 * fcTL and fdAT for the rest, with one sequence number counter across fcTL and fdAT.
 * Every frame replaces the whole canvas (dispose NONE, blend SOURCE), so alpha is exact.
 * loop plays forever (num_plays 0); otherwise the animation plays once.
 */
export function encodeAPNG(frames: ApngFrame[], w: number, h: number, { loop }: { loop: boolean }) {
  if (!frames.length) throw Error('Nothing to export');
  const parts = [SIGNATURE, header(w, h, 6)],
    actl = new Uint8Array(8),
    av = new DataView(actl.buffer);
  av.setUint32(0, frames.length);
  av.setUint32(4, loop ? 0 : 1);
  parts.push(chunk('acTL', actl));
  let seq = 0;
  frames.forEach((f, i) => {
    if (f.p.length !== w * h) throw Error('Pixel count does not match size');
    const fc = new Uint8Array(26),
      v = new DataView(fc.buffer),
      [num, den] = delayFraction(f.duration);
    v.setUint32(0, seq++);
    v.setUint32(4, w);
    v.setUint32(8, h);
    v.setUint32(12, 0);
    v.setUint32(16, 0);
    v.setUint16(20, num);
    v.setUint16(22, den);
    fc[24] = 0;
    fc[25] = 0;
    parts.push(chunk('fcTL', fc));
    const data = imageData(new Uint8Array(f.p.buffer, f.p.byteOffset, f.p.byteLength), h);
    if (!i) parts.push(chunk('IDAT', data));
    else {
      const fd = new Uint8Array(data.length + 4);
      new DataView(fd.buffer).setUint32(0, seq++);
      fd.set(data, 4);
      parts.push(chunk('fdAT', fd));
    }
  });
  parts.push(chunk('IEND', new Uint8Array(0)));
  return concat(parts);
}
