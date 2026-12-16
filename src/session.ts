import {
  budget,
  colorsIn,
  frameTotal,
  mapCels,
  materialize,
  MAX_BYTES,
  showFrame,
  syncFrame,
  WARN_BYTES,
} from './animation';
import { assemble, bytesOf, collect, compress, decodeHistory, peekHistory, reconnect, Step } from './history';
import {
  canvas,
  composite,
  counts,
  current,
  Doc,
  Layer,
  layer,
  pack,
  pixels,
  remap,
  retarget,
  uid,
  unpack,
} from './engine';
import { starter } from './starter';
import { mapCanvas } from './mapview';
import { spriteSheet } from './spritesheet';
import { DEFAULT_BRUSH, migrateBrushes } from './brushes';

export const settings = JSON.parse(localStorage.pixaSettings || '{}');
export const ui: any = {
  mode: matchMedia('(pointer:coarse)').matches ? 'Canvas' : 'Studio',
  // Brush settings (see brushes.ts) and the library brush they came from, if any.
  ...DEFAULT_BRUSH,
  brush: null,
  tool: 'Pencil',
  fg: '#B69BFA',
  bg: '#FFFFFF',
  swatches: 'Used Colors',
  panel: 'Layers',
  scope: 'Document',
  sort: 'Frequency',
  chosen: [],
  tol: 0,
  radius: 0,
  cellGrid: true,
  opts: {
    recent: [],
    accent: '#B5A0F5',
    surface: '#1a1a20',
    theme: 'Dark',
    dock: 284,
    auto: 3,
    export: 1,
    backup: 10,
    grid: 8,
    checker: 8,
    bindings: {},
    gestures: { 2: 'Undo', 3: 'Redo', 4: 'Hide panels' },
    radial: ['Pencil', 'Eraser', 'Fill', 'Move', 'Undo', 'Redo', 'Marquee', 'Eyedropper'],
    ...settings,
  },
  library: localLibrary(),
  list: [],
  info: { folders: [] },
  refs: [],
  tabs: [],
  zoom: 1,
  ox: 0,
  oy: 0,
  angle: 0,
  online: false,
};
ui.mode = ui.opts.mode || ui.mode;
export let doc: Doc,
  sel: Uint8Array,
  render = () => {},
  redraw = () => {};
export function bind(fn: () => void, draw: () => void) {
  render = fn;
  redraw = draw;
}
export function set(o: any) {
  Object.assign(ui, o);
  render();
}
export function opt(o: any) {
  Object.assign(ui.opts, o);
  localStorage.pixaSettings = JSON.stringify(ui.opts);
  render();
}
export function modal(title = '') {
  if (title && ['Replace colors', 'Palette swap'].includes(title) && !editable()) return;
  set({ modal: title, menu: '', pop: null });
}
let toastTimer;
export function notify(text: string) {
  set({ toast: text });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => set({ toast: '' }), 3400);
}
export function select(s?: Uint8Array) {
  sel = s?.some(Boolean) ? s : null;
  render();
}
export function preview(d: Doc) {
  doc = d;
  redraw();
  render();
}
export function active(id: string) {
  // Choosing a layer is not an edit, but it must not leave doc and committed apart:
  // several checks treat that difference as an unfinished preview.
  const settled = doc === committed;
  doc = { ...doc, active: id };
  if (settled) committed = doc;
  set({ mask: false, multi: [] });
}
// Set while playback has moved the frame without saving the position yet.
let movedQuietly = false;
/**
 * Shows frame f of animation a. Moving between frames is not an undo step: like choosing
 * a layer it replaces the document without touching the undo stacks. With persist (the
 * default) the position is saved with the project; playback passes false and persists
 * once when it stops. An unfinished preview is dropped.
 */
export function goFrame(a: number, f: number, persist = true) {
  if (!doc) return;
  const base = committed || doc,
    next = showFrame(base, a, f);
  if (next === base && doc === committed && !(persist && movedQuietly)) return;
  doc = committed = next;
  if (ui.mask && !current(doc).mask) ui.mask = false;
  ui.hover = null;
  ui.previewImage = null;
  // A viewing device scrubs its last saved copy locally and never saves the position.
  if (!persist || ui.viewer) {
    movedQuietly = !ui.viewer && (movedQuietly || next !== base);
    redraw();
    render();
    return;
  }
  movedQuietly = false;
  revision++;
  ui.dirty = true;
  ui.status = ui.online ? 'Saving…' : 'Offline draft';
  scheduleDraft();
  // The stored history head carries the position, so it is rewritten too.
  historyChanged();
  if (ui.online && ui.watchers) send({ id: doc.id, preview: thumb(doc, 600) });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(), ui.opts.auto * 1000);
  render();
  redraw();
}
/**
 * False, with a message, when unique cel pixels exceed the 512 MB budget, so no frames,
 * animations or layers are added.
 */
export function roomFor(d = doc) {
  if (budget(d) !== 'full') return true;
  notify(
    'Frames use over ' +
      (MAX_BYTES >> 20) +
      ' MB · use a smaller canvas, delete frames or link cels that repeat',
  );
  return false;
}
let warnedBudget = '';
function warnBudget() {
  if (warnedBudget === doc.id || budget(doc) === 'ok') return;
  warnedBudget = doc.id;
  notify('Frames use over ' + (WARN_BYTES >> 20) + ' MB of memory · consider linking cels that repeat');
}
export function target(l = current(doc)) {
  return ui.mask && l.mask ? l.mask : l.p;
}
export function editPixels(d: Doc, p: Uint32Array): Doc {
  return {
    ...d,
    layers: d.layers.map((l) => (l.id === d.active ? { ...l, [ui.mask && l.mask ? 'mask' : 'p']: p } : l)),
  };
}
export const undoStack: Step[] = [],
  redoStack: Step[] = [],
  snapshots: Step[] = [];
export function editable() {
  if (ui.viewer) {
    notify('Viewing live · take control to edit');
    return false;
  }
  return true;
}
let merged = { key: '', time: 0 };
// A key merges consecutive commits from one continuous control (color pickers, typed
// numbers) into a single undo step instead of flooding the bounded history.
export function commit(label: string, next: Doc, before = doc, selection = sel, key = '') {
  if (!editable()) {
    preview(committed);
    return;
  }
  for (const f of hooks.edit) f();
  // Edited layer arrays go back into the current frame's cels (see animation.ts).
  next = syncFrame(next);
  const now = Date.now();
  if (!key || key !== merged.key || now - merged.time > 1500 || !undoStack.length)
    undoStack.push({ label, d: syncFrame(before), s: sel });
  merged = { key, time: now };
  redoStack.length = 0;
  while (undoStack.length > Math.max(2, Math.min(150, Math.floor(33554432 / (doc.w * doc.h)))))
    undoStack.shift();
  // In Map view a tileset that grows leaves the map, and the view, as they were.
  if ((next.w !== doc.w || next.h !== doc.h) && !(ui.view === 'Map' && next.tilemap?.on)) {
    ui.isolated = null;
    ui.zoom = 0;
  }
  doc = next;
  sel = selection;
  ui.last = label;
  ui.hover = null;
  ui.previewImage = null;
  ui.multi = (ui.multi || []).filter((id) => doc.layers.some((l) => l.id === id));
  dirty();
  warnBudget();
}
export function undo(redo = false) {
  if (!editable()) return;
  for (const f of hooks.edit) f();
  const a = redo ? redoStack : undoStack,
    b = redo ? undoStack : redoStack,
    x = a.pop();
  if (!x) return;
  b.push({ d: doc, label: x.label, s: sel });
  if ((doc.w !== x.d.w || doc.h !== x.d.h) && !(ui.view === 'Map' && x.d.tilemap?.on)) {
    ui.zoom = 0;
    ui.isolated = null;
  }
  // The drawing guide is not part of history, so undo and redo keep the current one.
  doc = x.d.symmetry === doc.symmetry ? x.d : { ...x.d, symmetry: doc.symmetry };
  sel = x.s;
  ui.mask = false;
  ui.last = (redo ? 'Redo ' : 'Undo ') + x.label;
  dirty();
}
export function undoClick() {
  undo();
  redoStack.length = 0;
}
export function snapshot(label: string) {
  snapshots.push({ d: committed, s: sel, label });
  historyChanged();
  save(true, true);
  render();
}
export function clearSteps() {
  undoStack.length = redoStack.length = 0;
  ui.historyDropped = 0;
  historyChanged();
  render();
}
// Document settings kept outside undo history, such as the drawing guide. They are
// saved with the project like an edit but add no undo step.
export function keep(patch: Partial<Doc>) {
  if (!editable()) return;
  const settled = doc === committed;
  doc = { ...doc, ...patch };
  committed = settled ? doc : { ...committed, ...patch };
  revision++;
  ui.dirty = true;
  ui.status = ui.online ? 'Saving…' : 'Offline draft';
  scheduleDraft();
  historyChanged();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(), ui.opts.auto * 1000);
  render();
  redraw();
}
export function patchLayer(p: Partial<Layer>, label = 'Edit layer', id = doc.active, key = '') {
  commit(label, { ...doc, layers: doc.layers.map((l) => (l.id === id ? { ...l, ...p } : l)) }, doc, sel, key);
}
export function insert(l = layer('Layer ' + (doc.layers.length + 1), doc.w * doc.h)) {
  if (!roomFor()) return;
  // Other frames get an empty cel for the new layer when the commit syncs the frame.
  let layers = doc.layers.slice();
  layers.splice(layers.indexOf(current(doc)) + 1, 0, l);
  ui.mask = false;
  commit('Add layer', { ...doc, layers, active: l.id });
}
export function imported(c: HTMLCanvasElement, name: string) {
  let out = canvas(doc.w, doc.h);
  out.getContext('2d').drawImage(c, 0, 0);
  insert({ ...layer(name, 0), p: pixels(out) });
}
export function download(blob: Blob, name: string) {
  let a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export async function bitmap(blob: Blob) {
  let img = await createImageBitmap(blob);
  let c = canvas(img.width, img.height);
  c.getContext('2d').drawImage(img, 0, 0);
  img.close();
  return c;
}
export function png(c: HTMLCanvasElement, type = 'image/png') {
  // Browsers that cannot encode a format silently return PNG data instead.
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob(
      (b) =>
        !b
          ? reject(Error('Cannot encode image'))
          : b.type && b.type !== type
            ? reject(Error('This browser cannot export ' + type.split('/')[1].toUpperCase()))
            : resolve(b),
      type,
      0.97,
    ),
  );
}
export async function api(route: string, body?: any, raw = false, headers = {}) {
  const r = await fetch('/api/' + route, {
    method: body != null ? 'POST' : 'GET',
    headers: { 'X-Pixa': '1', ...headers },
    body,
    cache: 'no-store',
  });
  if (!r.ok) {
    if (r.status === 401) modal('Pair device');
    throw Object.assign(Error(await r.json()), { status: r.status });
  }
  return raw ? r : r.json();
}
/** The library saved in this browser, with brushes from before brush tips converted. */
function localLibrary() {
  const lib = JSON.parse(localStorage.pixaLibrary || '{}'),
    m = migrateBrushes(lib.brushes);
  if (m.changed) {
    lib.brushes = m.brushes;
    localStorage.pixaLibrary = JSON.stringify(lib);
  }
  return lib;
}
export async function refresh() {
  ui.info = await api('info');
  ui.list = await api('list');
  render();
}
export async function library(o: any) {
  Object.assign(ui.library, o);
  localStorage.pixaLibrary = JSON.stringify(ui.library);
  render();
  try {
    await api('library', JSON.stringify(ui.library));
    delete localStorage.pixaLibraryPending;
  } catch {
    localStorage.pixaLibraryPending = '1';
    notify('Library saved on this device');
  }
}
// Combine the host library with edits made while offline. Offline entries win by name.
async function syncLibrary(remote: any) {
  if (!localStorage.pixaLibraryPending) {
    ui.library = remote;
  } else {
    const mine = JSON.parse(localStorage.pixaLibrary || '{}'),
      out = { ...remote };
    for (const [k, v] of Object.entries(mine))
      out[k] =
        v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object'
          ? { ...out[k], ...v }
          : v;
    ui.library = out;
    try {
      await api('library', JSON.stringify(out));
      delete localStorage.pixaLibraryPending;
    } catch {}
  }
  // Brushes saved before brush tips are converted once, here and on the host.
  const m = migrateBrushes(ui.library.brushes);
  if (m.changed) {
    ui.library = { ...ui.library, brushes: m.brushes };
    api('library', JSON.stringify(ui.library)).catch(() => (localStorage.pixaLibraryPending = '1'));
  }
  localStorage.pixaLibrary = JSON.stringify(ui.library);
  render();
}
export const db = new Promise<IDBDatabase>((resolve, reject) => {
  let req = indexedDB.open('Pixa', 3);
  req.onupgradeneeded = () => {
    for (const name of ['drafts', 'history', 'references'])
      if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
  };
  req.onsuccess = () => {
    // Let a newer version of Pixa in another tab upgrade the database instead of waiting forever.
    req.result.onversionchange = () => req.result.close();
    resolve(req.result);
  };
  req.onerror = () => reject(req.error);
});
async function drafts(id?: string, obj?: any) {
  let store = (await db).transaction('drafts', obj ? 'readwrite' : 'readonly').objectStore('drafts');
  return new Promise<any>((resolve, reject) => {
    let r = obj ? store.put(obj, id) : id ? store.get(id) : store.getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function storedHistory(id: string, bytes?: Uint8Array, remove = false) {
  const write = bytes || remove,
    store = (await db).transaction('history', write ? 'readwrite' : 'readonly').objectStore('history');
  return new Promise<Uint8Array>((resolve, reject) => {
    const r = remove ? store.delete(id) : bytes ? store.put(bytes, id) : store.get(id);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function removeDraft(id: string) {
  const store = (await db).transaction('drafts', 'readwrite').objectStore('drafts');
  return new Promise<void>((resolve, reject) => {
    const r = store.delete(id);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}
let worker: Worker;
const requests = new Map();
function failWorker(error: Error) {
  for (const r of requests.values()) r.reject(error);
  requests.clear();
  worker?.terminate();
  worker = null;
}
function background(data: any): Promise<any> {
  if (!worker) {
    worker = new Worker('/assets/worker.js', { type: 'module' });
    worker.onmessage = (e) => {
      let { id, value, error } = e.data;
      requests.get(id)?.[error ? 'reject' : 'resolve'](error || value);
      requests.delete(id);
    };
    // A worker that fails to load or crashes must not leave saves waiting forever.
    worker.onerror = (e) => {
      e.preventDefault();
      failWorker(Error(e.message || 'Background worker failed'));
    };
    worker.onmessageerror = () => failWorker(Error('Background worker message failed'));
  }
  return new Promise((resolve, reject) => {
    let id = uid();
    requests.set(id, { resolve, reject });
    worker.postMessage({ id, ...data });
  });
}
export async function work(data: any): Promise<any> {
  try {
    return await background(data);
  } catch {
    // Fall back to the main thread, which is slower but always completes.
    return data.d ? pack(data.d) : counts(data.layers, data.sel);
  }
}
let committed: Doc;
let socket: WebSocket,
  session = '',
  tag = '',
  draftTimer,
  saveTimer,
  linkTimer,
  version = '',
  revision = 0,
  lastBackup = 0,
  saveChain = Promise.resolve(),
  exportChain = Promise.resolve();
// The private editing session, needed by workspace modules that write to the host.
export const sessionId = () => session;
// Workspace modules follow the open document, for example to restore its reference images.
// Edits and undo first run hooks.edit, which pauses playback.
export const hooks = {
  open: [] as ((id: string) => void)[],
  trash: [] as ((id: string) => void)[],
  edit: [] as (() => void)[],
};
function send(data: any) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(data));
}
const cache = (d: Doc, dirty: boolean) => {
  clearTimeout(draftTimer);
  draftTimer = null;
  return drafts(d.id, { d, dirty, version, time: Date.now() }).catch(() =>
    notify('Draft storage unavailable · download a copy'),
  );
};
// Copying the whole document into IndexedDB is expensive, so rapid edits share one
// write. Pending drafts are flushed before switching documents and when hidden.
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => cache(committed, true), 700);
}
function flushDraft() {
  if (draftTimer && committed) return cache(committed, true);
}
// Undo steps and snapshots outlive the page. They are written beside the project on the
// host and in this browser, then reconnected to whichever document opens next.
let historyTimer,
  historyRev = 0,
  historySaved = 0,
  historyLoad = Promise.resolve(),
  historyChain = Promise.resolve();
// Committed pixel arrays are never changed in place, so each one is compressed only once.
const deflated = new WeakMap<object, Promise<Uint8Array>>();
function deflate(a: Uint32Array | Uint8Array) {
  let z = deflated.get(a);
  if (!z) {
    z = background({ deflate: bytesOf(a) }).catch(() => compress(a));
    deflated.set(a, z);
  }
  return z;
}
export function historyChanged() {
  historyRev++;
  clearTimeout(historyTimer);
  historyTimer = setTimeout(saveHistory, Math.max(1, ui.opts.auto) * 1000 + 500);
}
export function saveHistory() {
  clearTimeout(historyTimer);
  historyChain = historyChain
    .then(async () => {
      await historyLoad;
      await saveChain;
      const d = committed,
        n = historyRev;
      if (!d || ui.viewer || n === historySaved) return;
      const h = { head: d, undo: undoStack.slice(), redo: redoStack.slice(), snapshots: snapshots.slice() };
      const { meta, arrays } = collect({ ...h, time: Date.now() }),
        bytes = assemble(meta, await Promise.all(arrays.map(deflate)));
      ui.historyDropped = meta.dropped;
      await storedHistory(d.id, bytes).catch(() => {});
      // A project not yet on the host has no version: its first save sends the history.
      if (!ui.online || !version) return;
      try {
        await api('history?' + new URLSearchParams({ id: d.id, session }), bytes);
      } catch (e) {
        // 409: the project is not on the host yet. The next project save retries.
        if (e.status === 409) return;
        if (e.status !== 423) throw e;
      }
      if (committed?.id === d.id) historySaved = n;
    })
    .catch((e) => notify('History not saved · ' + (e.message || e)));
  return historyChain;
}
async function restoreHistory(d: Doc) {
  const id = d.id,
    found: Uint8Array[] = [];
  try {
    const x = await storedHistory(id);
    if (x) found.push(x);
  } catch {}
  if (ui.online)
    try {
      const b = new Uint8Array(await (await api('history?id=' + id, undefined, true)).arrayBuffer());
      if (b.length) found.push(b);
    } catch {}
  let best: Uint8Array,
    time = -1;
  for (const b of found)
    try {
      const m = peekHistory(b);
      if (m.id === id && m.time > time) [best, time] = [b, m.time];
    } catch {}
  if (!best || committed?.id !== id) return;
  let h;
  try {
    h = await background({ history: best });
  } catch {
    try {
      h = decodeHistory(best);
    } catch {
      return notify('Stored history could not be read');
    }
  }
  if (committed?.id !== id) return;
  const r = reconnect(h, d),
    fresh = !undoStack.length && !redoStack.length;
  undoStack.unshift(...r.undo);
  if (fresh) redoStack.push(...r.redo);
  snapshots.unshift(...r.snapshots);
  ui.historyDropped = h.dropped;
  if (r.bridged || !fresh) historyChanged();
  render();
}
function resetHistory(d: Doc) {
  undoStack.length = redoStack.length = snapshots.length = 0;
  ui.historyDropped = 0;
  clearTimeout(historyTimer);
  historySaved = historyRev;
  historyLoad = restoreHistory(d).catch(() => {});
}
/** A small image of the project. Tileset projects show their map. */
export function thumb(d: Doc, max = 96) {
  const src = d.tilemap?.on ? mapCanvas(d) : composite(d);
  let w = Math.min(max, src.width),
    h = Math.max(1, Math.round((w * src.height) / src.width));
  if (h > max) {
    w = Math.max(1, Math.round((w * max) / h));
    h = max;
  }
  let c = canvas(w, h);
  c.getContext('2d').drawImage(src, 0, 0, w, h);
  return c.toDataURL();
}
function dirty() {
  committed = doc;
  revision++;
  if (['Pencil', 'Brush', 'Gradient', 'Fill', 'Rectangle', 'Polygon', 'Line', 'Ellipse'].includes(ui.last)) {
    ui.opts.recent = [ui.fg, ...ui.opts.recent.filter((v) => v !== ui.fg)].slice(0, 20);
    localStorage.pixaSettings = JSON.stringify(ui.opts);
  }
  ui.dirty = true;
  ui.status = ui.online ? 'Saving…' : 'Offline draft';
  scheduleDraft();
  historyChanged();
  if (ui.online && ui.watchers) send({ id: doc.id, preview: thumb(doc, 600) });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(), ui.opts.auto * 1000);
  clearTimeout(linkTimer);
  if (ui.link && !ui.conflict) linkTimer = setTimeout(() => publish(), ui.opts.export * 1000);
  render();
  redraw();
}
// force saves even without changes. A backup is written when requested, or when the
// backup interval has passed; explicit saves add one at most once a minute.
export function save(force = false, snapshot = false) {
  const d = committed,
    n = revision;
  saveChain = saveChain
    .then(async () => {
      if (!d || doc.id !== d.id || ui.viewer || !ui.online || ui.blocked || (!ui.dirty && !force)) return;
      let data = await work({ d }),
        now = Date.now(),
        backup =
          snapshot || now - lastBackup >= ui.opts.backup * 60000 || (force && now - lastBackup >= 60000);
      let q = new URLSearchParams({
        id: d.id,
        name: d.name,
        folder: d.folder,
        master: d.master || '',
        w: String(d.w),
        h: String(d.h),
        session,
        rev: version,
        backup: backup ? '1' : '0',
        thumb: thumb(d, 28),
      });
      const rev = await api('project?' + q, data);
      if (doc.id !== d.id) return;
      version = rev;
      if (backup) lastBackup = now;
      ui.dirty = n !== revision;
      ui.status = ui.dirty ? 'Saving…' : 'Saved';
      await cache(ui.dirty ? committed : d, ui.dirty);
      if (historySaved !== historyRev) saveHistory();
      render();
    })
    .catch((e) => {
      if (e.status === 409) {
        ui.blocked = true;
        modal('Project conflict');
      }
      set({ status: 'Draft only' });
      notify(e.message || String(e));
    });
  return saveChain;
}
let checking = false;
setInterval(async () => {
  const l = ui.link;
  if (checking || !l?.rev || ui.conflict || ui.viewer || ui.modal || !ui.online || doc !== committed) return;
  checking = true;
  try {
    const r = await api('asset-version?' + new URLSearchParams({ dir: l.dir, name: l.name }));
    if (!r && l === ui.link && l.rev) {
      ui.conflict = { deleted: true, rev: '' };
      modal('PNG conflict');
      return;
    }
    if (r && r !== l.rev && l === ui.link) {
      let resp = await api('asset?' + new URLSearchParams(l), undefined, true),
        c = await bitmap(await resp.blob());
      if (l === ui.link && r !== l.rev) {
        ui.conflict = { rev: resp.headers.get('X-Version'), canvas: c };
        if (!ui.modal) modal('PNG conflict');
      }
    }
  } catch {
  } finally {
    checking = false;
  }
}, 5000);
export function linkTo(link: any) {
  ui.link = link;
  localStorage['link_' + doc.id] = JSON.stringify(link);
  ui.conflict = null;
  render();
}
export function publish() {
  let d = committed;
  exportChain = exportChain
    .then(async () => {
      let l = ui.link;
      if (doc.id !== d.id || !l || ui.viewer || !ui.online || ui.conflict || ui.blocked) return;
      let q = new URLSearchParams({ ...l, id: d.id, session });
      // With more than one frame the linked PNG is the whole sprite sheet.
      let sheet = frameTotal(d) > 1 && spriteSheet(d, (f) => pixels(composite(f))),
        image = sheet ? canvas(sheet.w, sheet.h, sheet.pixels) : composite(d);
      let rev = await api('png?' + q, await png(image));
      l.rev = rev;
      if (l === ui.link) linkTo(l);
    })
    .catch(async (e) => {
      if (e.status !== 409) return notify(e.message);
      const url = new URLSearchParams(ui.link);
      if (!(await api('asset-version?' + url))) {
        ui.conflict = { deleted: true, rev: '' };
        modal('PNG conflict');
        return;
      }
      const r = await api('asset?' + url, undefined, true);
      ui.conflict = { rev: r.headers.get('X-Version'), canvas: await bitmap(await r.blob()) };
      modal('PNG conflict');
    })
    .catch((e) => notify(e.message));
  return exportChain;
}
export async function gallery() {
  let listed = false;
  try {
    await refresh();
    listed = true;
  } catch {}
  await flushDraft();
  const items = await drafts();
  let projects = new Map(ui.list.map((i) => [i.id, i]));
  for (let x of items) {
    // A clean draft of a project the host no longer lists was moved to the trash.
    if (listed && !x.dirty && x.version && !projects.has(x.d.id)) {
      if (x.d.id !== doc?.id) removeDraft(x.d.id).catch(() => {});
      continue;
    }
    if (x.dirty || !projects.has(x.d.id)) projects.set(x.d.id, { ...x.d, thumb: thumb(x.d), time: x.time });
  }
  ui.projects = Array.from(projects.values()).sort((a: any, b: any) => b.time - a.time);
  modal('Gallery');
}
export async function openDoc(d: Doc, rev = '', dirtyDoc = true) {
  // Every open document has animations, and its layers show the saved frame.
  d = materialize(d);
  await saveHistory();
  if (doc && doc.id !== d.id) {
    await flushDraft();
    if (ui.link && ui.dirty) await publish();
    // A linked export already under way must finish before editing control is released.
    await exportChain;
    if (ui.dirty) await save();
    clearTimeout(linkTimer);
    clearTimeout(saveTimer);
    send({ id: doc.id, leave: true });
  }
  const linked = ui.library.palettes?.[d.master]?.p;
  if (
    linked?.length &&
    JSON.stringify(linked) !== JSON.stringify(d.palette) &&
    confirm('Update ' + d.name + ' from linked palette ' + d.master + '?')
  ) {
    let map = retarget(
      colorsIn(d).map((x) => x.c),
      d.palette,
      linked,
      linked.length === d.palette.length,
    );
    d = { ...d, palette: linked };
    if (d.indexed) d = mapCels(d, (c) => ({ ...c, p: remap(c.p, map) }));
    dirtyDoc = true;
  }
  committed = doc = d;
  version = rev;
  localStorage.lastPixa = d.id;
  revision++;
  sel = null;
  ui.watchers = false;
  ui.tabs = ui.tabs.filter((t) => t.id !== d.id).concat([{ name: d.name, id: d.id }]);
  Object.assign(ui, {
    mask: false,
    multi: [],
    dirty: dirtyDoc,
    blocked: false,
    viewer: false,
    previewImage: null,
    conflict: null,
    isolated: null,
    zoom: 0,
    ox: 0,
    oy: 0,
    angle: 0,
    modal: '',
    menu: '',
    chosen: [],
    cellSel: null,
    cellHover: null,
    status: dirtyDoc ? 'Draft' : ui.online ? 'Saved' : 'Offline',
    link: JSON.parse(localStorage['link_' + d.id] || 'null'),
  });
  lastBackup = Date.now();
  send({ id: d.id });
  if (dirtyDoc) dirty();
  else cache(d, false);
  resetHistory(d);
  for (const f of hooks.open) f(d.id);
  render();
}
export async function load(id: string, time = '', force = false) {
  try {
    const x = await drafts(id);
    if (!force && !time && x && (x.dirty || !ui.online)) return openDoc(x.d, x.version, x.dirty);
    let r = await api('project?id=' + id + '&time=' + time, undefined, true),
      d = unpack(new Uint8Array(await r.arrayBuffer()));
    d.id = id;
    if (time) {
      commit('Restore version', d, doc, null);
      modal();
      return;
    }
    return openDoc(d, r.headers.get('X-Version'), false);
  } catch (e) {
    notify(e.message);
  }
}
export async function fork() {
  const original = doc.id,
    conflicted = ui.blocked;
  await openDoc({ ...doc, id: uid(), name: doc.name + ' copy' });
  // The conflicting draft now lives in the copy. Drop the stale draft so the original
  // project opens from the host instead of conflicting again every time.
  if (conflicted) await removeDraft(original).catch(() => {});
}
export async function trash(id: string) {
  try {
    await api('trash?id=' + id, '');
    await removeDraft(id).catch(() => {});
    await storedHistory(id, undefined, true).catch(() => {});
    for (const f of hooks.trash) f(id);
    delete localStorage['link_' + id];
    ui.tabs = ui.tabs.filter((t) => t.id !== id);
    ui.projects = ui.projects?.filter((p) => p.id !== id);
    notify('Moved to Pixa/Trash on the PC');
  } catch (e) {
    notify(e.message);
  }
}
async function connect() {
  socket = new WebSocket(location.origin.replace('http', 'ws') + '/live');
  socket.onmessage = async (e) => {
    let m = JSON.parse(e.data);
    if (m.session) {
      session = m.session;
      tag = m.tag;
      ui.online = true;
      if (doc) {
        let id = doc.id;
        send({ id });
        if (ui.dirty)
          setTimeout(() => {
            if (doc.id === id) {
              save();
              if (ui.link) publish();
            }
          }, 350);
        else {
          ui.status = 'Checking…';
          render();
          try {
            await refresh();
            if (doc.id === id && !ui.dirty) {
              let latest = ui.list.find((a) => a.id === id);
              if (latest && latest.rev !== version) await load(id, '', true);
              else ui.status = 'Saved';
            }
          } catch {
            ui.status = 'Offline';
          }
        }
      }
      render();
      return;
    }
    if (m.library) {
      await syncLibrary(await api('library'));
      return;
    }
    if (m.trashed) {
      if (ui.projects) ui.projects = ui.projects.filter((p) => p.id !== m.id);
      render();
      return;
    }
    if (!doc || m.id !== doc.id) return;
    if (m.watch) {
      ui.watchers = true;
      send({ id: doc.id, preview: thumb(committed, 600) });
      return;
    }
    if (m.request) {
      if (doc !== committed && ui.cancelPreview) ui.cancelPreview();
      if (ui.link && ui.dirty) await publish();
      if (ui.dirty) await save();
      await saveHistory();
      if (!ui.dirty && !ui.blocked && doc.id === m.id) send({ id: m.id, grant: m.request });
      else notify('Save the draft before handing off');
      return;
    }
    if ('owner' in m) {
      const mine = m.owner === tag,
        gained = mine && ui.viewer;
      if (gained && !ui.dirty) await load(m.id, '', true);
      ui.viewer = !!m.owner && !mine;
      if (!m.owner) send({ id: doc.id });
      if (!ui.viewer) ui.previewImage = null;
      // Edits kept while watching are saved as soon as control arrives.
      if (gained && ui.dirty && doc.id === m.id) {
        save();
        if (ui.link) publish();
      }
      render();
    }
    if (m.preview && ui.viewer) set({ previewImage: m.preview });
    if (m.rev && m.by !== tag) {
      if (ui.dirty) {
        ui.blocked = true;
        modal('Project conflict');
      } else {
        let r = await api('project?id=' + m.id, undefined, true),
          d = unpack(new Uint8Array(await r.arrayBuffer()));
        if (doc.id === m.id && !ui.dirty) {
          version = r.headers.get('X-Version');
          committed = doc = d;
          ui.previewImage = null;
          sel = null;
          resetHistory(d);
          cache(d, false);
          render();
        }
      }
    }
  };
  socket.onclose = () => {
    set({ online: false, status: 'Offline draft' });
    setTimeout(connect, 3000);
  };
}
export function take() {
  notify('Requesting editing control…');
  send({ id: doc.id, take: true });
}
export async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    await refresh();
    await syncLibrary(await api('library'));
    ui.online = true;
  } catch (e) {
    if (e.status === 401) return;
  }
  connect();
  let recent = localStorage.lastPixa;
  if (recent) await load(recent);
  if (!doc && ui.list.length) {
    await gallery();
  } else if (!doc) await openDoc(starter());
  if (ui.opts.gallery) gallery();
}
window.addEventListener('pagehide', () => {
  flushDraft();
  if (ui.dirty) save();
  saveHistory();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  flushDraft();
  if (ui.dirty) save();
  saveHistory();
});
