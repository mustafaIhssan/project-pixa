import { createRoot } from 'react-dom/client';
import { menus, offered, run, shortcuts, toolGroups } from './actions';
import { Picker, Swatches } from './colors';
import { Dialog } from './dialogs';
import { Layers } from './layers';
import { Player, togglePlay } from './player';
import { place, WindowMemory } from './placement';
import { References } from './references';
import {
  bind,
  commit,
  doc,
  load,
  modal,
  notify,
  opt,
  render,
  save,
  sel,
  set,
  start,
  take,
  ui,
} from './session';
import { TERRAIN_TOOLS, TerrainControls } from './terrainui';
import { Stage, fit, isolate, linkedPainting, mapView, orienting, redraw, TILE_TOOLS } from './stage';
import { TilePreview, TilesPanel } from './tiles';
import { BrushButton, BrushesPanel, BrushPicker } from './brushui';
import { MAX_SCALE } from './brushes';
import { HIDDEN_PANELS, panelClosed } from './windows';
import { mapOn } from './tilemap';
import { symmetry, SymmetryControls } from './symmetryguide';
import { Strip, Timeline, timelineShown } from './timeline';
import './style.css';
import { B, Check, Float, I, Num } from './widgets';
function Mode() {
  return (
    <div className="modes">
      {['Studio', 'Canvas'].map((t) => (
        <B key={t} n={t} active={ui.mode === t} on={() => run(t)}>
          <em>{t}</em>
        </B>
      ))}
    </div>
  );
}
function Dropdown({ items }) {
  return (
    <div className="dropdown">
      {items.filter(offered).map((t) => (
        <B key={t} on={() => run(t)}>
          {t}
          <span />
          <kbd>{shortcuts()[t]}</kbd>
        </B>
      ))}
    </div>
  );
}
function Menu({ t }) {
  return (
    <div
      className="menu"
      onMouseEnter={() => {
        if (ui.menu && ui.menu !== 'Tools') set({ menu: t });
      }}
    >
      <B active={t === ui.menu} on={() => set({ menu: ui.menu === t ? '' : t })}>
        {t}
      </B>
      {ui.menu === t && <Dropdown items={menus[t]} />}
    </div>
  );
}
function Header() {
  return (
    <header>
      <B cls="brand" tip="Gallery" on={() => run('Gallery')}>
        <img src="/icon.svg" />
        Pixa
      </B>
      <div className="divider" />
      <nav>
        {Object.keys(menus).map((t) => (
          <Menu key={t} t={t} />
        ))}
      </nav>
      <B cls="compact" n="More" on={() => modal('All commands')} />
      <span />
      <Mode />
      <div className="divider" />
      <B n="Save" tip="Save (Ctrl+S)" on={() => run('Save')} />
      <B n="Export" cls="primary" on={() => modal('Export')}>
        <em>Export</em>
      </B>
      <B n="Settings" tip="Preferences" on={() => modal('Preferences')} />
    </header>
  );
}
function Floats() {
  return (
    <>
      {ui.mini && (mapOn(doc) ? <TilePreview /> : <Player />)}
      <References />
      {ui.radial && (
        <div className="cover" onClick={() => set({ radial: null })}>
          <div
            className="radial"
            style={{
              left: Math.max(125, Math.min(innerWidth - 125, ui.radial[0])),
              top: Math.max(125, Math.min(innerHeight - 125, ui.radial[1])),
            }}
          >
            {ui.opts.radial.map((t, i) => (
              <B
                key={i}
                n={t}
                style={{
                  left: 92 + 82 * Math.sin((i * Math.PI) / 4),
                  top: 92 - 82 * Math.cos((i * Math.PI) / 4),
                }}
                on={() => run(t)}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
}
function Context() {
  let t = ui.tool;
  return (
    <div className="context">
      <B n={t} on={() => modal('Tools')}>
        {t}
        <I n="Down" size={12} />
      </B>
      <div className="divider" />
      {mapView() && <MapControls />}
      {TERRAIN_TOOLS.includes(t) ? (
        <TerrainControls />
      ) : TILE_TOOLS.includes(t) ? null : ['Wand', 'Fill', 'Select color'].includes(t) ? (
        <>
          <Num label="Tolerance" value={ui.tol} max={255} on={(tol) => set({ tol })} />
          <Check label="Contiguous" value={!ui.global} on={(v) => set({ global: !v })} />
        </>
      ) : (
        <>
          {['Brush', 'Eraser', 'Line', 'Rectangle', 'Ellipse', 'Polygon'].includes(t) && <BrushButton />}
          {ui.tip && t !== 'Pencil' ? (
            <Num label="Scale" value={ui.scale} min={1} max={MAX_SCALE} on={(scale) => set({ scale })} />
          ) : (
            <Num label="Size" value={ui.size} min={1} max={256} on={(size) => set({ size })} />
          )}
          <small>{ui.tip && t !== 'Pencil' ? '×' : 'px'}</small>
          <label>
            Opacity
            <input
              type="range"
              value={ui.opacity}
              min={1}
              max={100}
              onChange={(e) => set({ opacity: +e.target.value })}
            />
            <code>{ui.opacity}%</code>
          </label>
          <div className="divider" />
          {['Ellipse', 'Rectangle'].includes(t) ? (
            <Check label="Filled" value={ui.filled} on={(filled) => set({ filled })} />
          ) : t === 'Line' ? (
            <Check label="Isometric" value={ui.iso} on={(iso) => set({ iso })} />
          ) : t === 'Polygon' ? (
            <Num label="Sides" min={3} max={32} value={ui.sides || 5} on={(sides) => set({ sides })} />
          ) : (
            <Check label="Pixel perfect" value={ui.perfect} on={(perfect) => set({ perfect })} />
          )}
          {['Pencil', 'Brush'].includes(t) && (
            <Check label="Shade" value={ui.shade} on={(shade) => set({ shade })} />
          )}
        </>
      )}
      {!mapView() && (
        <>
          <div className="divider" />
          <SymmetryControls />
        </>
      )}
      <span />
      <B n="Undo" on={() => run('Undo')} />
      <B n="Redo" on={() => run('Redo')} />
      <div className="divider" />
      <B n="Grid" active={ui.grid} on={() => run('Grid')} />
      <B n="Eye" tip="Preview" active={ui.mini} on={() => run('Preview')} />
    </div>
  );
}
/** Flip and turn the tiles about to be placed. */
function TurnButtons() {
  return (
    <>
      <B
        n="Flip H"
        tip={'Flip tiles horizontally (' + shortcuts()['Flip tiles horizontally'] + ')'}
        on={() => run('Flip tiles horizontally')}
      />
      <B
        n="Flip V"
        tip={'Flip tiles vertically (' + shortcuts()['Flip tiles vertically'] + ')'}
        on={() => run('Flip tiles vertically')}
      />
      <B
        n="Turn left"
        tip={'Turn tiles counter-clockwise (' + shortcuts()['Turn tiles counter-clockwise'] + ')'}
        on={() => run('Turn tiles counter-clockwise')}
      />
      <B
        n="Turn right"
        tip={'Turn tiles clockwise (' + shortcuts()['Turn tiles clockwise'] + ')'}
        on={() => run('Turn tiles clockwise')}
      />
      <div className="divider" />
    </>
  );
}
/** Map view: whether strokes edit the tile everywhere or only the cells they touch. */
function MapControls() {
  const linked = linkedPainting();
  return (
    <>
      <B
        n={linked ? 'Link' : 'Unlink'}
        tip={
          linked
            ? 'Linked · strokes edit the tile everywhere · Shift for one unlinked stroke'
            : 'Unlinked · strokes change these cells only · Shift for one linked stroke'
        }
        active={linked}
        on={() => run('Linked painting')}
      >
        {linked ? 'Linked' : 'Unlinked'}
      </B>
      <B n="Grid" tip="Cell grid" active={!!ui.mapGrid} on={() => run('Cell grid')} />
      <div className="divider" />
      {orienting() && <TurnButtons />}
    </>
  );
}
function Tools() {
  return (
    <aside>
      {toolGroups().map((g, i) => (
        <div className="groupTools" key={i}>
          {g.map((t) => (
            <B
              key={t}
              n={t}
              tip={t + (shortcuts()[t] ? ' (' + shortcuts()[t] + ')' : '')}
              active={ui.tool === t}
              on={() => run(t)}
              onDoubleClick={() => modal('Brush settings')}
              onContextMenu={(e) => {
                e.preventDefault();
                modal('Tools');
              }}
            />
          ))}
        </div>
      ))}
      <div className="tints">
        <button title="Background color" style={{ background: ui.bg }} onClick={() => run('Swap colors')} />
        <button
          title="Foreground color"
          style={{ background: ui.fg }}
          onClick={() => modal('Color values')}
        />
      </div>
      <B n="Swap" tip="Swap colors (X)" on={() => run('Swap colors')} />
    </aside>
  );
}
function Tabs() {
  return (
    <div className="documents">
      {ui.tabs.map((t) => (
        <div key={t.id} className={doc.id === t.id ? 'chosen' : ''}>
          <B
            on={() => {
              if (doc.id !== t.id) load(t.id);
            }}
            onDoubleClick={() => {
              // Only the open document can be renamed. The first click opens another tab.
              if (t.id !== doc.id) return;
              let name = prompt('Project name', doc.name);
              if (name) {
                commit('Rename', { ...doc, name });
                t.name = name;
              }
            }}
          >
            <I n="Grid" size={13} />
            {doc.id === t.id ? doc.name : t.name}.pixa{t.id === doc.id && ui.dirty ? ' *' : ''}
          </B>
          <B
            n="Close"
            tip="Close document"
            on={async () => {
              if (t.id === doc.id && ui.dirty) await save();
              ui.tabs = ui.tabs.filter((v) => v.id !== t.id);
              if (t.id === doc.id) {
                if (ui.tabs.length) load(ui.tabs.at(-1).id);
                else run('Gallery');
              }
              render();
            }}
          />
        </div>
      ))}
      <B n="Plus" tip="New project" on={() => modal('New project')} />
    </div>
  );
}
function Status() {
  return (
    <footer>
      <i className={ui.online ? 'light' : ''} />
      <B on={() => modal('Devices')}>{ui.status}</B>
      <div className="divider" />
      <code>
        {doc.w} × {doc.h} px
      </code>
      <small>{doc.indexed ? 'Indexed' : 'RGBA'}</small>
      <div className="divider" />
      <code id="coords">—</code>
      <span />
      {ui.link && <B on={() => modal('Linked PNG')}>{ui.link.name}</B>}
      <B on={() => run('Reset rotation')}>{Math.round(ui.angle)}°</B>
      <div className="divider" />
      <B n="Minus" on={() => run('Zoom out')} />
      <B on={() => run('Actual size')}>
        <code>{Math.round(ui.zoom * 100)}%</code>
      </B>
      <B n="Plus" on={() => run('Zoom in')} />
      <B n="Fit" on={fit} />
    </footer>
  );
}
function Touch() {
  return (
    <>
      <header className="touch">
        <B tip="Gallery" on={() => run('Gallery')}>
          <img width={23} src="/icon.svg" />
          <em>Gallery</em>
        </B>
        <B n="More" tip="All commands" on={() => modal('All commands')} />
        <B n="Settings" tip="Brush settings" on={() => modal('Brush settings')} />
        <B
          n="Brushes"
          tip="Brushes"
          active={ui.pop === 'brushes'}
          on={() => set({ pop: ui.pop === 'brushes' ? null : 'brushes', hide: false })}
        />
        <B n="Mirror" tip="Symmetry options" active={symmetry().on} on={() => modal('Symmetry options')} />
        <B tip={ui.status} on={() => modal('Devices')}>
          <i className={'signal ' + (ui.online ? 'live' : '')} />
        </B>
        <span />
        <Mode />
        <span />
        {(mapView()
          ? ['Tile stamp', 'Tile erase', 'Terrain', 'Cell select', 'Pencil', 'Eraser']
          : ['Pencil', 'Brush', 'Eraser', 'Marquee', 'Move']
        ).map((t) => (
          <B key={t} n={t} active={ui.tool === t} on={() => run(t)} onDoubleClick={() => modal('Tools')} />
        ))}
        {orienting() && <TurnButtons />}
        {mapOn(doc) && (
          <B
            n="Map"
            tip={mapView() ? 'Tileset view' : 'Map view'}
            active={mapView()}
            on={() => run('Switch view')}
          />
        )}
        {mapOn(doc) && (
          <B
            n="Tiles"
            tip="Tiles"
            on={() => set({ pop: ui.pop === 'tiles' ? null : 'tiles', hide: false })}
          />
        )}
        <B n="Layers" on={() => run('Layers')} />
        {timelineShown() && (
          <B n={ui.playing ? 'Pause' : 'Play'} tip={ui.playing ? 'Pause' : 'Play'} on={togglePlay} />
        )}
        <button className="round" style={{ backgroundColor: ui.fg }} onClick={() => run('Used Colors')} />
      </header>
      <Strip />
      <div className="sliders" style={ui.opts.left ? { right: 10 } : { left: 10 }}>
        <B n={ui.tool} on={() => modal('Tools')} />
        {/* A custom tip has a whole-number scale instead of a pixel size, except on the Pencil. */}
        {[ui.tip && ui.tool !== 'Pencil' ? 'scale' : 'size', 'opacity'].map((k) => (
          <label key={k}>
            <input
              aria-label={k}
              type="range"
              min="1"
              max={k === 'size' ? 64 : k === 'scale' ? MAX_SCALE : 100}
              value={ui[k]}
              onChange={(e) => set({ [k]: +e.target.value })}
            />
            <small>
              {ui[k]}
              {k === 'size' ? 'px' : k === 'scale' ? '×' : '%'}
            </small>
          </label>
        ))}
        <B n="Undo" on={() => run('Undo')} />
        <B n="Redo" on={() => run('Redo')} />
        <B n="More" tip="Radial menu" on={() => run('Radial menu')} />
      </div>
      <Swatches quick />
      {ui.pop && (
        <Float
          {...place(popTitle(), ui.opts.left ? 25 : innerWidth - 310, 65)}
          title={popTitle()}
          close={() => set({ pop: null })}
        >
          <div className="floatingPanel">
            {ui.pop === 'tiles' ? (
              <TilesPanel />
            ) : ui.pop === 'brushes' ? (
              <BrushPicker />
            ) : ui.pop === 'layers' ? (
              <Layers />
            ) : (
              <>
                <Picker />
                <Swatches />
              </>
            )}
          </div>
        </Float>
      )}
    </>
  );
}
const popTitle = () => ({ layers: 'Layers', tiles: 'Tiles', brushes: 'Brushes' })[ui.pop] || 'Color';
function Panel({ k }) {
  return k === 'Color' ? (
    <Picker />
  ) : k === 'Layers' ? (
    <Layers />
  ) : k === 'Tiles' ? (
    <TilesPanel />
  ) : k === 'Brushes' ? (
    <BrushesPanel />
  ) : (
    <Swatches />
  );
}
export const PANELS = ['Color', 'Swatches', 'Layers', 'Tiles', 'Brushes'];
/** Dock panels in their order. Panels added in later versions join at the end. The Tiles panel
 * shows for tileset projects only, and optional panels only once shown in Preferences. */
function panels(o: any) {
  const order = (o.order || PANELS).filter((k) => PANELS.includes(k));
  return [...order, ...PANELS.filter((k) => !order.includes(k))].filter(
    (k) => (k !== 'Tiles' || mapOn(doc)) && !(HIDDEN_PANELS.includes(k) && panelClosed(o, k)),
  );
}
function App() {
  let studio = ui.mode === 'Studio' && !ui.hide,
    o = ui.opts;
  return (
    <main
      className={
        o.theme +
        ' ' +
        (o.compact ? 'dense' : '') +
        (doc && ui.mode === 'Canvas' && !ui.hide && timelineShown() ? ' stripped' : '') +
        (doc && studio && timelineShown() ? ' timelined' : '')
      }
      style={
        {
          '--accent': o.accent,
          '--dock': o.dock + 'px',
          '--scale': o.scale || 1,
          '--icons': (o.icons || 17) + 'px',
          '--glass': (o.glass || 97) + '%',
        } as any
      }
      onPointerDown={(e) => {
        if (ui.menu && !(e.target as Element).closest('.menu')) set({ menu: '' });
      }}
    >
      {doc && (
        <>
          {studio && (
            <>
              <Header />
              <Context />
            </>
          )}
          <div className="workspace">
            {studio && <Tools />}
            <section className="center">
              {studio && <Tabs />}
              <Stage />
              {studio && <Timeline />}
              {ui.hide && <B n="Fit" cls="restore" tip="Restore panels" on={() => run('Hide panels')} />}
              {ui.conflict && (
                <B cls="banner" on={() => modal('PNG conflict')}>
                  Linked export paused · Review
                </B>
              )}
              {ui.blocked && (
                <B cls="banner" on={() => modal('Project conflict')}>
                  Draft conflict · Review
                </B>
              )}
              {ui.viewer && (
                <B cls="banner" on={take}>
                  Live preview · Take control
                </B>
              )}
              {mapView() && ui.cellSel && (
                <div className="selection">
                  <B on={() => run('Relink cells')}>Relink</B>
                  <B on={() => run('Make into new tiles')}>Make into new tiles</B>
                  <B on={() => run('Copy')}>Copy</B>
                  <B on={() => run('Deselect')}>
                    {ui.cellSel[2] * ui.cellSel[3]} {ui.cellSel[2] * ui.cellSel[3] === 1 ? 'cell' : 'cells'} ·
                    Deselect
                  </B>
                </div>
              )}
              {!mapView() && (sel || ui.mask || ui.isolated != null || ui.tiles) && (
                <div className="selection">
                  {sel && (
                    <>
                      <B on={() => run('Transform')}>Transform</B>
                      <B on={() => run('Deselect')}>Deselect</B>
                    </>
                  )}
                  {ui.mask && <B on={() => set({ mask: false })}>Exit mask</B>}
                  {ui.isolated != null && (
                    <B on={() => isolate(null)}>Cell {ui.isolated + 1} · Back to sheet</B>
                  )}
                  {ui.tiles && <B on={() => set({ tiles: false })}>Tiling · edges wrap · Turn off</B>}
                </div>
              )}
            </section>
            {studio && panels(o).some((k) => !o.detached?.[k] && !o.closed?.[k]) && (
              <div className="dock">
                <div
                  className="resize"
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerMove={(e) => {
                    if (e.buttons) opt({ dock: Math.max(235, Math.min(440, innerWidth - e.clientX)) });
                  }}
                />
                {panels(o)
                  .filter((k) => !o.closed?.[k] && !o.detached?.[k])
                  .map((k) => (
                    <Panel key={k} k={k} />
                  ))}
              </div>
            )}
          </div>
          {studio ? <Status /> : !ui.hide && <Touch />}
          <Floats />
          {studio &&
            panels(o).map(
              (k, i) =>
                o.detached?.[k] &&
                !o.closed?.[k] && (
                  <Float
                    key={k}
                    title={k}
                    {...place(k, 90 + 80 * i, 130 + i * 80)}
                    close={() => opt({ detached: { ...o.detached, [k]: false } })}
                  >
                    <div className="attached">
                      <Panel k={k} />
                    </div>
                  </Float>
                ),
            )}
        </>
      )}
      <WindowMemory />
      {ui.modal && <Dialog key={ui.modal} />}
      {ui.toast && <div className="toast">{ui.toast}</div>}
    </main>
  );
}
const root = createRoot(document.getElementById('root'));
bind(() => root.render(<App />), redraw);
start().catch((e) => notify(e.message));
