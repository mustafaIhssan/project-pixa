import { blank, col, counts, layer, single } from './engine';
// Original editable study, drawn on the same integer lattice as the pencil.
export function starter() {
  let d = blank('Moonfall', single(96, 96)),
    seed = 1324;
  d.layers = [];
  function plane(name: string) {
    let l = layer(name, 9216);
    d.layers.push(l);
    return l.p;
  }
  let p = plane('Night sky');
  const colors =
    '181633 26204B 342D68 454086 5E57A5 8273C4 A18ADD C2A2E9 EAB2DA FFD4C5 FFF2C4 FFFFF0 432546 723450 A44857 D45C50 F77A51 FFAD5A FFDA79 144054 176266 238572 3AAF78 83D77A C8ED85 284080 3160AC 3198C6 51CFDF 9DF7EC 554061 875061'
      .split(' ')
      .map(col);
  let rnd = (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  function dot(x, y, i) {
    if (x >= 0 && x < 96 && y >= 0 && y < 96) p[y * 96 + x] = colors[i];
  }
  function rect(x, y, w, h, i) {
    for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) dot(x + a, y + b, i);
  }
  function oval(x, y, w, h, i) {
    for (let v = -h; v <= h; v++) {
      let a = Math.round(w * Math.sqrt(1 - (v * v) / h / h));
      rect(x - a, y + v, 2 * a + 1, 1, i);
    }
  }

  for (let y = 0; y < 96; y++)
    rect(0, y, 96, 1, y < 11 ? 2 : y < 24 ? 3 : y < 36 ? 4 : y < 47 ? 5 : y < 58 ? 6 : y < 72 ? 7 : 8);
  for (let j = 0; j < 130; j++) {
    let x = rnd(96),
      y = rnd(55);
    dot(x, y, [5, 6, 7, 10][rnd(4)]);
  }
  oval(69, 18, 13, 13, 4);
  oval(69, 18, 10, 10, 5);
  oval(69, 18, 8, 8, 10);
  oval(72, 15, 7, 7, 5);
  oval(73, 14, 6, 6, 4);
  for (let [x, y] of [
    [13, 19],
    [42, 10],
    [84, 32],
    [52, 28],
    [88, 9],
    [24, 6],
    [6, 40],
  ]) {
    rect(x - 1, y, 3, 1, 9);
    rect(x, y - 2, 1, 5, 9);
    dot(x, y, 11);
  }
  function cloud(x, y, w, c) {
    for (let a = 0; a < w;) {
      let r = 2 + rnd(7);
      oval(x + a, y - r + 2, r + 2, r, c + 1);
      oval(x + a, y - r + 4, r + 2, r, c);
      a += r + 2;
    }
    rect(x - 4, y, w + 7, 3, c);
    rect(x - 7, y + 4, w + 1, 1, c);
  }
  cloud(-5, 29, 29, 5);
  cloud(82, 23, 20, 4);
  cloud(53, 39, 38, 6);
  cloud(-8, 49, 43, 7);
  for (let j = 0; j < 3; j++)
    for (let x = 0; x < 96; x++) {
      let y = Math.floor(44 + j * 9 + Math.sin(x / 7 + j * 4) * 6 + Math.sin(x / 3 + j) * 2 + rnd(3));
      rect(x, y, 1, 85 - y, [5, 4, 3][j]);
    }
  cloud(-8, 71, 25, 6);
  cloud(78, 67, 29, 6);
  cloud(-5, 86, 48, 7);
  cloud(57, 88, 46, 7);
  cloud(-3, 97, 105, 8);
  p = plane('Floating isle');
  for (let x = 10; x < 86; x++) {
    let r = Math.abs(x - 48),
      bottom = Math.floor(86 - r * 0.72 + Math.sin(x * 1.1) * 3 + rnd(5)),
      top = 48 + Math.floor((r * r) / 160);
    rect(x, top, 1, bottom - top, 0);
    let v = [1, 2, 30, 12, 1][Math.floor(x / 3) % 5];
    rect(x, top + 1, 1, bottom - top - 3, v);
    rect(x, top, 1, 10 + rnd(4), 19);
    rect(x, top, 1, 6 + rnd(5), 21);
    rect(x, top, 1, 4 + rnd(4), 22);
  }
  for (let j = 0; j < 50; j++) {
    let x = 14 + rnd(66),
      y = 63 + rnd(22);
    if (p[y * 96 + x] === colors[1]) rect(x, y, 1, 2 + rnd(5), 0);
  }
  oval(47, 54, 35, 7, 22);
  oval(46, 53, 30, 6, 23);
  oval(48, 53, 24, 4, 24);
  for (let j = 0; j < 190; j++) dot(17 + rnd(62), 53 + rnd(8), [21, 22, 23, 24][rnd(4)]);
  for (let i = 0; i < 9; i++) {
    let x = 50 + i;
    rect(x, 59, 1, 37, [26, 27, 28, 27, 26, 27, 27, 28, 26][i]);
    rect(x, 59, 1, 2 + rnd(6), 29);
    for (let j = 0; j < 3; j++) rect(x, 64 + rnd(31), 1, 1 + rnd(5), rnd(2) ? 28 : 29);
  }
  oval(54, 58, 6, 2, 28);
  rect(52, 58, 4, 1, 29);
  for (let j = 0; j < 32; j++) {
    let x = 38 + rnd(32),
      y = 78 + rnd(18);
    if (!p[y * 96 + x]) dot(x, y, 29);
  }
  for (let x of [16, 21, 29, 71, 76, 80]) {
    let y = 60;
    for (let j = 0; j < 8 + rnd(7); j++) {
      dot(x, y++, 20);
      if (j % 3 === 0) dot(x + 1, y, 22);
    }
  }
  p = plane('Pine trees');
  function pine(x, y, h) {
    rect(x - 1, y - h + 4, 3, h - 4, 0);
    for (let j = 3; j >= 0; j--) {
      let top = y - h + Math.floor((j * h) / 6),
        n = Math.floor(h / 4 + j * 1.5);
      for (let k = 0; k <= n; k++) {
        let a = Math.floor(k * 0.56);
        rect(x - a, top + k, 2 * a + 1, 1, 0);
        if (k < n - 1) {
          rect(x - a, top + k, 2 * a, 1, 19);
          rect(x - a, top + k, a, 1, 20);
          if (k % 3 !== 0 || k < 5) rect(x - a, top + k, Math.min(a + 1, 2), 1, j === 0 ? 22 : 21);
        }
        if (a > 1 && rnd(2)) dot(x + 1, top + k, 20);
      }
    }
  }
  pine(28, 51, 33);
  pine(18, 56, 24);
  pine(65, 51, 27);
  pine(74, 55, 36);
  pine(81, 58, 20);
  pine(24, 58, 19);
  p = plane('Cottage');
  rect(32, 39, 29, 15, 0);
  rect(33, 40, 27, 12, 13);
  rect(34, 41, 17, 11, 16);
  rect(36, 41, 13, 11, 17);
  rect(50, 25, 5, 11, 0);
  rect(51, 25, 3, 10, 14);
  rect(49, 24, 7, 3, 0);
  rect(50, 24, 5, 1, 16);
  for (let i = 0; i < 17; i++) {
    let x = 42 - i,
      y = 24 + i;
    rect(x, y, 13 + 2 * i, 3, 0);
    if (i > 0) rect(x + 2, y, 9 + 2 * i, 1, i % 4 === 0 ? 14 : 15);
    if (i > 2) {
      rect(x + 4, y, 2 * i - 7, 1, 14);
      rect(x + 5, y, 2 * i - 9, 1, 17);
      rect(x + 2 * i - 2, y, 2, 1, 0);
    }
    for (let j = 0; j < 4; j++) dot(x + 2 * i + 2 + rnd(8), y, 16);
  }
  for (let x = 34; x < 51; x++) rect(x, 40, 1, 2, 17);
  for (let i = 0; i <= 16; i++) {
    let y = 24 + i;
    rect(42 - i, y, 2, 2, 0);
    rect(42 + i, y, 2, 2, 0);
    rect(43 - i, y, 2, 1, 17);
    rect(43 + i, y, 2, 1, 16);
  }
  rect(40, 33, 6, 6, 12);
  rect(41, 34, 4, 4, 18);
  rect(42, 35, 2, 2, 10);
  for (let x of [35, 46, 54]) {
    rect(x, 43, 5, 7, 12);
    rect(x + 1, 44, 3, 5, 18);
    rect(x + 1, 44, 3, 3, 10);
    rect(x, 46, 5, 1, 15);
    rect(x - 1, 50, 7, 1, 14);
  }
  rect(40, 43, 6, 10, 12);
  rect(41, 44, 4, 9, 14);
  dot(44, 48, 10);
  for (let y = 53; y < 59; y++) rect(42 + (y - 53), y, 5 + rnd(4), 1, y % 2 ? 17 : 18);
  p = plane('Fireflies');
  d.active = d.layers.at(-1).id;
  for (let [x, y, r] of [
    [52, 21, 1],
    [54, 18, 2],
    [51, 14, 2],
    [47, 11, 1],
  ])
    oval(x, y, r, r, 7);
  for (let i = 0; i < 70; i++) {
    let x = 11 + rnd(73),
      y = 48 + rnd(15);
    if (x < 32 || x > 62 || (y > 54 && x < 42)) {
      dot(x, y, 18);
      if (i % 4 === 1) {
        dot(x + 1, y, 16);
        dot(x, y - 1, 10);
      }
    }
  }
  d.palette = counts(d.layers).map((e) => e.c);
  return d;
}
