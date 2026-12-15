import React, { useState } from 'react';
import { close, menus, run, shortcuts, tools } from './actions';
import { Palette, Replace, Swap, Values } from './colors';
import { box, current } from './engine';
import { LayerProps } from './layers';
import { SelectDialog } from './selectdialogs';
import { Conflict, Export, Gallery, Geometry, Linked, Mode, NewProject, Sheet } from './projects';
import { api, commit, doc, fork, library, load, modal, notify, opt, refresh, sel, set, ui } from './session';
import { Offset, Outline } from './tooldialogs';
import { B, Check, Choice, Num, Range } from './widgets';
function Devices() {
  let [pair, P] = useState(null),
    [path, F] = useState(''),
    [write, W] = useState(false);
  return (
    <>
      <p>{ui.online ? 'Connected to Pixa on Windows' : 'Offline · drafts stay on this device'}</p>
      {ui.info.admin && (
        <>
          {ui.info.lan.length ? (
            <>
              <p>{ui.info.lan.join(' · ')}</p>
              <B on={async () => P(await api('code', ''))}>Pair a device</B>
              {pair && (
                <>
                  <img width={160} src={pair.qr} />
                  <h3>{pair.code} · valid for five minutes</h3>
                </>
              )}
            </>
          ) : (
            <p>Run Pixa LAN to enable iPad connections. See README for certificate setup.</p>
          )}
          <B
            on={async () => {
              await api('revoke', '');
              refresh();
            }}
          >
            Revoke paired devices ({ui.info.devices})
          </B>
          <h3>PC folders</h3>
          {ui.info.folders.map((f) => (
            <div className="row" key={f.id}>
              {f.name} · {f.write ? 'Read and export' : 'Read only'}
              <span />
              {f.id !== '0' && (
                <B
                  n="Close"
                  on={async () => {
                    await api('folder?remove=' + f.id, '');
                    refresh();
                  }}
                />
              )}
            </div>
          ))}
          <input placeholder="Full Windows folder path" value={path} onChange={(e) => F(e.target.value)} />
          <Check label="Allow PNG exports" value={write} on={W} />
          <B
            cls="primary"
            on={async () => {
              try {
                await api('folder?' + new URLSearchParams({ path, write: write ? '1' : '0' }), '');
                F('');
                await refresh();
              } catch (e) {
                notify(e.message);
              }
            }}
          >
            Register folder
          </B>
        </>
      )}
    </>
  );
}
function Preferences() {
  const o = ui.opts,
    [layout, L] = useState('Appearance');
  return (
    <>
      <Choice value={layout} items={['Appearance', 'Workspace', 'Painting', 'Controls', 'Storage']} on={L} />
      {layout === 'Appearance' && (
        <>
          <Choice value={o.theme} on={(theme) => opt({ theme })} items={['Dark', 'Dim', 'Light']} />
          {[
            ['accent', 'Accent'],
            ['surface', 'Surrounding area'],
            ['paper', 'Canvas background'],
          ].map(([k, t]) => (
            <label key={k}>
              {t}
              <input type="color" value={o[k] || '#353540'} onChange={(e) => opt({ [k]: e.target.value })} />
            </label>
          ))}
          <B on={() => opt({ paper: '' })}>Transparent checkerboard</B>
          <Range label="Checker size" min={2} max={32} value={o.checker} on={(checker) => opt({ checker })} />
          <Range
            label="Text scale %"
            min={85}
            max={130}
            value={(o.scale || 1) * 100}
            on={(n) => opt({ scale: n / 100 })}
          />
          <Range label="Icon size" min={14} max={24} value={o.icons || 17} on={(icons) => opt({ icons })} />
          <Range label="Panel opacity" min={50} value={o.glass || 97} on={(glass) => opt({ glass })} />
          <Check label="Canvas border" value={o.border} on={(border) => opt({ border })} />
          <Check label="Compact layout" value={o.compact} on={(compact) => opt({ compact })} />
        </>
      )}
      {layout === 'Workspace' && (
        <>
          <Check label="Open gallery on launch" value={o.gallery} on={(gallery) => opt({ gallery })} />
          <Check label="Left-handed controls" value={o.left} on={(left) => opt({ left })} />
          <Check label="Disable automatic pixel grid" value={o.noGrid} on={(noGrid) => opt({ noGrid })} />
          <Num label="Grid spacing" min={1} value={o.grid} on={(grid) => opt({ grid })} />
          <h3>Studio panels</h3>
          {(o.order || ['Color', 'Swatches', 'Layers']).map((n, i, a) => (
            <div className="row" key={n}>
              {n}
              <span />
              <B on={() => opt({ order: [n, ...a.filter((k) => k !== n)] })}>Move to top</B>
              <B on={() => opt({ detached: { ...o.detached, [n]: !o.detached?.[n] } })}>
                {o.detached?.[n] ? 'Dock' : 'Detach'}
              </B>
              <B on={() => opt({ closed: { ...o.closed, [n]: !o.closed?.[n] } })}>
                {o.closed?.[n] ? 'Show' : 'Hide'}
              </B>
            </div>
          ))}
          <B
            on={() => {
              let n = prompt('Layout name');
              if (n)
                opt({
                  layouts: {
                    ...o.layouts,
                    [n]: { order: o.order, closed: o.closed, detached: o.detached, dock: o.dock },
                  },
                });
            }}
          >
            Save layout
          </B>
          {Object.entries(o.layouts || {}).map(([n, a]) => (
            <B key={n} on={() => opt(a)}>
              Load {n}
            </B>
          ))}
          <B on={() => opt({ closed: {}, detached: {}, order: ['Color', 'Swatches', 'Layers'], dock: 284 })}>
            Reset layout
          </B>
        </>
      )}
      {layout === 'Painting' && (
        <>
          <Check
            label="Pencil-only drawing · touch pans"
            value={o.pencilOnly}
            on={(pencilOnly) => opt({ pencilOnly })}
          />
          <Check label="Disable touch rotation" value={o.noRotate} on={(noRotate) => opt({ noRotate })} />
          {[2, 3, 4].map((n) => (
            <label key={n}>
              {n}-finger tap
              <Choice
                items={['Undo', 'Redo', 'Hide panels', 'Radial menu', 'Fit', 'Swap colors', 'None']}
                value={o.gestures[n]}
                on={(v) => opt({ gestures: { ...o.gestures, [n]: v } })}
              />
            </label>
          ))}
        </>
      )}
      {layout === 'Controls' && (
        <>
          <B on={() => modal('Shortcuts')}>Keyboard shortcuts</B>
          <Check
            label="Right click for radial menu"
            value={o.rightMenu}
            on={(rightMenu) => opt({ rightMenu })}
          />
          {o.radial.map((t, i) => (
            <label key={i}>
              Slot {i + 1}
              <Choice
                value={t}
                items={[...tools, 'Undo', 'Redo', 'Layers', 'Grid', 'Fit', 'Save', 'Export']}
                on={(v) => opt({ radial: o.radial.map((x, j) => (i === j ? v : x)) })}
              />
            </label>
          ))}
          <B
            on={() => {
              let k = prompt('Preset name');
              if (k) opt({ radials: { ...o.radials, [k]: o.radial } });
            }}
          >
            Save radial preset
          </B>
          {Object.entries(o.radials || {}).map(([k, r]) => (
            <B key={k} on={() => opt({ radial: r })}>
              {k}
            </B>
          ))}
        </>
      )}
      {layout === 'Storage' && (
        <>
          <Num label="Save delay (seconds)" min={1} value={o.auto} on={(auto) => opt({ auto })} />
          <Num label="Export delay (seconds)" min={1} value={o.export} on={(v) => opt({ export: v })} />
          <Num label="Backup interval (minutes)" min={1} value={o.backup} on={(backup) => opt({ backup })} />
          <B on={() => modal('Devices')}>Devices and folders</B>
        </>
      )}
    </>
  );
}
function Brushes() {
  let [folder, F] = useState(''),
    keys = [
      'size',
      'opacity',
      'spacing',
      'smooth',
      'perfect',
      'stroke',
      'dither',
      'pressureSize',
      'pressureOpacity',
      'stamp',
    ];
  return (
    <>
      <div className="row">
        <Choice
          value={ui.stroke}
          items={['Square', 'Circle', 'Soft']}
          on={(stroke) => set({ stroke, stamp: null })}
        />
        <Check label="Dither" value={ui.dither} on={(dither) => set({ dither })} />
      </div>
      <Range label="Size" min={1} max={128} value={ui.size} on={(size) => set({ size })} />
      <Range label="Opacity" min={1} value={ui.opacity} on={(opacity) => set({ opacity })} />
      <Range label="Spacing" min={1} max={40} value={ui.spacing} on={(spacing) => set({ spacing })} />
      <Range label="Stabilization" max={8} value={ui.smooth} on={(smooth) => set({ smooth })} />
      <Check
        label="Pressure controls size"
        value={ui.pressureSize}
        on={(pressureSize) => set({ pressureSize })}
      />
      <Check
        label="Pressure controls opacity"
        value={ui.pressureOpacity}
        on={(pressureOpacity) => set({ pressureOpacity })}
      />
      <label>
        Symmetry
        <Choice value={ui.axis} items={['Off', 'X', 'Y', 'Both']} on={(axis) => set({ axis })} />
      </label>
      <div className="row">
        {['X', 'Y'].map((a, i) => (
          <Num
            key={a}
            label={a + ' axis'}
            step={0.5}
            max={i ? doc.h : doc.w}
            value={(ui['axis' + a] ?? (i ? doc.h : doc.w)) / 2}
            on={(n) => set({ ['axis' + a]: 2 * n })}
          />
        ))}
      </div>
      <B
        on={() => {
          if (!sel) return notify('Select the brush area first');
          let [x, y, w, h] = box(sel, doc.w, doc.h);
          if (w * h > 65536) return notify('Use a smaller selection');
          let p = current(doc).p;
          set({
            tool: 'Brush',
            stamp: {
              w,
              h,
              data: Array.from({ length: w * h }, (_, i) => {
                let j = (y + ((i / w) | 0)) * doc.w + x + (i % w);
                return sel[j] ? p[j] : 0;
              }),
            },
          });
          notify('Stamp ready');
        }}
      >
        Use selection as stamp
      </B>
      {ui.stamp && <B on={() => set({ stamp: null })}>Remove stamp</B>}
      <div className="row">
        <input placeholder="Brush folder" value={folder} onChange={(e) => F(e.target.value)} />
        <B
          on={() => {
            let n = prompt('Brush name');
            if (n)
              library({
                brushes: {
                  ...ui.library.brushes,
                  [(folder ? folder + '/' : '') + n]: Object.fromEntries(keys.map((k) => [k, ui[k] ?? null])),
                },
              });
          }}
        >
          Save preset
        </B>
      </div>
      {Object.entries(ui.library.brushes || {}).map(([n, b]: any) => (
        <B key={n} on={() => set({ ...b, tool: 'Brush', modal: '' })}>
          {n}
        </B>
      ))}
    </>
  );
}
function Content({ t }) {
  switch (t) {
    case 'New project':
    case 'Sheet layout':
      return <NewProject sheet={t === 'Sheet layout'} />;
    case 'Gallery':
      return <Gallery />;
    case 'Sprite sheet':
      return <Sheet />;
    case 'Palette Studio':
      return <Palette />;
    case 'Replace colors':
      return <Replace />;
    case 'Palette swap':
      return <Swap />;
    case 'Color values':
      return <Values />;
    case 'Color mode':
      return <Mode />;
    case 'Transform':
    case 'Resize':
      return <Geometry />;
    case 'Offset…':
      return <Offset />;
    case 'Outline…':
      return <Outline />;
    case 'Layer properties':
      return <LayerProps />;
    case 'Grow selection':
    case 'Shrink selection':
    case 'Border selection':
    case 'Transform selection':
    case 'Save selection':
    case 'Load selection':
      return <SelectDialog t={t} />;
    case 'Devices':
      return <Devices />;
    case 'Brush settings':
      return <Brushes />;
    case 'Preferences':
      return <Preferences />;
    case 'Export':
      return <Export />;
    case 'Linked PNG':
      return ui.conflict ? <Conflict /> : <Linked />;
    case 'PNG conflict':
      return <Conflict />;
    case 'Pair device':
      return (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api('pair', '', false, { 'X-Code': new FormData(e.currentTarget).get('code') });
              location.reload();
            } catch (e) {
              notify(e.message);
            }
          }}
        >
          <p>Enter the six-digit code from File → Devices on your PC.</p>
          <input name="code" inputMode="numeric" />
          <button className="primary">Pair</button>
        </form>
      );
    case 'Project conflict':
      return (
        <>
          <p>Another device saved a new version. Your draft is still on this device.</p>
          <B on={() => fork()}>Save draft as separate project</B>
          <B on={() => load(doc.id, '', true)}>Discard draft and load PC version</B>
        </>
      );
    case 'Backups':
      return ui.backups.length ? (
        ui.backups.map((t) => (
          <B key={t} on={() => load(doc.id, t)}>
            Restore {new Date(+t).toLocaleString()}
          </B>
        ))
      ) : (
        <p>No backups yet.</p>
      );
    case 'Tools':
      return (
        <div className="row">
          {tools.map((t) => (
            <B
              key={t}
              n={t}
              active={ui.tool === t}
              on={() => {
                modal();
                run(t);
              }}
            >
              {t}
            </B>
          ))}
        </div>
      );
    case 'All commands':
      return Object.entries(menus).map(([k, a]) => (
        <React.Fragment key={k}>
          <h3>{k}</h3>
          <div className="row">
            {a.map((n) => (
              <B
                key={n}
                on={() => {
                  modal();
                  run(n);
                }}
              >
                {n}
              </B>
            ))}
          </div>
        </React.Fragment>
      ));
    case 'Guides':
      return (
        <>
          {['Vertical', 'Horizontal'].map((t, i) => (
            <B
              key={t}
              on={() =>
                commit('Guide', { ...doc, guides: [...doc.guides, i ? [-1, doc.h >> 1] : [doc.w >> 1, -1]] })
              }
            >
              Add {t}
            </B>
          ))}
          {doc.guides.map(([x, y], i) => (
            <div className="row" key={i}>
              <Num
                label={x < 0 ? 'Y' : 'X'}
                max={x < 0 ? doc.h : doc.w}
                value={x < 0 ? y : x}
                on={(n) =>
                  commit('Move guide', {
                    ...doc,
                    guides: doc.guides.map((g, j) => (j === i ? (x < 0 ? [-1, n] : [n, -1]) : g)),
                  })
                }
              />
              <B
                n="Trash"
                on={() => commit('Remove guide', { ...doc, guides: doc.guides.filter((_, j) => i !== j) })}
              />
            </div>
          ))}
        </>
      );
    case 'Shortcuts':
      return (
        <>
          <small>Enter key combinations such as Ctrl+Shift+P. Browser shortcuts may take priority.</small>
          {Object.entries(shortcuts()).map(([k, v]: any) => (
            <label key={k}>
              {k}
              <input
                value={v}
                onChange={(e) => opt({ bindings: { ...ui.opts.bindings, [k]: e.target.value } })}
              />
            </label>
          ))}
          <B on={() => opt({ bindings: {} })}>Reset shortcuts</B>
        </>
      );
    case 'Quick guide':
      return (
        <>
          <p>
            Use + for a blank project. Drag a file onto the workspace to import. Hold Space to pan, Alt to
            sample and scroll to zoom. Tab hides the interface. Q opens the radial menu.
          </p>
          <p>
            Double-click a swatch to edit it. Shift-click several colors before choosing Replace. Palette swap
            previews a named variation.
          </p>
          <p>
            Double-click a layer to rename or mask it. Use Shift to select several. With a mask active, erase
            to hide pixels and paint to reveal them.
          </p>
          <p>
            Use Image → Sprite sheet to isolate a cell. Arrow keys navigate. File → Linked PNG connects a file
            on the host PC.
          </p>
        </>
      );
    default:
      return (
        <>
          <h3>Project Pixa</h3>
          <p>Local pixel art and sprite editor · v1.0</p>
          <B on={() => modal('Quick guide')}>Quick guide</B>
        </>
      );
  }
}
export function Dialog() {
  let t = ui.modal,
    side = ['Replace colors', 'Palette swap', 'Palette Studio', 'Color values'].includes(t);
  return (
    <div
      className={'cover ' + (side ? 'side' : '')}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && doc && t !== 'Pair device') close();
      }}
    >
      <section
        role="dialog"
        aria-label={t}
        className={'dialog ' + (['Gallery', 'All commands'].includes(t) ? 'wide' : '')}
      >
        <header>
          {t}
          <span />
          {t !== 'Pair device' && (doc || t !== 'Gallery') && (
            <B n="Close" on={() => (doc ? close() : modal('Gallery'))} />
          )}
        </header>
        <div className="content">
          <Content t={t} />
        </div>
      </section>
    </div>
  );
}
