import { hex, rgb, uid } from './engine';
import { api, bitmap, db, doc, hooks, notify, png, render, sessionId, set, ui } from './session';
import { B, Float } from './widgets';
import {
  clampWindow,
  cleanLayout,
  imageType,
  MAX_REFERENCES,
  REFERENCE_LIMIT,
  ReferenceLayout,
} from './windows';

// Reference images belong to a project. Each image is stored once, and a small manifest
// holds the window layout. Both live on the host under References/<project id> and in the
// browser's IndexedDB for offline use. References are not document edits, so they are not
// undo steps. Layout changes are written about a second after a gesture ends.
type Reference = ReferenceLayout & {
  type: string;
  bytes: Uint8Array;
  url: string;
  c: HTMLCanvasElement;
  stored?: boolean;
  uploaded?: boolean;
};
type Manifest = { format: number; time: number; refs: ReferenceLayout[]; pending?: boolean };

let project = '',
  time = 0,
  pending = false,
  timer = null,
  generation = 0,
  retrying = false,
  chain: Promise<any> = Promise.resolve(),
  restoring: Promise<any> = Promise.resolve();

// Keys: <project id> for the manifest and <project id>/<reference id> for each image.
function local<T = any>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db.then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const r = fn(d.transaction('references', mode).objectStore('references'));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}
const imageKey = (id: string, ref: string) => id + '/' + ref,
  images = (id: string) => IDBKeyRange.bound(id + '/', id + '/\uffff');
const manifest = (refs: Reference[], t: number): Manifest => ({
  format: 1,
  time: t,
  refs: refs.map(cleanLayout),
});
const list = () => ui.refs as Reference[];

async function make(meta: ReferenceLayout, bytes: Uint8Array, type: string): Promise<Reference> {
  const blob = new Blob([bytes as BlobPart], { type });
  return { ...meta, type, bytes, c: await bitmap(blob), url: URL.createObjectURL(blob) };
}
function changed() {
  time = Date.now();
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(flush, 1000);
}
function flush() {
  clearTimeout(timer);
  timer = null;
  const id = project,
    refs = list().slice(),
    t = time;
  if (!id) return chain;
  chain = chain
    .then(async () => {
      for (const r of refs)
        if (!r.stored) {
          await local('readwrite', (s) => s.put({ type: r.type, bytes: r.bytes }, imageKey(id, r.id)));
          r.stored = true;
        }
      await local('readwrite', (s) => s.put({ ...manifest(refs, t), pending: true }, id));
      await upload(id, refs, t);
    })
    .catch((e) => notify('References not saved · ' + (e.message || e)));
  return chain;
}
async function upload(id: string, refs: Reference[], t: number) {
  if (!ui.online || ui.viewer || doc?.id !== id) return;
  const q = (o = {}) => new URLSearchParams({ id, session: sessionId(), ...o });
  try {
    for (const r of refs)
      if (!r.uploaded) {
        await api('reference?' + q({ ref: r.id }), r.bytes);
        r.uploaded = true;
      }
    await api('references?' + q(), JSON.stringify(manifest(refs, t)));
  } catch (e) {
    // 409: the project is not on the host yet. 423: another device edits it. Both retry later.
    if (e.status === 409 || e.status === 423) return;
    throw e;
  }
  if (project === id && time === t) pending = false;
  await local('readwrite', (s) => s.put(manifest(refs, t), id));
}
// Changes made offline, while watching or before the first save reach the host later.
setInterval(() => {
  if (!pending || timer || retrying || !project || doc?.id !== project || !ui.online || ui.viewer) return;
  retrying = true;
  const id = project,
    t = time;
  chain = chain
    .then(() => upload(id, list().slice(), t))
    .catch(() => {})
    .finally(() => (retrying = false));
}, 5000);

async function restore(id: string, g: number) {
  await chain;
  const saved: Manifest = await local('readonly', (s) => s.get(id)).catch(() => null);
  let remote: Manifest = null;
  if (ui.online) remote = await api('references?id=' + id).catch(() => null);
  if (g !== generation) return;
  const fromHost = !!remote && remote.time > (saved?.time ?? 0),
    chosen = fromHost ? remote : saved,
    known = new Map(list().map((r) => [r.id, r])),
    onHost = new Set((remote?.refs || []).map((r) => r.id)),
    out: Reference[] = [];
  for (const meta of (chosen?.refs || []).map(cleanLayout).filter(Boolean).slice(0, MAX_REFERENCES)) {
    let r = known.get(meta.id);
    if (!r) {
      let img = await local('readonly', (s) => s.get(imageKey(id, meta.id))).catch(() => null);
      const stored = !!img;
      if (!img && ui.online)
        try {
          const q = new URLSearchParams({ id, ref: meta.id }),
            b = new Uint8Array(await (await api('reference?' + q, undefined, true)).arrayBuffer());
          img = { bytes: b, type: imageType(b) };
        } catch {}
      if (!img?.type) continue;
      try {
        r = await make(meta, img.bytes, img.type);
      } catch {
        continue;
      }
      r.stored = stored;
    }
    out.push(Object.assign(r, meta, { uploaded: r.uploaded || onHost.has(meta.id) }));
    if (g !== generation) break;
  }
  const keep = new Set(out);
  if (g !== generation) {
    for (const r of out) if (!known.has(r.id)) URL.revokeObjectURL(r.url);
    return;
  }
  for (const r of known.values()) if (!keep.has(r)) URL.revokeObjectURL(r.url);
  ui.refs = out;
  // An edit made while restoring is newer than either copy and is written by its own timer.
  if (!timer) time = chosen?.time || 0;
  pending = !!timer || (!fromHost && !!saved?.pending);
  render();
  if (fromHost) {
    // Mirror the host copy in this browser and forget images it no longer lists.
    const ids = new Set(out.map((r) => imageKey(id, r.id)));
    chain = chain
      .then(async () => {
        for (const r of out)
          if (!r.stored) {
            await local('readwrite', (s) => s.put({ type: r.type, bytes: r.bytes }, imageKey(id, r.id)));
            r.stored = true;
          }
        await local('readwrite', (s) => s.put(manifest(out, time), id));
        const keys: IDBValidKey[] = await local('readonly', (s) => s.getAllKeys(images(id)));
        for (const k of keys) if (!ids.has(String(k))) await local('readwrite', (s) => s.delete(k));
      })
      .catch(() => {});
  } else if (pending) chain = chain.then(() => upload(id, out, time)).catch(() => {});
}
hooks.open.push((id) => {
  if (timer) flush();
  const g = ++generation;
  if (project !== id) {
    for (const r of list()) URL.revokeObjectURL(r.url);
    ui.refs = [];
    project = id;
    time = 0;
    pending = false;
  }
  restoring = restore(id, g).catch(() => {});
});
hooks.trash.push((id) => {
  chain = chain
    .then(() => local('readwrite', (s) => s.delete(IDBKeyRange.bound(id, id + '/\uffff'))))
    .catch(() => {});
  if (project === id) {
    generation++;
    clearTimeout(timer);
    timer = null;
    pending = false;
    for (const r of list()) URL.revokeObjectURL(r.url);
    ui.refs = [];
  }
});
for (const event of ['pagehide', 'visibilitychange'])
  window.addEventListener(event, () => {
    if (timer && !(event === 'visibilitychange' && !document.hidden)) flush();
  });

export async function addReference(file: Blob) {
  if (file.size > REFERENCE_LIMIT) return notify('Reference images are limited to 32 MB');
  await restoring;
  if (!doc || doc.id !== project) return;
  if (list().length >= MAX_REFERENCES)
    return notify('A project keeps up to ' + MAX_REFERENCES + ' references');
  try {
    let bytes = new Uint8Array(await file.arrayBuffer()),
      type = imageType(bytes);
    if (!type) {
      // Formats the host does not keep, such as BMP or SVG, are stored as PNG.
      bytes = new Uint8Array(await (await png(await bitmap(file))).arrayBuffer());
      type = 'image/png';
      if (bytes.length > REFERENCE_LIMIT) return notify('Reference images are limited to 32 MB');
    }
    const n = list().length,
      r = await make(
        { id: uid(), x: 100 + n * 25, y: 120 + n * 20, zoom: 1, opacity: 100, visible: true },
        bytes,
        type,
      );
    if (doc?.id !== project) return URL.revokeObjectURL(r.url);
    list().push(r);
    set({ modal: '', references: true });
    changed();
  } catch (e) {
    notify(e.message);
  }
}
export function pickReference() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    if (input.files.length) addReference(input.files[0]);
  };
  input.click();
}
// Window → References adds the first image, then hides the reference windows or shows all of
// them again, including any closed with ×.
export function toggleReferences() {
  if (!list().length) return pickReference();
  const shown = ui.references !== false && list().some((r) => r.visible);
  if (!shown && list().some((r) => !r.visible)) {
    for (const r of list()) r.visible = true;
    changed();
  }
  set({ references: !shown });
}
function edit(r: Reference, p: Partial<ReferenceLayout>) {
  Object.assign(r, p);
  changed();
  render();
}
function remove(r: Reference) {
  ui.refs = list().filter((x) => x !== r);
  URL.revokeObjectURL(r.url);
  const id = project;
  chain = chain.then(() => local('readwrite', (s) => s.delete(imageKey(id, r.id)))).catch(() => {});
  changed();
  render();
}
export function References() {
  if (ui.references === false) return null;
  return (
    <>
      {list().map(
        (r, i) =>
          r.visible && (
            <Float
              key={r.id}
              title="Reference"
              resizable
              {...clampWindow({ ...r, fw: 230, fh: 280 }, innerWidth, innerHeight, {
                x: 100 + i * 25,
                y: 120 + i * 20,
              })}
              onPlace={({ x = r.x, y = r.y, w = r.w, h = r.h }) => edit(r, { x, y, w, h })}
              close={() => edit(r, { visible: false })}
            >
              <div className="viewer">
                <img
                  src={r.url}
                  style={{ width: 200 * r.zoom, opacity: r.opacity / 100, cursor: 'crosshair' }}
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
                  tip="Shrink reference"
                  on={() => edit(r, { zoom: Math.max(0.25, r.zoom - 0.25) })}
                />
                <B
                  n="Plus"
                  tip="Enlarge reference"
                  on={() => edit(r, { zoom: Math.min(32, r.zoom + 0.25) })}
                />
                <input
                  type="range"
                  aria-label="Reference opacity"
                  title="Reference opacity"
                  min={5}
                  max={100}
                  value={r.opacity}
                  onChange={(e) => edit(r, { opacity: +e.target.value })}
                />
                <B n="Trash" tip="Remove reference" on={() => remove(r)} />
                <B tip="Add reference" on={pickReference}>
                  Add
                </B>
              </div>
            </Float>
          ),
      )}
    </>
  );
}
