// Geometry of the on-canvas transform box, in document pixels. The box follows the output
// frame of transformPixels, so the outline always surrounds the pixels being produced.
export type Params = { sx: number; sy: number; angle: number; dx: number; dy: number };
export type Frame = {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  cos: number;
  sin: number;
  corners: number[][];
};
export type Handle = { kind: 'scale' | 'rotate'; u: number; v: number; x: number; y: number };
export type Grip = { kind: 'scale' | 'rotate' | 'move'; u: number; v: number };
const snap = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-9 ? Math.sign(v) : v);
export function frame(box: number[], sx: number, sy: number, angle: number, dx: number, dy: number): Frame {
  const [x, y, bw, bh] = box,
    rad = (angle * Math.PI) / 180,
    cos = snap(Math.cos(rad)),
    sin = snap(Math.sin(rad)),
    W = Math.max(1, Math.round(Math.abs(bw * sx * cos) + Math.abs(bh * sy * sin))),
    H = Math.max(1, Math.round(Math.abs(bw * sx * sin) + Math.abs(bh * sy * cos))),
    cx = Math.round(x + bw / 2 + dx - W / 2) + W / 2,
    cy = Math.round(y + bh / 2 + dy - H / 2) + H / 2,
    hw = Math.abs((bw * sx) / 2),
    hh = Math.abs((bh * sy) / 2),
    at = (u: number, v: number) => [cx + u * cos - v * sin, cy + u * sin + v * cos];
  return { cx, cy, hw, hh, cos, sin, corners: [at(-hw, -hh), at(hw, -hh), at(hw, hh), at(-hw, hh)] };
}
// Document position of a point given in the box's own unrotated frame.
const place = (f: Frame, u: number, v: number) => [
  f.cx + u * f.cos - v * f.sin,
  f.cy + u * f.sin + v * f.cos,
];
const local = (f: Frame, x: number, y: number) => {
  const u = x - f.cx,
    v = y - f.cy;
  return [u * f.cos + v * f.sin, v * f.cos - u * f.sin];
};
// Eight scale handles and a rotation handle above the top edge. z is screen pixels per
// document pixel, so the rotation handle keeps a constant screen distance.
export function handles(f: Frame, z: number): Handle[] {
  const out: Handle[] = [];
  for (const [u, v] of [
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
  ]) {
    const [x, y] = place(f, u * f.hw, v * f.hh);
    out.push({ kind: 'scale', u, v, x, y });
  }
  const [x, y] = place(f, 0, -f.hh - 26 / z);
  out.push({ kind: 'rotate', u: 0, v: -1, x, y });
  return out;
}
// What a press at document point (x, y) grabs. reach is the grab radius in screen pixels.
// Outside the box a drag rotates, as in most editors.
export function grab(f: Frame, x: number, y: number, z: number, reach = 10): Grip {
  const [u, v] = local(f, x, y),
    inside = Math.abs(u) <= f.hw && Math.abs(v) <= f.hh,
    tiny = Math.min(f.hw, f.hh) * 2 * z < reach * 3;
  let best: Handle,
    near = reach;
  for (const h of handles(f, z)) {
    const d = Math.hypot(h.x - x, h.y - y) * z;
    if (d <= near && !(tiny && inside && h.kind === 'scale')) [best, near] = [h, d];
  }
  if (best) return { kind: best.kind, u: best.u, v: best.v };
  return { kind: inside ? 'move' : 'rotate', u: 0, v: 0 };
}
// Scale factors that give a whole number of pixels, never zero.
export const snapScale = (s: number, n: number) => (Math.round(s * n) || (s < 0 ? -1 : 1)) / n;
const half = (v: number) => Math.round(v * 2) / 2;
// New parameters for dragging grip from document point (x0, y0) to (x, y), starting at p.
// shift keeps proportions when scaling and steps rotation by 15 degrees.
export function dragTo(
  box: number[],
  p: Params,
  g: Grip,
  x0: number,
  y0: number,
  x: number,
  y: number,
  shift = false,
): Params {
  const f = frame(box, p.sx, p.sy, p.angle, p.dx, p.dy),
    [, , bw, bh] = box;
  if (g.kind === 'move') return { ...p, dx: p.dx + Math.round(x - x0), dy: p.dy + Math.round(y - y0) };
  if (g.kind === 'rotate') {
    const turn = (Math.atan2(y - f.cy, x - f.cx) - Math.atan2(y0 - f.cy, x0 - f.cx)) * (180 / Math.PI),
      step = shift ? 15 : 1,
      a = Math.round((p.angle + turn) / step) * step;
    return { ...p, angle: ((((a + 180) % 360) + 360) % 360) - 180 || 0 };
  }
  // Scale about the opposite handle, which stays in place. Dragging past it flips.
  const { u, v } = g,
    [qx, qy] = local(f, x, y),
    ax = -u * f.hw,
    ay = -v * f.hh;
  let ex = u ? (qx - ax) * u : 2 * f.hw,
    ey = v ? (qy - ay) * v : 2 * f.hh;
  if (shift) {
    const k =
      u && v
        ? ((qx - ax) * u * 2 * f.hw + (qy - ay) * v * 2 * f.hh) / (4 * f.hw * f.hw + 4 * f.hh * f.hh)
        : u
          ? ex / (2 * f.hw)
          : ey / (2 * f.hh);
    ex = k * 2 * f.hw;
    ey = k * 2 * f.hh;
  }
  const sx = snapScale((Math.sign(p.sx) * ex) / bw, bw),
    sy = snapScale((Math.sign(p.sy) * ey) / bh, bh),
    // Center of the new box in the old box's frame, measured from the fixed anchor.
    cu = u ? ax + u * Math.sign(ex || 1) * Math.abs(sx * bw) * 0.5 : 0,
    cv = v ? ay + v * Math.sign(ey || 1) * Math.abs(sy * bh) * 0.5 : 0,
    [cx, cy] = place(f, cu, cv);
  return { ...p, sx, sy, dx: half(cx - box[0] - bw / 2), dy: half(cy - box[1] - bh / 2) };
}
// Bounds of the opaque pixels of p inside clip, or null when that area is empty.
export function opaque(p: Uint32Array, w: number, clip: number[]) {
  const [cl, ct, cw, ch] = clip;
  let x = Infinity,
    y = Infinity,
    r = -1,
    b = -1;
  for (let v = ct; v < ct + ch; v++)
    for (let u = cl; u < cl + cw; u++)
      if (p[v * w + u] >>> 24) {
        if (u < x) x = u;
        if (u > r) r = u;
        if (v < y) y = v;
        b = v;
      }
  return r < 0 ? null : [x, y, r - x + 1, b - y + 1];
}
