import { createRoot } from 'react-dom/client';
import { filePicker, groups, menus, run, shortcuts } from './actions';
import { Picker, Swatches } from './colors';
import { Dialog } from './dialogs';
import { hex, rgb } from './engine';
import { Layers } from './layers';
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
  select,
  set,
  start,
  take,
  ui,
} from './session';
import { Stage, fit, isolate, redraw } from './stage';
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
      {items.map((t) => (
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
      {ui.mini && (
        <Float title="Preview" close={() => set({ mini: false })}>
          <div
            style={{ maxWidth: 330, maxHeight: 330, overflow: 'auto', background: ui.miniBg || '#202026' }}
          >
            <div
              style={{
                position: 'relative',
                width: doc.w * (ui.mag || 1) * (ui.tiles ? 3 : 1),
                height: doc.h * (ui.mag || 1) * (ui.tiles ? 3 : 1),
                backgroundImage: ui.tiles
                  ? 'url(' + document.querySelector<HTMLCanvasElement>('.paper canvas')?.toDataURL() + ')'
                  : '',
                backgroundSize: doc.w * (ui.mag || 1) + 'px auto',
                imageRendering: 'pixelated',
              }}
            >
              <canvas
                id="mini"
                width={doc.w}
                height={doc.h}
                style={{
                  transform: ui.mirror ? 'scaleX(-1)' : '',
                  filter: ui.gray ? 'grayscale(1)' : '',
                  width: doc.w * (ui.mag || 1),
                }}
              />
            </div>
          </div>
          <div className="row">
            <Num min={1} max={16} value={ui.mag || 1} on={(mag) => set({ mag })} />
            <B n="Mirror" active={ui.mirror} on={() => set({ mirror: !ui.mirror })} />
            <B n="Grid" tip="Tiling" active={ui.tiles} on={() => set({ tiles: !ui.tiles })} />
            <B n="Eye" tip="Grayscale" active={ui.gray} on={() => set({ gray: !ui.gray })} />
            <input
              type="color"
              value={ui.miniBg || '#202026'}
              onChange={(e) => set({ miniBg: e.target.value })}
            />
          </div>
        </Float>
      )}
      {ui.references &&
        ui.refs.map((r, i) => (
          <Float
            title="Reference"
            key={r.url + i}
            x={100 + i * 25}
            y={120 + i * 20}
            close={() => set({ refs: ui.refs.filter((a) => a !== r) })}
          >
            <div style={{ maxWidth: 300, maxHeight: 320, overflow: 'auto' }}>
              <img
                src={r.url}
                style={{ width: 200 * r.zoom, cursor: 'crosshair' }}
                onClick={(e) => {
                  let b = e.currentTarget.getBoundingClientRect();
                  let [a, c, d] = r.c
                    .getContext('2d')
                    .getImageData(
                      ((e.clientX - b.x) * r.c.width) / b.width,
                      ((e.clientY - b.y) * r.c.height) / b.height,
                      1,
                      1,
                    ).data;
                  set({ fg: hex(rgb(a, c, d)) });
                }}
              />
            </div>
            <div className="row">
              <B
                n="Minus"
                on={() => {
                  r.zoom = Math.max(0.25, r.zoom - 0.25);
                  render();
                }}
              />
              <B
                n="Plus"
                on={() => {
                  r.zoom += 0.25;
                  render();
                }}
              />
              <B on={() => filePicker('Reference')}>Add reference</B>
            </div>
          </Float>
        ))}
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
      {['Wand', 'Fill', 'Select color'].includes(t) ? (
        <>
          <Num label="Tolerance" value={ui.tol} max={255} on={(tol) => set({ tol })} />
          <Check label="Contiguous" value={!ui.global} on={(v) => set({ global: !v })} />
        </>
      ) : (
        <>
          <Num label="Size" value={ui.size} min={1} max={256} on={(size) => set({ size })} />
          <small>px</small>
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
      <B
        n="Mirror"
        active={ui.axis !== 'Off'}
        tip="Symmetry and brush settings"
        on={() => modal('Brush settings')}
      >
        Symmetry
        <I n="Down" size={12} />
      </B>
      <span />
      <B n="Undo" on={() => run('Undo')} />
      <B n="Redo" on={() => run('Redo')} />
      <div className="divider" />
      <B n="Grid" active={ui.grid} on={() => run('Grid')} />
      <B n="Eye" tip="Preview" active={ui.mini} on={() => run('Preview')} />
    </div>
  );
}
function Tools() {
  return (
    <aside>
      {groups.map((g, i) => (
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
        <B tip={ui.status} on={() => modal('Devices')}>
          <i className={'signal ' + (ui.online ? 'live' : '')} />
        </B>
        <span />
        <Mode />
        <span />
        {['Pencil', 'Brush', 'Eraser', 'Marquee', 'Move'].map((t) => (
          <B key={t} n={t} active={ui.tool === t} on={() => run(t)} onDoubleClick={() => modal('Tools')} />
        ))}
        <B n="Layers" on={() => run('Layers')} />
        <button className="round" style={{ backgroundColor: ui.fg }} onClick={() => run('Used Colors')} />
      </header>
      <div className="sliders" style={ui.opts.left ? { right: 10 } : { left: 10 }}>
        <B n={ui.tool} on={() => modal('Tools')} />
        {['size', 'opacity'].map((k) => (
          <label key={k}>
            <input
              aria-label={k}
              type="range"
              min="1"
              max={k === 'size' ? 64 : 100}
              value={ui[k]}
              onChange={(e) => set({ [k]: +e.target.value })}
            />
            <small>
              {ui[k]}
              {k === 'size' ? 'px' : '%'}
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
          x={ui.opts.left ? 25 : innerWidth - 310}
          y={65}
          title={ui.pop === 'layers' ? 'Layers' : 'Color'}
          close={() => set({ pop: null })}
        >
          <div className="floatingPanel">
            {ui.pop === 'layers' ? (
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
function Panel({ k }) {
  return k === 'Color' ? <Picker /> : k === 'Layers' ? <Layers /> : <Swatches />;
}
function App() {
  let studio = ui.mode === 'Studio' && !ui.hide,
    o = ui.opts;
  return (
    <main
      className={o.theme + ' ' + (o.compact ? 'dense' : '')}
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
              {(sel || ui.mask || ui.isolated != null || ui.tiles) && (
                <div className="selection">
                  {sel && (
                    <>
                      <B on={() => run('Transform')}>Transform</B>
                      <B on={() => select()}>Deselect</B>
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
            {studio && ['Color', 'Swatches', 'Layers'].some((k) => !o.detached?.[k] && !o.closed?.[k]) && (
              <div className="dock">
                <div
                  className="resize"
                  onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                  onPointerMove={(e) => {
                    if (e.buttons) opt({ dock: Math.max(235, Math.min(440, innerWidth - e.clientX)) });
                  }}
                />
                {(o.order || ['Color', 'Swatches', 'Layers'])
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
            ['Color', 'Swatches', 'Layers'].map(
              (k, i) =>
                o.detached?.[k] &&
                !o.closed?.[k] && (
                  <Float
                    key={k}
                    title={k}
                    x={90 + 80 * i}
                    y={130 + i * 80}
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
      {ui.modal && <Dialog key={ui.modal} />}
      {ui.toast && <div className="toast">{ui.toast}</div>}
    </main>
  );
}
const root = createRoot(document.getElementById('root'));
bind(() => root.render(<App />), redraw);
start().catch((e) => notify(e.message));
