// Animation model. Pure functions only: no DOM and no React.
//
// A document holds animations (rows) of frames. Each frame maps every layer id to a cel
// id, or null for an empty cel, and doc.cels holds the pixels of each cel. Frames that
// share a cel id are linked: painting one paints all of them.
//
// Invariant, the "materialized current frame": doc.layers[i].p and .mask ARE the arrays
// of the current frame's cel for that layer (doc.at). An empty cel shows as a shared,
// cached, all-transparent array that is never written to. Every existing tool keeps
// editing doc.layers. syncFrame(), called by commit(), writes edited layer arrays back
// into their cels, so linked cels and "Same in every frame" layers update everywhere.
//
// Operations return a new document and never change pixel arrays in place. Arrays may be
// shared between cels because committed arrays are immutable.
import { blank, cell, hex, single, uid, type Doc, type Layer } from './engine.ts';

export type Cel = { p: Uint32Array; mask?: Uint32Array };
export type Frame = {
  id: string;
  /** Milliseconds, 1 to 65535. */
  duration: number;
  /** Layer id to cel id, or null for an empty cel. Every layer of the document has a key. */
  cels: Record<string, string | null>;
  /** Pivot override in canvas pixels. */
  pivot?: [number, number];
};
export type Direction = 'Forward' | 'Reverse' | 'Ping-pong';
export type Animation = {
  id: string;
  name: string;
  direction: Direction;
  loop: boolean;
  /** Pivot in canvas pixels, used by frames without their own. */
  pivot?: [number, number];
  frames: Frame[];
};
export type Scope = 'All frames' | 'This animation' | 'This frame' | 'Selected frames';
export type At = { a: number; f: number };

export const DIRECTIONS: Direction[] = ['Forward', 'Reverse', 'Ping-pong'];
export const SCOPES: Scope[] = ['All frames', 'This animation', 'This frame'];
/** Scopes for commands that change pixels: also the frames selected in the timeline. */
export const EDIT_SCOPES: Scope[] = [...SCOPES, 'Selected frames'];
export const DEFAULT_DURATION = 100;
export const MAX_DURATION = 65535;
/** Unique cel pixels above this show a one-time warning. */
export const WARN_BYTES = 256 * 1024 * 1024;
/** Unique cel pixels above this refuse new frames, animations and layers. */
export const MAX_BYTES = 512 * 1024 * 1024;
/** Cel ids double as archive entry names, so they are restricted to safe characters. */
export const SAFE_ID = /^(?!__proto__$)[\w-]{1,64}$/;

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const clampIndex = (i: number, n: number) => Math.max(0, Math.min(n - 1, Number.isInteger(i) ? i : 0));
const celFrom = (l: { p: Uint32Array; mask?: Uint32Array }): Cel =>
  l.mask ? { p: l.p, mask: l.mask } : { p: l.p };

// ---------------------------------------------------------------------------
// Empty cels

const blanks = new Map<number, Uint32Array>();
/** The shared all-transparent array shown for empty cels. Never write to it. */
export function blankPixels(n: number) {
  let b = blanks.get(n);
  // A buffer transferred to another thread reports length 0 and is replaced.
  if (!b || b.length !== n) {
    if (!b && blanks.size >= 4) blanks.clear();
    b = new Uint32Array(n);
    blanks.set(n, b);
  }
  return b;
}
/** True for the shared empty-cel array. */
export const isBlank = (p?: Uint32Array | null) => !!p && p.length > 0 && blanks.get(p.length) === p;
/** True when every pixel is zero. */
export function isEmpty(p: Uint32Array) {
  if (isBlank(p)) return true;
  for (let i = 0; i < p.length; i++) if (p[i]) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Reading the model

/** The cel id a frame uses for a layer, or null. */
export const celId = (f: Frame, layer: string): string | null =>
  own(f.cels, layer) ? f.cels[layer] || null : null;
/** The cel with this id, or null. */
export const celOf = (d: Doc, id: string | null | undefined): Cel | null =>
  id && d.cels && own(d.cels, id) ? d.cels[id] : null;
export const at = (d: Doc): At => d.at || { a: 0, f: 0 };
export const currentAnimation = (d: Doc) => d.animations![at(d).a];
export const currentFrame = (d: Doc) => currentAnimation(d).frames[at(d).f];
/** Number of frames in all animations. */
export const frameTotal = (d: Doc) => (d.animations || []).reduce((n, a) => n + a.frames.length, 0) || 1;
/** How many frames refer to each cel id. */
export function refCounts(d: Doc) {
  const n = new Map<string, number>();
  for (const a of d.animations || [])
    for (const f of a.frames) for (const id of Object.values(f.cels)) if (id) n.set(id, (n.get(id) || 0) + 1);
  return n;
}
/** True when the layer's cel in frame f of animation a is shared with another frame. */
export function isLinked(d: Doc, a: number, f: number, layer: string) {
  const id = celId(d.animations![a].frames[f], layer);
  return !!id && (refCounts(d).get(id) || 0) > 1;
}
/** The frame position delta steps away, staying inside the animation unless wrap is set. */
export function neighbor(d: Doc, delta: number, wrap = false): At {
  const { a, f } = at(d),
    n = d.animations![a].frames.length;
  return { a, f: wrap ? (((f + delta) % n) + n) % n : clampIndex(f + delta, n) };
}
/** Pivot of a frame in canvas pixels: its own, its animation's, or the canvas center. */
export function framePivot(d: Doc, a: number, f: number): [number, number] {
  const an = d.animations![a];
  return an.frames[f].pivot || an.pivot || [d.w / 2, d.h / 2];
}
export const fpsToDuration = (fps: number) => clampDuration(1000 / fps);
export const durationToFps = (ms: number) => Math.round((1000 / ms) * 100) / 100;
export const clampDuration = (ms: any) =>
  Number.isFinite(ms) && ms > 0 ? Math.min(MAX_DURATION, Math.max(1, Math.round(ms))) : DEFAULT_DURATION;

/** Unique cel bytes. Linked cels and arrays shared between cels count once. */
export function celBytes(d: Doc) {
  const seen = new Set<Uint32Array>();
  let n = 0;
  const add = (a?: Uint32Array) => {
    if (a && !seen.has(a)) {
      seen.add(a);
      n += a.byteLength;
    }
  };
  if (d.cels)
    for (const c of Object.values(d.cels)) {
      add(c.p);
      add(c.mask);
    }
  else
    for (const l of d.layers) {
      if (!isBlank(l.p)) add(l.p);
      add(l.mask);
    }
  return n;
}
/** 'full' above MAX_BYTES, 'warn' above WARN_BYTES, otherwise 'ok'. */
export function budget(d: Doc): 'ok' | 'warn' | 'full' {
  const n = celBytes(d);
  return n > MAX_BYTES ? 'full' : n > WARN_BYTES ? 'warn' : 'ok';
}

// ---------------------------------------------------------------------------
// The materialized frame

/**
 * Gives a document without animations one animation, "Animation 1", with one 100 ms
 * frame whose cels are the layers' arrays. Layers with no pixels get empty cels.
 * Documents that already have animations are returned unchanged.
 */
export function ensureAnimation(d: Doc): Doc {
  if (d.animations?.length && d.cels) return d.at ? d : showFrame(d, 0, 0);
  const cels: Record<string, Cel> = {},
    refs: Record<string, string | null> = {};
  for (const l of d.layers) {
    if (!l.mask && isEmpty(l.p)) refs[l.id] = null;
    else {
      const id = SAFE_ID.test(l.id) && !own(cels, l.id) ? l.id : uid();
      cels[id] = celFrom(l);
      refs[l.id] = id;
    }
  }
  const animation: Animation = {
    id: 'animation-1',
    name: 'Animation 1',
    direction: 'Forward',
    loop: true,
    frames: [{ id: 'frame-1', duration: DEFAULT_DURATION, cels: refs }],
  };
  return tidy(showFrame({ ...d, animations: [animation], cels, at: { a: 0, f: 0 } }, 0, 0));
}

/**
 * Returns the document showing frame f of animation a: `at` is updated and each layer's
 * p and mask become that frame's cel arrays. Indices are clamped. Not an edit.
 */
export function showFrame(d: Doc, a: number, f: number): Doc {
  if (!d.animations?.length || !d.cels) return showFrame(ensureAnimation(d), a, f);
  a = clampIndex(a, d.animations.length);
  f = clampIndex(f, d.animations[a].frames.length);
  const frame = d.animations[a].frames[f],
    n = d.w * d.h;
  let changed = d.at?.a !== a || d.at?.f !== f;
  const layers = d.layers.map((l) => {
    const c = celOf(d, celId(frame, l.id)),
      p = c ? c.p : blankPixels(n),
      mask = c?.mask;
    if (l.p === p && l.mask === mask) return l;
    changed = true;
    const out = { ...l, p };
    if (mask) out.mask = mask;
    else delete out.mask;
    return out;
  });
  return changed ? { ...d, layers, at: { a, f } } : d;
}

/** Re-applies the invariant for the saved position, for documents read from storage. */
export const materialize = (d: Doc) => {
  d = ensureAnimation(d);
  return showFrame(d, d.at!.a, d.at!.f);
};

// Animations and cels known to match a layer list, so syncFrame can skip the full check.
const verified = new WeakMap<object, { cels: object; key: string }>();
const layerKey = (d: Doc) => d.layers.map((l) => l.id).join('\n');

/**
 * Makes every frame refer to exactly the document's layers (new layers get empty cels,
 * deleted layers lose theirs, dangling references become empty) and drops cels no
 * frame uses.
 */
function tidy(d: Doc): Doc {
  const ids = d.layers.map((l) => l.id),
    used = new Set<string>();
  let changed = false;
  const animations = d.animations!.map((an) => {
    let moved = false;
    const frames = an.frames.map((fr) => {
      let ok = Object.keys(fr.cels).length === ids.length;
      for (const id of ids) {
        const c = own(fr.cels, id) ? fr.cels[id] : undefined;
        if (c === undefined || (c !== null && !celOf(d, c))) ok = false;
        else if (c) used.add(c);
      }
      if (ok) return fr;
      const cels: Record<string, string | null> = {};
      for (const id of ids) {
        const c = celId(fr, id);
        cels[id] = c && celOf(d, c) ? c : null;
        if (cels[id]) used.add(c!);
      }
      moved = true;
      return { ...fr, cels };
    });
    if (!moved) return an;
    changed = true;
    return { ...an, frames };
  });
  let cels = d.cels!;
  if (Object.keys(cels).length !== used.size) {
    cels = {};
    for (const id of used) cels[id] = d.cels![id];
  }
  const anims = changed ? animations : d.animations!;
  verified.set(anims, { cels, key: ids.join('\n') });
  return anims === d.animations && cels === d.cels ? d : { ...d, animations: anims, cels };
}

/** Tidies and re-materializes the result of a frame or row operation. */
const finish = (d: Doc) => {
  d = tidy(d);
  return showFrame(d, d.at!.a, d.at!.f);
};

/**
 * Writes the current frame's layer arrays into their cels. commit() runs it on every
 * edit. A layer whose cel was empty gets a new cel once it has pixels or a mask; for a
 * "Same in every frame" layer that cel is used by every frame of the animation. New
 * layers get empty cels in other frames, and unused cels are dropped. Unchanged
 * documents are returned as they are after identity checks only.
 */
export function syncFrame(d: Doc): Doc {
  if (!d.animations?.length || !d.cels) return ensureAnimation(d);
  let pos = at(d);
  if (!d.animations[pos.a]?.frames[pos.f]) {
    const a = clampIndex(pos.a, d.animations.length);
    pos = { a, f: clampIndex(pos.f, d.animations[a].frames.length) };
  }
  const anims = d.animations,
    frame = anims[pos.a].frames[pos.f],
    n = d.w * d.h,
    still: [string, string][] = [];
  let cels = d.cels,
    refs: Record<string, string | null> | null = null,
    layers: Layer[] | null = null;
  d.layers.forEach((l, i) => {
    const known = own(frame.cels, l.id),
      id = celId(frame, l.id),
      c = celOf(d, id);
    if (c) {
      if (l.p === c.p && l.mask === c.mask) return;
      if (cels === d.cels) cels = { ...cels };
      cels[id!] = celFrom(l);
      return;
    }
    if (known && !l.mask && isBlank(l.p) && l.p.length === n) return;
    if (!l.mask && isEmpty(l.p)) {
      if (!known || id) (refs ??= { ...frame.cels })[l.id] = null;
      if (!isBlank(l.p) || l.p.length !== n) {
        layers ??= d.layers.slice();
        const out = { ...l, p: blankPixels(n) };
        delete out.mask;
        layers[i] = out;
      }
      return;
    }
    const fresh = uid();
    if (cels === d.cels) cels = { ...cels };
    cels[fresh] = celFrom(l);
    (refs ??= { ...frame.cels })[l.id] = fresh;
    if (l.still) still.push([l.id, fresh]);
  });
  let animations = anims;
  if (refs || still.length)
    animations = anims.map((an, ai) =>
      ai !== pos.a
        ? an
        : {
            ...an,
            frames: an.frames.map((fr, fi) => {
              let c = fi === pos.f && refs ? refs : fr.cels;
              for (const [layer, id] of still)
                if (c[layer] !== id) {
                  if (c === fr.cels) c = { ...c };
                  c[layer] = id;
                }
              return c === fr.cels ? fr : { ...fr, cels: c };
            }),
          },
    );
  const ok = verified.get(animations);
  if (
    animations === anims &&
    cels === d.cels &&
    !layers &&
    pos === d.at &&
    ok?.cels === cels &&
    ok.key === layerKey(d)
  )
    return d;
  return tidy({ ...d, animations, cels, layers: layers || d.layers, at: pos });
}

// ---------------------------------------------------------------------------
// Rows (animations)

const takeName = (d: Doc, base: string) => {
  const names = new Set((d.animations || []).map((a) => a.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(base + ' ' + i)) i++;
  return base + ' ' + i;
};
const blankFrame = (d: Doc, duration = DEFAULT_DURATION): Frame => ({
  id: uid(),
  duration,
  cels: Object.fromEntries(d.layers.map((l) => [l.id, null])),
});
const replaceAnimation = (d: Doc, a: number, an: Animation) =>
  d.animations!.map((x, i) => (i === a ? an : x));

/**
 * Copies frames' cel references under fresh cel ids. map keeps one copy per source cel,
 * so cels linked inside the copied frames stay linked to each other.
 */
function cloneRefs(
  d: Doc,
  fr: Frame,
  cels: Record<string, Cel>,
  map: Map<string, string>,
  change?: (c: Cel) => Cel,
) {
  const refs: Record<string, string | null> = {};
  for (const l of d.layers) {
    const id = celId(fr, l.id);
    let fresh: string | null = null;
    if (id && celOf(d, id)) {
      fresh = map.get(id) || null;
      if (!fresh) {
        fresh = uid();
        map.set(id, fresh);
        cels[fresh] = change ? change(d.cels![id]) : { ...d.cels![id] };
      }
    }
    refs[l.id] = fresh;
  }
  return refs;
}

/** Makes "Same in every frame" layers use one cel throughout the animation. */
function restill(d: Doc, an: Animation, source?: Frame): Animation {
  const still = d.layers.filter((l) => l.still);
  if (!still.length || !an.frames.length) return an;
  const src = source || an.frames[0];
  return {
    ...an,
    frames: an.frames.map((fr) => {
      let c = fr.cels;
      for (const l of still) {
        const id = celId(src, l.id);
        if (celId(fr, l.id) !== id) {
          if (c === fr.cels) c = { ...c };
          c[l.id] = id;
        }
      }
      return c === fr.cels ? fr : { ...fr, cels: c };
    }),
  };
}

/** Adds an animation with one empty 100 ms frame after the current one, and selects it. */
export function addAnimation(d: Doc, name = ''): Doc {
  d = syncFrame(d);
  const a = at(d).a + 1,
    animations = d.animations!.slice();
  animations.splice(a, 0, {
    id: uid(),
    name: name.trim() || takeName(d, 'Animation ' + (animations.length + 1)),
    direction: 'Forward',
    loop: true,
    frames: [blankFrame(d)],
  });
  return finish({ ...d, animations, at: { a, f: 0 } });
}

export function renameAnimation(d: Doc, a: number, name: string): Doc {
  name = String(name).trim();
  if (!name || !d.animations?.[a]) return d;
  return { ...d, animations: replaceAnimation(d, a, { ...d.animations[a], name }) };
}

/** Sets the direction, loop or pivot of an animation. A null pivot removes it. */
export function setAnimation(
  d: Doc,
  a: number,
  patch: { direction?: Direction; loop?: boolean; pivot?: [number, number] | null; name?: string },
): Doc {
  const an = { ...d.animations![a] };
  if (patch.direction && DIRECTIONS.includes(patch.direction)) an.direction = patch.direction;
  if (typeof patch.loop === 'boolean') an.loop = patch.loop;
  if (patch.name?.trim()) an.name = patch.name.trim();
  if (patch.pivot === null) delete an.pivot;
  else if (patch.pivot) an.pivot = validPivot(patch.pivot) || an.pivot;
  return { ...d, animations: replaceAnimation(d, a, an) };
}

/** Copies animation a after itself with unlinked cels, and selects the copy. */
export function duplicateAnimation(d: Doc, a: number, change?: (c: Cel) => Cel, suffix = ' copy'): Doc {
  d = syncFrame(d);
  const src = d.animations![a],
    cels = { ...d.cels },
    map = new Map<string, string>(),
    copy: Animation = {
      ...src,
      id: uid(),
      name: takeName(d, src.name + suffix),
      frames: src.frames.map((fr) => ({ ...fr, id: uid(), cels: cloneRefs(d, fr, cels, map, change) })),
    },
    animations = d.animations!.slice();
  animations.splice(a + 1, 0, copy);
  const f = at(d).a === a ? at(d).f : 0;
  return finish({ ...d, cels, animations, at: { a: a + 1, f } });
}

/** Deletes animation a. The last animation cannot be deleted. */
export function deleteAnimation(d: Doc, a: number): Doc {
  if (d.animations!.length < 2) throw Error('A project needs at least one animation');
  const animations = d.animations!.filter((_, i) => i !== a),
    cur = at(d);
  const next =
    cur.a === a
      ? { a: Math.min(a, animations.length - 1), f: 0 }
      : { a: cur.a - (cur.a > a ? 1 : 0), f: cur.f };
  return finish({ ...syncFrame(d), animations, at: next });
}

/** Moves animation from to position to. The selection follows its animation. */
export function moveAnimation(d: Doc, from: number, to: number): Doc {
  const animations = d.animations!.slice(),
    n = animations.length;
  to = clampIndex(to, n);
  if (from === to || !animations[from]) return d;
  const id = currentAnimation(d).id;
  animations.splice(to, 0, ...animations.splice(from, 1));
  return { ...d, animations, at: { a: animations.findIndex((x) => x.id === id), f: at(d).f } };
}

const flipH = (p: Uint32Array, w: number, h: number) => {
  const out = new Uint32Array(p.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = p[y * w + w - 1 - x];
  return out;
};

/**
 * Mirror animation: a one-time, horizontally flipped copy of every frame of animation a,
 * named "<name> mirrored", added after it and selected. Pivots are mirrored too.
 */
export function mirrorAnimation(d: Doc, a: number): Doc {
  const { w, h } = d,
    flip = (c: Cel): Cel => {
      const out: Cel = { p: isEmpty(c.p) ? c.p : flipH(c.p, w, h) };
      if (c.mask) out.mask = flipH(c.mask, w, h);
      return out;
    },
    mirror = (v?: [number, number]): [number, number] | undefined => v && [w - v[0], v[1]];
  const out = duplicateAnimation(d, a, flip, ' mirrored'),
    an = out.animations![a + 1],
    flipped: Animation = {
      ...an,
      frames: an.frames.map((fr) => {
        const pivot = mirror(fr.pivot),
          next = { ...fr };
        if (pivot) next.pivot = pivot;
        return next;
      }),
    };
  const pivot = mirror(an.pivot);
  if (pivot) flipped.pivot = pivot;
  return { ...out, animations: replaceAnimation(out, a + 1, flipped) };
}

// ---------------------------------------------------------------------------
// Frames

/**
 * Adds a frame after frame `after` (the current frame by default) of animation a and
 * selects it. It copies that frame with unlinked cels, or has empty cels when empty is
 * set. "Same in every frame" layers keep the animation's cel. The duration is copied.
 */
export function addFrame(d: Doc, empty = false, a = at(d).a, after?: number): Doc {
  d = syncFrame(d);
  const an = d.animations![a],
    i = clampIndex(after ?? (a === at(d).a ? at(d).f : an.frames.length - 1), an.frames.length),
    src = an.frames[i],
    cels = { ...d.cels },
    refs = empty ? blankFrame(d).cels : cloneRefs(d, src, cels, new Map());
  const frame: Frame = { id: uid(), duration: src.duration, cels: refs },
    frames = an.frames.slice();
  frames.splice(i + 1, 0, frame);
  const next = restill(d, { ...an, frames }, src);
  return finish({ ...d, cels, animations: replaceAnimation(d, a, next), at: { a, f: i + 1 } });
}

const sorted = (indices: number[], n: number) =>
  [...new Set(indices)].filter((i) => Number.isInteger(i) && i >= 0 && i < n).sort((x, y) => x - y);

/** Deletes frames of animation a. An animation keeps at least one frame. */
export function deleteFrames(d: Doc, a: number, indices: number[]): Doc {
  const an = d.animations![a],
    drop = new Set(sorted(indices, an.frames.length));
  if (!drop.size) return d;
  if (drop.size >= an.frames.length) throw Error('An animation needs at least one frame');
  const frames = an.frames.filter((_, i) => !drop.has(i)),
    cur = at(d);
  // The selection stays on its frame, or moves to the frame that takes a deleted one's place.
  const pos =
    cur.a === a
      ? { a, f: clampIndex(cur.f - [...drop].filter((i) => i < cur.f).length, frames.length) }
      : cur;
  return finish({ ...syncFrame(d), animations: replaceAnimation(d, a, { ...an, frames }), at: pos });
}

/**
 * Moves frames of animation a so they sit before the frame that was at index `to`
 * (an.frames.length puts them last). The selection follows its frame.
 */
export function reorderFrames(d: Doc, a: number, indices: number[], to: number): Doc {
  const an = d.animations![a],
    picked = sorted(indices, an.frames.length);
  if (!picked.length) return d;
  const set = new Set(picked),
    rest = an.frames.filter((_, i) => !set.has(i)),
    k = an.frames.slice(0, Math.max(0, to)).filter((_, i) => !set.has(i)).length,
    frames = [...rest.slice(0, k), ...picked.map((i) => an.frames[i]), ...rest.slice(k)];
  const id = currentFrame(d).id,
    pos = at(d).a === a ? { a, f: frames.findIndex((f) => f.id === id) } : at(d);
  return { ...d, animations: replaceAnimation(d, a, { ...an, frames }), at: pos };
}

function transfer(d: Doc, a: number, indices: number[], b: number, to: number | undefined, copy: boolean) {
  d = syncFrame(d);
  const src = d.animations![a],
    picked = sorted(indices, src.frames.length);
  if (!picked.length) return d;
  if (!copy && a === b) return reorderFrames(d, a, picked, to ?? src.frames.length);
  if (!copy && picked.length >= src.frames.length) throw Error('An animation needs at least one frame');
  const cels = { ...d.cels },
    map = new Map<string, string>(),
    moving = picked.map((i) =>
      copy ? { ...src.frames[i], id: uid(), cels: cloneRefs(d, src.frames[i], cels, map) } : src.frames[i],
    );
  let animations = d.animations!.slice();
  if (!copy) animations[a] = { ...src, frames: src.frames.filter((_, i) => !picked.includes(i)) };
  const target = animations[b],
    k = clampIndex(to ?? target.frames.length, target.frames.length + 1),
    frames = target.frames.slice();
  frames.splice(k, 0, ...moving);
  // Same in every frame layers take the target animation's cel.
  animations[b] = restill(d, { ...target, frames }, target.frames[0]);
  return finish({ ...d, cels, animations, at: { a: b, f: k } });
}
/** Moves frames of animation a into animation b before index to (default: at the end). */
export const moveFramesTo = (d: Doc, a: number, indices: number[], b: number, to?: number) =>
  transfer(d, a, indices, b, to, false);
/** Copies frames of animation a into animation b with unlinked cels. */
export const copyFramesTo = (d: Doc, a: number, indices: number[], b: number, to?: number) =>
  transfer(d, a, indices, b, to, true);

/** Sets the duration in milliseconds of frames of animation a. */
export function setDuration(d: Doc, a: number, indices: number[], ms: number): Doc {
  const an = d.animations![a],
    set = new Set(sorted(indices, an.frames.length)),
    duration = clampDuration(ms);
  return {
    ...d,
    animations: replaceAnimation(d, a, {
      ...an,
      frames: an.frames.map((f, i) => (set.has(i) ? { ...f, duration } : f)),
    }),
  };
}

const validPivot = (v: any): [number, number] | undefined =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) ? [v[0], v[1]] : undefined;

/** Sets the pivot override of frame f of animation a. null removes it. */
export function setFramePivot(d: Doc, a: number, f: number, pivot: [number, number] | null): Doc {
  const an = d.animations![a],
    frame = { ...an.frames[f] },
    v = validPivot(pivot);
  if (v) frame.pivot = v;
  else delete frame.pivot;
  return {
    ...d,
    animations: replaceAnimation(d, a, { ...an, frames: an.frames.map((x, i) => (i === f ? frame : x)) }),
  };
}

// ---------------------------------------------------------------------------
// Links

/** Links the layer's cels in the given frames to the first selected frame's cel. */
export function linkCels(d: Doc, layer: string, a: number, indices: number[]): Doc {
  d = syncFrame(d);
  const an = d.animations![a],
    picked = sorted(indices, an.frames.length);
  if (picked.length < 2) return d;
  const id = celId(an.frames[picked[0]], layer),
    set = new Set(picked);
  const frames = an.frames.map((fr, i) =>
    set.has(i) && celId(fr, layer) !== id ? { ...fr, cels: { ...fr.cels, [layer]: id } } : fr,
  );
  return finish({ ...d, animations: replaceAnimation(d, a, { ...an, frames }) });
}

/**
 * Gives the layer's cel in each given frame (all frames of all animations when a is
 * omitted) its own cel id. Copies share pixel arrays until edited.
 */
export function unlinkCels(d: Doc, layer: string, a?: number, indices?: number[]): Doc {
  d = syncFrame(d);
  const counts = refCounts(d),
    cels = { ...d.cels };
  let changed = false;
  const animations = d.animations!.map((an, ai) => {
    if (a != null && ai !== a) return an;
    const set = indices ? new Set(sorted(indices, an.frames.length)) : null;
    return {
      ...an,
      frames: an.frames.map((fr, i) => {
        const id = celId(fr, layer);
        if ((set && !set.has(i)) || !id || (counts.get(id) || 0) < 2) return fr;
        counts.set(id, counts.get(id)! - 1);
        const fresh = uid();
        cels[fresh] = { ...cels[id] };
        changed = true;
        return { ...fr, cels: { ...fr.cels, [layer]: fresh } };
      }),
    };
  });
  return changed ? finish({ ...d, cels, animations }) : d;
}

/**
 * "Same in every frame". Turning it on makes every frame of each animation use that
 * animation's current-frame cel for the layer (frame 1 for animations other than the
 * selected one). Turning it off unlinks those cels.
 */
export function setStill(d: Doc, layer: string, on: boolean): Doc {
  d = syncFrame(d);
  const layers = d.layers.map((l) => {
    if (l.id !== layer) return l;
    const out = { ...l };
    if (on) out.still = true;
    else delete out.still;
    return out;
  });
  const next = { ...d, layers };
  if (!on) return unlinkCels(next, layer);
  const cur = at(d),
    animations = d.animations!.map((an, ai) => restill(next, an, an.frames[ai === cur.a ? cur.f : 0]));
  return finish({ ...next, animations });
}

// ---------------------------------------------------------------------------
// Layer commands across frames

/**
 * Duplicates a layer in every frame, right above it, and makes the copy active. Each
 * cel gets a new id; cels linked to each other stay linked within the copy. change may
 * alter each copied cel's pixels, for example to keep only the selection.
 */
export function duplicateLayer(
  d: Doc,
  layer: string,
  props: Partial<Layer> = {},
  change?: (p: Uint32Array) => Uint32Array,
): Doc {
  d = syncFrame(d);
  const i = d.layers.findIndex((l) => l.id === layer);
  if (i < 0) return d;
  const src = d.layers[i],
    copy: Layer = { ...src, id: uid(), name: src.name + ' copy', locked: false, ...props },
    cels = { ...d.cels },
    map = new Map<string, string>();
  const animations = d.animations!.map((an) => ({
    ...an,
    frames: an.frames.map((fr) => {
      const id = celId(fr, layer);
      let fresh: string | null = null;
      if (id && celOf(d, id)) {
        fresh = map.get(id) || null;
        if (!fresh) {
          fresh = uid();
          map.set(id, fresh);
          cels[fresh] = change ? { ...cels[id], p: change(cels[id].p) } : { ...cels[id] };
        }
      }
      return { ...fr, cels: { ...fr.cels, [copy.id]: fresh } };
    }),
  }));
  const layers = d.layers.slice();
  layers.splice(i + 1, 0, { ...copy, p: blankPixels(d.w * d.h) });
  return finish({ ...d, layers, cels, animations, active: copy.id });
}

/**
 * Applies a per-frame layer operation, such as Merge down or Flatten, to every frame.
 * perFrame gets the document showing one frame and returns it changed; it must give the
 * same layer structure for every frame. Layers it leaves unchanged keep their cels (and
 * links). Frames with the same cels are computed once and stay linked.
 */
export function acrossFrames(d: Doc, perFrame: (frame: Doc) => Doc): Doc {
  d = syncFrame(d);
  const cur = at(d),
    cels = { ...d.cels },
    memo = new Map<string, Record<string, string | null>>(),
    order: At[] = [cur];
  d.animations!.forEach((an, a) =>
    an.frames.forEach((_, f) => (a !== cur.a || f !== cur.f) && order.push({ a, f })),
  );
  let shape: Doc | null = null;
  const result = new Map<string, Record<string, string | null>>();
  for (const { a, f } of order) {
    const fr = d.animations![a].frames[f],
      key = d.layers.map((l) => celId(fr, l.id) || '').join('\n');
    let refs = memo.get(key);
    if (!refs) {
      const src = showFrame(d, a, f),
        out = perFrame(src),
        before = new Map(src.layers.map((l) => [l.id, l]));
      shape ??= out;
      if (out.layers.length !== shape.layers.length) throw Error('Frames changed differently');
      refs = {};
      out.layers.forEach((l, i) => {
        const id = shape!.layers[i].id,
          old = before.get(l.id);
        if (old && old.p === l.p && old.mask === l.mask) refs![id] = celId(fr, l.id);
        else if (!l.mask && isEmpty(l.p)) refs![id] = null;
        else {
          const fresh = uid();
          cels[fresh] = celFrom(l);
          refs![id] = fresh;
        }
      });
      memo.set(key, refs);
    }
    result.set(fr.id, refs);
  }
  const animations = d.animations!.map((an) => ({
    ...an,
    frames: an.frames.map((fr) => ({ ...fr, cels: result.get(fr.id)! })),
  }));
  return finish({ ...shape!, cels, animations, at: cur });
}

// ---------------------------------------------------------------------------
// Color operations across frames

/**
 * The frames a scope covers, as [animation, frame] pairs. 'Selected frames' covers the
 * picked frame indices of the current animation (the current frame when none are given).
 */
export function framesIn(d: Doc, scope: Scope = 'All frames', picked?: number[]): At[] {
  const cur = at(d),
    out: At[] = [];
  if (scope === 'Selected frames') {
    const n = d.animations![cur.a].frames.length;
    return sorted(picked?.length ? picked : [cur.f], n).map((f) => ({ a: cur.a, f }));
  }
  d.animations!.forEach((an, a) =>
    an.frames.forEach((_, f) => {
      if (scope === 'All frames' || (a === cur.a && (scope === 'This animation' || f === cur.f)))
        out.push({ a, f });
    }),
  );
  return out;
}

/**
 * Maps every cel in scope through fn once. fn gets the cel and its layer and returns the
 * cel unchanged (same object or arrays) to leave it. A cel linked into frames outside
 * the scope changes there too, because it is one image. picked lists the frames of the
 * current animation for the 'Selected frames' scope.
 */
export function mapCels(
  d: Doc,
  fn: (c: Cel, layer: Layer) => Cel,
  scope: Scope = 'All frames',
  picked?: number[],
): Doc {
  d = syncFrame(d);
  const done = new Set<string>();
  let cels: Record<string, Cel> | null = null;
  for (const { a, f } of framesIn(d, scope, picked)) {
    const fr = d.animations![a].frames[f];
    for (const l of d.layers) {
      const id = celId(fr, l.id),
        c = celOf(d, id);
      if (!c || done.has(id!)) continue;
      done.add(id!);
      const out = fn(c, l);
      if (out !== c && (out.p !== c.p || out.mask !== c.mask)) (cels ??= { ...d.cels })[id!] = out;
    }
  }
  return cels ? finish({ ...d, cels }) : d;
}

/**
 * Edits across a frame range: applies fn to the cels of the given layers in the given
 * frames of animation a, as one change. Each unique cel is changed once, even when it is
 * linked into several of the frames, so a "Same in every frame" layer changes once too.
 * Locked and unknown layers are skipped. fn gets the cel and its layer and returns it
 * unchanged (same object or arrays) to leave it; it must not change arrays in place. An
 * empty cel is passed as the shared transparent array and stays empty unless fn returns
 * pixels or a mask, which then become a new cel (shared by every frame for a "Same in
 * every frame" layer). A cel linked into frames outside the list changes there too,
 * because it is one image. Returns a new document showing the same frame.
 */
export function mapFrames(
  d: Doc,
  a: number,
  frames: number[],
  layerIds: string[],
  fn: (c: Cel, layer: Layer) => Cel,
): Doc {
  d = syncFrame(d);
  const an = d.animations![a];
  if (!an) return d;
  const picked = sorted(frames, an.frames.length),
    layers = d.layers.filter((l) => layerIds.includes(l.id) && !l.locked);
  if (!picked.length || !layers.length) return d;
  const n = d.w * d.h,
    done = new Set<string>(),
    // New cels for layers that were empty, by frame, and the one for each still layer.
    added = new Map<number, Record<string, string>>(),
    still = new Map<string, string | null>();
  let cels: Record<string, Cel> | null = null;
  for (const f of picked) {
    const fr = an.frames[f];
    for (const l of layers) {
      const id = celId(fr, l.id),
        c = celOf(d, id);
      if (c) {
        if (done.has(id!)) continue;
        done.add(id!);
        const out = fn(c, l);
        if (out !== c && (out.p !== c.p || out.mask !== c.mask)) (cels ??= { ...d.cels })[id!] = out;
        continue;
      }
      let fresh: string | null | undefined = l.still ? still.get(l.id) : undefined;
      if (fresh === undefined) {
        const empty: Cel = { p: blankPixels(n) },
          out = fn(empty, l);
        fresh = null;
        if (out !== empty && (out.mask || (out.p.length === n && !isEmpty(out.p)))) {
          fresh = uid();
          (cels ??= { ...d.cels })[fresh] = out;
        }
        if (l.still) still.set(l.id, fresh);
      }
      if (fresh) added.set(f, { ...added.get(f), [l.id]: fresh });
    }
  }
  if (!cels) return d;
  let next = an;
  if (added.size) {
    next = {
      ...an,
      frames: an.frames.map((fr, f) =>
        added.has(f) ? { ...fr, cels: { ...fr.cels, ...added.get(f) } } : fr,
      ),
    };
    // A still layer that gained a cel uses it in every frame of the animation.
    if ([...still.values()].some(Boolean)) next = restill(d, next, next.frames[picked[0]]);
  }
  return finish({ ...d, cels, animations: next === an ? d.animations : replaceAnimation(d, a, next) });
}

/**
 * Colors used by the layers that pass the filter in the frames of a scope, counted per
 * pixel like counts() in engine.ts. Linked cels count once.
 */
export function colorsIn(
  d: Doc,
  filter: (l: Layer) => boolean = () => true,
  scope: Scope = 'All frames',
  sel?: Uint8Array | null,
  picked?: number[],
) {
  d = ensureAnimation(d);
  const m = new Map<number, number>(),
    done = new Set<string>();
  for (const { a, f } of framesIn(d, scope, picked)) {
    const fr = d.animations![a].frames[f];
    for (const l of d.layers) {
      const id = celId(fr, l.id),
        c = celOf(d, id);
      if (!c || done.has(id!) || !filter(l)) continue;
      done.add(id!);
      const p = c.p;
      for (let i = 0; i < p.length; i++)
        if (p[i] >>> 24 && (!sel || sel[i])) {
          const k = p[i] & 0xffffff;
          m.set(k, (m.get(k) || 0) + 1);
        }
    }
  }
  return Array.from(m, ([v, n]) => ({ c: hex(v), n }));
}

// ---------------------------------------------------------------------------
// Sprite sheet conversion

function crop(p: Uint32Array, w: number, [x, y, cw, ch]: number[]) {
  const out = new Uint32Array(cw * ch);
  for (let j = 0; j < ch; j++) out.set(p.subarray((y + j) * w + x, (y + j) * w + x + cw), j * cw);
  return out;
}
const rowName = (names: string[] | undefined, i: number, r: number) => {
  const n = String(names?.[i] ?? '').trim();
  return n.replace(/[ _-]?\d+$/, '') || n || 'Row ' + (r + 1);
};

/**
 * Image → Convert sheet to animation. Each grid row becomes an animation and each cell
 * a frame of cw × ch, with every layer's pixels cropped. Trailing empty cells of a row
 * are dropped, keeping at least one. Rows are named from the first cell's name without
 * a trailing number, or "Row N". The sheet pivot becomes every frame's pivot, and the
 * nine-slice inset is kept. Needs a single-frame document with more than one cell.
 */
export function sheetToAnimation(d: Doc): Doc {
  d = syncFrame(d);
  const s = d.sheet;
  if (frameTotal(d) > 1) throw Error('The project already has frames');
  if (s.cols * s.rows < 2) throw Error('Set up a sprite sheet with more than one cell first');
  const { cw, ch } = s,
    cels: Record<string, Cel> = {},
    pivot = validPivot(s.pivot),
    animations: Animation[] = [];
  for (let r = 0; r < s.rows; r++) {
    let frames: Frame[] = [],
      kept = 0;
    for (let c = 0; c < s.cols; c++) {
      const i = r * s.cols + c,
        rect = cell(s, i),
        refs: Record<string, string | null> = {};
      let filled = false;
      for (const l of d.layers) {
        const p = crop(l.p, d.w, rect),
          mask = l.mask && crop(l.mask, d.w, rect);
        if (!isEmpty(p)) filled = true;
        if (!mask && isEmpty(p)) refs[l.id] = null;
        else {
          const id = uid();
          cels[id] = mask ? { p, mask } : { p };
          refs[l.id] = id;
        }
      }
      const frame: Frame = { id: uid(), duration: DEFAULT_DURATION, cels: refs };
      if (pivot) frame.pivot = [pivot[0], pivot[1]];
      frames.push(frame);
      if (filled) kept = frames.length;
    }
    frames = frames.slice(0, Math.max(1, kept));
    animations.push({
      id: uid(),
      name: rowName(s.names, r * s.cols, r),
      direction: 'Forward',
      loop: true,
      frames,
    });
  }
  const sheet = { ...single(cw, ch), ...(s.slice ? { slice: s.slice } : {}) },
    layers = d.layers.map((l) => {
      const out = { ...l };
      delete out.still;
      return out;
    }),
    out: Doc = { ...d, w: cw, h: ch, sheet, layers, cels, animations, at: { a: 0, f: 0 } };
  delete out.selections;
  return finish(out);
}

/**
 * Image → Convert animation to sheet, the reverse: one row per animation and one column
 * per frame (the longest row sets the columns), with no gap or padding. Cells are named
 * "<animation>_<frame index>". Durations and directions are not kept by a sheet.
 */
export function animationToSheet(d: Doc): Doc {
  d = syncFrame(d);
  if (frameTotal(d) < 2) throw Error('Only one frame to convert');
  const anims = d.animations!,
    cols = Math.max(...anims.map((a) => a.frames.length)),
    rows = anims.length,
    cw = d.w,
    ch = d.h,
    s = { cw, ch, cols, rows, gap: 0, pad: 0 },
    { w, h } = blank('Check', s),
    names: string[] = [],
    pivots = new Set<string>();
  anims.forEach((an, r) => {
    for (let c = 0; c < cols; c++) {
      names[r * cols + c] = c < an.frames.length ? an.name + '_' + c : '';
      if (c < an.frames.length) pivots.add(JSON.stringify(an.frames[c].pivot || an.pivot || null));
    }
  });
  const cels: Record<string, Cel> = {},
    refs: Record<string, string | null> = {};
  const layers = d.layers.map((l) => {
    const p = new Uint32Array(w * h),
      masked = anims.some((an) => an.frames.some((fr) => celOf(d, celId(fr, l.id))?.mask));
    const mask = masked ? new Uint32Array(w * h).fill(0xffffffff) : undefined;
    anims.forEach((an, r) =>
      an.frames.forEach((fr, c) => {
        const cel = celOf(d, celId(fr, l.id));
        if (!cel) return;
        const [x, y] = cell(s, r * cols + c);
        for (let j = 0; j < ch; j++) {
          p.set(cel.p.subarray(j * cw, (j + 1) * cw), (y + j) * w + x);
          if (mask && cel.mask) mask.set(cel.mask.subarray(j * cw, (j + 1) * cw), (y + j) * w + x);
        }
      }),
    );
    if (!mask && isEmpty(p)) refs[l.id] = null;
    else {
      const id = uid();
      cels[id] = mask ? { p, mask } : { p };
      refs[l.id] = id;
    }
    const out = { ...l, p };
    delete out.still;
    return out;
  });
  const sheet: Doc['sheet'] = { ...s, names };
  const only = [...pivots];
  if (only.length === 1 && only[0] !== 'null') sheet.pivot = JSON.parse(only[0]);
  if (d.sheet.slice) sheet.slice = d.sheet.slice;
  const out: Doc = {
    ...d,
    w,
    h,
    sheet,
    layers,
    cels,
    animations: [
      {
        id: uid(),
        name: 'Animation 1',
        direction: 'Forward',
        loop: true,
        frames: [{ id: uid(), duration: DEFAULT_DURATION, cels: refs }],
      },
    ],
    at: { a: 0, f: 0 },
  };
  delete out.selections;
  return finish(out);
}

// ---------------------------------------------------------------------------
// Reading saved animations

/**
 * Validates animations read from a file. load(id) returns a cel's pixels or null. Unknown
 * or unreadable cel references become empty cels, bad durations become 100 ms, bad
 * directions Forward, and duplicate or invalid ids are replaced. Each cel is loaded once,
 * so linked cels share their arrays.
 */
export function readAnimations(raw: any, layerIds: string[], load: (id: string) => Cel | null) {
  const cels: Record<string, Cel> = {},
    missing = new Set<string>(),
    seen = new Set<string>();
  const fresh = (id: any) => {
    const out = typeof id === 'string' && SAFE_ID.test(id) && !seen.has(id) ? id : uid();
    seen.add(out);
    return out;
  };
  const ref = (id: any): string | null => {
    if (typeof id !== 'string' || !SAFE_ID.test(id) || missing.has(id)) return null;
    if (own(cels, id)) return id;
    const c = load(id);
    if (!c) {
      missing.add(id);
      return null;
    }
    cels[id] = c;
    return id;
  };
  const objects = (v: any) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const animations: Animation[] = objects(raw).map((an, i) => {
    const frames: Frame[] = objects(an.frames).map((fr) => {
      const refs = fr.cels && typeof fr.cels === 'object' ? fr.cels : {},
        out: Frame = {
          id: fresh(fr.id),
          duration: clampDuration(fr.duration),
          cels: Object.fromEntries(layerIds.map((l) => [l, ref(own(refs, l) ? refs[l] : null)])),
        },
        pivot = validPivot(fr.pivot);
      if (pivot) out.pivot = pivot;
      return out;
    });
    if (!frames.length)
      frames.push({
        id: fresh(null),
        duration: DEFAULT_DURATION,
        cels: Object.fromEntries(layerIds.map((l) => [l, null])),
      });
    const out: Animation = {
      id: fresh(an.id),
      name: typeof an.name === 'string' && an.name.trim() ? an.name : 'Animation ' + (i + 1),
      direction: DIRECTIONS.includes(an.direction) ? an.direction : 'Forward',
      loop: typeof an.loop === 'boolean' ? an.loop : true,
      frames,
    };
    const pivot = validPivot(an.pivot);
    if (pivot) out.pivot = pivot;
    return out;
  });
  if (!animations.length)
    animations.push({
      id: fresh(null),
      name: 'Animation 1',
      direction: 'Forward',
      loop: true,
      frames: [
        {
          id: fresh(null),
          duration: DEFAULT_DURATION,
          cels: Object.fromEntries(layerIds.map((l) => [l, null])),
        },
      ],
    });
  return { animations, cels };
}

/** Clamps a saved position to existing animations and frames. */
export function clampAt(raw: any, animations: Animation[]): At {
  const a = clampIndex(Number(raw?.a), animations.length);
  return { a, f: clampIndex(Number(raw?.f), animations[a].frames.length) };
}
