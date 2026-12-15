// Pure symmetry geometry for the drawing guide. No DOM or React.
// Coordinates are document pixels. Pixel (x, y) covers the square from x to x + 1, so
// its center is (x + 0.5, y + 0.5). A guide center on a whole number lies on a pixel
// edge and one on a half lies on a pixel center, so even and odd widths both mirror
// exactly. Angles are degrees, measured clockwise on screen from straight up.

export type SymmetryType = 'Vertical' | 'Horizontal' | 'Quadrant' | 'Radial';
export type Symmetry = {
  on: boolean;
  type: SymmetryType;
  segments: number;
  rotational: boolean;
  visible: boolean;
  angle: number;
  // The center. Without it the guide follows the middle of the sheet or isolated cell.
  x?: number;
  y?: number;
};
// A 2 × 2 linear map about the center: x' = a dx + b dy, y' = c dx + d dy.
type Matrix = number[];

export const SYMMETRY_TYPES: SymmetryType[] = ['Vertical', 'Horizontal', 'Quadrant', 'Radial'];
export const MIN_SEGMENTS = 2;
export const MAX_SEGMENTS = 16;
export const DEFAULT_SYMMETRY: Symmetry = {
  on: false,
  type: 'Vertical',
  segments: 8,
  rotational: false,
  visible: true,
  angle: 0,
};

const clamp = (v: number, l: number, h: number) => Math.min(h, Math.max(l, v));
export const snapHalf = (v: number) => Math.round(v * 2) / 2;
export const normalizeAngle = (a: number) => {
  const n = ((a % 360) + 360) % 360;
  return Math.abs(n - 360) < 1e-9 ? 0 : n;
};
export const snapAngle = (a: number, step = 15) => normalizeAngle(Math.round(a / step) * step);

// Repair stored guide settings. Unknown values fall back to the defaults, and a center
// outside the document, or not on a pixel edge or center, is snapped or dropped.
export function repairSymmetry(v: any, w: number, h: number): Symmetry | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const s: Symmetry = { ...DEFAULT_SYMMETRY };
  s.on = v.on === true;
  if (SYMMETRY_TYPES.includes(v.type)) s.type = v.type;
  if (Number.isFinite(v.segments)) s.segments = clamp(Math.round(v.segments), MIN_SEGMENTS, MAX_SEGMENTS);
  s.rotational = v.rotational === true;
  s.visible = v.visible !== false;
  if (Number.isFinite(v.angle)) s.angle = normalizeAngle(v.angle);
  if (Number.isFinite(v.x) && Number.isFinite(v.y) && v.x >= 0 && v.y >= 0 && v.x <= w && v.y <= h) {
    s.x = snapHalf(v.x);
    s.y = snapHalf(v.y);
  }
  return s;
}

// The guide center: the stored one, or the middle of rect [x, y, width, height].
export function center(s: Symmetry, rect: number[]) {
  return s.x != null && s.y != null ? [s.x, s.y] : [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2];
}

// Exact zeros and ones keep axis-aligned mirrors and quarter turns free of rounding error.
const tidy = (m: Matrix) =>
  m.map((v) => {
    const r = Math.round(v);
    return Math.abs(v - r) < 1e-9 ? r + 0 : v;
  });
function rotation(deg: number): Matrix {
  const r = (deg * Math.PI) / 180;
  return tidy([Math.cos(r), -Math.sin(r), Math.sin(r), Math.cos(r)]);
}
// Reflection across the line through the center at the given angle.
function reflection(deg: number): Matrix {
  const r = (deg * Math.PI) / 180,
    x = Math.sin(r),
    y = -Math.cos(r);
  return tidy([2 * x * x - 1, 2 * x * y, 2 * x * y, 2 * y * y - 1]);
}
const multiply = (p: Matrix, q: Matrix): Matrix =>
  tidy([
    p[0] * q[0] + p[1] * q[2],
    p[0] * q[1] + p[1] * q[3],
    p[2] * q[0] + p[3] * q[2],
    p[2] * q[1] + p[3] * q[3],
  ]);

// The copies as maps about the center, the identity first.
// Vertical and Horizontal mirror across one axis, or turn 180° when rotational.
// Quadrant gives four copies and Radial one per segment. Rotational copies turn around
// the center. Mirrored copies alternate between turned and reflected, so the segments
// mirror their neighbors. An odd mirrored segment count mirrors within every segment,
// which doubles the copies.
export function matrices(s: Symmetry): Matrix[] {
  const n = s.type === 'Radial' ? clamp(Math.round(s.segments) || 8, 2, 16) : s.type === 'Quadrant' ? 4 : 2;
  if (s.rotational) return Array.from({ length: n }, (_, k) => rotation((360 * k) / n));
  if (s.type === 'Vertical') return [rotation(0), reflection(s.angle)];
  if (s.type === 'Horizontal') return [rotation(0), reflection(s.angle + 90)];
  const turns = n % 2 ? n : n / 2,
    out: Matrix[] = [];
  for (let k = 0; k < turns; k++) {
    const r = rotation((360 * k) / turns);
    out.push(r, multiply(r, reflection(s.angle)));
  }
  return out;
}

// True when every copy lands exactly on the pixel grid: axis-aligned mirrors and 90° or
// 180° turns. Quarter turns also need both center coordinates on edges or both on centers.
export function exact(s: Symmetry, rect: number[]) {
  const [cx, cy] = center(s, rect),
    same = Number.isInteger(cx) === Number.isInteger(cy);
  return matrices(s).every((m) => m.every(Number.isInteger) && (m[0] !== 0 || same));
}

// Returns a function giving the pixels that mirror pixel (x, y), the pixel itself first.
// Each pixel center goes through every copy and rounds to the pixel containing it, so
// exact copies map pixel to pixel. Duplicates are dropped, as are pixels outside bounds
// [x, y, width, height] when given.
export function mirror(s: Symmetry, rect: number[]) {
  const [cx, cy] = center(s, rect),
    list = matrices(s);
  return (x: number, y: number, bounds?: number[] | null) => {
    const dx = x + 0.5 - cx,
      dy = y + 0.5 - cy,
      out: number[][] = [];
    for (const m of list) {
      const u = Math.floor(cx + m[0] * dx + m[1] * dy + 1e-7),
        v = Math.floor(cy + m[2] * dx + m[3] * dy + 1e-7);
      if (
        bounds &&
        (u < bounds[0] || v < bounds[1] || u >= bounds[0] + bounds[2] || v >= bounds[1] + bounds[3])
      )
        continue;
      if (!out.some((p) => p[0] === u && p[1] === v)) out.push([u, v]);
    }
    return out;
  };
}

// Directions of the guide lines drawn from the center, in degrees. Mirrored guides show
// each mirror axis as a full line. Rotational guides show one ray per segment.
export function rays(s: Symmetry) {
  const a = s.angle;
  if (s.type === 'Vertical') return [a, a + 180];
  if (s.type === 'Horizontal') return [a + 90, a + 270];
  const n = s.type === 'Radial' ? clamp(Math.round(s.segments) || 8, 2, 16) : 4,
    count = s.rotational || n % 2 === 0 ? n : 2 * n;
  return Array.from({ length: count }, (_, k) => a + (360 * k) / count);
}

// Unit direction on screen for an angle measured clockwise from straight up.
export const direction = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return [Math.sin(r), -Math.cos(r)];
};
// The angle from the center to a point, for dragging the angle handle.
export const angleTo = (dx: number, dy: number) => normalizeAngle((Math.atan2(dx, -dy) * 180) / Math.PI);
