// Group layers. A layer's group is a slash-separated path. Group properties live on the
// document by path. Pass through at 100% keeps groups purely organizational: their layers
// blend straight into the layers below. Any other blend mode, or a lower opacity, isolates
// the group: its layers composite into a separate buffer that then blends as one.
// Everything here is pure, so compositing decisions stay independent of React and the DOM.
import type { Doc, Layer } from './engine';

export type GroupProps = { opacity: number; blend: string };
export const PASS = 'Pass through';
export const BLENDS = [
  'source-over',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'color',
  'saturation',
  'luminosity',
];
export const GROUP_BLENDS = [PASS, ...BLENDS];
const DEFAULT: GroupProps = { opacity: 100, blend: PASS };

// Every path that contains a group path, outermost first: "a/b" gives ["a", "a/b"].
export const ancestors = (group?: string) =>
  group ? group.split('/').map((_, j, a) => a.slice(0, j + 1).join('/')) : [];
export const inGroup = (l: { group?: string }, path: string) =>
  l.group === path || !!l.group?.startsWith(path + '/');
export const members = <L extends { group?: string }>(layers: L[], path: string) =>
  layers.filter((l) => inGroup(l, path));

export function groupProps(groups: Doc['groups'], path: string): GroupProps {
  return groups && Object.hasOwn(groups, path) ? groups[path] : DEFAULT;
}
export const isolated = (g: GroupProps) => g.blend !== PASS || g.opacity < 100;

// Returns the document with one group's properties changed. Default properties are
// dropped, so documents without real group settings keep no groups field.
export function withGroup(d: Doc, path: string, patch: Partial<GroupProps>): Doc {
  const g = { ...groupProps(d.groups, path), ...patch },
    entries = Object.entries(d.groups || {}).filter(([k]) => k !== path),
    next = { ...d };
  if (isolated(g)) entries.push([path, { opacity: g.opacity, blend: g.blend }]);
  // fromEntries keeps any path, even "__proto__", as an ordinary key.
  if (entries.length) next.groups = Object.fromEntries(entries);
  else delete next.groups;
  return next;
}

// Repairs group properties read from a file. Returns undefined when nothing valid remains.
export function repairGroups(v: any): Doc['groups'] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out = Object.entries(v)
    .filter(([k, g]) => k && g && typeof g === 'object')
    .map(([k, g]: [string, any]) => {
      const opacity = Number.isFinite(g.opacity) ? Math.min(100, Math.max(0, g.opacity)) : 100,
        blend = GROUP_BLENDS.includes(g.blend) ? g.blend : PASS;
      return [k, { opacity, blend }] as const;
    });
  return out.length ? Object.fromEntries(out) : undefined;
}

export type GroupNode<L = Layer> = GroupProps & { path: string; children: Node<L>[] };
export type Node<L = Layer> = L | GroupNode<L>;
export const isGroup = <L>(n: Node<L>): n is GroupNode<L> => !!n && 'children' in (n as object);

// Builds the compositing tree, bottom to top. Only isolated groups become nodes, so with
// none the layer list itself comes back and rendering is exactly the flat path. Layers of
// one group that are not adjacent form separate runs, each blended on its own.
export function plan<L extends { group?: string }>(layers: L[], groups?: Doc['groups']): Node<L>[] {
  if (!groups || !Object.values(groups).some(isolated)) return layers;
  const root: Node<L>[] = [],
    open: GroupNode<L>[] = [];
  for (const l of layers) {
    const chain = ancestors(l.group).filter((p) => isolated(groupProps(groups, p)));
    let k = 0;
    while (k < open.length && k < chain.length && open[k].path === chain[k]) k++;
    open.length = k;
    for (; k < chain.length; k++) {
      const g: GroupNode<L> = { ...groupProps(groups, chain[k]), path: chain[k], children: [] };
      (open.at(-1)?.children || root).push(g);
      open.push(g);
    }
    (open.at(-1)?.children || root).push(l);
  }
  return root;
}

// Applies f to the pixels of the listed layers, skipping locked ones. Used to move and
// transform a selected group or multi-selection in one undo step. Arrays are replaced,
// never changed in place.
export function editLayers(d: Doc, ids: string[], f: (p: Uint32Array) => Uint32Array): Doc {
  if (!ids.length) return d;
  return { ...d, layers: d.layers.map((l) => (ids.includes(l.id) && !l.locked ? { ...l, p: f(l.p) } : l)) };
}

// Moves the pixels picked by sel (or all) by dx, dy inside the region test, writing into
// out, which must start as a copy of original. Returns the moved selection, if any.
export function shiftPixels(
  out: Uint32Array,
  original: Uint32Array,
  w: number,
  dx: number,
  dy: number,
  sel: Uint8Array | null,
  inside: (x: number, y: number) => boolean,
) {
  original.forEach((v, i) => {
    if ((!sel || sel[i]) && inside(i % w, (i / w) | 0)) out[i] = 0;
  });
  const next = sel && new Uint8Array(sel.length);
  original.forEach((v, i) => {
    let u = i % w,
      t = (i / w) | 0,
      j = i + dx + dy * w;
    if ((!sel || sel[i]) && inside(u, t) && inside(u + dx, t + dy)) {
      if (v) out[j] = v;
      if (next) next[j] = 1;
    }
  });
  return next;
}
