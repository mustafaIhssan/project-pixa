// Playback: the canvas plays the current animation, and the floating Preview window is a
// player of its own. Neither creates undo steps. The canvas moves with goFrame(…, false)
// and saves its position once when it stops.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { at, DIRECTIONS, durationToFps, MAX_DURATION } from './animation';
import { frameCanvas, thumbnail } from './framecache';
import { goFrame, setAnimation, setDuration, setFps } from './frames';
import { place } from './placement';
import { advance, startAt, type Playhead } from './playback';
import { doc, hooks, notify, opt, redraw, render, set, ui } from './session';
import { B, Check, Choice, Float, Num } from './widgets';

// ---------------------------------------------------------------------------
// Play on canvas

let raf = 0,
  head: Playhead | null = null,
  playingId = '',
  playingA = 0,
  last = 0;

/** Play or pause the current animation on the canvas. */
export function togglePlay() {
  if (ui.playing) return pausePlayback();
  if (!doc || ui.xf || ui.modal) return;
  const { a, f } = at(doc),
    an = doc.animations![a];
  if (an.frames.length < 2) return notify('Add a frame to play · New frame (Alt+F)');
  head = startAt(an.direction, an.loop, an.frames.length, f);
  playingId = doc.id;
  playingA = a;
  ui.playing = true;
  if (head.f !== f) goFrame(a, head.f, false);
  last = performance.now();
  raf = requestAnimationFrame(tick);
  render();
}

function tick(now: number) {
  raf = 0;
  if (!ui.playing) return;
  if (!doc || doc.id !== playingId) return stopQuietly();
  const an = doc.animations![playingA];
  if (ui.modal || ui.xf || !an || at(doc).a !== playingA) return pausePlayback();
  const next = advance(
    an.frames.map((x) => x.duration),
    an.direction,
    an.loop,
    head!,
    now - last,
  );
  last = now;
  if (next.f !== head!.f || at(doc).f !== next.f) goFrame(playingA, next.f, false);
  head = next;
  if (next.done) return pausePlayback();
  raf = requestAnimationFrame(tick);
}

function stopQuietly() {
  cancelAnimationFrame(raf);
  raf = 0;
  head = null;
  ui.playing = false;
  render();
}

/** Stops canvas playback and saves the frame it stopped on. Not an undo step. */
export function pausePlayback() {
  if (!ui.playing) return;
  stopQuietly();
  if (doc && doc.id === playingId) goFrame(at(doc).a, at(doc).f, true);
}

// Edits and undo pause playback; another document stops it without saving.
hooks.edit.push(pausePlayback);
hooks.open.push(() => {
  if (ui.playing && doc?.id !== playingId) stopQuietly();
});

// ---------------------------------------------------------------------------
// Preview window

const BACKGROUNDS = ['Checker', 'Black', 'White', 'Custom'];
type State = {
  a: number | null;
  f: number;
  playing: boolean;
  head: Playhead | null;
  raf: number;
  last: number;
};

/** A number typed and applied on Enter or leaving the field, such as a duration or FPS. */
function Field({
  value,
  apply,
  label,
  max,
}: {
  value: number;
  apply: (v: number) => void;
  label: string;
  max: number;
}) {
  const [text, setText] = useState(String(value));
  useLayoutEffect(() => setText(String(value)), [value]);
  const done = () => {
    const v = +text;
    if (Number.isFinite(v) && v > 0 && v !== value) apply(Math.min(max, v));
    else setText(String(value));
  };
  return (
    <input
      type="number"
      aria-label={label}
      min={1}
      max={max}
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(String(value));
          e.stopPropagation();
        }
      }}
    />
  );
}

/** The floating Preview window: a player that runs independently of the canvas. */
export function Player() {
  const [, bump] = useState(0),
    [picked, pick] = useState<number[]>([]),
    [drag, setDrag] = useState<{ f: number; ms: number } | null>(null),
    st = useRef<State>({ a: null, f: 0, playing: false, head: null, raf: 0, last: 0 }).current,
    view = useRef<HTMLCanvasElement>(null),
    wasLive = useRef(false),
    d = doc,
    here = at(d),
    anims = d.animations!,
    A = Math.min(anims.length - 1, st.a ?? here.a),
    an = anims[A],
    n = an.frames.length,
    F =
      st.playing && st.head
        ? Math.min(n - 1, st.head.f)
        : st.a == null
          ? A === here.a
            ? here.f
            : 0
          : Math.min(n - 1, st.f),
    // Paused on the canvas's frame, the window mirrors the stage, strokes in progress included.
    live = !st.playing && A === here.a && F === here.f,
    mag = ui.mag || 1,
    bg = ui.opts.previewBg || 'Checker',
    chosen = picked.filter((i) => i < n),
    targets = chosen.length ? chosen : an.frames.map((_, i) => i);
  useEffect(() => () => cancelAnimationFrame(st.raf), []);
  useLayoutEffect(() => {
    const c = view.current;
    if (!c) return;
    // The stage copies its canvas here on its next draw.
    if (live) {
      if (!wasLive.current) redraw();
      wasLive.current = true;
      return;
    }
    wasLive.current = false;
    const g = c.getContext('2d')!,
      img = frameCanvas(d, A, F);
    g.clearRect(0, 0, c.width, c.height);
    if (img) g.drawImage(img, 0, 0);
  });
  const step = (now: number) => {
    st.raf = 0;
    if (!st.playing) return;
    const cur = doc.animations!,
      a = Math.min(cur.length - 1, st.a ?? at(doc).a),
      x = cur[a],
      next = advance(
        x.frames.map((fr) => fr.duration),
        x.direction,
        x.loop,
        st.head!,
        now - st.last,
      );
    st.last = now;
    const moved = next.f !== st.head!.f;
    st.head = next;
    if (next.done) {
      st.playing = false;
      st.f = next.f;
      st.a ??= a === at(doc).a && next.f === at(doc).f ? null : a;
      bump((k) => k + 1);
      return;
    }
    if (moved) bump((k) => k + 1);
    st.raf = requestAnimationFrame(step);
  };
  const toggle = () => {
    if (st.playing) {
      cancelAnimationFrame(st.raf);
      st.playing = false;
      st.f = st.head?.f ?? F;
      // Pausing elsewhere than the canvas frame keeps this animation chosen.
      if (st.a == null && !(A === at(doc).a && st.f === at(doc).f)) st.a = A;
    } else {
      if (n < 2) return notify('Add a frame to play');
      st.head = startAt(an.direction, an.loop, n, F);
      st.last = performance.now();
      st.playing = true;
      st.raf = requestAnimationFrame(step);
    }
    bump((k) => k + 1);
  };
  const choose = (a: number) => {
    st.a = a === here.a ? null : a;
    st.f = 0;
    if (st.playing) st.head = startAt(anims[a].direction, anims[a].loop, anims[a].frames.length, 0);
    pick([]);
    bump((k) => k + 1);
  };
  const show = (f: number, e: MouseEvent) => {
    if (e.shiftKey && chosen.length) {
      const from = chosen[chosen.length - 1],
        lo = Math.min(from, f),
        hi = Math.max(from, f);
      pick([...new Set([...chosen, ...Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)])]);
    } else if (e.ctrlKey || e.metaKey)
      pick(chosen.includes(f) ? chosen.filter((i) => i !== f) : [...chosen, f]);
    else pick([f]);
    if (st.playing) return;
    st.f = f;
    st.a = A === here.a && f === here.f ? null : A;
    bump((k) => k + 1);
  };
  return (
    <Float title="Preview" resizable {...place('Preview')} close={() => set({ mini: false })}>
      <div
        className={'viewer' + (bg === 'Checker' ? ' checker' : '')}
        style={{
          background:
            bg === 'Black'
              ? '#000'
              : bg === 'White'
                ? '#fff'
                : bg === 'Custom'
                  ? ui.opts.previewColor || '#202026'
                  : undefined,
        }}
      >
        <div
          style={{
            position: 'relative',
            width: d.w * mag * (ui.tiles ? 3 : 1),
            height: d.h * mag * (ui.tiles ? 3 : 1),
            backgroundImage: ui.tiles
              ? 'url(' + document.querySelector<HTMLCanvasElement>('.paper canvas')?.toDataURL() + ')'
              : '',
            backgroundSize: d.w * mag + 'px auto',
            imageRendering: 'pixelated',
          }}
        >
          <canvas
            id="mini"
            ref={view}
            data-live={live ? 'yes' : undefined}
            width={d.w}
            height={d.h}
            style={{
              transform: ui.mirror ? 'scaleX(-1)' : '',
              filter: ui.gray ? 'grayscale(1)' : '',
              width: d.w * mag,
            }}
          />
        </div>
      </div>
      <div className="row player">
        <B
          n={st.playing ? 'Pause' : 'Play'}
          tip={st.playing ? 'Pause preview' : 'Play preview'}
          on={toggle}
        />
        <select
          title="Animation"
          aria-label="Preview animation"
          value={A}
          onChange={(e) => choose(+e.target.value)}
        >
          {anims.map((x, i) => (
            <option key={x.id} value={i}>
              {x.name}
            </option>
          ))}
        </select>
        <Choice
          title="Direction"
          value={an.direction}
          items={DIRECTIONS}
          on={(direction: any) => setAnimation(A, { direction })}
        />
        <Check label="Loop" value={an.loop} on={(loop) => setAnimation(A, { loop })} />
      </div>
      <div className="strip pstrip">
        {an.frames.map((fr, i) => (
          <div
            key={fr.id}
            className={'pf' + (i === F ? ' now' : '') + (chosen.includes(i) ? ' picked' : '')}
            onClick={(e) => show(i, e)}
          >
            <img src={thumbnail(d, A, i, 64)} alt={'Frame ' + (i + 1)} draggable={false} />
            <Field
              label="Duration (ms)"
              max={MAX_DURATION}
              value={fr.duration}
              apply={(ms) => setDuration([i], ms, A)}
            />
            <i
              className="ms"
              title="Drag to change the duration"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const x0 = e.clientX,
                  ms0 = fr.duration;
                setDrag({ f: i, ms: ms0 });
                e.currentTarget.onpointermove = (m) => {
                  if (m.buttons)
                    setDrag({
                      f: i,
                      ms: Math.max(1, Math.min(MAX_DURATION, Math.round(ms0 + (m.clientX - x0) * 2))),
                    });
                };
                e.currentTarget.onpointerup = (m) => {
                  const ms = Math.max(1, Math.min(MAX_DURATION, Math.round(ms0 + (m.clientX - x0) * 2)));
                  setDrag(null);
                  if (ms !== ms0) setDuration([i], ms, A);
                };
              }}
            >
              {drag?.f === i ? drag.ms + ' ms' : '↔'}
            </i>
          </div>
        ))}
      </div>
      <div className="row player">
        <label
          title={
            chosen.length ? 'Frames per second for the selected frames' : 'Frames per second for every frame'
          }
        >
          FPS
          <Field
            label="Frames per second"
            max={1000}
            value={durationToFps(an.frames[targets[0]].duration)}
            apply={(fps) => setFps(targets, fps, A)}
          />
        </label>
        <Num label="Zoom" min={1} max={8} value={mag} on={(mag) => set({ mag })} />
        <Choice title="Background" value={bg} items={BACKGROUNDS} on={(previewBg) => opt({ previewBg })} />
        {bg === 'Custom' && (
          <input
            type="color"
            aria-label="Custom background"
            value={ui.opts.previewColor || '#202026'}
            onChange={(e) => opt({ previewColor: e.target.value })}
          />
        )}
        <B n="Mirror" active={ui.mirror} on={() => set({ mirror: !ui.mirror })} />
        <B n="Grid" tip="Tiling" active={ui.tiles} on={() => set({ tiles: !ui.tiles })} />
        <B n="Eye" tip="Grayscale" active={ui.gray} on={() => set({ gray: !ui.gray })} />
      </div>
    </Float>
  );
}
