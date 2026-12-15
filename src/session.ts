import { canvas, composite, current, Doc, Layer, layer, pixels, remap, uid, unpack } from './engine';
import { starter } from './starter';

export const settings = JSON.parse(localStorage.pixaSettings || '{}');
export const ui: any = {
  mode: matchMedia('(pointer:coarse)').matches ? 'Canvas' : 'Studio',
  size: 1,
  opacity: 100,
  tool: 'Pencil',
  fg: '#B69BFA',
  bg: '#FFFFFF',
  perfect: true,
  swatches: 'Used Colors',
  panel: 'Layers',
  scope: 'Document',
  sort: 'Frequency',
  chosen: [],
  tol: 0,
  axis: 'Off',
  stroke: 'Square',
  spacing: 1,
  smooth: 0,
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
  library: JSON.parse(localStorage.pixaLibrary || '{}'),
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
  doc = { ...doc, active: id };
  set({ mask: false, multi: [] });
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
export const undoStack: { d: Doc; label: string; s: Uint8Array }[] = [],
  redoStack: typeof undoStack = [],
  snapshots: typeof undoStack = [];
export function editable() {
  if (ui.viewer) {
    notify('Viewing live · take control to edit');
    return false;
  }
  return true;
}
export function commit(label: string, next: Doc, before = doc, selection = sel) {
  if (!editable()) {
    preview(committed);
    return;
  }
  undoStack.push({ label, d: before, s: sel });
  redoStack.length = 0;
  while (undoStack.length > Math.max(2, Math.min(150, Math.floor(33554432 / (doc.w * doc.h)))))
    undoStack.shift();
  if (next.w !== doc.w || next.h !== doc.h) {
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
}
export function undo(redo = false) {
  if (!editable()) return;
  const a = redo ? redoStack : undoStack,
    b = redo ? undoStack : redoStack,
    x = a.pop();
  if (!x) return;
  b.push({ d: doc, label: x.label, s: sel });
  if (doc.w !== x.d.w || doc.h !== x.d.h) {
    ui.zoom = 0;
    ui.isolated = null;
  }
  doc = x.d;
  sel = x.s;
  ui.mask = false;
  ui.last = (redo ? 'Redo ' : 'Undo ') + x.label;
  dirty();
}
export function undoClick() {
  undo();
  redoStack.length = 0;
}
export function patchLayer(p: Partial<Layer>, label = 'Edit layer', id = doc.active) {
  commit(label, { ...doc, layers: doc.layers.map((l) => (l.id === id ? { ...l, ...p } : l)) });
}
export function insert(l = layer('Layer ' + (doc.layers.length + 1), doc.w * doc.h)) {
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
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(Error('Cannot encode image'))), type, 0.97),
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
  } catch {
    notify('Library saved on this device');
  }
}
const db = new Promise<IDBDatabase>((resolve, reject) => {
  let req = indexedDB.open('Pixa', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('drafts');
  req.onsuccess = () => resolve(req.result);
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
let worker: Worker;
const requests = new Map();
export function work(data: any): Promise<any> {
  if (!worker) {
    worker = new Worker('/assets/worker.js', { type: 'module' });
    worker.onmessage = (e) => {
      let { id, value, error } = e.data;
      requests.get(id)?.[error ? 'reject' : 'resolve'](error || value);
      requests.delete(id);
    };
  }
  return new Promise((resolve, reject) => {
    let id = uid();
    requests.set(id, { resolve, reject });
    worker.postMessage({ id, ...data });
  });
}
let committed: Doc;
let socket: WebSocket,
  session = '',
  saveTimer,
  linkTimer,
  version = '',
  revision = 0,
  lastBackup = 0,
  saveChain = Promise.resolve(),
  exportChain = Promise.resolve();
function send(data: any) {
  if (socket?.readyState === 1) socket.send(JSON.stringify(data));
}
const cache = (d: Doc, dirty: boolean) =>
  drafts(d.id, { d, dirty, version, time: Date.now() }).catch(() =>
    notify('Draft storage unavailable · download a copy'),
  );
export function thumb(d: Doc, max = 96) {
  let w = Math.min(max, d.w),
    h = Math.max(1, Math.round((w * d.h) / d.w));
  if (h > max) {
    w = Math.max(1, Math.round((w * max) / h));
    h = max;
  }
  let c = canvas(w, h);
  c.getContext('2d').drawImage(composite(d), 0, 0, w, h);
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
  cache(doc, true);
  if (ui.online && ui.watchers) send({ id: doc.id, preview: thumb(doc, 600) });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save(), ui.opts.auto * 1000);
  clearTimeout(linkTimer);
  if (ui.link && !ui.conflict) linkTimer = setTimeout(() => publish(), ui.opts.export * 1000);
  render();
  redraw();
}
export function save(snapshot = false) {
  const d = committed,
    n = revision;
  saveChain = saveChain
    .then(async () => {
      if (!d || doc.id !== d.id || ui.viewer || !ui.online || ui.blocked || (!ui.dirty && !snapshot)) return;
      let data = await work({ d }),
        now = Date.now(),
        backup = snapshot || now - lastBackup >= ui.opts.backup * 60000;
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
      let rev = await api('png?' + q, await png(composite(d)));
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
  try {
    await refresh();
  } catch {}
  const items = await drafts();
  let projects = new Map(ui.list.map((i) => [i.id, i]));
  for (let x of items)
    if (x.dirty || !projects.has(x.d.id)) projects.set(x.d.id, { ...x.d, thumb: thumb(x.d), time: x.time });
  ui.projects = Array.from(projects.values()).sort((a: any, b: any) => b.time - a.time);
  modal('Gallery');
}
export async function openDoc(d: Doc, rev = '', dirtyDoc = true) {
  if (doc && doc.id !== d.id) {
    if (ui.link && ui.dirty) await publish();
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
    let map = Object.fromEntries(d.palette.map((c, i) => [c, linked[i % linked.length]]));
    d = {
      ...d,
      palette: linked,
      layers: d.indexed ? d.layers.map((l) => ({ ...l, p: remap(l.p, map) })) : d.layers,
    };
    dirtyDoc = true;
  }
  committed = doc = d;
  version = rev;
  localStorage.lastPixa = d.id;
  revision++;
  sel = null;
  undoStack.length = redoStack.length = snapshots.length = 0;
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
    status: dirtyDoc ? 'Draft' : ui.online ? 'Saved' : 'Offline',
    link: JSON.parse(localStorage['link_' + d.id] || 'null'),
  });
  lastBackup = Date.now();
  send({ id: d.id });
  if (dirtyDoc) dirty();
  else cache(d, false);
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
export function fork() {
  return openDoc({ ...doc, id: uid(), name: doc.name + ' copy' });
}
async function connect() {
  socket = new WebSocket(location.origin.replace('http', 'ws') + '/live');
  socket.onmessage = async (e) => {
    let m = JSON.parse(e.data);
    if (m.session) {
      session = m.session;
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
      set({ library: await api('library') });
      localStorage.pixaLibrary = JSON.stringify(ui.library);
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
      if (!ui.dirty && !ui.blocked && doc.id === m.id) send({ id: m.id, grant: m.request });
      else notify('Save the draft before handing off');
      return;
    }
    if ('owner' in m) {
      if (m.owner === session && ui.viewer && !ui.dirty) {
        await load(m.id, '', true);
      }
      ui.viewer = !!m.owner && m.owner !== session;
      if (!m.owner) send({ id: doc.id });
      if (!ui.viewer) ui.previewImage = null;
      render();
    }
    if (m.preview && ui.viewer) set({ previewImage: m.preview });
    if (m.rev && m.by !== session) {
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
          undoStack.length = redoStack.length = 0;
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
    ui.library = await api('library');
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
window.addEventListener('beforeunload', () => {
  if (ui.dirty) save();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ui.dirty) save();
});
