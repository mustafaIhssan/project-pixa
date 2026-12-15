import React, { useLayoutEffect, useRef } from 'react';
import { acrossFrames, duplicateLayer } from './animation';
import { composite, current, Doc, layer, pixels, uid, visible } from './engine';
import { setStill } from './frames';
import { BLENDS, GROUP_BLENDS, groupProps, members, PASS, withGroup } from './groups';
import {
  active,
  api,
  clearSteps,
  commit,
  doc,
  insert,
  modal,
  notify,
  patchLayer,
  redoStack,
  roomFor,
  sel,
  set,
  snapshot,
  snapshots,
  ui,
  undo,
  undoStack,
} from './session';
import { layerSelection } from './selectdialogs';
import { B, Check, Choice, I } from './widgets';
// Duplicates the layer in every frame. With a selection, each frame keeps only the
// selected pixels.
export function duplicate() {
  if (!roomFor()) return;
  const s = sel;
  ui.mask = false;
  commit(
    'Add layer',
    duplicateLayer(doc, current(doc).id, {}, s ? (p) => p.map((c, i) => (s[i] ? c : 0)) : undefined),
  );
}
export function remove() {
  const layers = doc.layers.filter((l) => (l.id !== doc.active && !ui.multi?.includes(l.id)) || l.locked);
  if (!layers.length) layers.push(layer('Layer 1', doc.w * doc.h));
  ui.mask = false;
  commit('Remove layers', { ...doc, layers, active: layers.at(-1).id });
}
// Merging bakes raw colors (never the previewed palette variation) and never silently
// drops hidden content: merge down needs both layers visible, and flatten combines the
// visible layers while keeping hidden ones as separate layers.
export function merge(all = false) {
  let layers = doc.layers.slice(),
    i = layers.indexOf(current(doc)),
    a = all ? 0 : i - 1,
    n = all ? layers.length : 2,
    group = layers.slice(a, a + n),
    shown = all ? group.filter((l) => visible(doc, l)) : group;
  if (a < 0) return notify('No layer below to merge into');
  if (group.some((l) => l.locked)) return notify('Unlock layers before merging');
  if (!all && group.some((l) => !visible(doc, l))) return notify('Show both layers before merging');
  if (!shown.length) return notify('No visible layers to flatten');
  const id = uid(),
    name = all ? 'Flattened' : layers[a].name;
  // Each frame merges its own cels, so the merged layer gets one cel per frame.
  const perFrame = (d: Doc): Doc => {
    let ls = d.layers.slice(),
      part = ls.slice(a, a + n),
      seen = all ? part.filter((l) => visible(d, l)) : part,
      l = { ...layer(name, 0), id };
    // Flatten bakes group blending. Merge down stays inside the lower layer's group.
    l.p = pixels(composite({ ...d, variant: -1, layers: seen, groups: all ? d.groups : undefined }));
    if (!all && ls[a].group) l.group = ls[a].group;
    if (all) ls = [...part.filter((x) => !seen.includes(x)), l];
    else ls.splice(a, n, l);
    return { ...d, layers: ls, active: id };
  };
  ui.mask = false;
  commit('Merge layers', acrossFrames(doc, perFrame));
  if (all && shown.length < group.length) notify('Hidden layers were kept');
}
function group() {
  let name = prompt('Group path · use / to nest', current(doc).group || 'Group');
  if (name != null)
    commit('Group layers', {
      ...doc,
      layers: doc.layers.map((l) =>
        [doc.active, ...(ui.multi || [])].includes(l.id) ? { ...l, group: name } : l,
      ),
    });
}
// Clicking a group header selects all of its layers, nested groups included, so Move,
// Transform, flips and rotation apply to the whole group in one undo step.
function selectGroup(g: string) {
  const ids = members(doc.layers, g).map((l) => l.id);
  if (!ids.length) return;
  active(ids.at(-1));
  set({ multi: ids, group: g });
}
// The group whose layers are exactly the current selection, if any. Clicking a single
// layer clears the multi-selection, which also leaves group editing.
function chosenGroup() {
  const g = ui.multi?.length && ui.group,
    ids = g ? members(doc.layers, g).map((l) => l.id) : [],
    chosen = new Set([doc.active, ...(ui.multi || [])]);
  return ids.length && ids.length === chosen.size && ids.every((id) => chosen.has(id)) ? g : '';
}
function Thumb({ p, on = undefined }) {
  let ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = ref.current;
    c.width = doc.w;
    c.height = doc.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(p.buffer), doc.w, doc.h), 0, 0);
  }, [p]);
  return <canvas className="checker" ref={ref} onClick={on} />;
}
function reorder(id, j) {
  let a = doc.layers.slice(),
    i = a.findIndex((l) => l.id === id);
  if (i < 0) return;
  a.splice(j, 0, ...a.splice(i, 1));
  commit('Reorder layers', { ...doc, layers: a });
}
export function Layers() {
  let l = current(doc),
    layers = doc.layers.slice().reverse(),
    groups = new Set(),
    chosen = chosenGroup(),
    props = groupProps(doc.groups, chosen);
  return (
    <div className="layers">
      <div className="head tabs">
        {['Layers', 'History'].map((t) => (
          <B key={t} active={ui.panel === t} on={() => set({ panel: t })}>
            {t}
          </B>
        ))}
        <span />
        <B n="More" tip="Layer properties" on={() => modal('Layer properties')} />
      </div>
      {ui.panel === 'Layers' ? (
        <>
          <div className="row blend">
            {/* With a group selected, the same controls edit the group instead of a layer. */}
            <Choice
              title={chosen ? 'Group blend mode' : undefined}
              items={chosen ? GROUP_BLENDS : BLENDS}
              value={chosen ? props.blend : l.blend}
              on={(blend) =>
                chosen ? commit('Group blend', withGroup(doc, chosen, { blend })) : patchLayer({ blend })
              }
            />
            <label>
              Opacity
              <input
                key={chosen ? 'group' : 'layer'}
                aria-label={chosen ? 'Group opacity' : 'Layer opacity'}
                type="number"
                min="0"
                max="100"
                value={chosen ? props.opacity : l.opacity}
                onChange={(e) => {
                  if (e.target.value === '') return;
                  const opacity = Math.min(100, Math.max(0, +e.target.value));
                  if (chosen)
                    commit(
                      'Group opacity',
                      withGroup(doc, chosen, { opacity }),
                      doc,
                      sel,
                      'group-opacity:' + chosen,
                    );
                  else patchLayer({ opacity }, 'Layer opacity', l.id, 'opacity:' + l.id);
                }}
              />
              %
            </label>
          </div>
          <div className="layerlist">
            {layers.map((item, i) => {
              let path = item.group?.split('/').map((_, j, a) => a.slice(0, j + 1).join('/')) || [];
              return (
                <React.Fragment key={item.id}>
                  {path.map((g, j) => {
                    if (groups.has(g)) return;
                    groups.add(g);
                    const gp = groupProps(doc.groups, g);
                    return (
                      <div
                        key={g}
                        className={'row group' + (g === chosen ? ' selected' : '')}
                        style={{ paddingLeft: 6 + j * 10 }}
                        title={'Select group ' + g}
                        onClick={() => selectGroup(g)}
                      >
                        <B
                          n="Eye"
                          tip={'Toggle group ' + g}
                          active={!doc.hidden.includes(g)}
                          on={(e) => {
                            e.stopPropagation();
                            commit('Group visibility', {
                              ...doc,
                              hidden: doc.hidden.includes(g)
                                ? doc.hidden.filter((h) => h !== g)
                                : [...doc.hidden, g],
                            });
                          }}
                        />
                        <I n="Folder" />
                        <span>{g}</span>
                        {(gp.blend !== PASS || gp.opacity < 100) && (
                          <small>
                            {gp.blend === 'source-over' ? 'Normal' : gp.blend} {gp.opacity}%
                          </small>
                        )}
                      </div>
                    );
                  })}
                  <div
                    className={'layer ' + (item === l || ui.multi?.includes(item.id) ? 'selected' : '')}
                    style={{
                      borderLeftColor: item.label || 'transparent',
                      paddingLeft: Math.min(25, path.length * 8),
                    }}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('layer', item.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => reorder(e.dataTransfer.getData('layer'), layers.length - i - 1)}
                    onClick={(e) => {
                      if (e.shiftKey || e.ctrlKey || e.metaKey) {
                        let m = ui.multi || [];
                        set({
                          multi: m.includes(item.id) ? m.filter((id) => id !== item.id) : [...m, item.id],
                        });
                      } else active(item.id);
                    }}
                    onDoubleClick={() => modal('Layer properties')}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      active(item.id);
                      modal('Layer properties');
                    }}
                  >
                    <B
                      n="Eye"
                      tip={'Toggle ' + item.name}
                      cls={visible(doc, item) ? '' : 'off'}
                      on={(e) => {
                        e.stopPropagation();
                        patchLayer({ visible: !item.visible }, 'Visibility', item.id);
                      }}
                    />
                    <Thumb
                      p={item.p}
                      on={(e) => {
                        // Ctrl-click selects the layer's pixels. Shift adds, Alt subtracts, both intersect.
                        if (!(e.ctrlKey || e.metaKey)) return;
                        e.stopPropagation();
                        layerSelection(
                          item,
                          e.shiftKey && e.altKey
                            ? 'Intersect'
                            : e.shiftKey
                              ? 'Add'
                              : e.altKey
                                ? 'Subtract'
                                : 'Replace',
                        );
                      }}
                    />
                    {item.mask && (
                      <button
                        className={'mask ' + (ui.mask && l === item ? 'active' : '')}
                        onClick={(e) => {
                          e.stopPropagation();
                          active(item.id);
                          set({ mask: true });
                        }}
                      >
                        <Thumb p={item.mask} />
                      </button>
                    )}
                    <span>
                      {item.clip ? '↳ ' : ''}
                      {item.name}
                    </span>
                    {item.assist && (
                      <span
                        className={'assist' + (doc.symmetry?.on ? ' on' : '')}
                        title="Drawing assist: symmetry applies to this layer"
                      >
                        <I n="Mirror" size={12} />
                      </span>
                    )}
                    {item.locked ? <I n="Lock" size={12} /> : item.fx ? 'fx' : null}
                  </div>
                </React.Fragment>
              );
            })}
          </div>
          <div className="row layerfoot">
            <B n="Lock" active={l.locked} tip="Lock layer" on={() => patchLayer({ locked: !l.locked })} />
            <B n="Folder" tip="Group layers" on={group} />
            <B n="Copy" tip="Duplicate layer" on={duplicate} />
            <B n="Plus" tip="New layer" on={() => insert()} />
            <B n="Trash" tip="Delete layer" disabled={l.locked} on={remove} />
          </div>
        </>
      ) : (
        <>
          <div className="layerlist">
            {undoStack
              .map((x, i) => (
                <B
                  key={i}
                  on={() => {
                    let n = undoStack.length - i - 1;
                    while (n-- > 0) undo();
                  }}
                >
                  {x.label}
                </B>
              ))
              .reverse()}
            {snapshots.map((x, i) => (
              <B n="History" key={i} on={() => commit('Snapshot', x.d, doc, x.s)}>
                {x.label}
              </B>
            ))}
          </div>
          {ui.historyDropped > 0 && (
            <small>
              {ui.historyDropped} older {ui.historyDropped === 1 ? 'step is' : 'steps are'} too large to keep
              after closing
            </small>
          )}
          <div className="row">
            <B
              on={() => {
                let label = prompt('Snapshot name');
                if (label) snapshot(label);
              }}
            >
              Snapshot
            </B>
            <B disabled={!undoStack.length && !redoStack.length} on={clearSteps}>
              Clear steps
            </B>
            <B
              on={async () => {
                ui.backups = await api('backups?id=' + doc.id);
                modal('Backups');
              }}
            >
              Backups
            </B>
          </div>
        </>
      )}
    </div>
  );
}
export function LayerProps() {
  let l = current(doc),
    i = doc.layers.indexOf(l);
  return (
    <>
      <input
        key={l.id}
        defaultValue={l.name}
        onBlur={(e) => {
          if (e.target.value !== l.name) patchLayer({ name: e.target.value }, 'Rename layer');
        }}
      />
      <div className="row">
        <B on={group} n="Folder">
          Group
        </B>
        <B disabled={i === doc.layers.length - 1} on={() => reorder(l.id, i + 1)}>
          Raise
        </B>
        <B disabled={!i} on={() => reorder(l.id, i - 1)}>
          Lower
        </B>
        <input
          type="color"
          value={l.label || '#B5A0F5'}
          onChange={(e) => patchLayer({ label: e.target.value }, 'Layer label', l.id, 'label:' + l.id)}
        />
      </div>
      <Check label="Alpha lock" value={l.alpha} on={(alpha) => patchLayer({ alpha })} />
      <Check label="Clip to base layer" value={l.clip} on={(clip) => patchLayer({ clip })} />
      <Check
        label="Drawing assist (symmetry)"
        value={l.assist}
        on={(assist) => patchLayer({ assist }, 'Drawing assist')}
      />
      <Check label="Same in every frame" value={!!l.still} on={(on) => setStill(l.id, on)} />
      <B
        on={() => {
          ui.mask = !l.mask;
          patchLayer({
            mask: l.mask ? undefined : Uint32Array.from(l.p, (_, i) => (!sel || sel[i] ? 0xffffffff : 0)),
          });
        }}
      >
        {l.mask ? 'Remove mask' : 'Create mask from selection'}
      </B>
      <div className="row">
        <Choice
          value={l.fx || 'No effect'}
          items={['No effect', 'Outline', 'Shadow']}
          on={(fx) => patchLayer({ fx: fx === 'No effect' ? '' : fx })}
        />
        <input
          type="color"
          value={l.fxColor || '#19191d'}
          onChange={(e) => patchLayer({ fxColor: e.target.value }, 'Effect color', l.id, 'fx:' + l.id)}
        />
      </div>
      <div className="row">
        <B on={() => merge()}>Merge down</B>
        <B on={() => merge(true)}>Flatten</B>
      </div>
    </>
  );
}
