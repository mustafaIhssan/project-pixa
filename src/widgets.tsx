const paths = {
  Pencil:
    'M2 11h1v-1h1V9h1V8h1V7h1V6h1V5h1V4h1l3 3v1h-1v1h-1v1h-1v1H9v1H8v1H7v1H2z M11 3l2-2 3 3-2 2z M3 11v2h2z',
  Brush: 'M3 10h3l1 1v2l-2 2H0l2-2v-2zM5 8l8-7h2v2l-7 7z',
  Eraser: 'M1 10l8-8h2l4 4v2l-6 6h6v1H5z M3 10l4 4 3-3-4-4z',
  Move: 'M7 1h2v1h1v1h1v1H9v3h3V5h1v1h1v1h1v2h-1v1h-1v1h-1V9H9v3h2v1h-1v1H9v1H7v-1H6v-1H5v-1h2V9H4v2H3v-1H2V9H1V7h1V6h1V5h1v2h3V4H5V3h1V2h1z',
  Fill: 'M1 8l6-6 7 7-6 6H6L1 10zM4 7h6L7 4zM3 1h2l4 5-1 1zM14 10l2 3v2h-3v-2z',
  Gradient: 'M1 2h14v12H1zM3 4v8h1V4zm2 0v8h2V4zm3 0v8h5V4z',
  Line: 'M1 13L13 1h2v2L3 15H1z',
  Rectangle: 'M1 2h14v12H1zM3 4v8h10V4z',
  Ellipse: 'M5 1h6v1h2v2h2v8h-2v2h-2v1H5v-1H3v-2H1V4h2V2h2zM5 3v1H4v2H3v4h1v2h1v1h6v-1h1v-2h1V6h-1V4h-1V3z',
  Polygon: 'M8 1l7 5-3 9H4L1 6zM8 3L3 7l2 6h6l2-6z',
  Marquee:
    'M1 2h3v2H3v1H1zm5 0h4v2H6zm6 0h3v3h-2V4h-1zM1 7h2v2H1zm12 0h2v2h-2zM1 11h2v1h1v2H1zm5 1h4v2H6zm7-1h2v3h-3v-2h1z',
  Lasso: 'M4 2h8v1h2v2h1v5h-2v2H8l-2 2H2v-3h2L1 8V5h1V4zm1 2L3 6v2l3 2h6l1-2V6l-2-2zM6 12l8 2v2z',
  Wand: 'M1 13l8-8 2 2-8 8H1zM4 1h1v2h2v1H5v2H4V4H2V3h2zm8 0h1v2h2v1h-2v2h-1V4h-2V3h2zm0 8h1v2h2v1h-2v2h-1v-2h-2v-1h2z',
  Eyedropper: 'M1 12l7-7-1-1 1-1 2 1 3-3h2v3l-3 3 1 1-1 2-2-2-6 7H1zm3 0l5-5-1-1-5 5z',
  Crop: 'M3 1h2v10h10v2H3zM1 3h2v2H1zm5 0h7v7h-2V5H6zm5 11h2v2h-2z',
  Hand: 'M1 8h2l1 2V3h2v5h1V1h2v7h1V2h2v6h1V4h2v8h-1v2h-2v1H6v-1H4v-2H3v-2H1z',
  Zoom: 'M4 1h5v1h2v2h1v5l4 4-3 3-4-5H4v-1H2V8H1V4h1V2h2zM4 3v1H3v4h1v1h5V8h1V4H9V3z',
  Layers: 'M1 5l7-4 7 4-7 4zM1 8l1-1 6 3 6-3 1 1-7 4zM1 11l1-1 6 3 6-3 1 1-7 4z',
  Save: 'M2 1h10l3 3v11H2zM5 2v4h6V2zM5 9v5h7V9z',
  Export: 'M7 1h2v1h1v1h1v1h1v1h1v1h-3L9 5v6H7V5L6 6H3V5h1V4h1V3h1V2h1zM1 9h2v4h10V9h2v6H1z',
  Undo: 'M1 6l5-5v4h5v1h2v1h1v2h1v4h-2v-3h-1V9h-2V8H6v3z',
  Grid: 'M1 1h14v14H1zm2 2v4h4V3zm6 0v4h4V3zm0 6v4h4V9zM3 9v4h4V9z',
  Eye: 'M1 7h1V6h1V5h2V4h6v1h2v1h1v1h1v2h-1v1h-1v1h-2v1H5v-1H3v-1H2V9H1zm4-1L3 8l2 2h6l2-2-2-2zm2 0h2v1h1v2H9v1H7V9H6V7h1z',
  Lock: 'M3 7h1V3h1V2h1V1h4v1h1v1h1v4h1v8H3zm3 0h4V4H9V3H7v1H6zm1 2v3h2V9z',
  Folder: 'M1 3h6l2 2h6v9H1zM3 7v5h10V7z',
  Trash: 'M2 3h4V1h4v2h4v2H2zm2 3h8v9H4zm2 1v6h1V7zm3 0v6h1V7z',
  Copy: 'M2 1h9v2H4v8H2zm3 4h9v10H5zm2 2v6h5V7z',
  Plus: 'M7 2h2v5h5v2H9v5H7V9H2V7h5z',
  Minus: 'M2 7h12v2H2z',
  Close: 'M3 4l1-1 4 4 4-4 1 1-4 4 4 4-1 1-4-4-4 4-1-1 4-4z',
  Studio: 'M1 2h14v12H1zM3 4v8h6V4zm8 0v3h2V4zm0 5v3h2V9z',
  Canvas: 'M1 2h14v12H1zM3 4v8h10V4zM5 6h6v1H5z',
  Fit: 'M1 1h5v2H3v3H1zm9 0h5v5h-2V3h-3zM1 10h2v3h3v2H1zm12 0h2v5h-5v-2h3z',
  Swap: 'M2 4h9V1l4 4-4 4V6H2zm12 6H5V7l-4 4 4 4v-3h9z',
  Settings: 'M6 1h4v2h2l1-1 2 3-2 2v2l2 2-2 3-2-1h-1v2H6v-2H5l-2 1-2-3 2-2V7L1 5l2-3 2 1h1zm0 5v4h4V6z',
  History: 'M1 2l2 2 3-3h5l4 4v6l-4 4H5l-3-3 2-1 2 2h4l3-3V6l-3-3H7L5 5l2 2H1zm6 3h2v3l2 2-1 1-3-2z',
  More: 'M1 7h3v3H1zm6 0h3v3H7zm6 0h3v3h-3z',
  Down: 'M3 6h10l-5 5z',
  Palette: 'M4 1h8l3 3v6H9v2l-2 3H4l-3-3V4zm0 3v2h2V4zm4-1v2h2V3zm3 3v2h2V6zm-8 2v2h2V8z',
  Mirror: 'M7 1h2v14H7zM1 8l4-5v10zm14 0-4-5v10z',
  'Flip V': 'M1 7h14v2H1zM8 1l5 4H3zm0 14-5-4h10z',
  'Turn right': 'M2 14V6h8V3l5 4-5 4V8H4v6z',
  // Animation
  Play: 'M4 2v12l10-6z',
  Pause: 'M3 2h4v12H3zm6 0h4v12H9z',
  Prev: 'M2 2h2v12H2zm12 0v12L5 8z',
  Next: 'M12 2h2v12h-2zM2 2v12l9-6z',
  Link: 'M1 9h1V8h1V7h1V6h4v1H5v1H4v1H3v2h1v1h2v-1h1V9h2v2H8v1H7v1H6v1H3v-1H2v-1H1zm14-2h-1v1h-1v1h-1v1H8V9h3V8h1V7h1V5h-1V4h-2v1H9v2H7V5h1V4h1V3h1V2h3v1h1v1h1zM6 9h1V8h1V7h1V6h1v1h-1v1H8v1H7v1H6z',
  Unlink:
    'M1 10h1V9h1V8h2v1H4v1H3v2h1v1h2v-1h1v-1h1v2H7v1H6v1H3v-1H2v-1H1zm14-4h-1v1h-1v1h-2V7h1V6h1V4h-1V3h-2v1H9v1H8V3h1V2h1V1h3v1h1v1h1zM1 3h3v1H1zm2-2h1v2H3zm9 12h3v1h-3zm0 0h1v2h-1z',
  Onion: 'M1 5h8v10H1zm2 2v6h4V7zM4 3h8v10h-2V5H4zm3-2h8v10h-2V3H7z',
  Blank: 'M1 3h9v2H3v8h8V9h2v6H1zm11-2h2v2h2v2h-2v2h-2V5h-2V3h2z',
  Pin: 'M5 1h6v2h-1v4h1v1h1v2H9v5H7v-5H4V8h1V7h1V3H5z',
  Light: 'M1 3h5v10H1zM2 4v8h3V4zm8-1h5v10h-5zm1 1v8h3V4zM7 3h2v2H7zm0 4h2v2H7zm0 4h2v2H7z',
  // Tile maps
  'Tile stamp': 'M1 1h6v6H1zM9 1h6v6H9zm1 1v4h4V2zM1 9h6v6H1zm1 1v4h4v-4zm7-1h6v6H9zm1 1v4h4v-4z',
  'Tile erase': 'M1 1h14v14H1zm2 2v10h10V3zm1 1h2l2 2 2-2h2v2l-2 2 2 2v2h-2l-2-2-2 2H4v-2l2-2-2-2z',
  'Tile fill': 'M1 1h6v6H1zm8 0h6v6H9zM1 9h6v6H1zm8 0h6v6H9z',
  'Cell select':
    'M1 1h4v2H3v2H1zm10 0h4v4h-2V3h-2zM1 11h2v2h2v2H1zm12 0h2v4h-4v-2h2zM7 1h2v14H7zM1 7h14v2H1z',
  Map: 'M1 3l4-2 6 2 4-2v12l-4 2-6-2-4 2zm2 1v8l2-1V3zm4-1v8l2 1V4zm4 1v8l2-1V3z',
  Terrain: 'M1 14l4-7 3 4 3-6 4 9zm4-3l-2 2h3zM11 8l-2 4h4z',
  'Terrain fill': 'M1 1h14v14H1zm2 2v6l3-3 2 3 3-4 2 3V3zm0 10h10v-1H3z',
};
export function I({ n, size = 16 }: { n: string; size?: number }) {
  let key =
    {
      Redo: 'Undo',
      Rotate: 'History',
      'Oval select': 'Ellipse',
      'Polygon select': 'Polygon',
      'Select color': 'Palette',
      'Tile pick': 'Eyedropper',
      Tiles: 'Grid',
      Brushes: 'Brush',
      'Flip H': 'Mirror',
      'Turn left': 'Turn right',
    }[n] || n;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      shapeRendering="crispEdges"
      style={{ transform: n === 'Redo' || n === 'Turn left' ? 'scaleX(-1)' : undefined }}
      aria-hidden
    >
      <path d={paths[key]} fillRule="evenodd" />
    </svg>
  );
}
export function B({ n, tip = n, on, active = false, children, cls = '', ...props }: any) {
  return (
    <button
      type="button"
      aria-label={tip}
      title={tip}
      className={cls + (active ? ' active' : '')}
      onClick={on}
      {...props}
    >
      {n && <I n={n} />}
      {children}
    </button>
  );
}
export function Check({ label, value, on }: any) {
  return (
    <label>
      <input type="checkbox" checked={!!value} onChange={(e) => on(e.target.checked)} />
      {label}
    </label>
  );
}
export function Choice({ value, items, on, title }: any) {
  return (
    <select
      title={title}
      aria-label={title || String(value)}
      value={value}
      onChange={(e) => on(e.target.value)}
    >
      {items.map((it) => (
        <option key={it} value={it}>
          {it === 'source-over' ? 'Normal' : it}
        </option>
      ))}
    </select>
  );
}
export function Num({ value, on, min = 0, max = 8192, label = '', step = 1 }: any) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => on(Math.max(min, Math.min(max, +e.target.value)))}
      />
    </label>
  );
}
export function Range({ value, on, min = 0, max = 100, label = '', step = 1 }: any) {
  return (
    <label className="range">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => on(+e.target.value)}
      />
      <code>{Math.round(value)}</code>
    </label>
  );
}
// Dragging and resizing change the element directly. When a gesture ends, onPlace receives the
// new position or size together with the measured footprint, so callers can remember it.
export function Float({ title, children, close, x = 80, y = 160, w, h, onPlace, resizable = false }: any) {
  const done = (f: HTMLElement, p: any) => onPlace?.({ ...p, fw: f.offsetWidth, fh: f.offsetHeight });
  return (
    <section
      className={'float' + (resizable ? ' sized' : '') + (w ? ' fixed' : '')}
      style={{ left: x, top: y, width: w, height: h }}
    >
      <div
        className="handle"
        onPointerDown={(e) => {
          let f = e.currentTarget.parentElement,
            b = f.getBoundingClientRect(),
            x = e.clientX - b.left,
            y = e.clientY - b.top,
            from = f.style.left + f.style.top;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.onpointermove = (m) => {
            if (m.buttons) {
              f.style.left = Math.max(0, Math.min(innerWidth - 80, m.clientX - x)) + 'px';
              f.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - y)) + 'px';
            }
          };
          e.currentTarget.onpointerup = () => {
            if (f.style.left + f.style.top !== from)
              done(f, { x: parseFloat(f.style.left), y: parseFloat(f.style.top) });
          };
        }}
      >
        {title}
      </div>
      <B cls="x" n="Close" on={close} />
      {children}
      {resizable && (
        <div
          className="grip"
          title="Resize"
          onPointerDown={(e) => {
            let f = e.currentTarget.parentElement,
              b = f.getBoundingClientRect(),
              sx = e.clientX,
              sy = e.clientY;
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            f.classList.add('fixed');
            e.currentTarget.onpointermove = (m) => {
              if (m.buttons) {
                f.style.width = Math.max(160, Math.min(innerWidth - b.left, b.width + m.clientX - sx)) + 'px';
                f.style.height =
                  Math.max(120, Math.min(innerHeight - b.top, b.height + m.clientY - sy)) + 'px';
              }
            };
            e.currentTarget.onpointerup = () => done(f, { w: f.offsetWidth, h: f.offsetHeight });
          }}
        />
      )}
    </section>
  );
}
