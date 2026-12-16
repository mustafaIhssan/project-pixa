// Drawing a tile map from a tileset canvas. Each painter remembers what it last drew, so
// a stroke on a tile redraws only the cells showing that tile and a tile tool redraws
// only the cells it changed. That keeps the map live at stroke speed.
import { canvas, composite, type Doc } from './engine';
import {
  applyOverride,
  mapSize,
  orientOf,
  orientPixels,
  refX,
  refY,
  renderMap,
  tileOf,
  type Tilemap,
} from './tilemap';

export class MapPainter {
  private tm: Tilemap | null = null;
  private target: HTMLCanvasElement | null = null;
  private sw = 0;
  private sh = 0;
  private byTile = new Map<number, number[]>();
  private index(tm: Tilemap) {
    this.byTile.clear();
    tm.cells.forEach((c, i) => {
      if (c < 0) return;
      const r = tileOf(c);
      const list = this.byTile.get(r);
      if (list) list.push(i);
      else this.byTile.set(r, [i]);
    });
  }
  /**
   * Draws tm onto target from the tileset canvas sheet. damage is the tileset rectangle
   * [x, y, right, bottom] that changed since the last call, 'all' when the whole tileset
   * may have changed, or null when it did not change.
   */
  draw(target: HTMLCanvasElement, sheet: HTMLCanvasElement, tm: Tilemap, damage: number[] | 'all' | null) {
    const { size, cols, rows } = tm,
      [mw, mh] = mapSize(tm),
      g = target.getContext('2d')!,
      old = this.tm,
      all =
        damage === 'all' ||
        target !== this.target ||
        !old ||
        old.size !== size ||
        old.cols !== cols ||
        old.rows !== rows ||
        sheet.width !== this.sw ||
        sheet.height !== this.sh ||
        target.width !== mw ||
        target.height !== mh;
    if (target.width !== mw) target.width = mw;
    if (target.height !== mh) target.height = mh;
    const dirty = new Set<number>();
    if (all) {
      this.index(tm);
      g.clearRect(0, 0, mw, mh);
      for (let i = 0; i < tm.cells.length; i++) dirty.add(i);
    } else {
      if (old !== tm) {
        for (let i = 0; i < tm.cells.length; i++)
          if (tm.cells[i] !== old.cells[i] || tm.overrides?.[i] !== old.overrides?.[i]) dirty.add(i);
        if (tm.cells !== old.cells) this.index(tm);
      }
      if (damage) {
        const [x, y, r, b] = damage;
        for (let ty = Math.max(0, Math.floor(y / size)); ty <= Math.floor((b - 1) / size); ty++)
          for (let tx = Math.max(0, Math.floor(x / size)); tx <= Math.floor((r - 1) / size); tx++)
            for (const i of this.byTile.get(ty * 65536 + tx) || []) dirty.add(i);
      }
    }
    this.tm = tm;
    this.target = target;
    this.sw = sheet.width;
    this.sh = sheet.height;
    if (!dirty.size) return;
    const gc = Math.floor(sheet.width / size),
      gr = Math.floor(sheet.height / size),
      read = sheet.getContext('2d')!;
    for (const i of dirty) {
      const x = (i % cols) * size,
        y = Math.floor(i / cols) * size,
        r = tm.cells[i];
      if (!all) g.clearRect(x, y, size, size);
      if (!(r >= 0) || refX(r) >= gc || refY(r) >= gr) continue;
      const sx = refX(r) * size,
        sy = refY(r) * size,
        o = tm.overrides?.[i],
        turn = orientOf(r);
      if (!o && !turn) {
        g.drawImage(sheet, sx, sy, size, size, x, y, size, size);
        continue;
      }
      const img = read.getImageData(sx, sy, size, size),
        px = applyOverride(orientPixels(new Uint32Array(img.data.buffer), size, turn), o);
      g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer), size, size), x, y);
    }
  }
}

/** The map of d as a new canvas, for thumbnails. */
export function mapCanvas(d: Doc) {
  const tm = d.tilemap!,
    [mw, mh] = mapSize(tm),
    sheet = composite(d),
    px = renderMap(
      new Uint32Array(sheet.getContext('2d')!.getImageData(0, 0, d.w, d.h).data.buffer),
      d.w,
      d.h,
      tm,
    );
  return canvas(mw, mh, px);
}
