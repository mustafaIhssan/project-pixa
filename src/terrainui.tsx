// Terrain sets in the interface: the marks drawn over tiles, the Terrain part of the Tiles
// panel, and the terrain chooser in the tool options. Autotiling itself is in terrain.ts.
import { edit } from './frames';
import { commit, doc, notify, preview, sel, set, ui } from './session';
import { mapView } from './stage';
import {
  grid,
  MAX_WEIGHT,
  refX,
  refY,
  TERRAIN_MODES,
  type TerrainMode,
  type TerrainSet,
  type Tilemap,
} from './tilemap';
import {
  addSet,
  addTemplate,
  addTerrain,
  CENTER,
  CORNERS,
  coverage,
  deleteSet,
  deleteTerrain,
  positionAt,
  setMark,
  setWeight,
  SIDES,
  withSet,
} from './terrain';
import { B, Check, Num } from './widgets';

export const TERRAIN_TOOLS = ['Terrain', 'Terrain fill'];
/** Whether the Tiles panel shows terrain marks and marks tiles when clicked. */
export const terrainShown = () => !!ui.terrainMode || TERRAIN_TOOLS.includes(ui.tool);
/** The chosen set, with its index kept in range. */
export function chosenSet(tm = doc?.tilemap): [TerrainSet | null, number] {
  const sets = tm?.terrains || [],
    k = Math.min(Math.max(0, ui.terrainSet || 0), sets.length - 1);
  return k >= 0 ? [sets[k], k] : [null, -1];
}
/** The chosen terrain, from 1, kept in range for set s. */
export const chosenTerrain = (s: TerrainSet) => Math.min(Math.max(1, ui.terrain || 1), s.terrains.length);

// Mark shapes in one tile, in tile units: corner triangles, side bars and a center square.
const SHAPES: Record<number, string> = {
  0: 'M.36 0H.64V.13H.36z',
  2: 'M.87 .36H1V.64H.87z',
  4: 'M.36 .87H.64V1H.36z',
  6: 'M0 .36H.13V.64H0z',
  1: 'M.7 0H1V.3z',
  3: 'M1 .7V1H.7z',
  5: 'M0 .7L.3 1H0z',
  7: 'M0 0H.3L0 .3z',
  8: 'M.4 .4H.6V.6H.4z',
};
/** The marks of a set's tiles over a picture of the tileset, cols × rows tiles. */
export function TerrainMarks({ set: s, cols, rows }: { set: TerrainSet; cols: number; rows: number }) {
  return (
    <svg className="terrainmarks" viewBox={'0 0 ' + cols + ' ' + rows} preserveAspectRatio="none" aria-hidden>
      {Object.entries(s.tiles).map(([k, v]) => {
        const x = refX(+k),
          y = refY(+k);
        if (x >= cols || y >= rows) return null;
        return (
          <g key={k} transform={'translate(' + x + ' ' + y + ')'}>
            {v.m.map((t, p) =>
              t && s.terrains[t - 1] ? (
                <path key={p} d={SHAPES[p]} style={{ fill: s.terrains[t - 1].color }} />
              ) : null,
            )}
            {v.w === 0 && <path className="weightless" d="M.1 .1L.9 .9M.9 .1L.1 .9" />}
          </g>
        );
      })}
    </svg>
  );
}
/** A small picture of one combination of marks, for the missing tiles. */
function MarksDiagram({ m, set: s }: { m: number[]; set: TerrainSet }) {
  const ps =
    s.mode === 'Corners' ? CORNERS : s.mode === 'Sides' ? [...SIDES, CENTER] : [...CORNERS, ...SIDES, CENTER];
  return (
    <svg className="marksdiagram" viewBox="0 0 1 1" aria-hidden>
      {ps.map((p) =>
        m[p] ? <path key={p} d={SHAPES[p]} style={{ fill: s.terrains[m[p] - 1]?.color }} /> : null,
      )}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Marking tiles

let marking: { base: any; t: number; last: string } | null = null;
/**
 * Marks the tile under a point of a tileset picture: fx, fy run from 0 to the number of
 * tiles across and down. Starts a drag that ends with endMarking() as one undo step.
 */
export function markAt(fx: number, fy: number, clear: boolean, startDrag: boolean) {
  const [s, k] = chosenSet();
  if (!s) {
    if (startDrag) notify('Add a terrain set first · Tiles panel → Terrain');
    return;
  }
  const g = grid(doc),
    x = Math.floor(fx),
    y = Math.floor(fy);
  if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) return;
  if (startDrag) marking = { base: doc, t: clear ? 0 : chosenTerrain(s), last: '' };
  if (!marking) return;
  const p = positionAt(fx - x, fy - y),
    r = y * 65536 + x,
    key = r + ':' + p;
  set({ terrainTile: r });
  if (key === marking.last) return;
  marking.last = key;
  const tm = doc.tilemap!,
    next = setMark(tm, k, r, p, marking.t);
  if (next !== tm) preview({ ...doc, tilemap: next });
}
export function endMarking() {
  if (!marking) return;
  const { base } = marking;
  marking = null;
  if (doc !== base) commit('Mark terrain', doc, base);
}

// ---------------------------------------------------------------------------
// Controls

// Typing a name or dragging a color is one undo step: edits with the same key merge.
const change = (label: string, fn: (tm: Tilemap) => Tilemap, key = '') => {
  try {
    const tm = doc.tilemap!,
      next = fn(tm);
    if (next !== tm) commit(label, { ...doc, tilemap: next }, doc, sel, key);
  } catch (e) {
    notify((e as Error).message);
  }
};
/** The terrain swatches of the chosen set, to choose the terrain to paint or mark. */
function Swatches({ set: s }: { set: TerrainSet }) {
  const t = chosenTerrain(s);
  return (
    <div className="terrainswatches">
      {s.terrains.map((c, i) => (
        <button
          key={i}
          type="button"
          className={t === i + 1 ? 'active' : ''}
          aria-label={'Terrain ' + c.name}
          title={c.name}
          style={{ background: c.color }}
          onClick={() => set({ terrain: i + 1 })}
        />
      ))}
    </div>
  );
}
function SetPicker() {
  const sets = doc.tilemap?.terrains || [],
    [, k] = chosenSet();
  return (
    <select title="Terrain set" value={k} onChange={(e) => set({ terrainSet: +e.target.value, terrain: 1 })}>
      {sets.map((s, i) => (
        <option key={i} value={i}>
          {s.name} · {s.mode}
        </option>
      ))}
    </select>
  );
}
/** Tool options of the Terrain tools. */
export function TerrainControls() {
  const [s] = chosenSet();
  if (!s)
    return (
      <B on={() => set({ terrainMode: true, pop: ui.mode === 'Studio' ? ui.pop : 'tiles' })}>
        Add a terrain set in the Tiles panel
      </B>
    );
  return (
    <>
      <SetPicker />
      <Swatches set={s} />
      <small>
        {ui.tool === 'Terrain' && !mapView()
          ? 'Click corners and sides of tiles to mark them'
          : 'Right-click paints no terrain'}
      </small>
    </>
  );
}

/** The Terrain part of the Tiles panel. */
export function TerrainSection() {
  const tm = doc.tilemap!,
    [s, k] = chosenSet();
  const add = () => {
    change('New terrain set', (x) => addSet(x));
    set({ terrainSet: tm.terrains?.length || 0, terrain: 1 });
  };
  if (!s)
    return (
      <div className="terrainsection">
        <small>Mark the corners and sides of tiles with terrains, then paint terrain on the map.</small>
        <div className="row">
          <B on={add}>New terrain set</B>
        </div>
      </div>
    );
  const t = chosenTerrain(s),
    against = s.mode === 'Corners' ? Math.min(ui.terrainAgainst || 0, s.terrains.length) : 0,
    cov = coverage(s, t, against === t ? 0 : against),
    tile = ui.terrainTile as number | null,
    entry = tile != null ? s.tiles[tile] : null,
    terrain = s.terrains[t - 1],
    update = (label: string, next: Partial<TerrainSet>) =>
      change(label, (x) => withSet(x, k, { ...s, ...next }), label + ':' + k + ':' + t);
  return (
    <div className="terrainsection">
      <div className="row">
        <SetPicker />
        <B n="Plus" tip="New terrain set" on={add} />
        <B
          n="Trash"
          tip="Delete terrain set"
          on={() => {
            if (!confirm('Delete the terrain set ' + s.name + '? Its marks go too. Undo brings it back.'))
              return;
            change('Delete terrain set', (x) => deleteSet(x, k));
            set({ terrainSet: Math.max(0, k - 1) });
          }}
        />
      </div>
      <div className="row">
        <input
          aria-label="Terrain set name"
          value={s.name}
          onChange={(e) => update('Rename terrain set', { name: e.target.value })}
        />
        <select
          title="Match"
          value={s.mode}
          onChange={(e) => update('Terrain set match', { mode: e.target.value as TerrainMode })}
        >
          {TERRAIN_MODES.map((m) => (
            <option key={m} value={m}>
              {m === 'Both' ? 'Corners and sides' : m}
            </option>
          ))}
        </select>
      </div>
      <div className="row">
        <Check
          label="Allow flips"
          value={!!s.flips}
          on={(v) => update('Allow flips', { flips: v || undefined })}
        />
        <Check
          label="Allow turns"
          value={!!s.turns}
          on={(v) => update('Allow turns', { turns: v || undefined })}
        />
      </div>
      <div className="row">
        <Swatches set={s} />
        <B n="Plus" tip="New terrain" on={() => change('New terrain', (x) => addTerrain(x, k))} />
      </div>
      <div className="row">
        <input
          type="color"
          aria-label="Terrain color"
          value={terrain.color}
          onChange={(e) =>
            update('Terrain color', {
              terrains: s.terrains.map((c, i) =>
                i === t - 1 ? { ...c, color: e.target.value.toUpperCase() } : c,
              ),
            })
          }
        />
        <input
          aria-label="Terrain name"
          value={terrain.name}
          onChange={(e) =>
            update('Rename terrain', {
              terrains: s.terrains.map((c, i) => (i === t - 1 ? { ...c, name: e.target.value } : c)),
            })
          }
        />
        <B
          n="Trash"
          tip="Delete terrain"
          on={() => {
            change('Delete terrain', (x) => deleteTerrain(x, k, t));
            set({ terrain: Math.max(1, t - 1) });
          }}
        />
      </div>
      {tile != null && (
        <div className="row">
          <small>
            Tile {refX(tile)}, {refY(tile)}
          </small>
          <Num
            label="Weight"
            min={0}
            max={MAX_WEIGHT}
            value={entry?.w ?? 1}
            on={(w) => change('Tile weight', (x) => setWeight(x, k, tile, w))}
          />
        </div>
      )}
      <div className="row">
        {s.mode === 'Corners' && s.terrains.length > 1 && (
          <select title="Against" value={against} onChange={(e) => set({ terrainAgainst: +e.target.value })}>
            <option value={0}>against no terrain</option>
            {s.terrains.map((c, i) =>
              i + 1 === t ? null : (
                <option key={i} value={i + 1}>
                  against {c.name}
                </option>
              ),
            )}
          </select>
        )}
        <small className={cov.missing.length ? 'warn' : ''}>
          {cov.covered} of {cov.total} covered
        </small>
        <span />
        <B
          on={() => {
            let made = 0;
            edit(
              'New terrain template',
              (d) => {
                const out = addTemplate(d, k, t, against === t ? 0 : against);
                made = out.tiles.length;
                return out.d;
              },
              true,
            );
            if (made) notify(made + ' marked tiles added · draw into them');
          }}
        >
          New terrain template
        </B>
      </div>
      {cov.missing.length > 0 && (
        <div className="missingmarks" title="Combinations no tile has yet">
          {cov.missing.map((m, i) => (
            <MarksDiagram key={i} m={m} set={s} />
          ))}
        </div>
      )}
    </div>
  );
}
