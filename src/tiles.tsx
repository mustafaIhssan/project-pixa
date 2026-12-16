// Tileset projects in the interface: the Tiles menu commands, the Tiles panel, the Tileset
// dialog and the Preview window that shows the view not on the canvas. The tile logic
// itself is in tilemap.ts, without React.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { edit } from './frames';
import { current } from './engine';
import { place } from './placement';
import { commit, doc, editable, modal, notify, set, ui } from './session';
import { execute, mapView, ORIENT_TOOLS, redraw, tileBrush, TILE_TOOLS, turnTiles } from './stage';
import {
  cellsIn,
  clearCells,
  copyCells,
  DEFAULT_COLS,
  DEFAULT_ROWS,
  deleteTile,
  disableTileset,
  enableTileset,
  grid,
  insertTile,
  makeTiles,
  mapOn,
  mapSize,
  MAX_TILE,
  maxCells,
  MIN_TILE,
  overrideCount,
  ref,
  refX,
  refY,
  regenerate,
  relink,
  resizeMap,
  setTileSize,
  swapTiles,
  tileOf,
  usage,
  type Brush,
  type Turn,
} from './tilemap';
import { B, Check, Float, Num } from './widgets';
import { chosenSet, endMarking, markAt, TerrainMarks, TerrainSection, terrainShown } from './terrainui';

export const TILE_COMMANDS = [
  'Tileset…',
  'Switch view',
  'Tile stamp',
  'Tile erase',
  'Tile fill',
  'Tile pick',
  'Cell select',
  'Flip tiles horizontally',
  'Flip tiles vertically',
  'Turn tiles clockwise',
  'Turn tiles counter-clockwise',
  'Terrain',
  'Terrain fill',
  'Terrain sets',
  'Linked painting',
  'Cell grid',
  'Relink cells',
  'Make into new tiles',
  'Swap tiles',
  'Insert tile',
  'Delete tile',
  'Save stamp',
  'Regenerate starter map',
];

/** Shows the Tileset or Map view, keeping a tool for each. */
export function showView(v: 'Tileset' | 'Map') {
  if (v === 'Map' && !mapOn(doc)) return notify('Turn on the tileset first · Tiles → Tileset…');
  const now = mapView() ? 'Map' : 'Tileset';
  if (now === v) return;
  const tools = { ...ui.viewTools, [now]: ui.tool },
    tool = tools[v] || (v === 'Map' ? 'Tile stamp' : 'Pencil');
  set({
    view: v,
    viewTools: tools,
    tool:
      v === 'Tileset' && TILE_TOOLS.includes(tool)
        ? 'Pencil'
        : v === 'Tileset' && tool === 'Terrain fill'
          ? 'Terrain'
          : tool,
    zoom: 0,
    isolated: null,
    mask: false,
    cellHover: null,
    swapping: null,
  });
}
/** The tile chosen in the Tiles panel: the top-left tile of the brush. */
const chosenTile = () => {
  const r = tileBrush().cells[0];
  return r >= 0 ? tileOf(r) : null;
};
const cellsLabel = (n: number) => n + (n === 1 ? ' cell' : ' cells');

/** Runs a Tiles menu command, or a Map view edit command. False when cmd is not one. */
export function tileCommand(cmd: string): boolean {
  if (cmd === 'Tileset…') {
    modal('Tileset');
    return true;
  }
  if (cmd === 'Tileset view' || cmd === 'Map view') {
    showView(cmd === 'Map view' ? 'Map' : 'Tileset');
    return true;
  }
  if (cmd === 'Switch view') {
    showView(mapView() ? 'Tileset' : 'Map');
    return true;
  }
  const map = ['Copy', 'Cut', 'Paste', 'Clear', 'Select all', 'Deselect'];
  if (!TILE_COMMANDS.includes(cmd) && !(mapView() && map.includes(cmd))) return false;
  if (!mapOn(doc)) {
    notify('Turn on the tileset first · Tiles → Tileset…');
    return true;
  }
  const tm = doc.tilemap!,
    sel = ui.cellSel as number[] | null,
    needSel = () => {
      if (!sel) notify('Select cells first with Cell select');
      return !!sel;
    };
  const turn = {
    'Flip tiles horizontally': 'h',
    'Flip tiles vertically': 'v',
    'Turn tiles clockwise': 'cw',
    'Turn tiles counter-clockwise': 'ccw',
  }[cmd] as Turn | undefined;
  if (turn) {
    if (!mapView()) showView('Map');
    if (!ORIENT_TOOLS.includes(ui.tool)) set({ tool: 'Tile stamp' });
    turnTiles(turn);
    return true;
  }
  switch (cmd) {
    case 'Linked painting':
      set({ unlinked: !ui.unlinked });
      notify(
        ui.unlinked
          ? 'Unlinked · strokes on the map change those cells only'
          : 'Linked · strokes on the map edit the tile',
      );
      break;
    case 'Cell grid':
      set({ mapGrid: !ui.mapGrid });
      break;
    case 'Select all':
      set({ cellSel: [0, 0, tm.cols, tm.rows] });
      break;
    case 'Deselect':
      set({ cellSel: null });
      break;
    case 'Copy':
    case 'Cut':
      if (!needSel()) break;
      ui.cellClip = copyCells(tm, sel);
      if (cmd === 'Cut') commit('Cut cells', { ...doc, tilemap: clearCells(tm, sel) });
      notify((cmd === 'Cut' ? 'Cut ' : 'Copied ') + cellsLabel(sel[2] * sel[3]));
      break;
    case 'Paste':
      if (!ui.cellClip) {
        notify('Copy cells first');
        break;
      }
      set({ tileBrush: ui.cellClip, tool: 'Tile stamp' });
      notify('Click the map to place the copied cells');
      break;
    case 'Clear':
      if (needSel()) commit('Clear cells', { ...doc, tilemap: clearCells(tm, sel) });
      break;
    case 'Relink cells': {
      if (!needSel()) break;
      const next = relink(tm, cellsIn(tm, sel));
      if (next === tm) notify('No unlinked cells in the selection');
      else commit('Relink cells', { ...doc, tilemap: next });
      break;
    }
    case 'Make into new tiles': {
      if (!needSel()) break;
      const list = cellsIn(tm, sel).filter((i) => tm.overrides?.[i]);
      if (!list.length) {
        notify('No unlinked cells in the selection');
        break;
      }
      if (current(doc).locked) {
        notify('Layer locked · the override is painted on the active layer');
        break;
      }
      if (edit('Make into new tiles', (d) => makeTiles(d, list, d.active), true))
        notify(cellsLabel(list.length) + ' now show tiles of their own');
      break;
    }
    case 'Swap tiles': {
      const r = chosenTile();
      if (r == null) notify('Choose a tile in the Tiles panel first');
      else {
        set({ swapping: r });
        notify('Click the tile to swap with in the Tiles panel');
      }
      break;
    }
    case 'Insert tile': {
      const r = chosenTile();
      if (r == null) notify('Choose a tile in the Tiles panel first');
      else edit('Insert tile', (d) => insertTile(d, r), true);
      break;
    }
    case 'Delete tile': {
      const r = chosenTile();
      if (r == null) {
        notify('Choose a tile in the Tiles panel first');
        break;
      }
      const n = usage(tm).get(r) || 0;
      if (edit('Delete tile', (d) => deleteTile(d, r)) && n)
        notify('Deleted · ' + cellsLabel(n) + ' showing it are now empty');
      break;
    }
    case 'Save stamp': {
      const b = tileBrush(),
        name = prompt('Stamp name', 'Stamp ' + ((tm.stamps?.length || 0) + 1));
      if (name)
        commit('Save stamp', {
          ...doc,
          tilemap: {
            ...tm,
            stamps: [...(tm.stamps || []), { name, w: b.w, h: b.h, cells: b.cells.slice() }],
          },
        });
      break;
    }
    case 'Regenerate starter map':
      edit('Regenerate starter map', regenerate);
      break;
    case 'Terrain sets':
      set({ terrainMode: !ui.terrainMode, pop: ui.mode === 'Studio' ? ui.pop : 'tiles' });
      break;
    default:
      // Tile tools. Terrain marks tiles in Tileset view and paints in Map view.
      if (!mapView() && cmd !== 'Terrain') showView('Map');
      set({ tool: cmd, pop: null });
  }
  return true;
}

/** Tiles from the tileset rectangle between two tiles, as a brush. */
function rectBrush(a: number[], b: number[]): Brush {
  const x = Math.min(a[0], b[0]),
    y = Math.min(a[1], b[1]),
    w = Math.abs(a[0] - b[0]) + 1,
    h = Math.abs(a[1] - b[1]) + 1,
    cells: number[] = [];
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) cells.push(ref(x + u, y + v));
  return { w, h, cells };
}

/** The Tiles panel: pick tiles and stamps, and reorder tiles. */
export function TilesPanel() {
  const box = useRef<HTMLDivElement>(null),
    start = useRef<number[] | null>(null),
    marking = useRef(false),
    [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => redraw());
  if (!mapOn(doc))
    return (
      <div className="tilespanel">
        <div className="head tabs">
          <B active>Tiles</B>
        </div>
        <p className="tilenote">
          Turn on the tileset to cut the canvas into tiles and build a map from them.
        </p>
        <div className="row tilebar">
          <B on={() => modal('Tileset')}>Tileset…</B>
        </div>
      </div>
    );
  const tm = doc.tilemap!,
    g = grid(doc),
    b = tileBrush(),
    used = usage(tm),
    r0 = tileOf(b.cells[0]),
    picked = r0 >= 0 ? [refX(r0), refY(r0), b.w, b.h] : null;
  const marks = terrainShown(),
    fractionAt = (e: React.PointerEvent) => {
      const rect = box.current!.getBoundingClientRect();
      return [
        ((e.clientX - rect.left) / rect.width) * g.cols,
        ((e.clientY - rect.top) / rect.height) * g.rows,
      ];
    };
  const tileAt = (e: React.PointerEvent) => {
    const rect = box.current!.getBoundingClientRect(),
      x = Math.floor(((e.clientX - rect.left) / rect.width) * g.cols),
      y = Math.floor(((e.clientY - rect.top) / rect.height) * g.rows);
    return [Math.max(0, Math.min(g.cols - 1, x)), Math.max(0, Math.min(g.rows - 1, y))];
  };
  // A rectangle of tiles in percent of the picker.
  const box2 = (x: number, y: number, w: number, h: number) => ({
    left: (100 * x) / g.cols + '%',
    top: (100 * y) / g.rows + '%',
    width: (100 * Math.min(w, g.cols - x)) / g.cols + '%',
    height: (100 * Math.min(h, g.rows - y)) / g.rows + '%',
  });
  const shown = hover ?? (r0 >= 0 ? r0 : null),
    count = shown != null ? used.get(shown) || 0 : 0;
  return (
    <div className="tilespanel">
      <div className="head tabs">
        <B active>Tiles</B>
        <small>
          {tm.size} px · {g.count}
        </small>
        <span />
        <B n="Terrain" tip="Terrain sets" active={terrainShown()} on={() => tileCommand('Terrain sets')} />
        <B n="Settings" tip="Tileset settings" on={() => modal('Tileset')} />
      </div>
      <div className="tilebox">
        <div
          ref={box}
          className="tilepick checker"
          style={{ aspectRatio: g.cols * tm.size + ' / ' + g.rows * tm.size }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            if (marks && editable()) {
              const [fx, fy] = fractionAt(e);
              marking.current = true;
              markAt(fx, fy, e.button === 2, true);
              return;
            }
            const t = tileAt(e);
            if (ui.swapping != null) {
              const from = ui.swapping;
              set({ swapping: null });
              if (editable()) edit('Swap tiles', (d) => swapTiles(d, from, ref(t[0], t[1])));
              set({ tileBrush: { w: 1, h: 1, cells: [ref(t[0], t[1])] } });
              return;
            }
            start.current = t;
            set({ tileBrush: rectBrush(t, t) });
          }}
          onPointerMove={(e) => {
            const t = tileAt(e),
              r = ref(t[0], t[1]);
            if (r !== hover) setHover(r);
            if (marking.current && e.buttons) {
              const [fx, fy] = fractionAt(e);
              markAt(fx, fy, false, false);
              return;
            }
            if (start.current && e.buttons) {
              const next = rectBrush(start.current, t);
              if (next.w !== b.w || next.h !== b.h || next.cells[0] !== b.cells[0]) set({ tileBrush: next });
            }
          }}
          onPointerUp={() => {
            if (marking.current) {
              marking.current = false;
              endMarking();
              return;
            }
            start.current = null;
            if (TILE_TOOLS.includes(ui.tool) && ui.tool !== 'Tile stamp' && ui.tool !== 'Tile fill')
              set({ tool: 'Tile stamp' });
          }}
          onPointerLeave={() => setHover(null)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <canvas className="tilesheet" width={doc.w} height={doc.h} />
          <i className="tilegrid" style={{ backgroundSize: 100 / g.cols + '% ' + 100 / g.rows + '%' }} />
          {marks && chosenSet()[0] && <TerrainMarks set={chosenSet()[0]!} cols={g.cols} rows={g.rows} />}
          {ui.swapping != null && (
            <i className="swapfrom" style={box2(refX(ui.swapping), refY(ui.swapping), 1, 1)} />
          )}
          {picked && <i className="picked" style={box2(picked[0], picked[1], picked[2], picked[3])} />}
        </div>
      </div>
      <div className="row tileinfo">
        <small>
          {ui.swapping != null
            ? 'Click the tile to swap with'
            : shown != null
              ? 'Tile ' +
                refX(shown) +
                ', ' +
                refY(shown) +
                ' · on the map ' +
                count +
                (count === 1 ? ' time' : ' times')
              : ''}
          {b.w * b.h > 1 && ' · stamp ' + b.w + ' × ' + b.h}
        </small>
      </div>
      {marks && <TerrainSection />}
      <div className="row tilebar">
        <B
          n="Swap"
          tip="Swap with another tile"
          active={ui.swapping != null}
          on={() => tileCommand('Swap tiles')}
        />
        <B n="Plus" tip="Insert a tile here" on={() => tileCommand('Insert tile')} />
        <B n="Trash" tip="Delete tile" on={() => tileCommand('Delete tile')} />
        <span />
        <B
          n={ui.unlinked ? 'Unlink' : 'Link'}
          tip={
            ui.unlinked
              ? 'Unlinked painting · Shift for one linked stroke'
              : 'Linked painting · Shift for one unlinked stroke'
          }
          active={!ui.unlinked}
          on={() => tileCommand('Linked painting')}
        />
        <B n="Pin" tip="Save stamp" on={() => tileCommand('Save stamp')} />
      </div>
      {!!tm.stamps?.length && (
        <div className="stamps">
          {tm.stamps.map((s, i) => (
            <div key={i} className="row">
              <B
                on={() => set({ tileBrush: { w: s.w, h: s.h, cells: s.cells.slice() }, tool: 'Tile stamp' })}
              >
                {s.name}
                <small>
                  {s.w} × {s.h}
                </small>
              </B>
              <span />
              <B
                n="Close"
                tip={'Delete stamp ' + s.name}
                on={() =>
                  commit('Delete stamp', {
                    ...doc,
                    tilemap: { ...tm, stamps: tm.stamps!.filter((_, j) => j !== i) },
                  })
                }
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Turns the tileset on or off and sets the tile and map sizes. */
export function TilesetDialog() {
  const tm = doc.tilemap,
    on = !!tm?.on,
    [size, S] = useState(tm?.size || 16),
    [cols, C] = useState(tm?.cols || DEFAULT_COLS),
    [rows, R] = useState(tm?.rows || DEFAULT_ROWS),
    ok = Number.isInteger(size) && size >= MIN_TILE && size <= MAX_TILE,
    w2 = ok ? Math.ceil(doc.w / size) * size : doc.w,
    h2 = ok ? Math.ceil(doc.h / size) * size : doc.h,
    n = ok ? maxCells(size) : 1,
    lost = on && size !== tm!.size ? overrideCount(tm) : 0;
  const turnOn = () => {
    if (edit(tm ? 'Turn on tileset' : 'Tileset', (d) => enableTileset(d, size))) {
      modal();
      set({ mini: true, cellSel: null });
      notify('Tileset on · the Preview window shows the map · Shift+Tab switches to Map view');
    }
  };
  const apply = () => {
    const changed = edit('Tileset settings', (d) => {
      let x = setTileSize(d, size);
      const t = x.tilemap!,
        c = Math.min(cols, maxCells(t.size)),
        r = Math.min(rows, maxCells(t.size));
      if (c !== t.cols || r !== t.rows) x = { ...x, tilemap: resizeMap(t, c, r) };
      return x;
    });
    if (changed) set({ cellSel: null, zoom: 0 });
    modal();
  };
  return (
    <>
      <p>
        {on
          ? 'The canvas is cut into ' + grid(doc).count + ' tiles of ' + tm!.size + ' × ' + tm!.size + ' px.'
          : 'Cut the canvas into square tiles and build a map from them. The map follows every stroke on a tile.'}
      </p>
      <Num label="Tile size (px)" min={MIN_TILE} max={MAX_TILE} value={size} on={S} />
      {ok && (w2 !== doc.w || h2 !== doc.h) && (
        <small>
          The canvas grows to {w2} × {h2} px to hold whole tiles. Nothing is cropped.
        </small>
      )}
      {ok && (
        <small>
          {Math.floor(w2 / size)} × {Math.floor(h2 / size)} tiles · maps up to {n} × {n} cells
        </small>
      )}
      {on && (
        <div className="row">
          <Num label="Map columns" min={1} max={n} value={Math.min(cols, n)} on={C} />
          <Num label="Map rows" min={1} max={n} value={Math.min(rows, n)} on={R} />
        </div>
      )}
      {lost > 0 && (
        <small className="warn">
          A new tile size clears {lost} unlinked {lost === 1 ? 'override' : 'overrides'}. Undo brings them
          back.
        </small>
      )}
      <div className="row">
        {on && (
          <B
            on={() => {
              if (edit('Turn off tileset', disableTileset)) showView('Tileset');
              modal();
            }}
          >
            Turn off
          </B>
        )}
        {on && (
          <B
            on={() => {
              edit('Regenerate starter map', regenerate);
              modal();
            }}
          >
            Regenerate starter map
          </B>
        )}
        <span />
        <B cls="primary" disabled={!ok} on={on ? apply : turnOn}>
          {on ? (lost ? 'Apply and clear ' + lost : 'Apply') : tm ? 'Turn on and restore map' : 'Turn on'}
        </B>
      </div>
      {on && (
        <small>
          Turning the tileset off keeps the map in the project, hidden. Tileset projects save as PIXA version
          3, or 4 with flipped or turned cells or terrain sets, which older Pixa builds do not open.
        </small>
      )}
    </>
  );
}

/** The Preview window of a tileset project: the map in Tileset view, the tileset in Map view. */
export function TilePreview() {
  const mv = mapView(),
    [w, h] = mv ? [doc.w, doc.h] : mapSize(doc.tilemap!),
    mag = ui.mag || 1;
  useLayoutEffect(() => redraw());
  return (
    <Float
      title={'Preview · ' + (mv ? 'Tileset' : 'Map')}
      resizable
      {...place('Preview')}
      close={() => set({ mini: false })}
    >
      <div className="viewer checker">
        <canvas
          key={mv ? 'sheet' : 'map'}
          id="othermini"
          width={w}
          height={h}
          style={{ width: w * mag, imageRendering: 'pixelated' }}
        />
      </div>
      <div className="row player">
        <Num label="Zoom" min={1} max={8} value={mag} on={(mag) => set({ mag })} />
        <span />
        <Check label="Cell grid" value={!!ui.mapGrid} on={() => tileCommand('Cell grid')} />
        <B on={() => execute(mv ? 'Tileset view' : 'Map view')}>Edit {mv ? 'tileset' : 'map'}</B>
      </div>
    </Float>
  );
}
